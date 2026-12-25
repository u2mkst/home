const TERMS_VERSION = "2026-12-01";
const PRIVACY_VERSION = "2026-12-01";

async function hasCurrentConsent(database, uid) {
    const snap = await database.ref(`consents/${uid}`).once("value");
    const value = snap.val() || {};
    return value.termsAgreed === true && value.privacyAgreed === true
        && value.termsVersion === TERMS_VERSION && value.privacyVersion === PRIVACY_VERSION;
}

module.exports = { TERMS_VERSION, PRIVACY_VERSION, hasCurrentConsent };
