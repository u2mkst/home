// Firebase 규칙(database.rules.json) 검증: 실제 Realtime Database 에뮬레이터에서 학생·관리자 시나리오를 돌린다.
// 실행: cd backend/rules-test && npm install && npm test   (Java 11+ 필요)
const fs = require('fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const path = require('path');
// 규칙 파일은 저장소에서 삭제됐다(소유자가 공개 저장소에서 내림). RULES_FILE로 지정하거나, 이 폴더의 git 무시 사본(database.rules.json)을 둔다.
const RULES = [process.env.RULES_FILE, path.join(__dirname, '..', '..', 'database.rules.json'), path.join(__dirname, 'database.rules.json')].find((f) => f && fs.existsSync(f));
if (!RULES) { console.error('규칙 파일을 찾을 수 없습니다. Firebase 콘솔에서 복사해 backend/rules-test/database.rules.json 으로 저장하거나 RULES_FILE=경로 로 지정하세요.'); process.exit(2); }
const ADMIN = '9temrm7WfSXRKo5v5jJiz65t8yF2', MASTER = 'OUcTOJNMDVXaMwouAqUluSvd2nH2';
const TS = { '.sv': 'timestamp' };
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ✓ ' + name); } catch (e) { fail++; console.log('  ✗ FAIL: ' + name + '  → ' + String(e.message).split('\n')[0].slice(0, 110)); } }
const db = (env, uid) => env.authenticatedContext(uid).database();

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-kst', database: { host: '127.0.0.1', port: 9199, rules: fs.readFileSync(RULES, 'utf8') } });
  const reset = async (seed) => { await env.clearDatabase(); if (seed) await env.withSecurityRulesDisabled(async c => { await c.database().ref().update(seed); }); };
  const msg = (uid, extra) => Object.assign({ studentName: '김학생', u2mId: 'u2m1', studentUid: uid, teacher: '김동진', message: 'cipher', timestamp: TS, read: false }, extra || {});
  const sendMsg = (d, uid, extra, throttle = true) => { const key = d.ref('messages').push().key; const u = { [`messages/${key}`]: msg(uid, extra) }; if (throttle) u[`writeThrottle/${uid}/messages`] = TS; return d.ref().update(u); };
  const sendSug = (d, uid, extra, throttle = true) => { const key = d.ref('suggestions').push().key; const u = { [`suggestions/${key}`]: Object.assign({ studentName: '김학생', studentUid: uid, schoolName: '학교', category: '학원에 문의하기', content: 'cipher', author: '', authorProfile: '', timestamp: TS }, extra || {}) }; if (throttle) u[`writeThrottle/${uid}/suggestions`] = TS; return d.ref().update(u); };
  const old = (kind, uid, ms) => ({ [`writeThrottle/${uid}/${kind}`]: Date.now() - ms });

  console.log('[1] 학생 메시지(messages) — 연속 전송 제한');
  await reset();
  const s1 = db(env, 'stu1');
  await t('처음 보내기는 성공', () => assertSucceeds(sendMsg(s1, 'stu1')));
  await t('바로 또 보내기(3초 안)는 막힘', () => assertFails(sendMsg(s1, 'stu1')));
  await t('여러 번 연속으로 보내도 막힘', async () => { for (let i = 0; i < 5; i++) await assertFails(sendMsg(s1, 'stu1')); });
  await t('다른 학생은 영향 없이 보낼 수 있음', () => assertSucceeds(sendMsg(db(env, 'stu2'), 'stu2')));
  await reset(old('messages', 'stu1', 5000));
  await t('3초가 지나면 다시 보낼 수 있음', () => assertSucceeds(sendMsg(db(env, 'stu1'), 'stu1')));
  await reset();
  await t('제한 기록을 같이 안 남기고 보내면 막힘(우회 시도)', () => assertFails(sendMsg(db(env, 'stu1'), 'stu1', null, false)));
  await t('timestamp를 서버 시각이 아닌 값으로 속이면 막힘', () => assertFails(sendMsg(db(env, 'stu1'), 'stu1', { timestamp: 123 })));
  await t('다른 학생 UID로 보내면 막힘', () => assertFails(sendMsg(db(env, 'stu1'), 'stu2')));
  await t('가짜 선생님 답글(replies)을 끼워 넣으면 막힘', () => assertFails(sendMsg(db(env, 'stu1'), 'stu1', { replies: { r1: { text: 'x', teacher: '김동진' } } })));
  await t('정의되지 않은 필드를 잔뜩 붙이면 막힘', () => assertFails(sendMsg(db(env, 'stu1'), 'stu1', { junk: 'x'.repeat(1000) })));
  await t('메시지가 비어 있으면 막힘', () => assertFails(sendMsg(db(env, 'stu1'), 'stu1', { message: '' })));
  await t('메시지가 5000자 이상이면 막힘', () => assertFails(sendMsg(db(env, 'stu1'), 'stu1', { message: 'a'.repeat(5000) })));
  await t('제한 기록을 미래/과거 시각으로 조작하면 막힘', async () => {
    await assertFails(db(env, 'stu1').ref('writeThrottle/stu1/messages').set(Date.now() + 999999));
    await assertFails(db(env, 'stu1').ref('writeThrottle/stu1/messages').set(1));
  });
  await t('다른 학생의 제한 기록은 못 건드림', () => assertFails(db(env, 'stu1').ref('writeThrottle/stu2/messages').set(TS)));
  await t('제한 기록은 읽을 수 없음', () => assertFails(db(env, 'stu1').ref('writeThrottle/stu1/messages').get()));
  await reset();
  await sendMsg(db(env, 'stu1'), 'stu1');
  let mid;
  await env.withSecurityRulesDisabled(async c => { mid = Object.keys((await c.database().ref('messages').get()).val())[0]; });
  await t('학생은 이미 보낸 메시지를 고칠 수 없음', () => assertFails(db(env, 'stu1').ref(`messages/${mid}/message`).set('바꿈')));
  await t('선생님(관리자)은 답글을 달 수 있음(제한 기록 없이)', () => assertSucceeds(db(env, ADMIN).ref(`messages/${mid}/replies`).push({ text: 'ok', teacher: '김동진', timestamp: TS })));
  await t('선생님은 메시지에 읽음 표시 등 다른 필드도 수정 가능', () => assertSucceeds(db(env, ADMIN).ref(`messages/${mid}`).update({ read: true, repliedAt: TS })));
  await t('학생은 자기 메시지 목록을 읽을 수 있음', () => assertSucceeds(db(env, 'stu1').ref('messages').orderByChild('studentUid').equalTo('stu1').get()));

  console.log('[2] 문의(suggestions) — 연속 전송 제한');
  await reset();
  await t('처음 문의는 성공', () => assertSucceeds(sendSug(db(env, 'stu1'), 'stu1')));
  await t('바로 또 문의하면 막힘(30초)', () => assertFails(sendSug(db(env, 'stu1'), 'stu1')));
  await reset(old('suggestions', 'stu1', 31000));
  await t('30초가 지나면 가능', () => assertSucceeds(sendSug(db(env, 'stu1'), 'stu1')));
  await reset();
  await t('제한 기록 없이 보내면 막힘', () => assertFails(sendSug(db(env, 'stu1'), 'stu1', null, false)));
  await t('다른 UID로 보내면 막힘', () => assertFails(sendSug(db(env, 'stu1'), 'stu2')));
  await t('정의되지 않은 필드를 붙이면 막힘', () => assertFails(sendSug(db(env, 'stu1'), 'stu1', { junk: 'x' })));
  await t('내용이 5000자 이상이면 막힘', () => assertFails(sendSug(db(env, 'stu1'), 'stu1', { content: 'a'.repeat(5000) })));
  await t('학생은 문의 목록을 읽을 수 없음', () => assertFails(db(env, 'stu1').ref('suggestions').get()));
  await t('마스터는 읽을 수 있음', () => assertSucceeds(db(env, MASTER).ref('suggestions').get()));

  console.log('[3] 기기 상태(device_status) — 쓰기 주기 제한');
  await reset();
  const dev = (d, uid, v) => d.ref(`device_status/${uid}`).set(v || { battery: 80, lastUpdated: TS });
  await t('처음 보고는 성공', () => assertSucceeds(dev(db(env, 'stu1'), 'stu1')));
  await t('바로 또 쓰면 막힘(20초)', () => assertFails(dev(db(env, 'stu1'), 'stu1')));
  await reset({ 'device_status/stu1': { battery: 50, lastUpdated: Date.now() - 61000 } });
  await t('60초 주기 보고는 성공(정상 사용)', () => assertSucceeds(dev(db(env, 'stu1'), 'stu1')));
  await reset();
  await t('다른 학생 기기 상태는 못 씀', () => assertFails(dev(db(env, 'stu1'), 'stu2')));
  await t('배터리 값이 범위(0~100)를 벗어나면 막힘', () => assertFails(dev(db(env, 'stu1'), 'stu1', { battery: 500, lastUpdated: TS })));
  await t('정의되지 않은 필드를 붙이면 막힘', () => assertFails(dev(db(env, 'stu1'), 'stu1', { battery: 80, lastUpdated: TS, junk: 'x'.repeat(500) })));
  await t('lastUpdated를 서버 시각이 아닌 값으로 속이면 막힘', () => assertFails(dev(db(env, 'stu1'), 'stu1', { battery: 80, lastUpdated: 1 })));
  await t('선생님(관리자)은 읽을 수 있음', () => assertSucceeds(db(env, ADMIN).ref('device_status/stu1').get()));

  console.log('[4] 학생 알림(student_messages) — 학생은 "읽음" 표시만');
  await reset({ 'student_messages/stu1/m1': { text: '안내', read: false, timestamp: 1 } });
  await t('학생이 자기 알림을 읽음으로 표시(정상 사용)', () => assertSucceeds(db(env, 'stu1').ref('student_messages/stu1/m1').update({ read: true })));
  await t('학생이 자기 알림 내용을 바꾸면 막힘', () => assertFails(db(env, 'stu1').ref('student_messages/stu1/m1/text').set('조작')));
  await t('학생이 가짜 알림을 새로 만들면 막힘', () => assertFails(db(env, 'stu1').ref('student_messages/stu1').push({ text: '가짜', read: false })));
  await t('없는 알림에 읽음 표시로 빈 항목을 만들면 막힘', () => assertFails(db(env, 'stu1').ref('student_messages/stu1/ghost').update({ read: true })));
  await t('다른 학생 알림은 못 건드림', () => assertFails(db(env, 'stu2').ref('student_messages/stu1/m1').update({ read: true })));
  await t('선생님(관리자)은 알림을 보낼 수 있음', () => assertSucceeds(db(env, ADMIN).ref('student_messages/stu1').push({ text: '답변', read: false, timestamp: TS })));
  await t('학생은 자기 알림을 읽을 수 있음', () => assertSucceeds(db(env, 'stu1').ref('student_messages/stu1').orderByChild('read').equalTo(false).get()));

  console.log('[5] 오늘의 문제(mathQuizProgress) — 모양 제한');
  await reset();
  const q = (d, uid, v) => d.ref(`mathQuizProgress/${uid}/20261126`).update(v);
  await t('정상 저장(correctIndexes + updatedAt)은 성공', () => assertSucceeds(q(db(env, 'stu1'), 'stu1', { 'correctIndexes/3': true, updatedAt: TS })));
  await t('인덱스가 숫자가 아니면 막힘', () => assertFails(q(db(env, 'stu1'), 'stu1', { 'correctIndexes/abc': true })));
  await t('값이 true가 아니면 막힘', () => assertFails(q(db(env, 'stu1'), 'stu1', { 'correctIndexes/2': 'x'.repeat(500) })));
  await t('정의되지 않은 필드를 붙이면 막힘', () => assertFails(q(db(env, 'stu1'), 'stu1', { junk: 'x'.repeat(500) })));
  await t('다른 학생 것은 못 씀', () => assertFails(q(db(env, 'stu2'), 'stu1', { 'correctIndexes/1': true })));

  console.log('[6] 기존 동작이 그대로인지');
  await reset({ 'students/stu1': { name: 'c', teacher: '김동진' } });
  await t('학생이 자기 student 정보 수정(기존 동작 유지)', () => assertSucceeds(db(env, 'stu1').ref('students/stu1').update({ darkMode: true })));
  await t('학생이 업적(quiz_N)을 기록', () => assertSucceeds(db(env, 'stu1').ref('studentAchievements/stu1/quiz_5').set(true)));
  await t('학생이 다른 업적은 못 기록', () => assertFails(db(env, 'stu1').ref('studentAchievements/stu1/attendance_gold').set(true)));
  await t('로그인 안 한 사용자는 아무것도 못 씀', async () => { const a = env.unauthenticatedContext().database(); await assertFails(a.ref('messages').push(msg('stu1'))); });
  await t('공지/자막은 관리자만 씀', async () => { await assertFails(db(env, 'stu1').ref('notice').set('x')); await assertSucceeds(db(env, ADMIN).ref('notice').set('x')); });

  console.log('[7] 새 대화(chatMeta · chatMsgs · chatImages) — 학생별 대화방');
  const INC = { '.sv': { increment: 1 } };
  const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(1000);
  const seedStu = { 'students/stu1/teacher': '김동진', 'students/stu2/teacher': '이주희' };
  // 학생이 한 번에 보내는 쓰기(메시지 + 대화방 요약 + 쓰기 제한 기록)
  const chatSend = (d, uid, o = {}) => {
    const id = o.id || d.ref(`chatMsgs/${uid}`).push().key;
    const u = {
      [`chatMsgs/${uid}/${id}`]: Object.fromEntries(Object.entries(Object.assign({ from: 'student', text: 'cipher', at: TS }, o.msg || {})).filter(([, v]) => v !== undefined)),
      [`chatMeta/${uid}/teacher`]: o.teacher || '김동진', [`chatMeta/${uid}/studentName`]: 'cipher-name',
      [`chatMeta/${uid}/lastAt`]: TS, [`chatMeta/${uid}/lastFrom`]: 'student', [`chatMeta/${uid}/lastText`]: 'cipher-preview',
      [`chatMeta/${uid}/unreadForTeacher`]: o.unread === undefined ? INC : o.unread,
    };
    if (o.throttle !== false) u[`writeThrottle/${uid}/messages`] = TS;
    if (o.img) u[`chatImages/${uid}/${id}`] = o.img;
    return d.ref().update(u);
  };
  await reset(seedStu);
  await t('학생이 대화방에 첫 메시지를 보냄(메시지+요약+제한 기록)', () => assertSucceeds(chatSend(db(env, 'stu1'), 'stu1')));
  await t('3초 안에 또 보내면 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1')));
  await t('여러 번 연타해도 막힘', async () => { for (let i = 0; i < 5; i++) await assertFails(chatSend(db(env, 'stu1'), 'stu1')); });
  await reset({ ...seedStu, ...old('messages', 'stu1', 5000) });
  await t('3초가 지나면 다시 보낼 수 있음', () => assertSucceeds(chatSend(db(env, 'stu1'), 'stu1')));
  await reset(seedStu);
  await t('쓰기 제한 기록 없이 보내면 막힘(우회)', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { throttle: false })));
  await t('선생님인 척(from=teacher) 보내면 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { msg: { from: 'teacher', teacher: '김동진' } })));
  await t('시각(at)을 위조하면 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { msg: { at: 123 } })));
  await t('다른 학생의 대화방에는 못 보냄', () => assertFails(chatSend(db(env, 'stu1'), 'stu2')));
  await t('담당 선생님을 프로필과 다르게 적으면 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { teacher: '이주희' })));
  await t('안 읽은 수를 한꺼번에 올리면 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { unread: 5 })));
  await t('정의되지 않은 필드를 붙이면 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { msg: { junk: 'x'.repeat(500) } })));
  await t('내용이 비어 있으면(글도 사진도 없음) 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { msg: { text: undefined } })));
  await t('5000자 이상이면 막힘', () => assertFails(chatSend(db(env, 'stu1'), 'stu1', { msg: { text: 'a'.repeat(5000) } })));

  console.log('    사진');
  await reset(seedStu);
  const sendImg = (img, uid = 'stu1', d = db(env, 'stu1')) => chatSend(d, uid, { id: 'imgA', msg: { text: undefined, img: true }, img });
  await t('사진(압축 JPEG)을 메시지와 함께 보냄', () => assertSucceeds(sendImg(IMG)));
  await reset(seedStu);
  await t('사진만 따로 올리면 막힘(메시지 없이 저장 공간만 쓰는 것 방지)', () => assertFails(db(env, 'stu1').ref('chatImages/stu1/orphan').set(IMG)));
  await t('JPEG가 아닌 데이터는 막힘', () => assertFails(sendImg('data:text/html;base64,PHNjcmlwdD4=')));
  await t('너무 큰 사진(30만 자 이상)은 막힘', () => assertFails(sendImg('data:image/jpeg;base64,' + 'A'.repeat(300000))));
  await t('다른 학생 칸에 사진을 올리면 막힘', () => assertFails(db(env, 'stu1').ref('chatImages/stu2/x').set(IMG)));

  console.log('    읽음 표시 · 읽기 권한');
  await reset({ ...seedStu, 'chatMeta/stu1': { teacher: '김동진', lastAt: 1000, lastFrom: 'teacher', unreadForStudent: 3, unreadForTeacher: 2, teacherReadAt: 500 }, 'chatMsgs/stu1/m1': { from: 'student', text: 'c', at: 900 } });
  await t('학생이 읽음 처리(읽은 시각 + 안 읽은 수 0)', () => assertSucceeds(db(env, 'stu1').ref().update({ 'chatMeta/stu1/studentReadAt': TS, 'chatMeta/stu1/unreadForStudent': 0 })));
  await t('학생이 안 읽은 수를 0이 아닌 값으로 쓰면 막힘', () => assertFails(db(env, 'stu1').ref('chatMeta/stu1/unreadForStudent').set(7)));
  await t('학생이 "선생님이 읽은 시각"을 쓰면 막힘', () => assertFails(db(env, 'stu1').ref('chatMeta/stu1/teacherReadAt').set(TS)));
  await t('학생이 "선생님이 안 읽은 수"를 0으로 지우면 막힘(올리기만 가능)', () => assertFails(db(env, 'stu1').ref('chatMeta/stu1/unreadForTeacher').set(0)));
  await t('학생이 읽은 시각을 과거 값으로 쓰면 막힘', () => assertFails(db(env, 'stu1').ref('chatMeta/stu1/studentReadAt').set(5)));
  await t('학생이 자기 메시지를 고치거나 지울 수 없음', async () => { await assertFails(db(env, 'stu1').ref('chatMsgs/stu1/m1/text').set('조작')); await assertFails(db(env, 'stu1').ref('chatMsgs/stu1/m1').remove()); });
  await t('학생이 자기 대화방을 읽을 수 있음', async () => { await assertSucceeds(db(env, 'stu1').ref('chatMsgs/stu1').limitToLast(50).get()); await assertSucceeds(db(env, 'stu1').ref('chatMeta/stu1').get()); });
  await t('다른 학생의 대화·요약은 못 읽음', async () => { await assertFails(db(env, 'stu2').ref('chatMsgs/stu1').get()); await assertFails(db(env, 'stu2').ref('chatMeta/stu1').get()); await assertFails(db(env, 'stu2').ref('chatImages/stu1').get()); });
  await t('학생은 대화방 전체 목록을 못 읽음', () => assertFails(db(env, 'stu1').ref('chatMeta').get()));
  await t('선생님(관리자)은 대화 목록·담당별 조회를 읽을 수 있음', async () => { await assertSucceeds(db(env, ADMIN).ref('chatMeta').orderByChild('teacher').equalTo('김동진').get()); await assertSucceeds(db(env, ADMIN).ref('chatMsgs/stu1').get()); });

  console.log('    선생님 답장');
  await t('선생님이 답장(메시지 + 요약 + 선생님 읽은 시각)', () => assertSucceeds(db(env, ADMIN).ref().update({
    'chatMsgs/stu1/r1': { from: 'teacher', teacher: '김동진', text: 'cipher', at: TS },
    'chatMeta/stu1/lastAt': TS, 'chatMeta/stu1/lastFrom': 'teacher', 'chatMeta/stu1/lastText': 'p', 'chatMeta/stu1/unreadForStudent': INC, 'chatMeta/stu1/teacherReadAt': TS, 'chatMeta/stu1/unreadForTeacher': 0 })));
  await t('선생님이 사진 답장도 보낼 수 있음', () => assertSucceeds(db(env, ADMIN).ref().update({ 'chatMsgs/stu1/r2': { from: 'teacher', teacher: '김동진', img: true, at: TS }, 'chatImages/stu1/r2': IMG })));
  await t('선생님도 시각(at)은 서버 시각이어야 함', () => assertFails(db(env, ADMIN).ref('chatMsgs/stu1/r3').set({ from: 'teacher', teacher: '김동진', text: 'x', at: 1 })));
  await t('선생님이 자주 쓰는 답변을 저장·읽음', async () => { await assertSucceeds(db(env, ADMIN).ref('chatTemplates/김동진/t1').set('숙제 확인했어요!')); await assertSucceeds(db(env, ADMIN).ref('chatTemplates/김동진').get()); });
  await t('학생은 자주 쓰는 답변을 읽거나 쓸 수 없음', async () => { await assertFails(db(env, 'stu1').ref('chatTemplates/김동진').get()); await assertFails(db(env, 'stu1').ref('chatTemplates/김동진/t2').set('x')); });
  await t('로그인 안 한 사용자는 대화에 접근 불가', async () => { const a = env.unauthenticatedContext().database(); await assertFails(a.ref('chatMsgs/stu1').get()); await assertFails(chatSend(a, 'stu1')); });

  console.log('    새 대화 사용 스위치');
  await t('마스터만 스위치를 켤 수 있음', async () => { await assertSucceeds(db(env, MASTER).ref('siteSettings/chatV2/enabled').set(true)); await assertFails(db(env, ADMIN).ref('siteSettings/chatV2/enabled').set(true)); await assertFails(db(env, 'stu1').ref('siteSettings/chatV2/enabled').set(true)); });
  await t('로그인한 사용자는 스위치를 읽을 수 있음', () => assertSucceeds(db(env, 'stu1').ref('siteSettings/chatV2/enabled').get()));
  await t('스위치에는 true/false만 저장 가능', () => assertFails(db(env, MASTER).ref('siteSettings/chatV2/enabled').set('yes')));

  console.log('[학원 소식] academyNews — 로그인 화면에 보이는 축하 소식');
  await reset();
  const news = (extra) => Object.assign({ text: '김동진 선생님 결혼 축하드립니다!', icon: '🎉', startAt: Date.now(), endAt: Date.now() + 86400000, createdAt: Date.now() }, extra || {});
  await t('로그인 전(익명)에도 소식을 읽을 수 있음', () => assertSucceeds(env.unauthenticatedContext().database().ref('academyNews').get()));
  await t('마스터는 소식을 올릴 수 있음', () => assertSucceeds(db(env, MASTER).ref('academyNews').push(news())));
  await t('선생님(관리자 계정)은 소식을 올릴 수 없음', () => assertFails(db(env, ADMIN).ref('academyNews').push(news())));
  await t('학생은 소식을 올릴 수 없음', () => assertFails(db(env, 'stu1').ref('academyNews').push(news())));
  await t('로그인 안 한 사람은 소식을 올릴 수 없음', () => assertFails(env.unauthenticatedContext().database().ref('academyNews').push(news())));
  await t('학생은 소식을 지울 수 없음', async () => { let id; await env.withSecurityRulesDisabled(async c => { id = Object.keys((await c.database().ref('academyNews').get()).val())[0]; }); await assertFails(db(env, 'stu1').ref('academyNews/' + id).remove()); await assertFails(db(env, ADMIN).ref('academyNews/' + id).remove()); await assertSucceeds(db(env, MASTER).ref('academyNews/' + id).remove()); });
  await t('글이 비어 있으면 막힘', () => assertFails(db(env, MASTER).ref('academyNews').push(news({ text: '' }))));
  await t('글이 120자를 넘으면 막힘', () => assertFails(db(env, MASTER).ref('academyNews').push(news({ text: 'a'.repeat(121) }))));
  await t('끝나는 날이 시작보다 빠르면 막힘', () => assertFails(db(env, MASTER).ref('academyNews').push(news({ startAt: 2000, endAt: 1000 }))));
  await t('정해지지 않은 필드를 붙이면 막힘', () => assertFails(db(env, MASTER).ref('academyNews').push(news({ junk: 'x' }))));
  await t('시작·끝 날짜가 없으면 막힘', () => assertFails(db(env, MASTER).ref('academyNews').push({ text: '축하해요' })));

  console.log('[학생 프로필] students/{uid} — 학생이 쓸 수 있는 칸·크기 제한');
  const profile = { name: 'ENC_NAME', phone: 'ENC_PHONE', teacher: '김동진', schoolName: '가상중', grade: '중2', u2mId: 'ufes1', createdAt: 1700000000000, authMode: 'server' };
  await reset({ 'students/stu1': profile, 'students/stu2': profile });
  const me = db(env, 'stu1');
  await t('실제 화면이 쓰는 값은 그대로 저장됨(다크모드·학년·매쓰플랫·진급·학교·반)', async () => {
    await assertSucceeds(me.ref('students/stu1').update({ darkMode: true }));
    await assertSucceeds(me.ref('students/stu1').update({ mathGradeCode: 'M2' }));
    await assertSucceeds(me.ref('students/stu1').update({ mathflatId: 'ENC1', mathflatPw: 'ENC2', studentPhone: 'ENC1' }));
    await assertSucceeds(me.ref('students/stu1').update({ studentPhone: 'ENC3', mathflatId: '01012345678', mathflatIdConfirmed: '01012345678', mathflatIdSnoozed: null }));
    await assertSucceeds(me.ref('students/stu1').update({ name: 'ENC_NEW', schoolName: '새중', schoolCode: 'B123', schoolOfficeCode: 'J10', schoolLevel: '중학교', schoolClassNum: 3, class: '3반', className: '3반', grade: '중3', teacher: '이주희', phone: 'ENC_P2' }));
    await assertSucceeds(me.ref('students/stu1').update({ gradePromotionYear: 2026, u2mId: 'ufes9' }));
    await assertSucceeds(me.ref('students/stu1/mathflatIdSnoozed').set('1234'));
  });
  await t('프로필에 없는 칸을 새로 만들 수 없음(isAdmin·role 등)', async () => {
    await assertFails(me.ref('students/stu1').update({ isAdmin: true }));
    await assertFails(me.ref('students/stu1').update({ role: 'admin' }));
    await assertFails(me.ref('students/stu1/points').set(99999));
    await assertFails(me.ref('students/stu1').update({ darkMode: true, hacked: 'x' }));
  });
  await t('칸 하나에 거대한 값을 넣을 수 없음(500자 초과)', async () => {
    await assertFails(me.ref('students/stu1').update({ name: 'a'.repeat(501) }));
    await assertFails(me.ref('students/stu1/mathflatPw').set('b'.repeat(100000)));
    await assertSucceeds(me.ref('students/stu1/name').set('c'.repeat(500)));
  });
  await t('칸에 객체·배열을 통째로 넣을 수 없음', async () => {
    await assertFails(me.ref('students/stu1').update({ name: { a: 1 } }));
    await assertFails(me.ref('students/stu1').update({ teacher: ['김동진'] }));
  });
  await t('다크모드는 true/false만', () => assertFails(me.ref('students/stu1').update({ darkMode: 'yes' })));
  await t('남의 프로필은 읽지도 쓰지도 못함', async () => {
    await assertFails(me.ref('students/stu2/teacher').set('내가바꿈'));
    await assertFails(me.ref('students/stu2').get());
    await assertFails(db(env, 'stu2').ref('students').get());
  });
  await t('프로필 전체를 지우거나, 없는 프로필을 만들 수 없음', async () => {
    await assertFails(me.ref('students/stu1').remove());
    await assertFails(db(env, 'stuNew').ref('students/stuNew').set({ name: 'x' }));
  });
  await t('선생님(관리자)·마스터는 목록에 없는 칸도 쓸 수 있음(서버·관리 기능용)', async () => {
    await assertSucceeds(db(env, ADMIN).ref('students/stu1/legacyAuth').set(true));
    await assertSucceeds(db(env, MASTER).ref('students/stu1').update({ note: '메모', teacher: '김광수' }));
  });
  await t('학생은 칸을 바꿔도 서버가 넣은 칸(createdAt 등)은 건드리지 못함', async () => {
    await assertFails(me.ref('students/stu1/createdAt').set(1));
    await assertFails(me.ref('students/stu1/authMode').set('legacy'));
  });

  await env.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
