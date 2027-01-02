// Keep the existing public URL and delegate to the original handler.
const handlers = Object.freeze({
    "academy-ops": () => require("../handlers/academy-ops"),
    "qr": () => require("../handlers/student-qr"),
    "u2m-report": () => require("../handlers/u2m-report"),
    "account": () => require("../handlers/account"),
    "attendance": () => require("../handlers/attendance"),
    "decrypt": () => require("../handlers/decrypt"),
    "encrypt": () => require("../handlers/encrypt"),
    "health": () => require("../handlers/health"),
    "neis": () => require("../handlers/neis"),
    "register": () => require("../handlers/register"),
    "student-login": () => require("../handlers/student-login"),
});

module.exports = async function dispatch(req, res) {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const match = /^\/api\/([a-z0-9-]+)\/?$/.exec(pathname);
    const route = match && match[1];
    if (!route || !Object.hasOwn(handlers, route)) {
        return res.status(404).json({ error: "Not found" });
    }

    // Vercel adds dynamic path parameters to req.query. They are not API inputs.
    if (req.query) delete req.query.kstRoute;
    return handlers[route]()(req, res);
};
