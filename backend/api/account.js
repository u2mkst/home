const { applyCors } = require("../lib/cors");
const { admin, requireAuth } = require("../lib/firebaseAdmin");
const { encryptOne } = require("../lib/aes");
const { ADMIN_UIDS } = require("../lib/adminUids");
const { hashPin, verifyPin, isValidPin } = require("../lib/pin");
const { purgeStudentData } = require("../lib/purge");
const { TERMS_VERSION, PRIVACY_VERSION } = require("../lib/consent");
const { normalizeLoginId, beginAttempt, clearLockout, rejectIfUserRateLimited } = require("../lib/guard");

// 로그인한 학생 본인의 계정 관리(PIN 변경 / 회원 탈퇴).
// ※ Vercel 무료(Hobby) 플랜은 서버 함수를 12개까지만 배포할 수 있어서 한 파일로 묶었다.
//
// 학생의 Firebase 비밀번호는 무작위 값이고 PIN(부모님 전화번호 뒷 4자리) 검증은 서버가 한다.
//  - set-pin : PIN 해시와 암호화된 phone 필드를 서버가 같이 갱신(로그인한 지 1시간 이내만 허용)
//  - delete  : PIN을 서버가 검증(락아웃 적용)한 뒤, 학생과 관련된 기록을 전부 지우고 계정 삭제
const RECENT_LOGIN_SECONDS = 60 * 60;

async function setPin(decoded, body, res) {
    if (decoded.auth_time && Date.now() / 1000 - decoded.auth_time > RECENT_LOGIN_SECONDS) {
        return res.status(401).json({ error: "recent_login_required" });
    }
    if (!isValidPin(body.pin)) return res.status(400).json({ error: "bad_request" });

    // salt/hash만 갈아끼운다(randomized 같은 다른 표시는 그대로 둔다).
    const { salt, hash } = hashPin(body.pin);
    await admin.database().ref().update({
        [`loginSecrets/${decoded.uid}/salt`]: salt,
        [`loginSecrets/${decoded.uid}/hash`]: hash,
        [`loginSecrets/${decoded.uid}/migratedAt`]: admin.database.ServerValue.TIMESTAMP,
        [`students/${decoded.uid}/phone`]: encryptOne(process.env.AES_KEY, body.pin),
    });
    return res.status(200).json({ ok: true });
}

async function deleteAccount(decoded, body, res) {
    const uid = decoded.uid;
    if (!isValidPin(body.pin)) return res.status(400).json({ error: "bad_request" });

    const userRecord = await admin.auth().getUser(uid);
    const normalizedId = normalizeLoginId(userRecord.email);
    if (!normalizedId) return res.status(400).json({ error: "bad_request" });

    const attempt = await beginAttempt(normalizedId);
    if (!attempt.allowed) {
        return res.status(429).json({ error: "locked", lockedUntil: attempt.state.lockedUntil || 0 });
    }

    const secretSnap = await admin.database().ref(`loginSecrets/${uid}`).once("value");
    if (!verifyPin(body.pin, secretSnap.val())) {
        return res.status(401).json({ error: "invalid", lockedUntil: attempt.state.lockedUntil > Date.now() ? attempt.state.lockedUntil : 0 });
    }
    await clearLockout(normalizedId);

    await purgeStudentData(uid);
    await admin.auth().deleteUser(uid);
    return res.status(200).json({ ok: true });
}

module.exports = async (req, res) => {
    if (applyCors(req, res)) return;
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    try {
        const body = req.body || {};
        // 동의 전 사용자도 동의 상태 확인·동의 저장 액션만 수행할 수 있다.
        const isConsentAction = body.action === "consent-status" || body.action === "consent-accept" || body.action === "delete";
        const decoded = await requireAuth(req, { checkRevoked: true, allowUnconsented: isConsentAction });
        if (ADMIN_UIDS.has(decoded.uid)) {
            if (body.action === "consent-status") return res.status(200).json({ required: false, admin: true });
            return res.status(403).json({ error: "forbidden" });
        }

        if (body.action === "consent-status") {
            const snap = await admin.database().ref(`consents/${decoded.uid}`).once("value");
            const v = snap.val() || {};
            const accepted = v.termsAgreed === true && v.privacyAgreed === true
                && v.termsVersion === TERMS_VERSION && v.privacyVersion === PRIVACY_VERSION;
            return res.status(200).json({ required: !accepted, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION });
        }
        if (body.action === "consent-accept") {
            if (body.termsAgreed !== true || body.privacyAgreed !== true) return res.status(400).json({ error: "both_required" });
            const student = await admin.database().ref(`students/${decoded.uid}`).once("value");
            if (!student.exists()) return res.status(404).json({ error: "student_not_found" });
            await admin.database().ref(`consents/${decoded.uid}`).set({
                termsAgreed: true, privacyAgreed: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION,
                agreedAt: admin.database.ServerValue.TIMESTAMP, method: "authenticated_web"
            });
            return res.status(200).json({ ok: true });
        }
        // PIN 변경은 정상적으로는 몇 번 쓰지 않으므로 10분에 10번까지만(탈퇴는 PIN 잠금이 따로 있다).
        if (body.action === "set-pin" && await rejectIfUserRateLimited(res, decoded.uid, "set-pin", 10, 10 * 60 * 1000)) return;
        if (body.action === "set-pin") return await setPin(decoded, body, res);
        if (body.action === "delete") return await deleteAccount(decoded, body, res);
        return res.status(400).json({ error: "bad_action" });
    } catch (err) {
        const status = err.statusCode || 500;
        return res.status(status).json({ error: status === 500 ? "server_error" : err.message });
    }
};
