"use strict";
/* 옛 대화(messages · student_messages)를 새 대화방 구조(chatMeta · chatMsgs)로 옮긴다.
   - 학생이 보낸 글(messages) → from:'student', 선생님 답장(student_messages) → from:'teacher'(내부 표시용 "[답장완료] " 제거 후 다시 암호화)
   - 모든 글을 시간순 하나의 대화로 합치고, 대화방 요약(마지막 말·안 읽은 수·읽은 시각)을 계산한다.
   - 옛 데이터는 지우지 않는다(백업으로 남음). 같은 계정을 여러 번 실행해도 결과가 같다(글 id가 옛 id에서 정해짐).
   - messages/{id}/replies 는 student_messages 와 같은 답장을 한 번 더 적어 둔 사본이라 옮기지 않는다(옮기면 답장이 두 번 보인다). */
const crypto = require("crypto");

const PUSH_CHARS = "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
const REPLY_PREFIX = "[답장완료] ";
const PREVIEW_CHARS = 40;

// Firebase push id 와 같은 규칙(앞 8자 = 시각, 뒤 12자 = 무작위)으로, 주어진 시각과 시드에서 id를 만든다.
// 이렇게 해야 새로 쓰는 글(push id)과 옛 글이 key 순서로도 시간순이 맞는다. 같은 시드는 같은 id.
function pushIdAt(ts, seed) {
    let id = "";
    let t = Math.max(0, Math.floor(Number(ts) || 0));
    for (let i = 0; i < 8; i++) { id = PUSH_CHARS.charAt(t % 64) + id; t = Math.floor(t / 64); }
    const digest = crypto.createHash("sha256").update(String(seed)).digest();
    for (let i = 0; i < 12; i++) id += PUSH_CHARS.charAt(digest[i] % 64);
    return id;
}

function stripReplyPrefix(text) {
    return typeof text === "string" && text.startsWith(REPLY_PREFIX) ? text.slice(REPLY_PREFIX.length) : text;
}

function isTime(v) { return typeof v === "number" && Number.isFinite(v) && v > 0; }

/* 한 학생의 옛 글들을 새 구조의 쓰기 묶음으로 바꾼다(순수 계산 — DB·암호화는 주입).
   입력: { uid, studentCipherName, teacher, questions:[{key,message,timestamp,read,teacher?}], notes:[{key,message,timestamp,read,teacher}] }
   decrypt(cipher) → 평문 문자열(못 풀면 ""), encrypt(plain) → 암호문, now → 이전 시각 */
function buildChat({ uid, studentCipherName, teacher, questions, notes, decrypt, encrypt, now }) {
    const items = [];
    for (const q of questions || []) {
        if (!q || !isTime(q.timestamp) || typeof q.message !== "string" || !q.message) continue;
        items.push({ from: "student", at: q.timestamp, cipher: q.message, read: q.read === true, seed: `q:${q.key}` });
    }
    for (const n of notes || []) {
        if (!n || !isTime(n.timestamp) || typeof n.message !== "string" || !n.message) continue;
        const plain = stripReplyPrefix(decrypt(n.message));
        if (!plain) continue;
        items.push({ from: "teacher", at: n.timestamp, cipher: encrypt(plain), plain, teacher: n.teacher, read: n.read === true, seed: `n:${n.key}` });
    }
    items.sort((a, b) => a.at - b.at || (a.from < b.from ? -1 : 1));

    const meta = { migratedAt: now };
    if (teacher) meta.teacher = teacher;
    if (studentCipherName) meta.studentName = studentCipherName;
    const msgs = {};
    if (items.length) {
        for (const it of items) {
            const m = { from: it.from, text: it.cipher, at: it.at };
            if (it.from === "teacher" && typeof it.teacher === "string" && it.teacher) m.teacher = it.teacher.slice(0, 39);
            msgs[pushIdAt(it.at, it.seed)] = m;
        }
        const last = items[items.length - 1];
        const lastPlain = last.from === "teacher" ? last.plain : decrypt(last.cipher);
        meta.lastAt = last.at;
        meta.lastFrom = last.from;
        if (lastPlain) meta.lastText = encrypt(lastPlain.replace(/\s+/g, " ").slice(0, PREVIEW_CHARS));
        // 선생님이 안 읽은 학생 글 / 학생이 안 읽은 선생님 답장, 그리고 "여기까지 읽음" 시각
        const studentMsgs = items.filter((i) => i.from === "student"), teacherMsgs = items.filter((i) => i.from === "teacher");
        meta.unreadForTeacher = studentMsgs.filter((i) => !i.read).length;
        meta.unreadForStudent = teacherMsgs.filter((i) => !i.read).length;
        const readStudent = studentMsgs.filter((i) => i.read).map((i) => i.at);
        const readTeacher = teacherMsgs.filter((i) => i.read).map((i) => i.at);
        if (readStudent.length) meta.teacherReadAt = Math.max(...readStudent);
        if (readTeacher.length) meta.studentReadAt = Math.max(...readTeacher);
    }
    return { meta, msgs, count: items.length };
}

module.exports = { pushIdAt, stripReplyPrefix, buildChat, PUSH_CHARS, REPLY_PREFIX };
