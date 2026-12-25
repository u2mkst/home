const crypto = require("crypto");
const { admin } = require("./firebaseAdmin");
const { nextQuotaState, evaluateQuota, computeLockoutMs, computeAdminLockoutMs, FAIL_MEMORY_MS } = require("./quota");
const { ADMIN_UIDS } = require("./adminUids");

const MAX_ID_LEN = 64;
const RECAPTCHA_SCORE_THRESHOLD = 0.5;
const recaptchaHostnames = new Set(["u2mkst.github.io"]);
if (process.env.VERCEL_ENV === "preview") {
    for (const hostname of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
        if (hostname) recaptchaHostnames.add(hostname);
    }
}

// 같은 계정이 "ufes0603"와 "ufes0603@kst.com" 두 표기로 들어와도 같은 카운터를 쓰도록 정규화.
function normalizeLoginId(raw) {
    const id = String(raw || "").trim().toLowerCase();
    if (!id || id.length > MAX_ID_LEN || !/^[a-z0-9._@+-]+$/.test(id)) return null;
    return id.endsWith("@kst.com") ? id.slice(0, -"@kst.com".length) : id;
}

function toLoginEmail(normalizedId) {
    return normalizedId.includes("@") ? normalizedId : `${normalizedId}@kst.com`;
}

// RTDB 키에는 . $ # [ ] / 를 쓸 수 없다 — encodeURIComponent는 '.'만 남기므로 따로 치환.
function dbKey(value) {
    return encodeURIComponent(value).replace(/\./g, "%2E");
}

function getClientIp(req) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    return forwarded || String(req.headers["x-real-ip"] || "") || "unknown";
}

function hashIp(ip) {
    return crypto.createHash("sha256").update(`ip:${ip}`).digest("hex").slice(0, 24);
}

// CRON_SECRET처럼 "고정된 비밀 문자열과 똑같은가"를 검사하는 곳에서 그냥 !== / ===로 비교하면
// 문자가 몇 개나 일치하는지가 비교 시간 차이로 흘러나가(타이밍 공격) 비밀을 한 글자씩 맞혀볼 수
// 있다. 길이가 다르면 바로 false를 주더라도, 그 판단 자체는 길이 비교 한 번뿐이라 비밀의 내용과는
// 무관하다 — 실제 내용 비교는 항상 crypto.timingSafeEqual로만 한다.
function safeEqual(a, b) {
    const bufA = Buffer.from(String(a == null ? "" : a), "utf8");
    const bufB = Buffer.from(String(b == null ? "" : b), "utf8");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

// ---- reCAPTCHA v3 -------------------------------------------------------
// 판단 보류(토큰 없음/구글 장애)는 null. 오직 "점수가 실제로 낮게 나온 경우"만 차단 대상.
async function checkRecaptchaScore(token, expectedAction) {
    if (!token || !process.env.RECAPTCHA_V3_SECRET_KEY) return null;
    try {
        const params = new URLSearchParams({
            secret: process.env.RECAPTCHA_V3_SECRET_KEY,
            response: token,
        });
        const verifyRes = await fetch("https://www.google.com/recaptcha/api/siteverify", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: params.toString(),
        });
        const json = await verifyRes.json();
        if (!json.success || typeof json.score !== "number") return null;
        if (!recaptchaHostnames.has(json.hostname)) return 0;
        if (json.action && json.action !== expectedAction) return 0;
        return json.score;
    } catch (e) {
        return null;
    }
}

async function isBotSuspected(token, expectedAction) {
    const score = await checkRecaptchaScore(token, expectedAction);
    return score !== null && score < RECAPTCHA_SCORE_THRESHOLD;
}

// ---- 계정별 로그인 실패 락아웃 (서버 저장) --------------------------------
function lockoutRef(normalizedId) {
    return admin.database().ref(`loginLockouts/${dbKey(normalizedId)}`);
}

async function getLockout(normalizedId) {
    const snap = await lockoutRef(normalizedId).once("value");
    const state = snap.val() || { failCount: 0, lockedUntil: 0 };
    if (state.lastFailAt && Date.now() - state.lastFailAt > FAIL_MEMORY_MS) {
        return { failCount: 0, lockedUntil: 0 };
    }
    return state;
}

// 로그인/탈퇴 확인 같은 "PIN을 맞춰보는" 요청마다 시도를 먼저 센다(원자적 트랜잭션).
// 예전엔 "읽고 → 검증하고 → 실패하면 +1"이라, 같은 순간에 보낸 수십 개의 요청이 전부 "실패 0회"를 읽고
// 통과해서 시도 횟수가 거의 세어지지 않았다(병렬 대입 공격). 이제 검증 전에 +1을 먼저 반영하고,
// 성공하면 clearLockout으로 지운다. 잠금 중이면 allowed=false.
async function beginAttempt(normalizedId, ladder = computeLockoutMs) {
    const now = Date.now();
    let blocked = false;
    const tx = await lockoutRef(normalizedId).transaction((cur) => {
        blocked = false;
        let state = cur || { failCount: 0, lockedUntil: 0 };
        if (state.lastFailAt && now - state.lastFailAt > FAIL_MEMORY_MS) state = { failCount: 0, lockedUntil: 0 };
        if ((state.lockedUntil || 0) > now) { blocked = true; return undefined; } // 잠금 중 → 변경 없이 중단
        const failCount = (state.failCount || 0) + 1;
        const lockoutMs = ladder(failCount);
        return { failCount, lastFailAt: now, lockedUntil: lockoutMs > 0 ? now + lockoutMs : 0 };
    });
    const state = tx.snapshot.val() || { failCount: 0, lockedUntil: 0 };
    return { allowed: !blocked && tx.committed, state };
}

async function clearLockout(normalizedId) {
    await lockoutRef(normalizedId).remove();
}

// ---- IP별 요청 제한 (고정 윈도우) -----------------------------------------
// 여러 계정에 돌아가며 흔한 PIN을 찔러보는 공격과 가입 남발을 막는다. 학원 와이파이처럼
// 한 IP를 여러 학생이 같이 쓰는 환경이라 한도는 넉넉하게 잡는다.
async function consumeQuota(bucket, key, maxPerWindow, windowMs) {
    const ref = admin.database().ref(`rateLimits/${dbKey(bucket)}/${key}`);
    const now = Date.now();
    const result = await ref.transaction((current) => nextQuotaState(current, now, windowMs));
    const value = result.snapshot.val() || { count: 1, resetAt: now + windowMs };
    return evaluateQuota(value, maxPerWindow, now);
}

async function consumeIpQuota(req, bucket, maxPerWindow, windowMs) {
    return consumeQuota(bucket, hashIp(getClientIp(req)), maxPerWindow, windowMs);
}

// 센 횟수를 올리지 않고 "이미 한도를 넘었는가"만 본다. "로그인 실패"처럼 실패했을 때만 따로 세는 버킷에 쓴다
// (성공한 로그인은 세지 않으므로, 한 IP에서 정상적으로 로그인하는 학생들이 많아도 걸리지 않는다). DB 오류면 막지 않는다.
async function isIpQuotaExceeded(req, bucket, maxPerWindow) {
    try {
        const snap = await admin.database().ref(`rateLimits/${dbKey(bucket)}/${hashIp(getClientIp(req))}`).once("value");
        const v = snap.val();
        const now = Date.now();
        if (v && Number(v.resetAt) > now && Number(v.count) >= maxPerWindow) return { exceeded: true, retryAfterMs: v.resetAt - now };
    } catch (e) { /* fail-open */ }
    return { exceeded: false, retryAfterMs: 0 };
}

// ---- 로그인한 계정(UID)별 요청 제한 ----------------------------------------
// 로그인만 하면 누구나 부를 수 있는 API(암호화·복호화·출석)를 한 계정이 반복 호출해 서버 호출량(Vercel)과
// DB를 소모하는 것을 막는다. 같은 와이파이를 여러 학생이 쓰는 환경이라 IP가 아니라 계정 기준으로 센다.
// 관리자·마스터 계정은 운영 화면에서 많이 부르므로 제한하지 않는다. DB 오류면 막지 않는다(fail-open).
async function rejectIfUserRateLimited(res, uid, bucket, maxPerWindow, windowMs, deps = {}) {
    if (!uid || ADMIN_UIDS.has(uid)) return false;
    const consume = deps.consumeQuota || consumeQuota;
    try {
        const quota = await consume(`user-${bucket}`, crypto.createHash("sha256").update(`uid:${uid}`).digest("hex").slice(0, 24), maxPerWindow, windowMs);
        if (!quota.allowed) {
            res.setHeader("Retry-After", String(Math.ceil(quota.retryAfterMs / 1000)));
            res.status(429).json({ error: "user_limited", retryAfterMs: quota.retryAfterMs });
            return true;
        }
    } catch (e) { /* fail-open */ }
    return false;
}

// 로그인이 필요 없는 공개 프록시 API(NEIS/날씨)의 남용을 막는 IP별 시간당 한도. DB 오류면 막지 않는다.
async function rejectIfRateLimited(req, res, bucket, maxPerWindow, windowMs) {
    try {
        const quota = await consumeIpQuota(req, bucket, maxPerWindow, windowMs);
        if (!quota.allowed) {
            res.setHeader("Retry-After", String(Math.ceil(quota.retryAfterMs / 1000)));
            res.status(429).json({ error: "ip_limited", retryAfterMs: quota.retryAfterMs });
            return true;
        }
    } catch (e) { /* fail-open */ }
    return false;
}

module.exports = {
    normalizeLoginId,
    toLoginEmail,
    dbKey,
    getClientIp,
    safeEqual,
    checkRecaptchaScore,
    isBotSuspected,
    getLockout,
    beginAttempt,
    rejectIfRateLimited,
    rejectIfUserRateLimited,
    clearLockout,
    consumeIpQuota,
    isIpQuotaExceeded,
    computeLockoutMs,
    computeAdminLockoutMs,
};
