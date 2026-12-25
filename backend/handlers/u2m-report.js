const { decryptDetailed, getDecryptKeys } = require("../lib/aes");
const { applyCors } = require("../lib/cors");
const { requireAuth, admin } = require("../lib/firebaseAdmin");
const { createHash } = require("node:crypto");

const windowMs = 600000;
async function checkReportQuota(uid, res, recordSuccess) {

    const key = createHash("sha256").update("uid:" + uid).digest("hex").slice(0, 24);
    const ref = admin.database().ref("rateLimits/user-u2m-report-success/" + key);
    const now = Date.now();
    const state = (await ref.once("value")).val();
    if (state?.resetAt > now && state.count >= 3) {
        const retryAfterMs = state.resetAt - now;
        res.setHeader("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
        res.status(429).json({error:"user_limited", retryAfterMs});
        return false;
    }
    if (recordSuccess) {
        const result = await ref.transaction(current => {
            if (!current || current.resetAt <= now) return {count:1, resetAt:now + windowMs};
            if (current.count >= 3) return;
            return {count:current.count + 1, resetAt:current.resetAt};
        });
        if (!result.committed) {
            const retryAfterMs = Math.max(1000, result.snapshot.val().resetAt - now);
            res.setHeader("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
            res.status(429).json({error:"user_limited", retryAfterMs});
            return false;
        }
    }
    return true;
}
const { parseMonthlyReport } = require("../lib/u2mReportParser");

const campus = "https://swgwanggyo.u2math.co.kr";
const study = "https://study.u2math.co.kr";

async function readReport(browser, id, password, step) {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
    try {
        context.setDefaultTimeout(9000);
        await context.route("**/*", route => {
            const url = new URL(route.request().url());
            if (![campus, study].includes(url.origin) || ["image","font","media"].includes(route.request().resourceType())) return route.abort();
            return route.continue();
        });
        step("login_page");
        const page = await context.newPage();
        // 입력 전 공개 페이지의 일시적인 연결 실패만 한 번 재시도한다.
        const openLogin = () => page.goto(campus + "/Login/Index", {waitUntil:"commit", timeout:18000});
        let response;
        try { response = await openLogin(); }
        catch (error) {
            if (!/ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_NETWORK_CHANGED/.test(error.message)) throw error;
            response = await openLogin();
        }
        if (!response?.ok()) {
            step("login_http_" + (response?.status() || 0));
            throw Error("provider");
        }
        step("login_form");
        if (new URL(page.url()).origin !== campus) throw Error("provider");
        await page.locator("#input_01").focus();
        step("login_id");
        await page.locator("#input_01").fill(id);
        await page.locator("#input_02").fill(password);
        await page.waitForLoadState("domcontentloaded", {timeout:18000});
        // 동기 AJAX 직후 문서가 교체되므로 응답 본문을 다시 읽지 않는다.
        const isLogin = r => {
            const url = new URL(r.url());
            return url.origin === campus && url.pathname.toLowerCase() === "/login/proclogin";
        };
        let denied = false;
        page.on("dialog", async dialog => {
            denied = dialog.message().includes("아이디 또는 패스워드");
            step(denied ? "login_rejected" : "login_alert");
            await dialog.dismiss().catch(() => {});
        });
        page.on("requestfailed", request => {
            if (isLogin(request)) step("login_transport");
        });
        step("login_submit");
        const [reply] = await Promise.all([
            page.waitForResponse(isLogin),
            page.locator(".login_btn").click({noWaitAfter:true})
        ]);
        if (!reply.ok()) {
            step("login_http_" + reply.status());
            throw Error("provider");
        }
        if (denied) throw Error("login_failed");
        step("campus_redirect");
        try {
            await page.waitForURL(url => url.origin === campus && !url.pathname.toLowerCase().startsWith("/login/"), {waitUntil:"commit"});
        } catch (error) {
            if (denied) throw Error("login_failed");
            throw error;
        }
        step("campus_menu");
        await page.goto(campus + "/Mypage/MyMenu", {waitUntil:"domcontentloaded"});
        await page.getByRole("link",{name:"유투엠",exact:true}).click();
        // 학습 사이트가 새 탭 또는 같은 탭으로 열린다.
        step("study_session");
        const deadline = Date.now() + 9000;
        let target;
        while (!target && Date.now() < deadline) {
            target = context.pages().find(p => p.url().startsWith(study + "/") && !p.url().includes("/User/Login"));
            if (!target) await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (!target) throw Error("provider");
        step("report_navigation");
        await target.getByRole("link",{name:"성적통계",exact:true}).click();
        await target.waitForURL(url => url.origin === study && /^\/Report\/List\/?$/i.test(url.pathname));
        step("report_list");
        const list = target.locator(".course_list").first();
        await list.waitFor({state:"attached"});
        const html = await list.evaluate(el => el.outerHTML);
        if (!(await list.locator(".card_wrap").count())) return {status:"empty",reports:[]};
        const result = parseMonthlyReport(html);
        if (result.status !== "ok") throw Error("provider");
        return {status:"ok",reports:result.reports.map(({courseName,period,achievement,completion}) => ({courseName,period,achievement,completion})),fetchedAt:new Date().toISOString()};
    } finally { await context.close(); }
}

module.exports = async function handler(req,res) {
    res.setHeader("Cache-Control","private, no-store");
    if (applyCors(req,res)) return;
    if (req.method !== "POST") return res.status(405).end();
    let user;
    try { user = await requireAuth(req,{checkRevoked:true}); }
    catch (err) { return res.status(err.statusCode || 401).json({error:"auth_required"}); }
    // 운영 테스트 종료 시 이 학생도 자동으로 일반 한도를 적용한다.
    const testing = user.email === "ufes266213@kst.com" && Date.now() < Date.parse("2026-12-25T15:30:00Z");
    let browser;
    let stage = "student";
    try {
        if (!testing && !await checkReportQuota(user.uid, res, false)) return;
        const ref = admin.database().ref("students/" + user.uid);
        const student = await ref.once("value");
        const id = student.child("u2mId").val() || (user.email || "").split("@")[0];
        if (!id || !student.exists()) return res.status(403).json({error:"student_required"});
        // 학생 홈에서 요청한 본인 보고서에만 기존 앱 자동 로그인 정보를 사용한다.
        const saved = decryptDetailed(getDecryptKeys(), student.child("phone").val());
        const password = saved.ok ? saved.plain.trim() : "";
        if (!password || password.length > 20) return res.status(400).json({error:"password_required"});
        stage = "chromium";
        const chromium = (await import("@sparticuz/chromium")).default;
        browser = await require("playwright-core").chromium.launch({args:chromium.args, executablePath:await chromium.executablePath(),headless:true,timeout:15000});
        const report = await readReport(browser,id,password, value => { stage = value; });
        if (!testing && report.status === "ok" && !await checkReportQuota(user.uid, res, true)) return;
        return res.json(report);
    } catch (err) {
        console.warn("u2m-report", stage, err.name === "TimeoutError" ? "timeout" : String(err.message).match(/net::ERR_[A-Z_]+/)?.[0] || "failed");
        return res.status(err.message === "login_failed" ? 422 : 502).json({error:err.message === "login_failed" ? "login_failed" : "provider_unavailable",stage});
    } finally { if (browser) await browser.close().catch(() => {}); }
};

