"use strict";
// 옛 대화 → 새 대화방 변환(순수 계산) 단위 테스트: node backend/lib/chatMigration.test.js
const C = require("./chatMigration");
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else { failed++; console.log("  ✗ FAIL: " + m); } };
const enc = (s) => "ENC(" + s + ")";
const dec = (c) => (String(c).startsWith("ENC(") ? String(c).slice(4, -1) : "");

console.log("[push id]");
const a = C.pushIdAt(1700000000000, "q:x"), b = C.pushIdAt(1700000000000, "q:x"), c = C.pushIdAt(1700000001000, "q:x");
ok(a.length === 20 && a === b, "같은 시각·시드는 같은 id(여러 번 실행해도 안전), 길이 20");
ok(a < c, "더 늦은 시각의 id가 key 순서로도 뒤에 온다");
ok(/^[-0-9A-Za-z_]{20}$/.test(a), "허용된 글자만 사용(규칙의 id 패턴과 맞음)");
ok(C.pushIdAt(1700000000000, "q:1") !== C.pushIdAt(1700000000000, "q:2"), "같은 시각이라도 시드가 다르면 다른 id");

console.log("[대화 합치기]");
const questions = [
    { key: "a", message: enc("문제 모르겠어요"), timestamp: 1000, read: true },
    { key: "b", message: enc("3번이요"), timestamp: 3000, read: false },
];
const notes = [
    { key: "n1", message: enc("[답장완료] 어느 단원이니?"), timestamp: 2000, read: true, teacher: "김동진" },
    { key: "n2", message: enc("[답장완료] 사진 보내줘"), timestamp: 4000, read: false, teacher: "김동진" },
];
const r = C.buildChat({ uid: "u", studentCipherName: "CIPHERNAME", teacher: "김동진", questions, notes, decrypt: dec, encrypt: enc, now: 99 });
const ids = Object.keys(r.msgs).sort();
ok(r.count === 4 && ids.length === 4, "글 4개");
ok(ids.map((i) => r.msgs[i].at).join() === "1000,2000,3000,4000", "key 순서가 곧 시간순(학생·선생님 글이 섞여도)");
ok(ids.map((i) => r.msgs[i].from).join() === "student,teacher,student,teacher", "학생/선생님 구분: " + ids.map((i) => r.msgs[i].from));
ok(r.msgs[ids[1]].text === enc("어느 단원이니?") && !JSON.stringify(r.msgs).includes("[답장완료]"), "선생님 글에서 내부 표시 '[답장완료] ' 제거 후 다시 암호화");
ok(r.msgs[ids[1]].teacher === "김동진" && r.msgs[ids[0]].teacher === undefined, "선생님 이름은 선생님 글에만");
ok(r.msgs[ids[0]].text === enc("문제 모르겠어요"), "학생 글 암호문은 그대로 옮김(다시 암호화하지 않음)");
ok(r.meta.lastAt === 4000 && r.meta.lastFrom === "teacher" && r.meta.lastText === enc("사진 보내줘"), "마지막 말 미리보기: " + r.meta.lastText);
ok(r.meta.unreadForTeacher === 1 && r.meta.unreadForStudent === 1, "안 읽은 수: 선생님 1(3번이요) · 학생 1(사진 보내줘)");
ok(r.meta.teacherReadAt === 1000 && r.meta.studentReadAt === 2000, "읽은 시각: 선생님은 1000까지, 학생은 2000까지");
ok(r.meta.teacher === "김동진" && r.meta.studentName === "CIPHERNAME" && r.meta.migratedAt === 99, "담당·이름·이전 시각");

console.log("[예외]");
const e = C.buildChat({ uid: "u", studentCipherName: "N", teacher: "이주희", questions: [], notes: [], decrypt: dec, encrypt: enc, now: 5 });
ok(e.count === 0 && Object.keys(e.msgs).length === 0 && e.meta.teacher === "이주희" && e.meta.lastAt === undefined && e.meta.migratedAt === 5, "옛 글이 없는 학생도 빈 대화방(담당·이름)만 만들고 표시");
const bad = C.buildChat({ uid: "u", questions: [{ key: "x", message: "", timestamp: 1 }, { key: "y", message: "c", timestamp: "late" }, null, { key: "z", message: enc("ok"), timestamp: 10 }], notes: [{ key: "n", message: "garbage", timestamp: 20, teacher: "t" }], decrypt: dec, encrypt: enc, now: 1 });
ok(bad.count === 1, "빈 글·시각이 이상한 글·복호화 안 되는 답장은 건너뜀: " + bad.count);
ok(bad.meta.teacher === undefined && bad.meta.studentName === undefined, "담당·이름 정보가 없으면 그 필드는 비워 둠");
const long = C.buildChat({ uid: "u", questions: [{ key: "l", message: enc("가\n나  다".repeat(30)), timestamp: 5 }], notes: [], decrypt: dec, encrypt: enc, now: 1 });
ok(dec(long.meta.lastText).length <= 40 && !/\n/.test(dec(long.meta.lastText)), "미리보기는 40자 이내, 줄바꿈 제거");
ok(C.stripReplyPrefix("[답장완료] 안녕") === "안녕" && C.stripReplyPrefix("그냥") === "그냥" && C.stripReplyPrefix(null) === null, "접두어 제거");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
