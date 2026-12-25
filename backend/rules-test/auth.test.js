// 로그인 보안 통합 테스트: 실제 핸들러(student-login / admin / adminLogin)를 Auth+Database 에뮬레이터 위에서 호출한다.
const h = require('./harness');
const { admin, call, DAY, H } = h;
const login = require(h.BACKEND + '/handlers/student-login');
const adminApi = require(h.BACKEND + '/api/admin');
const { hashPin, verifyPin } = require(h.BACKEND + '/lib/pin');
const { encryptOne, decryptOne, getDecryptKeys } = require(h.BACKEND + '/lib/aes');
const { TERMS_VERSION, PRIVACY_VERSION } = require(h.BACKEND + '/lib/consent');
const { ADMIN_UIDS, MASTER_UIDS } = require(h.BACKEND + '/lib/adminUids');
const MASTER_UID = [...MASTER_UIDS][0];
const ADMIN_UID = [...ADMIN_UIDS].find(uid => !MASTER_UIDS.has(uid));
const { randomBytes } = require('node:crypto');
const testPassword = () => 'T!' + randomBytes(16).toString('hex');
const adminTestPassword = testPassword();
const masterTestPassword = testPassword();
const rotatedAdminTestPassword = testPassword();
const unrelatedTestPassword = testPassword();
const studentTestPassword = testPassword();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const db = () => admin.database();
let ipc = 0; const newIp = () => `10.1.${(ipc >> 8) & 255}.${++ipc & 255}`;

async function mkStudent(id, pin, mode) { // mode: 'migrated' | 'legacy'
  const u = await admin.auth().createUser({ email: `${id}@kst.com`, password: mode === 'migrated' ? studentTestPassword : '00' + pin });
  if (mode === 'migrated') await db().ref(`loginSecrets/${u.uid}`).set({ ...hashPin(pin), randomized: true });
  await db().ref(`students/${u.uid}`).set({ u2mId: id, phone: encryptOne(process.env.AES_KEY, pin), name: 'x' });
  return u;
}

(async () => {
  console.log('[1] 잠금 단계 · 기억 기간');
  const q = require(h.BACKEND + '/lib/quota');
  ok(q.computeLockoutMs(2) === 0 && q.computeLockoutMs(3) === 30000 && q.computeLockoutMs(5) === 120000 && q.computeLockoutMs(8) === 600000 && q.computeLockoutMs(12) === 3600000 && q.computeLockoutMs(30) === 86400000, '학생 잠금 단계 3/5/8/12/30회');
  ok(q.computeAdminLockoutMs(2) === 0 && q.computeAdminLockoutMs(3) === 60000 && q.computeAdminLockoutMs(8) === 3600000 && q.computeAdminLockoutMs(99) === 3600000, '관리자 잠금 단계(최대 1시간)');
  ok(q.FAIL_MEMORY_MS === 30 * DAY, '실패 기억 30일');

  console.log('[2] 학생: 한 계정 분산 공격 30일 시뮬레이션');
  await mkStudent('ufes0001', '9999', 'migrated');
  let guess = 0, day0 = h.now(), dayCount = 0; const perDay = []; const end = h.now() + 30 * DAY; let cracked = false;
  while (h.now() < end) {
    const r = await call(login, { id: 'ufes0001', pin: String(guess).padStart(4, '0'), recaptchaToken: 't' }, newIp());
    if (r.code === 200) { cracked = true; break; }
    if (r.code === 401) { guess++; dayCount++; }
    else if (r.code === 429 && r.body.lockedUntil) h.setNow(Math.max(h.now() + 1000, r.body.lockedUntil + 1));
    else { console.log('   unexpected', r.code, r.body); break; }
    if (h.now() - day0 >= DAY) { perDay.push(dayCount); dayCount = 0; day0 = h.now(); }
  }
  ok(!cracked && guess <= 80, `30일 동안 평가된 대입 ${guess}회(이전 650회) — 하루별 ${perDay.slice(0, 8).join(',')}…`);

  console.log('[3] 학생: 정상 사용은 그대로');
  await mkStudent('ufes0002', '4821', 'migrated');
  let r = await call(login, { id: 'ufes0002', pin: '4821', recaptchaToken: 't' }, newIp());
  ok(r.code === 200 && typeof r.body.token === 'string', '맞는 PIN으로 로그인');
  for (let i = 0; i < 2; i++) await call(login, { id: 'ufes0002', pin: '0000', recaptchaToken: 't' }, newIp());
  r = await call(login, { id: 'ufes0002', pin: '4821', recaptchaToken: 't' }, newIp());
  ok(r.code === 200, '두 번 틀린 뒤 맞으면 바로 로그인(잠금 없음)');
  const ls = (await db().ref('loginLockouts/ufes0002').once('value')).val();
  ok(!ls, '로그인 성공하면 실패 기록 삭제');
  for (let i = 0; i < 3; i++) await call(login, { id: 'ufes0002', pin: '0000', recaptchaToken: 't' }, newIp());
  r = await call(login, { id: 'ufes0002', pin: '4821', recaptchaToken: 't' }, newIp());
  ok(r.code === 429 && r.body.error === 'locked', '3번 연속 틀리면 30초 잠금(맞는 PIN도 잠시 거절)');
  h.advance(31000);
  r = await call(login, { id: 'ufes0002', pin: '4821', recaptchaToken: 't' }, newIp());
  ok(r.code === 200, '30초 뒤에는 다시 로그인');

  console.log('[4] 학생: 한 IP로 여러 계정 스프레이');
  for (let i = 0; i < 80; i++) await mkStudent('ufes1' + String(i).padStart(3, '0'), '9999', 'migrated');
  h.advance(2 * H);
  let evaluated = 0, blocked = 0, firstBlockAt = -1;
  for (let i = 0; i < 80; i++) {
    const rr = await call(login, { id: 'ufes1' + String(i).padStart(3, '0'), pin: '1234', recaptchaToken: 't' }, '9.9.9.9');
    if (rr.code === 401) evaluated++; else if (rr.code === 429) { blocked++; if (firstBlockAt < 0) firstBlockAt = i; }
  }
  ok(evaluated === 40 && blocked === 40, `한 IP의 실패 로그인은 시간당 40번까지만 평가(이전 300): 평가 ${evaluated} / 차단 ${blocked}`);
  r = await call(login, { id: 'ufes0002', pin: '4821', recaptchaToken: 't' }, '9.9.9.9');
  ok(r.code === 429 && r.body.error === 'ip_limited', '이미 실패를 많이 한 IP는 맞는 PIN이어도 잠시 차단');
  r = await call(login, { id: 'ufes0002', pin: '4821', recaptchaToken: 't' }, '5.5.5.5');
  ok(r.code === 200, '다른 IP의 정상 로그인에는 영향 없음');
  h.advance(61 * 60 * 1000);
  r = await call(login, { id: 'ufes0002', pin: '4821', recaptchaToken: 't' }, '9.9.9.9');
  ok(r.code === 200, '1시간이 지나면 같은 IP도 다시 사용 가능');

  console.log('[5] 학생: 정상 사용자가 많은 학원 와이파이(같은 IP)는 걸리지 않는다');
  for (let i = 0; i < 30; i++) await mkStudent('ufes3' + String(i).padStart(3, '0'), '1357', 'migrated');
  let okCount = 0; for (let i = 0; i < 30; i++) { const rr = await call(login, { id: 'ufes3' + String(i).padStart(3, '0'), pin: '1357', recaptchaToken: 't' }, '7.7.7.7'); if (rr.code === 200) okCount++; }
  ok(okCount === 30, `같은 IP에서 학생 30명이 정상 로그인: ${okCount}/30 (성공은 "실패 상한"에 세지 않음)`);

  console.log('[6] 관리자·마스터 로그인: 서버 경유');
  await admin.auth().createUser({ uid: ADMIN_UID, email: 'admin-emulator@example.invalid', password: adminTestPassword });
  await admin.auth().createUser({ uid: MASTER_UID, email: 'master-emulator@example.invalid', password: masterTestPassword });
  const A = (body, ip) => call(login, Object.assign({ admin: true }, body), ip || newIp());
  r = await A({ email: 'admin-emulator@example.invalid', password: 'wrong' });
  ok(r.code === 401 && r.body.error === 'invalid', '틀린 비밀번호는 401');
  r = await A({ email: 'admin-emulator@example.invalid', password: adminTestPassword });
  ok(r.code === 200 && typeof r.body.token === 'string', '맞는 비밀번호는 커스텀 토큰 발급(첫 로그인 = 자동 이전)');
  const sec = (await db().ref(`loginSecrets/${ADMIN_UID}`).once('value')).val();
  ok(sec && sec.randomized === true && sec.salt && sec.hash && !JSON.stringify(sec).includes(adminTestPassword), '비밀번호는 해시로만 저장되고 이전 완료 표시');
  const direct = async (email, password) => (await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: false }) })).ok;
  ok(!(await direct('admin-emulator@example.invalid', adminTestPassword)), 'Firebase 주소를 직접 두드려도 이제 진짜 비밀번호로는 로그인 안 됨(무작위로 교체됨)');
  r = await A({ email: 'admin-emulator@example.invalid', password: adminTestPassword });
  ok(r.code === 200, '이전 뒤에도 서버를 통한 로그인은 정상');
  const tok = await admin.auth().verifyIdToken ? null : null; // (토큰 형식만 확인: 아래에서 사용자 uid 검증)
  const decoded = JSON.parse(Buffer.from(r.body.token.split('.')[1], 'base64').toString());
  ok(decoded.uid === ADMIN_UID, '발급된 토큰의 uid는 관리자 계정');
  r = await A({ email: 'master-emulator@example.invalid', password: masterTestPassword });
  ok(r.code === 200 && JSON.parse(Buffer.from(r.body.token.split('.')[1], 'base64').toString()).uid === MASTER_UID, '마스터도 로그인(긴 비밀번호 가능: 23자)');
  r = await A({ email: 'ufes0002@kst.com', password: '4821' });
  ok(r.code === 401, '학생 계정은 관리자 로그인 경로로 들어올 수 없음');
  r = await A({ email: 'nobody@kst.com', password: 'x' });
  ok(r.code === 401, '없는 계정도 같은 401');
  r = await A({ email: 'not-an-email', password: 'x' });
  ok(r.code === 400, '형식이 틀리면 400');
  r = await A({ email: 'admin-emulator@example.invalid', password: 'x'.repeat(200) });
  ok(r.code === 400, '너무 긴 비밀번호는 400');

  console.log('[7] 관리자 무차별 대입');
  h.advance(DAY);
  let evalA = 0, evalDay1 = 0; const t0 = h.now(); let crackedAdmin = false;
  for (let i = 0; i < 400 && h.now() - t0 < 7 * DAY; i++) {
    const rr = await A({ email: 'admin-emulator@example.invalid', password: 'guess' + i }, newIp());
    if (rr.code === 200) { crackedAdmin = true; break; }
    if (rr.code === 401) { evalA++; if (h.now() - t0 < DAY) evalDay1++; }
    else if (rr.code === 429 && rr.body.lockedUntil) h.setNow(Math.max(h.now() + 1000, rr.body.lockedUntil + 1));
  }
  ok(!crackedAdmin && evalA <= 200, `IP를 계속 바꿔가며 7일 동안 대입해도 평가되는 횟수는 ${evalA}회(하루 약 ${evalDay1}회) — 긴 비밀번호면 사실상 불가능`);
  // 한 IP에서 서로 다른(없는) 계정으로 돌리는 스프레이: 실패 10번이면 차단
  h.advance(2 * H);
  let ipBlocked = 0; for (let i = 0; i < 14; i++) { const rr = await A({ email: `nobody${i}@kst.com`, password: 'bad' }, '8.8.8.8'); if (rr.code === 429 && rr.body.error === 'ip_limited') ipBlocked++; }
  ok(ipBlocked === 4, `한 IP의 관리자 로그인 실패가 시간당 10번을 넘으면 IP 차단(차단 ${ipBlocked}/14)`);
  r = await A({ email: 'master-emulator@example.invalid', password: masterTestPassword }, '8.8.8.8');
  ok(r.code === 429, '그 IP에서는 맞는 비밀번호도 잠시 거절');
  r = await A({ email: 'master-emulator@example.invalid', password: masterTestPassword }, '6.6.6.6');
  ok(r.code === 200, '다른 IP의 정상 로그인에는 영향 없음');

  console.log('[8] 옛 학생 계정(비밀번호 = "00"+PIN): 직접 대입 → 보호 이전');
  const PINS = ['4821', '0007', '5555'];
  for (let i = 0; i < PINS.length; i++) await mkStudent('ufes20' + i, PINS[i], 'legacy');
  await mkStudent('ufes209', '1234', 'legacy');
  await db().ref('students').child((await admin.auth().getUserByEmail('ufes209@kst.com')).uid).update({ phone: encryptOne(process.env.AES_KEY, '9999') }); // 저장된 PIN과 실제 비밀번호가 다른 계정
  ok(await direct('ufes200@kst.com', '004821'), '[이전 전] Firebase 주소를 직접 두드리면 "00"+PIN으로 로그인됨 → 대입 가능');
  h.setNow(h.realNow()); // 에뮬레이터가 발급하는 토큰은 실제 시각 기준이라 시뮬레이션 시계를 되돌린다
  const studentTok = await customToIdToken((await admin.auth().getUserByEmail('ufes0002@kst.com')).uid);
  const st0 = await call(adminApi, { action: 'legacy-auth-status' }, newIp(), { authorization: 'Bearer ' + studentTok });
  ok(st0.code === 403, '마스터가 아니면(학생 토큰) 이전 기능을 쓸 수 없음');
  const asMaster = async (body) => { const idt = await customToIdToken(MASTER_UID); return call(adminApi, body, newIp(), { authorization: 'Bearer ' + idt }); };
  async function customToIdToken(uid) { const ct = await admin.auth().createCustomToken(uid); const rr = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ct, returnSecureToken: true }) }); return (await rr.json()).idToken; }
  let s1 = await asMaster({ action: 'legacy-auth-status' });
  ok(s1.code === 200 && s1.body.pending >= 4, `마스터: 이전 안 된 계정 수 확인(${JSON.stringify(s1.body)})`);
  let m = await asMaster({ action: 'legacy-auth-migrate' });
  ok(m.code === 200, '마스터: 이전 실행');
  const mm = m.body; ok(mm.migrated >= 3 && mm.mismatch.includes('ufes209'), `이전 ${mm.migrated}명, PIN 불일치 계정은 건드리지 않고 알려 줌: ${JSON.stringify({ migrated: mm.migrated, mismatch: mm.mismatch })}`);
  ok(!(await direct('ufes200@kst.com', '004821')), '[이전 후] 같은 직접 대입이 더 이상 통하지 않음');
  r = await call(login, { id: 'ufes200', pin: '4821', recaptchaToken: 't' }, newIp());
  ok(r.code === 200, '이전된 학생은 서버를 통해 정상 로그인');
  const rejSecret = (await db().ref('loginSecrets/' + (await admin.auth().getUserByEmail('ufes209@kst.com')).uid).once('value')).val();
  ok(!rejSecret, '불일치 계정은 아무것도 바꾸지 않음');
  const m2 = await asMaster({ action: 'legacy-auth-migrate', skip: mm.tried });
  ok(m2.code === 200 && m2.body.tried.every(x => !mm.tried.includes(x)), '이미 시도한 계정은 건너뛰고 다음 계정으로 진행(무한 반복 방지)');

  console.log('[9] 관리자 비밀번호 변경(마스터)');
  let acc = await asMaster({ action: 'admin-accounts' });
  ok(acc.code === 200 && acc.body.accounts.length === 2 && acc.body.accounts.every(x => x.serverPassword && x.randomized), '관리자 계정 목록(서버 비밀번호 설정 여부 표시): ' + JSON.stringify(acc.body.accounts.map(x => x.email)));
  ok(!JSON.stringify(acc.body).includes('hash') && !JSON.stringify(acc.body).includes('salt'), '해시·salt는 응답에 없음');
  for (const bad of ['short1', 'onlyletterslongenough', '1234567890123', 'x'.repeat(200)]) {
    const rr = await asMaster({ action: 'admin-password-set', uid: ADMIN_UID, password: bad });
    ok(rr.code === 400 && rr.body.error === 'weak_password', `약한 비밀번호 거부: ${bad.slice(0, 14)}…(${bad.length}자)`);
  }
  let rr = await asMaster({ action: 'admin-password-set', uid: 'ufes-student-uid', password: unrelatedTestPassword });
  ok(rr.code === 400 && rr.body.error === 'bad_uid', '관리자 계정이 아닌 uid는 거부');
  // 잠금이 걸린 상태에서 비밀번호를 바꾸면 잠금도 풀린다
  h.setNow(h.realNow());
  for (let i = 0; i < 3; i++) await A({ email: 'admin-emulator@example.invalid', password: 'wrong' + i }, newIp());
  ok((await A({ email: 'admin-emulator@example.invalid', password: adminTestPassword })).code === 429, '3번 틀리면 관리자도 잠시 잠김');
  rr = await asMaster({ action: 'admin-password-set', uid: ADMIN_UID, password: rotatedAdminTestPassword });
  ok(rr.code === 200, '마스터가 선생님 공용 계정 비밀번호를 긴 값으로 변경');
  ok((await A({ email: 'admin-emulator@example.invalid', password: rotatedAdminTestPassword })).code === 200, '새 비밀번호로 로그인(잠금도 풀림)');
  h.advance(2 * H);
  ok((await A({ email: 'admin-emulator@example.invalid', password: adminTestPassword })).code === 401, '예전 비밀번호는 더 이상 안 됨');
  ok(!(await direct('admin-emulator@example.invalid', rotatedAdminTestPassword)), 'Firebase 주소를 직접 두드려도 새 비밀번호로 로그인 안 됨');

  console.log('[10] 관리자 잠금 해제(마스터 화면)');
  h.setNow(h.realNow());
  for (let i = 0; i < 3; i++) await A({ email: 'master-emulator@example.invalid', password: 'wrong' + i }, newIp());
  ok((await A({ email: 'master-emulator@example.invalid', password: masterTestPassword })).code === 429, '마스터 계정이 잠김');
  const locks = await asMaster({ action: 'locks' });
  const lk = locks.body.locks.find(l => l.id === 'admin:master-emulator@example.invalid');
  ok(lk && lk.locked, '잠금 목록에 관리자 계정이 보임: ' + (lk && lk.id));
  rr = await asMaster({ action: 'unlock', id: 'admin:master-emulator@example.invalid' });
  ok(rr.code === 200, '잠금 해제 요청 성공');
  ok((await A({ email: 'master-emulator@example.invalid', password: masterTestPassword })).code === 200, '해제 뒤 바로 로그인');
  rr = await asMaster({ action: 'unlock', id: 'admin:../../students' });
  ok(rr.code === 400, '이상한 id는 거부');

  console.log('[11] 선생님 바꾸기(마스터): 학생·메시지 담당 이전');
  h.setNow(h.realNow());
  await db().ref().update({
    'students/s1/teacher': '정찬호', 'students/s2/teacher': '정찬호', 'students/s3/teacher': '김동진',
    'public_students/s1/teacher': '정찬호', 'public_students/s2/teacher': '정찬호', 'public_students/s3/teacher': '김동진',
    'messages/m1': { teacher: '정찬호', studentUid: 's1', message: 'a' }, 'messages/m2': { teacher: '정찬호', studentUid: 's2', message: 'b' }, 'messages/m3': { teacher: '김동진', studentUid: 's3', message: 'c' },
  });
  const tl = await asMaster({ action: 'teachers-list' });
  ok(tl.code === 200 && tl.body.teachers.includes('김광수') && tl.body.teachers.includes('정지원') && !tl.body.teachers.includes('정찬호'), '선생님 목록: 김광수·정지원 있음, 정찬호 없음');
  let tr = await asMaster({ action: 'teacher-rename', from: '정찬호', to: '김광수', dryRun: true });
  ok(tr.code === 200 && tr.body.dryRun && tr.body.students === 2 && tr.body.publicStudents === 2 && tr.body.messages === 2, '미리보기: 학생 2 · 공개정보 2 · 메시지 2');
  ok((await db().ref('students/s1/teacher').once('value')).val() === '정찬호', '미리보기는 아무것도 바꾸지 않음');
  tr = await asMaster({ action: 'teacher-rename', from: '정찬호', to: '김광수' });
  ok(tr.code === 200 && !tr.body.dryRun && tr.body.students === 2, '옮기기 실행');
  const after = (await db().ref().once('value')).val();
  ok(after.students.s1.teacher === '김광수' && after.students.s2.teacher === '김광수' && after.students.s3.teacher === '김동진', '학생: 정찬호 → 김광수, 다른 선생님 학생은 그대로');
  ok(after.public_students.s1.teacher === '김광수' && after.public_students.s3.teacher === '김동진', '랭킹용 공개 정보도 함께 이전');
  ok(after.messages.m1.teacher === '김광수' && after.messages.m2.teacher === '김광수' && after.messages.m3.teacher === '김동진' && after.messages.m1.message === 'a', '메시지 이전(내용은 그대로)');
  tr = await asMaster({ action: 'teacher-rename', from: '정찬호', to: '김광수', dryRun: true });
  ok(tr.body.students === 0 && tr.body.messages === 0, '다시 보면 옮길 게 없음(중복 실행해도 안전)');
  ok((await asMaster({ action: 'teacher-rename', from: '정찬호', to: '없는선생님' })).body.error === 'bad_to', '목록에 없는 새 선생님은 거부');
  ok((await asMaster({ action: 'teacher-rename', from: '', to: '김광수' })).body.error === 'bad_from', '이전 이름이 비면 거부');
  ok((await asMaster({ action: 'teacher-rename', from: '김광수', to: '김광수' })).body.error === 'same_name', '같은 이름이면 거부');
  const nonMaster = await call(adminApi, { action: 'teacher-rename', from: '김동진', to: '김광수' }, newIp(), { authorization: 'Bearer ' + (await customToIdToken((await admin.auth().getUserByEmail('ufes0002@kst.com')).uid)) });
  ok(nonMaster.code === 403, '마스터가 아니면 사용할 수 없음');

  console.log('[12] 옛 대화 → 새 대화방 이전(마스터)');
  h.setNow(h.realNow());
  const K = process.env.AES_KEY, plainOf = (c) => decryptOne(getDecryptKeys(), c);
  await db().ref().update({
    'students/c1': { name: encryptOne(K, '김학생'), teacher: '김동진', u2mId: 'ufesc1' },
    'students/c2': { name: encryptOne(K, '이학생'), teacher: '이주희', u2mId: 'ufesc2' },
    'messages/m1': { studentUid: 'c1', teacher: '김동진', message: encryptOne(K, '문제 모르겠어요'), timestamp: 1700000001000, read: true },
    'messages/m2': { studentUid: 'c1', teacher: '김동진', message: encryptOne(K, '3번이요'), timestamp: 1700000003000, read: false, replies: { r1: { teacher: '김동진', message: encryptOne(K, '3번이면 이렇게'), timestamp: 1700000004000 } } },
    'student_messages/c1/n1': { teacher: '김동진', message: encryptOne(K, '[답장완료] 어느 단원이니?'), timestamp: 1700000002000, read: true },
    'student_messages/c1/n2': { teacher: '김동진', message: encryptOne(K, '[답장완료] 3번이면 이렇게'), timestamp: 1700000004000, read: false },
  });
  const cs0 = await asMaster({ action: 'chat-migrate-status' });
  ok(cs0.code === 200 && cs0.body.pending >= 2 && cs0.body.migrated === 0, '이전 현황: 아직 이전 안 된 학생 ' + cs0.body.pending + '명');
  const nonMasterChat = await call(adminApi, { action: 'chat-migrate' }, newIp(), { authorization: 'Bearer ' + (await customToIdToken((await admin.auth().getUserByEmail('ufes0002@kst.com')).uid)) });
  ok(nonMasterChat.code === 403, '마스터가 아니면 이전 불가');
  let skipC = [], totalMsgs = 0, rounds = 0, lastRes = null;
  do { lastRes = (await asMaster({ action: 'chat-migrate', skip: skipC })).body; skipC = skipC.concat(lastRes.tried); totalMsgs += lastRes.messages; rounds++; } while (!lastRes.done && rounds < 30);
  ok(lastRes.done && lastRes.errors.length === 0, `여러 번 나눠 끝까지 실행(${rounds}회), 오류 없음`);
  ok(totalMsgs === 4, '옮긴 글 4개(학생 글 2 + 선생님 답장 2, replies 사본은 제외): ' + totalMsgs);
  const c1msgs = (await db().ref('chatMsgs/c1').once('value')).val();
  const ids1 = Object.keys(c1msgs).sort();
  ok(ids1.length === 4 && ids1.map(i => c1msgs[i].from).join() === 'student,teacher,student,teacher', '대화가 시간순으로 합쳐짐: ' + ids1.map(i => c1msgs[i].from));
  ok(plainOf(c1msgs[ids1[1]].text) === '어느 단원이니?' && plainOf(c1msgs[ids1[3]].text) === '3번이면 이렇게' && c1msgs[ids1[1]].teacher === '김동진', '선생님 글: 내부 표시 제거 + 이름 유지');
  ok(plainOf(c1msgs[ids1[0]].text) === '문제 모르겠어요', '학생 글 내용 그대로');
  const m1 = (await db().ref('chatMeta/c1').once('value')).val();
  ok(m1.teacher === '김동진' && m1.lastFrom === 'teacher' && m1.lastAt === 1700000004000 && plainOf(m1.lastText) === '3번이면 이렇게', '대화방 요약: 담당·마지막 말');
  ok(m1.unreadForTeacher === 1 && m1.unreadForStudent === 1 && m1.teacherReadAt === 1700000001000 && m1.studentReadAt === 1700000002000, '안 읽은 수·읽은 시각이 옛 읽음 표시와 일치');
  ok(plainOf(m1.studentName) === '김학생' && typeof m1.migratedAt === 'number', '학생 이름(암호문)·이전 표시');
  const c2meta = (await db().ref('chatMeta/c2').once('value')).val();
  ok(c2meta && c2meta.teacher === '이주희' && !c2meta.lastAt && c2meta.migratedAt, '옛 대화가 없는 학생도 빈 대화방(담당·이름)이 생김');
  const old = (await db().ref().once('value')).val();
  ok(old.messages.m1 && old.student_messages.c1.n1 && old.messages.m2.replies.r1, '옛 데이터는 지우지 않고 그대로 남음(백업)');
  const st1 = await asMaster({ action: 'chat-migrate-status' });
  ok(st1.body.pending === 0 && st1.body.migrated >= 2, '이전 현황: 모두 이전됨');
  const again = (await asMaster({ action: 'chat-migrate' })).body;
  ok(again.done && again.tried.length === 0 && again.messages === 0, '다시 실행하면 할 일이 없음(중복 이전 없음)');
  const ids1b = Object.keys((await db().ref('chatMsgs/c1').once('value')).val()).sort();
  ok(ids1b.join() === ids1.join(), '글 id가 그대로(중복 글 없음)');
  // 선생님 바꾸기가 새 대화방의 담당도 함께 옮기는지
  const tr2 = await asMaster({ action: 'teacher-rename', from: '이주희', to: '김광수' });
  ok(tr2.code === 200 && tr2.body.chatRooms >= 1 && (await db().ref('chatMeta/c2/teacher').once('value')).val() === '김광수', '선생님 바꾸기가 대화방 담당도 함께 이전(chatRooms ' + tr2.body.chatRooms + ')');

  // 오래된 사진 정리
  const nowMs = Date.now(), oldAt = nowMs - 40 * 86400000, newAt = nowMs - 2 * 86400000;
  await db().ref().update({
    'chatMsgs/c1/pOld': { from: 'student', text: encryptOne(K, '옛 사진'), img: true, at: oldAt },
    'chatMsgs/c1/pNew': { from: 'student', text: encryptOne(K, '새 사진'), img: true, at: newAt },
    'chatImages/c1/pOld': 'data:image/jpeg;base64,AAAA', 'chatImages/c1/pNew': 'data:image/jpeg;base64,BBBB',
  });
  const nonMasterPurge = await call(adminApi, { action: 'chat-purge-images' }, newIp(), { authorization: 'Bearer ' + (await customToIdToken((await admin.auth().getUserByEmail('ufes0002@kst.com')).uid)) });
  ok(nonMasterPurge.code === 403, '마스터가 아니면 사진 정리 불가');
  const dry = (await asMaster({ action: 'chat-purge-images', days: 30 })).body;
  ok(dry.dryRun === true && dry.photos === 1 && dry.removed === 0 && (await db().ref('chatImages/c1/pOld').once('value')).exists(), '미리보기: 30일 지난 사진 1장만 세고 지우지 않음');
  const real = (await asMaster({ action: 'chat-purge-images', days: 30, dryRun: false })).body;
  ok(real.removed === 1 && !(await db().ref('chatImages/c1/pOld').once('value')).exists() && (await db().ref('chatImages/c1/pNew').once('value')).exists(), '실제 정리: 오래된 사진만 지움, 최근 사진은 남음');
  ok((await db().ref('chatMsgs/c1/pOld/text').once('value')).exists(), '대화 글은 그대로 남음');
  const real2 = (await asMaster({ action: 'chat-purge-images', days: 30, dryRun: false })).body;
  ok(real2.removed === 0 && real2.photos === 0, '다시 실행하면 할 일이 없음');
  const clamp = (await asMaster({ action: 'chat-purge-images', days: 1 })).body;
  ok(clamp.days === 7, '너무 짧은 기간(1일)은 7일로 보정');

  console.log('[13] 새 대화방 글 복호화 권한(/api/decrypt)');
  const decryptApi = require(h.BACKEND + '/handlers/decrypt');
  h.setNow(h.realNow());
  const suA = await admin.auth().createUser({ email: 'ufesd1@kst.com', password: studentTestPassword }), suB = await admin.auth().createUser({ email: 'ufesd2@kst.com', password: studentTestPassword });
  const tokA = await customToIdToken(suA.uid), tokB = await customToIdToken(suB.uid);
  // 정책 동의가 없으면 모든 인증 API가 막히므로(consent_required), 이 구간에서 쓸 학생 계정은 동의를 미리 해 둔다.
  await db().ref().update({
    [`consents/${suA.uid}`]: { termsAgreed: true, privacyAgreed: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
    [`consents/${suB.uid}`]: { termsAgreed: true, privacyAgreed: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
  });
  await db().ref().update({
    [`chatMsgs/${suA.uid}/idStudent1`]: { from: 'student', text: encryptOne(K, '3번 모르겠어요'), at: 1 },
    [`chatMsgs/${suA.uid}/idTeacher1`]: { from: 'teacher', teacher: '김동진', text: encryptOne(K, '어디까지 풀었니?'), at: 2 },
    [`chatMeta/${suA.uid}/lastText`]: encryptOne(K, '어디까지 풀었니?'),
    [`chatMsgs/${suB.uid}/idB1`]: { from: 'student', text: encryptOne(K, 'B의 비밀 질문'), at: 3 },
  });
  const dec = (tok, items) => call(decryptApi, { items }, newIp(), { authorization: 'Bearer ' + tok });
  const cA1 = (await db().ref(`chatMsgs/${suA.uid}/idStudent1/text`).once('value')).val(), cAT = (await db().ref(`chatMsgs/${suA.uid}/idTeacher1/text`).once('value')).val(), cB1 = (await db().ref(`chatMsgs/${suB.uid}/idB1/text`).once('value')).val(), cMeta = (await db().ref(`chatMeta/${suA.uid}/lastText`).once('value')).val();
  let rr2 = await dec(tokA, [{ text: cA1, ownerUid: suA.uid, chatId: 'idStudent1' }, { text: cAT, ownerUid: suA.uid, chatId: 'idTeacher1' }, { text: cMeta, ownerUid: suA.uid, chatId: 'meta' }]);
  ok(rr2.code === 200 && rr2.body.results.join('|') === '3번 모르겠어요|어디까지 풀었니?|어디까지 풀었니?', '학생이 자기 대화방의 글(학생 글·선생님 글·마지막 말 미리보기)을 복호화: ' + rr2.body.results.join('|'));
  rr2 = await dec(tokA, [{ text: cB1, ownerUid: suA.uid, chatId: 'idB1' }]);
  ok(rr2.body.results[0] === '', '다른 학생의 글은 chatId를 속여도 복호화 안 됨');
  rr2 = await dec(tokA, [{ text: cB1, ownerUid: suB.uid, chatId: 'idB1' }]);
  ok(rr2.body.results[0] === '', 'ownerUid를 다른 학생으로 속여도 안 됨');
  rr2 = await dec(tokA, [{ text: cA1, ownerUid: suA.uid, chatId: 'idTeacher1' }]);
  ok(rr2.body.results[0] === '', '글 id와 암호문이 맞지 않으면 안 됨(다른 글의 id를 붙여도)');
  rr2 = await dec(tokA, [{ text: cA1, ownerUid: suA.uid, chatId: '../students' }]);
  ok(rr2.body.results[0] === '', '이상한 chatId(경로 조작)는 거부');
  rr2 = await dec(tokA, [{ text: cA1, ownerUid: suA.uid }]);
  ok(rr2.body.results[0] === '', 'chatId가 없으면(옛 방식) 새 대화방 글은 복호화 안 됨');
  const adminTok = await customToIdToken(ADMIN_UID);
  rr2 = await dec(adminTok, [{ text: cB1, ownerUid: null }, { text: cA1, ownerUid: null }]);
  ok(rr2.body.results.join('|') === 'B의 비밀 질문|3번 모르겠어요', '선생님(관리자)은 모든 학생 글을 복호화');

  console.log('[14] 정지·폐기된 계정의 이미 발급된 토큰은 민감한 API에서 즉시 거부');
  const accountApi = require(h.BACKEND + '/handlers/account');
  const suC = await admin.auth().createUser({ email: 'ufesr1@kst.com', password: studentTestPassword });
  const tokC = await customToIdToken(suC.uid);
  await db().ref(`consents/${suC.uid}`).set({ termsAgreed: true, privacyAgreed: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION });
  const setPinC = (t) => call(accountApi, { action: 'set-pin', pin: '4321' }, newIp(), { authorization: 'Bearer ' + t });
  ok((await setPinC(tokC)).code === 200, '정상 계정의 토큰은 PIN 변경이 됨');
  await new Promise((r) => setTimeout(r, 1500));   // 토큰 발급 시각(초 단위)보다 뒤에 폐기해야 구분된다
  await admin.auth().revokeRefreshTokens(suC.uid);
  const afterRevoke = await setPinC(tokC);
  ok(afterRevoke.code === 401, '로그인 정보를 폐기한 뒤에는 이미 받은 토큰이 거부됨(' + afterRevoke.code + ')');
  const tokC2 = await customToIdToken(suC.uid);
  ok((await setPinC(tokC2)).code === 200, '폐기 뒤에 새로 로그인한 토큰은 정상');
  await admin.auth().updateUser(suC.uid, { disabled: true });
  ok((await setPinC(tokC2)).code === 401, '정지(disabled)된 계정의 토큰도 거부됨');
  const mtok = await customToIdToken(MASTER_UID);
  ok((await call(adminApi, { action: 'chat-migrate-status' }, newIp(), { authorization: 'Bearer ' + mtok })).code === 200, '마스터 토큰은 관리자 API 사용 가능');
  await new Promise((r) => setTimeout(r, 1500));
  await admin.auth().revokeRefreshTokens(MASTER_UID);
  ok((await call(adminApi, { action: 'chat-migrate-status' }, newIp(), { authorization: 'Bearer ' + mtok })).code === 401, '마스터 로그인 정보를 폐기하면 이전 토큰으로 관리자 API 불가');
  ok((await call(adminApi, { action: 'chat-migrate-status' }, newIp(), { authorization: 'Bearer ' + (await customToIdToken(MASTER_UID)) })).code === 200, '새로 로그인한 마스터 토큰은 정상');

  console.log('[15] 랭킹 이름 복호화: 프로필을 다시 저장해 암호문이 달라져도 "학생"으로 떨어지지 않음');
  const suR = await admin.auth().createUser({ email: 'ufesn1@kst.com', password: studentTestPassword }), suV = await admin.auth().createUser({ email: 'ufesn2@kst.com', password: studentTestPassword });
  const tokV = await customToIdToken(suV.uid);                       // V = 랭킹을 보는 다른 학생
  await db().ref().update({
    [`consents/${suR.uid}`]: { termsAgreed: true, privacyAgreed: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
    [`consents/${suV.uid}`]: { termsAgreed: true, privacyAgreed: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
  });
  const nameC1 = encryptOne(K, '김철수'), nameC2 = encryptOne(K, '김철수');   // 같은 이름이어도 암호화할 때마다 암호문이 다르다
  ok(nameC1 !== nameC2, '(전제) 같은 이름도 암호화할 때마다 암호문이 달라짐');
  await db().ref().update({
    [`students/${suR.uid}`]: { name: nameC1, phone: encryptOne(K, '1234'), teacher: '김동진' },
    [`public_students/${suR.uid}`]: { name: nameC1, schoolName: '가상중', teacher: '김동진' },
  });
  let rk = await dec(tokV, [{ text: nameC1, ownerUid: suR.uid }]);
  ok(rk.body.results[0] === '김철수', '평소: 다른 학생의 랭킹 이름이 복호화됨');
  await db().ref(`students/${suR.uid}/name`).set(nameC2);           // R이 프로필을 저장 → students 쪽 이름만 새로 암호화됨(public_students는 그대로)
  rk = await dec(tokV, [{ text: nameC1, ownerUid: suR.uid }]);
  ok(rk.body.results[0] === '김철수', '프로필을 다시 저장해 students 암호문이 달라져도 랭킹 이름이 복호화됨(이전에는 빈 값 → "학생")');
  rk = await dec(tokV, [{ text: nameC2, ownerUid: suR.uid }]);
  ok(rk.body.results[0] === '김철수', '본인 프로필 쪽 최신 암호문도 여전히 복호화됨');
  const phoneC = (await db().ref(`students/${suR.uid}/phone`).get()).val();
  rk = await dec(tokV, [{ text: phoneC, ownerUid: suR.uid }]);
  ok(rk.body.results[0] === '', '이름이 아닌 칸(전화번호 PIN)은 다른 학생이 풀 수 없음');
  rk = await dec(tokV, [{ text: encryptOne(K, '임의의 글'), ownerUid: suR.uid }]);
  ok(rk.body.results[0] === '', '그 학생의 이름이 아닌 임의의 암호문은 풀 수 없음');
  await db().ref(`public_students/${suR.uid}`).remove();
  rk = await dec(tokV, [{ text: nameC1, ownerUid: suR.uid }]);
  ok(rk.body.results[0] === '', '공개 이름 기록이 없으면 낡은 암호문은 풀리지 않음(최신 students 쪽과만 일치할 때 허용)');

  console.log('[16] 정책 동의(이용약관·개인정보) — 동의 전에는 인증 API가 전부 막힘');
  const encryptApi = require(h.BACKEND + '/handlers/encrypt');
  const attendanceApi = require(h.BACKEND + '/handlers/attendance');
  const suD = await admin.auth().createUser({ email: 'ufesc9@kst.com', password: studentTestPassword });
  await db().ref(`students/${suD.uid}`).set({ u2mId: 'ufesc9', name: encryptOne(K, '동의전학생') });
  const tokD = await customToIdToken(suD.uid);
  const statusD = () => call(accountApi, { action: 'consent-status' }, newIp(), { authorization: 'Bearer ' + tokD });
  let st = await statusD();
  ok(st.code === 200 && st.body.required === true && st.body.termsVersion === TERMS_VERSION && st.body.privacyVersion === PRIVACY_VERSION, '동의 전: required=true, 현재 버전 번호를 알려줌: ' + JSON.stringify(st.body));
  const encD = await call(encryptApi, { texts: ['x'] }, newIp(), { authorization: 'Bearer ' + tokD });
  ok(encD.code === 403 && encD.body.error === 'consent_required', '동의 전에는 encrypt도 막힘: ' + encD.code);
  const attD = await call(attendanceApi, {}, newIp(), { authorization: 'Bearer ' + tokD });
  ok(attD.code === 403 && attD.body.error === 'consent_required', '동의 전에는 attendance도 막힘: ' + attD.code);
  const setPinD = await call(accountApi, { action: 'set-pin', pin: '1234' }, newIp(), { authorization: 'Bearer ' + tokD });
  ok(setPinD.code === 403 && setPinD.body.error === 'consent_required', '동의 전에는 PIN 변경도 막힘(탈퇴 제외): ' + setPinD.code);
  const halfD = await call(accountApi, { action: 'consent-accept', termsAgreed: true, privacyAgreed: false }, newIp(), { authorization: 'Bearer ' + tokD });
  ok(halfD.code === 400 && halfD.body.error === 'both_required', '둘 다 동의해야 함(하나만 보내면 거부): ' + halfD.code);
  const acceptD = await call(accountApi, { action: 'consent-accept', termsAgreed: true, privacyAgreed: true }, newIp(), { authorization: 'Bearer ' + tokD });
  ok(acceptD.code === 200, '둘 다 동의하면 저장됨: ' + acceptD.code);
  const storedD = (await db().ref(`consents/${suD.uid}`).get()).val();
  ok(storedD.termsAgreed === true && storedD.privacyAgreed === true && storedD.termsVersion === TERMS_VERSION && storedD.privacyVersion === PRIVACY_VERSION && typeof storedD.agreedAt === 'number', '저장된 동의 기록: ' + JSON.stringify(storedD));
  st = await statusD();
  ok(st.code === 200 && st.body.required === false, '동의 후에는 required=false');
  const encD2 = await call(encryptApi, { texts: ['x'] }, newIp(), { authorization: 'Bearer ' + tokD });
  ok(encD2.code === 200, '동의 후에는 encrypt가 다시 됨');
  await db().ref(`consents/${suD.uid}/termsVersion`).set('2000-01-01');
  const encD3 = await call(encryptApi, { texts: ['x'] }, newIp(), { authorization: 'Bearer ' + tokD });
  ok(encD3.code === 403 && encD3.body.error === 'consent_required', '약관 버전이 올라가면(옛 버전 동의) 다시 막힘: ' + encD3.code);
  await db().ref(`consents/${suD.uid}/termsVersion`).set(TERMS_VERSION);
  const delNoConsent = await call(accountApi, { action: 'delete', pin: '0000' }, newIp(), { authorization: 'Bearer ' + tokD });
  ok(delNoConsent.code !== 403 || delNoConsent.body.error !== 'consent_required', '탈퇴(delete)는 동의 여부와 무관하게 처리됨(여기선 PIN 불일치로 401): ' + delNoConsent.code);
  const statusAdmin = await call(accountApi, { action: 'consent-status' }, newIp(), { authorization: 'Bearer ' + (await customToIdToken(ADMIN_UID)) });
  ok(statusAdmin.code === 200 && statusAdmin.body.required === false && statusAdmin.body.admin === true, '관리자 계정은 동의 여부를 안 따짐: ' + JSON.stringify(statusAdmin.body));
  const mtok2 = await customToIdToken(MASTER_UID);
  ok((await call(adminApi, { action: 'chat-migrate-status' }, newIp(), { authorization: 'Bearer ' + mtok2 })).code === 200, '마스터도 동의 기록 없이 관리자 API 사용 가능(consents 없음)');

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
