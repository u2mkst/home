const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../api/[kstRoute].js"), "utf8");
const routes = ["u2m-report", "account", "attendance", "decrypt", "encrypt", "health", "neis", "register", "student-login"];

test("dispatches each existing API path without changing its request", async () => {
    const module = { exports: {} };
    const calls = [];
    vm.runInNewContext(source, { module, URL, require: name => (req, res) => calls.push({ name, req, res }) });
    for (const route of routes) {
        const req = {
            url: "/api/" + route + "?kstRoute=admin&endpoint=schoolInfo",
            method: "POST",
            query: { kstRoute: "admin", endpoint: "schoolInfo" },
            headers: { authorization: "Bearer test-token" },
            body: { action: "test" }
        };
        const res = {};
        await module.exports(req, res);
        const call = calls.pop();
        assert.equal(call.name, "../handlers/" + route);
        assert.equal(call.req, req);
        assert.equal(call.res, res);
        assert.deepEqual(req.query, { endpoint: "schoolInfo" });
        assert.deepEqual(req.body, { action: "test" });
        assert.equal(req.headers.authorization, "Bearer test-token");
    }
});

test("unknown paths and query-injected actions never load a handler", async () => {
    const module = { exports: {} };
    vm.runInNewContext(source, { module, URL, require: () => assert.fail("Unexpected handler") });
    for (const pathname of ["/api/unknown", "/api/constructor", "/api/__proto__", "/api/admin", "/api/health/extra"]) {
        let status;
        await module.exports({ url: pathname + "?kstRoute=health", query: { kstRoute: "health" } }, {
            status(code) { status = code; return this; },
            json() { return this; }
        });
        assert.equal(status, 404, pathname);
    }
});
