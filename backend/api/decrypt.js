const { applyCors } = require("../lib/cors");
const { admin, requireAuth } = require("../lib/firebaseAdmin");
const { rejectIfUserRateLimited } = require("../lib/guard");
const { decryptOne, getDecryptKeys, assertValidBatch } = require("../lib/aes");
const { ADMIN_UIDS } = require("../lib/adminUids");

// 관리자 계정만 아무 학생의 암호문이나 복호화할 수 있다. 그 외에는 본인 데이터거나,
// 실제로 그 학생의 "이름"과 일치하는 값일 때만 복호화를 허용한다(랭킹 화면에서
// 다른 학생 이름은 봐야 하지만, 그 학생의 연락처/매쓰플랫 비밀번호까지 보여줄 필요는 없음).


// ownerUid가 호출자 본인이 아닐 때, 그 값이 정말 "이름" 필드인지 실제 DB를 조회해
// 확인한다. 클라이언트가 보낸 값을 그대로 믿으면 phone/mathflatPw 같은 다른 필드를
// "이름"이라고 속여서 복호화시킬 수 있기 때문에, 서버가 직접 대조한다.
// 이름 칸은 두 곳이다: ① students/{uid}/name(본인 기록) ② public_students/{uid}/name(랭킹용 공개 사본, 랭킹 화면이 실제로 보내는 값).
// 암호화할 때마다 암호문이 달라서, 학생이 프로필을 저장하면 ①만 새 암호문이 되고 ②는 그대로라 둘이 어긋난다 —
// ①하고만 비교하면 랭킹 이름이 전부 빈 값("학생")으로 떨어졌다. ②는 관리자·서버만 쓸 수 있는 노드(규칙)라 학생이 값을 심을 수 없다.
async function isVerifiedOtherStudentName(ownerUid, cipherText) {
    if (!ownerUid || !cipherText) return false;
    try {
        const db = admin.database();
        const [priv, pub] = await Promise.all([
            db.ref(`students/${ownerUid}/name`).get(),
            db.ref(`public_students/${ownerUid}/name`).get(),
        ]);
        return [priv.val(), pub.val()].some((actual) => typeof actual === "string" && actual === cipherText);
    } catch (e) {
        return false;
    }
}

// 본인 데이터 판정: "이 암호문이 정말 호출자 본인의 기록에 들어 있는가"를 서버가 DB에서 직접 확인한다
// (클라이언트가 ownerUid만 본인이라고 주장하는 것으로는 부족 — 예전에 남의 값을 그대로 복호화하던 취약점이 있었다).
// 본인 기록 = students/{uid}, 본인이 보낸 문의(messages, studentUid=본인), 선생님이 보낸 쪽지(student_messages/{uid}).
// ※ students 전체 노드는 규칙상 본인/관리자만 읽을 수 있고, 다른 학생의 전화번호 등은 이 서버가 풀어주지 않는다.
// 새 대화방(chatMsgs·chatMeta)의 글은 클라이언트가 글 id(chatId)를 같이 보내면, 서버가 그 자리(chatMsgs/{uid}/{chatId}/text 또는
// chatMeta/{uid}/lastText)의 값과 정확히 같은지만 한 번 읽어 확인한다 — 대화가 아무리 길어져도 전체를 읽지 않는다.
async function isOwnChatText(uid, cipherText, chatId) {
    if (!uid || !cipherText || typeof chatId !== "string") return false;
    try {
        const db = admin.database();
        if (chatId === "meta") return (await db.ref(`chatMeta/${uid}/lastText`).get()).val() === cipherText;
        if (!/^[-0-9A-Za-z_]{1,40}$/.test(chatId)) return false;
        return (await db.ref(`chatMsgs/${uid}/${chatId}/text`).get()).val() === cipherText;
    } catch (e) {
        return false;
    }
}

// cache는 요청마다 새로 만든다(서버리스 인스턴스를 재사용해도 요청 간에 새거나 쌓이지 않도록).
function collectStrings(node, out, depth = 0) {
    if (typeof node === "string") out.add(node);
    else if (node && typeof node === "object" && depth < 4) Object.values(node).forEach((v) => collectStrings(v, out, depth + 1));
}

function makeOwnFieldChecker() {
    const cache = new Map();
    return async function isOwnStudentField(uid, cipherText) {
        if (!uid || !cipherText) return false;
        try {
            let setPromise = cache.get(uid);
            if (!setPromise) {
                const db = admin.database();
                setPromise = Promise.all([
                    db.ref(`students/${uid}`).get(),
                    db.ref("messages").orderByChild("studentUid").equalTo(uid).get(),
                    db.ref(`student_messages/${uid}`).get(),
                ]).then((snaps) => {
                    const set = new Set();
                    snaps.forEach((snap) => collectStrings(snap.val(), set));
                    return set;
                });
                cache.set(uid, setPromise);
            }
            return (await setPromise).has(cipherText);
        } catch (e) {
            return false;
        }
    };
}

module.exports = async (req, res) => {
    if (applyCors(req, res)) return;

    if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed" });
    }

    try {
        const decoded = await requireAuth(req);
        const isAdmin = ADMIN_UIDS.has(decoded.uid);
        // 계정당 분당 300회(관리자는 제외)
        if (await rejectIfUserRateLimited(res, decoded.uid, "decrypt", 300, 60 * 1000)) return;
        const isOwnStudentField = makeOwnFieldChecker();

        const body = req.body || {};
        // 이전 버전 프론트엔드(캐시된 페이지 등)가 아직 {texts:[...]} 형식으로 보낼 수
        // 있으니 하위 호환 처리 — ownerUid 정보가 없으니 전부 "본인 데이터"로만 간주한다
        // (남의 이름을 보여주는 랭킹 기능은 새 프론트엔드로 갱신돼야 정상 동작).
        const items = Array.isArray(body.items)
            ? body.items
            : Array.isArray(body.texts)
                ? body.texts.map((text) => ({ text, ownerUid: decoded.uid }))
                : null;
        if (!Array.isArray(items) || items.length === 0) {
            const err = new Error("`items` must be a non-empty array");
            err.statusCode = 400;
            throw err;
        }
        assertValidBatch(items.map((it) => (it && it.text) || ""));

        const results = await Promise.all(
            items.map(async (item) => {
                const text = (item && item.text) || "";
                const ownerUid = item && typeof item.ownerUid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(item.ownerUid) ? item.ownerUid : null;
                if (!text) return "";

                const chatId = item && typeof item.chatId === "string" ? item.chatId : null;
                const allowed =
                    isAdmin ||
                    (ownerUid === decoded.uid && chatId !== null && (await isOwnChatText(decoded.uid, text, chatId))) ||
                    (ownerUid === decoded.uid && (await isOwnStudentField(decoded.uid, text))) ||
                    (await isVerifiedOtherStudentName(ownerUid, text));

                if (!allowed) return "";
                return decryptOne(getDecryptKeys(), text);
            })
        );

        return res.status(200).json({ results });
    } catch (err) {
        const status = err.statusCode || 500;
        return res.status(status).json({ error: err.message || "Internal error" });
    }
};
