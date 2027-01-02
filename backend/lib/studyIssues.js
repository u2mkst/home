const {admin} = require("./firebaseAdmin");
const {createHash}=require("node:crypto");
const kst=at=>new Date(at+9*3600000).toISOString().slice(0,10);
const days=()=>Array.from({length:7},(_,i)=>kst(Date.now()-86400000*i));
async function recordIssue(kind,uid){
    const now=Date.now(), db=admin.database().ref("academyOps");
    if(uid){
        const key=createHash("sha256").update(String(Math.floor((now+32400000)/86400000)%7)+":"+uid+":"+kind).digest("hex");
        const slot=db.child("recent/"+key);
        const result=await slot.transaction(previous=>previous && now-previous<180000?undefined:now);
        if(!result.committed)return;
    }
    await db.child("issues/"+kst(now)+"/"+kind).update({
        count:admin.database.ServerValue.increment(1), at:admin.database.ServerValue.TIMESTAMP
    });
}
module.exports={recordIssue,days};
