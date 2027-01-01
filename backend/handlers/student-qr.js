const { randomBytes } = require("node:crypto");
const { applyCors } = require("../lib/cors");
const { admin, requireAuth } = require("../lib/firebaseAdmin");
const { MASTER_UIDS } = require("../lib/adminUids");

// Only navigation choices implemented in the student web app are allowed.
const destinations = new Set(["mathq", "ranking", "inquiry", "mypage"]);
const legacy = { name: "오늘의 문제", view: "mathq", enabled: true, version: 0 };
const validId = id => typeof id === "string" && /^(today|[a-f0-9]{32})$/.test(id);
function readCode(snap) {
    return snap.val() || (snap.key === "today" ? legacy : null);
}

module.exports = async function qr(req, res) {
    if (applyCors(req, res)) return;
    res.setHeader("Cache-Control", "private, no-store");
    if (req.method !== "POST") return res.status(405).json({error:"method"});
    try {
        const { action, id, name, view, enabled, version } = req.body || {};
        const user = await requireAuth(req, { checkRevoked: true });
        const codes = admin.database().ref("config/studentQrCodes");
        if (action === "resolve") {
            if (!validId(id)) return res.status(400).json({error:"invalid_id"});
            const code = readCode(await codes.child(id).once("value"));
            if (!code || !destinations.has(code.view)) return res.status(404).json({error:"unknown"});
            if (code.enabled !== true) return res.status(410).json({error:"disabled"});
            return res.status(200).json({view:code.view});
        }
        if (!MASTER_UIDS.has(user.uid)) return res.status(403).json({error:"forbidden"});
        if (action === "list") {
            const snapshot = await codes.once("value");
            const items = [];
            snapshot.forEach(child => {
                const v = child.val();
                if (validId(child.key) && v && typeof v.name === "string" && destinations.has(v.view)) {
                    items.push({id:child.key, name:v.name, view:v.view, enabled:v.enabled === true, version:v.version});
                }
            });
            if (!snapshot.hasChild("today")) items.push({id:"today", ...legacy});
            return res.status(200).json({items:items.sort((a,b)=>b.version-a.version)});
        }
        if (action !== "create" && action !== "update") return res.status(400).json({error:"bad_action"});
        if (typeof name !== "string" || !name.trim() || name.length > 48 || /[\u0000-\u001f\u007f]/.test(name) ||
            !destinations.has(view) || typeof enabled !== "boolean") return res.status(400).json({error:"invalid_fields"});
        const create = action === "create";
        if (!create && (!validId(id) || !Number.isSafeInteger(version))) return res.status(400).json({error:"invalid_id"});
        const key = create ? randomBytes(16).toString("hex") : id;
        const saved = {name:name.trim(),view,enabled,version:Date.now()};
        // Seed the RTDB cache before comparing versions on a cold server.
        const ref = codes.child(key);
        if (!create) await ref.once("value");
        const result = await ref.transaction(previous => {
            const current = previous || (key === "today" ? legacy : null);
            if (create ? current !== null : !current || current.version !== version) return;
            return {...saved, version: Math.max(saved.version, (current?.version || 0) + 1)};
        });
        if (!result.committed) return res.status(409).json({error:"conflict"});
        return res.status(200).json({item:{...result.snapshot.val(),id:key}});
    } catch (err) {
        const status = [401,403].includes(err.statusCode) ? err.statusCode : 500;
        return res.status(status).json({error:status===500?"unavailable":"unauthorized"});
    }
};
