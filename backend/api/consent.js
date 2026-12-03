const { applyCors } = require("../lib/cors");
const { admin, requireAuth } = require("../lib/firebaseAdmin");
const { ADMIN_UIDS } = require("../lib/adminUids");
const { TERMS_VERSION, PRIVACY_VERSION } = require("../lib/consent");

module.exports = async (req, res) => {
    if (applyCors(req, res)) return;
    if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    try {
        const decoded = await requireAuth(req, { allowUnconsented: true, checkRevoked: true });
        if (ADMIN_UIDS.has(decoded.uid)) return res.status(200).json({ required: false, admin: true });
        const ref = admin.database().ref(`consents/${decoded.uid}`);
        if (req.method === "GET") {
            const snap = await ref.once("value");
            const v = snap.val() || {};
            const accepted = v.termsAgreed === true && v.privacyAgreed === true
                && v.termsVersion === TERMS_VERSION && v.privacyVersion === PRIVACY_VERSION;
            return res.status(200).json({ required: !accepted, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION });
        }
        const body = req.body || {};
        if (body.termsAgreed !== true || body.privacyAgreed !== true) return res.status(400).json({ error: "both_required" });
        const student = await admin.database().ref(`students/${decoded.uid}`).once("value");
        if (!student.exists()) return res.status(404).json({ error: "student_not_found" });
        await ref.set({
            termsAgreed: true,
            privacyAgreed: true,
            termsVersion: TERMS_VERSION,
            privacyVersion: PRIVACY_VERSION,
            agreedAt: admin.database.ServerValue.TIMESTAMP,
            method: "authenticated_web",
        });
        return res.status(200).json({ ok: true });
    } catch (err) {
        const status = err.statusCode || 500;
        return res.status(status).json({ error: status === 500 ? "server_error" : err.message });
    }
};
