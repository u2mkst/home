const admin = require("firebase-admin");

// Cold-start-safe singleton init: Vercel can reuse the same process for
// multiple invocations, and initializeApp() throws if called twice.
if (!admin.apps.length) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        databaseURL: "https://ksthome-76889-default-rtdb.firebaseio.com",
    });
}

// Verifies the "Authorization: Bearer <idToken>" header. Throws if missing
// or invalid; callers should catch and respond 401.
// checkRevoked: 계정을 정지·삭제했거나 로그인 정보를 폐기(revokeRefreshTokens)한 경우, 이미 발급된 토큰(최대 1시간 유효)도
// 즉시 거부한다. Firebase Auth를 한 번 더 조회하므로 호출이 잦은 API(암복호화 등)에는 쓰지 않고, 마스터·계정 변경 같은 민감한 API에만 켠다.
async function requireAuth(req, { checkRevoked = false, allowUnconsented = false } = {}) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) {
        const err = new Error("Missing bearer token");
        err.statusCode = 401;
        throw err;
    }
    try {
        const decoded = await admin.auth().verifyIdToken(token, checkRevoked);
        if (!allowUnconsented) {
            const { ADMIN_UIDS } = require("./adminUids");
            if (!ADMIN_UIDS.has(decoded.uid)) {
                const { hasCurrentConsent } = require("./consent");
                const accepted = await hasCurrentConsent(admin.database(), decoded.uid);
                if (!accepted) {
                    const err = new Error("consent_required");
                    err.statusCode = 403;
                    throw err;
                }
            }
        }
        return decoded;
    } catch (e) {
        const err = new Error("Invalid or expired token");
        err.statusCode = 401;
        throw err;
    }
}

module.exports = { admin, requireAuth };
