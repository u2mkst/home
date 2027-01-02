const {applyCors} = require("../lib/cors");
const {admin,requireAuth} = require("../lib/firebaseAdmin");
const {MASTER_UIDS} = require("../lib/adminUids");
const {recordIssue,days} = require("../lib/studyIssues");

const services = new Set(["mf","u2m"]);
const groups = ["grade","campus","group","schoolClass"];
const validKey = key => typeof key === "string" && !["__proto__","constructor","prototype"].includes(key) && /^[a-zA-Z0-9_-]{1,128}$/.test(key);
const message = (v,max) => typeof v === "string" && v.trim() && v.length<=max;
function targets(a) {
    if (!a || typeof a !== "object" || Array.isArray(a)) return false;
    return Object.keys(a).every(k=>groups.includes(k) && message(a[k],32));
}
function audience(student,tags) {
    const room = String(student.schoolClassNum || student.class || student.className || "").trim();
    return {
        grade:String(student.grade||"").trim(), schoolClass:/^\d{1,2}반?$/.test(room)?room.replace(/반$/,"")+"반":"",
        group:tags?.group || String(student.academyClass || student.classLabel || ""),
        campus:tags?.campus || String(student.campus || student.campusName || "")
    };
}
function matches(a,b) {
    return Object.entries(a).every(([key,value])=>b[key]===value);
}
const active = (n,now) => n && n.enabled===true && n.start<=now && now<n.end;

module.exports = async (req,res) => {
    if (applyCors(req,res)) return;
    res.setHeader("Cache-Control","no-store, private");
    const reply = (status,data)=>res.status(status).json(data);
    if(req.method!=="POST") return reply(405,{error:"method"});
    try {
        const {uid}=await requireAuth(req,{checkRevoked:true});
        const db=admin.database(), root=db.ref("academyOps");
        const {action,id,service,paused,reason,body,title,scope,start,end,assignments,kind}=req.body||{};
        const now=Date.now();
        const read=async ref=>(await ref.once("value")).val();
        if (["student","seen","issue"].includes(action)) {
            if(!validKey(uid)) return reply(403,{error:"forbidden"});
            if (action==="issue") {
                if(!["mf","u2m","offline","neis"].includes(kind))return reply(400,{error:"kind"});
                await recordIssue(kind,uid);
                return reply(200,{ok:true});
            }
            const inbox=root.child("inbox/"+uid);
            if (action==="seen") {
                if(!validKey(id))return reply(400,{error:"id"});
                const note=await read(inbox.child(id));
                if(!active(note,now))return reply(404,{error:"missing"});
                await root.child("reads/"+id+"/"+uid).set(true);
                return reply(200,{ok:true});
            }
            const [cards,delivery]=await Promise.all([read(root.child("cards")),read(inbox)]);
            const stale=Object.entries(delivery||{}).filter(([,n])=>n?.end<=now);
            if(stale.length)await inbox.update(Object.fromEntries(stale.map(([key])=>[key,null])));
            const notices=Object.entries(delivery||{}).filter(([,n])=>active(n,now)).map(([key,v])=>({id:key,title:v.title,body:v.body,start:v.start,end:v.end})).sort((a,b)=>b.start-a.start);
            return reply(200,{cards:cards||{},notices});
        }
        if(!MASTER_UIDS.has(uid))return reply(403,{error:"forbidden"});
        if(action==="overview") {
            const [cards,tags,history,issues]=await Promise.all([
                read(root.child("cards")),read(root.child("groups")),
                read(root.child("notices").orderByKey().limitToLast(60)),
                Promise.all(days().map(async day=>({day,...await read(root.child("issues/"+day))})))
            ]);
            const notices=await Promise.all(Object.entries(history||{}).reverse().map(async ([key,n])=>{
                const seen=await read(root.child("reads/"+key));
                const {members,...note}=n;
                return {...note,id:key,total:Object.keys(members||{}).length,seen:Object.keys(seen||{}).length};
            }));
            return reply(200,{cards:cards||{},tags:tags||{},notices,issues,now});
        }
        if(action==="card") {
            if(!services.has(service)||typeof paused!=="boolean"||!message(reason,100))return reply(400,{error:"card"});
            const card={paused,reason:reason.trim(),at:now};
            await root.child("cards/"+service).set(card);
            return reply(200,{card});
        }
        if(action==="assign") {
            if(!Array.isArray(assignments)||!assignments.length||assignments.length>250)return reply(400,{error:"assignments"});
            const patch={};
            for(const row of assignments){
                if(!row||!validKey(row.uid))return reply(400,{error:"uid"});
                for(const key of ["group","campus"])if(Object.hasOwn(row,key)){
                    if(typeof row[key]!=="string"||row[key].length>32)return reply(400,{error:"label"});
                    patch[row.uid+"/"+key]=row[key].trim()||null;
                }
            }
            if(!Object.keys(patch).length)return reply(400,{error:"no_changes"});
            await root.child("groups").update(patch);
            return reply(200,{ok:true});
        }
        if(action==="publish"||action==="count") {
            if(!targets(scope))return reply(400,{error:"scope"});
            const [students,tags]=await Promise.all([read(db.ref("students")),read(root.child("groups"))]);
            const members=Object.keys(students||{}).filter(key=>validKey(key)&&students[key]&&!students[key].disabled&&matches(scope,audience(students[key],tags?.[key])));
            if(action==="count")return reply(200,{total:members.length});
            if(!members.length||members.length!==req.body.total)return reply(409,{error:"audience_changed"});
            if(!message(body,700)||!message(title,64)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=now||end<=start||end>now+366*86400000)return reply(400,{error:"notice"});
            const key=root.child("notices").push().key;
            const note={title:title.trim(),body:body.trim(),start,end,enabled:true};
            const changes={["notices/"+key]:{...note,scope,createdAt:now,members:Object.fromEntries(members.map(k=>[k,true]))}};
            for(const k of members)changes["inbox/"+k+"/"+key]=note;
            await root.update(changes);
            return reply(200,{id:key,total:members.length});
        }
        if(action==="stop"&&validKey(id)){
            const note=await read(root.child("notices/"+id));
            if(!note)return reply(404,{error:"not_found"});
            const patch={["notices/"+id+"/enabled"]:false};
            for(const member of Object.keys(note.members||{}))patch["inbox/"+member+"/"+id]=null;
            await root.update(patch);
            return reply(200,{ok:true});
        }
        return reply(400,{error:"action"});
    }catch(e){
        const status=[401,403,429].includes(e.statusCode)?e.statusCode:500;
        return reply(status,{error:"unavailable"});
    }
};
