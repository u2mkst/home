// 선생님 대화 화면 + 학생 화면 e2e: 실제 규칙이 적용된 에뮬레이터에서 두 화면을 동시에 띄워 진짜 대화를 시킨다.
const L = require('./e2e-lib');
const { db, TS } = L;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ADMIN = '9temrm7WfSXRKo5v5jJiz65t8yF2', T = '김동진';
const SHOT = process.env.SHOT_DIR || require('os').tmpdir();

(async () => {
  const server = await L.staticServer(8943);
  const browser = await L.playwright.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const INC = L.admin.database.ServerValue.increment;
  await db.ref().update({
    'students/stuA': { teacher: T, name: 'ENC:김학생' }, 'students/stuB': { teacher: T, name: 'ENC:이학생' }, 'students/stuC': { teacher: '이주희', name: 'ENC:박학생' }, 'students/stuD': { teacher: T, name: 'ENC:신규학생' },
    'chatMeta/stuA': { teacher: T, studentName: 'ENC:김학생', lastAt: 1700000005000, lastFrom: 'student', lastText: 'ENC:3번 모르겠어요', unreadForTeacher: 2, unreadForStudent: 0 },
    'chatMeta/stuB': { teacher: T, studentName: 'ENC:이학생', lastAt: 1700000003000, lastFrom: 'teacher', lastText: 'ENC:잘했어요', unreadForTeacher: 0, unreadForStudent: 0, teacherReadAt: 1700000003000 },
    'chatMeta/stuC': { teacher: '이주희', studentName: 'ENC:박학생', lastAt: 1700000009000, lastFrom: 'student', lastText: 'ENC:다른 선생님 학생', unreadForTeacher: 1 },
    'chatMsgs/stuA/-Mm0001': { from: 'student', text: 'ENC:문제 모르겠어요', at: 1700000001000 },
    'chatMsgs/stuA/-Mm0002': { from: 'teacher', teacher: T, text: 'ENC:어느 단원이니?', at: 1700000002000 },
    'chatMsgs/stuA/-Mm0003': { from: 'student', text: 'ENC:3번 모르겠어요', at: 1700000005000 },
  });
  const students = [
    { id: 'stuA', name: '김학생', nameCipher: 'ENC:김학생', u2mId: 'ufes1', grade: '중1' },
    { id: 'stuB', name: '이학생', nameCipher: 'ENC:이학생', u2mId: 'ufes2', grade: '중2' },
    { id: 'stuD', name: '신규학생', nameCipher: 'ENC:신규학생', u2mId: 'ufes4', grade: '중1' },
  ];
  const tpage = await L.openRolePage(browser, { host: 'http://localhost:8943/e2e-teacher-host.html', viewport: { width: 1280, height: 820 }, cfg: { role: 'teacher', teacher: T, token: await L.tokenFor(ADMIN), students } });
  await tpage.evaluate(() => { window.focus(); }); await sleep(900);
  const names = () => tpage.$$eval('.kt-room .kt-name', (e) => e.map((x) => x.textContent));

  console.log('[1] 대화 목록');
  ok((await names()).join() === '김학생,이학생,신규학생', '담당 학생만, 최근 대화 순(대화 없는 학생은 맨 아래): ' + (await names()).join());
  ok(!(await tpage.$$eval('.kt-name', (e) => e.map((x) => x.textContent))).includes('박학생'), '다른 선생님(이주희) 담당 학생은 목록에 없음');
  ok((await tpage.$eval('.kt-room[data-uid="stuA"] .kt-badge', (e) => e.textContent)) === '2' && await tpage.isVisible('.kt-room[data-uid="stuA"] .kt-wait'), '김학생: 안 읽은 2건 배지 + "답변 대기"');
  ok((await tpage.$eval('.kt-room[data-uid="stuA"] .kt-prev', (e) => e.textContent)) === '3번 모르겠어요', '마지막 말 미리보기(복호화됨)');
  ok((await tpage.$eval('.kt-room[data-uid="stuB"] .kt-prev', (e) => e.textContent)) === '나: 잘했어요' && !(await tpage.$('.kt-room[data-uid="stuB"] .kt-badge')), '이학생: 내가 마지막으로 보낸 말 "나: …", 배지 없음');
  ok((await tpage.$eval('.kt-room[data-uid="stuD"] .kt-prev', (e) => e.textContent)) === '대화를 시작해 보세요', '대화 없는 학생: "대화를 시작해 보세요"');
  ok((await tpage.textContent('#total')) === '2', '안 읽은 전체 수(2)를 알려 줌(탭 배지용)');
  await tpage.screenshot({ path: SHOT + '/chat_teacher_1_list.png' });
  await tpage.click('.kt-chip:has-text("안 읽음")'); await sleep(200);
  ok((await names()).join() === '김학생', '필터 "안 읽음": 김학생만');
  await tpage.click('.kt-chip:has-text("답변 대기")'); await sleep(200);
  ok((await names()).join() === '김학생', '필터 "답변 대기": 학생이 마지막으로 말한 방');
  await tpage.click('.kt-chip:has-text("전체")'); await tpage.fill('.kt-search input', '신규'); await sleep(200);
  ok((await names()).join() === '신규학생', '검색(이름 일부)');
  await tpage.fill('.kt-search input', 'ufes2'); await sleep(200);
  ok((await names()).join() === '이학생', '검색(아이디)');
  await tpage.fill('.kt-search input', ''); await sleep(200);

  console.log('[2] 대화 열기 · 읽음 처리');
  await tpage.click('.kt-room[data-uid="stuA"]'); await sleep(1200);
  ok((await tpage.$eval('.kc-head-name', (e) => e.textContent)) === '김학생' && (await tpage.$eval('.kc-head-sub', (e) => e.textContent)) === 'ufes1 · 중1', '머리글: 이름 + 아이디·학년');
  const rows = await tpage.$$eval('.kt-chatpane .kc-row', (rs) => rs.map((r) => (r.classList.contains('mine') ? 'ME' : 'ST') + ':' + (r.querySelector('.kc-text') || {}).textContent));
  ok(rows.join('|') === 'ST:문제 모르겠어요|ME:어느 단원이니?|ST:3번 모르겠어요', '대화가 시간순으로, 선생님(나)은 오른쪽: ' + rows.join('|'));
  const m = (await db.ref('chatMeta/stuA').once('value')).val();
  ok(m.unreadForTeacher === 0 && typeof m.teacherReadAt === 'number' && m.teacherReadAt > 1700000005000, '열면 읽음 처리(안 읽은 수 0, 읽은 시각 기록)');
  ok(!(await tpage.$('.kt-room[data-uid="stuA"] .kt-badge')) && (await tpage.textContent('#total')) === '0', '목록 배지와 전체 수가 0으로');
  await tpage.screenshot({ path: SHOT + '/chat_teacher_2_chat.png' });

  console.log('[3] 답장 보내기 → 학생 화면에 도착');
  const spage = await L.openRolePage(browser, { host: 'http://localhost:8943/e2e-host.html', cfg: { role: 'student', uid: 'stuA', token: await L.tokenFor('stuA'), student: { teacher: T, name: 'ENC:김학생' } } });
  await spage.evaluate(() => KpChatStudent.open()); await sleep(1200);
  await tpage.fill('.kc-field textarea', '3번은 이렇게 풀어요'); await tpage.press('.kc-field textarea', 'Enter'); await sleep(1200);
  const sent = (await db.ref('chatMsgs/stuA').once('value')).val(); const lastKey = Object.keys(sent).sort().pop();
  ok(sent[lastKey].from === 'teacher' && sent[lastKey].teacher === T && sent[lastKey].text === 'ENC:3번은 이렇게 풀어요', 'Enter로 전송: 선생님 글이 암호화되어 저장됨(실제 규칙 통과)');
  const m2 = (await db.ref('chatMeta/stuA').once('value')).val();
  ok(m2.lastFrom === 'teacher' && m2.lastText === 'ENC:3번은 이렇게 풀어요' && typeof m2.teacherReadAt === 'number', '대화방 요약 갱신: 마지막 말·보낸 사람·선생님 읽은 시각(학생 안 읽은 수는 학생 화면이 열려 있어 바로 0이 됨)');
  ok(await tpage.$eval('.kt-chatpane .kc-row:last-child', (r) => r.classList.contains('mine') && !r.classList.contains('pending')), '내 말풍선이 전송 완료로 표시');
  ok((await tpage.$eval('.kt-room[data-uid="stuA"] .kt-prev', (e) => e.textContent)) === '나: 3번은 이렇게 풀어요' && !(await tpage.$('.kt-room[data-uid="stuA"] .kt-wait')), '목록: "나: …"로 바뀌고 "답변 대기"는 사라짐');
  const sRows = await spage.$$eval('.kc-row', (rs) => rs.map((r) => (r.classList.contains('mine') ? 'ME' : 'TE') + ':' + (r.querySelector('.kc-text') || {}).textContent));
  ok(sRows[sRows.length - 1] === 'TE:3번은 이렇게 풀어요', '학생 화면에 선생님 답장이 도착: ' + sRows.slice(-2).join('|'));
  await sleep(600);
  ok((await db.ref('chatMeta/stuA/unreadForStudent').once('value')).val() === 0, '학생이 열어 둔 상태라 바로 읽음 처리');
  await sleep(400);
  ok(await tpage.isVisible('.kt-chatpane .kc-read'), '선생님 화면에 "읽음" 표시(학생이 읽음)');

  console.log('[4] 학생이 보내면 → 선생님 목록·알림');
  await tpage.evaluate(() => { window.__toasts.length = 0; });
  await tpage.click('.kt-back').catch(() => {});   // 넓은 화면에서는 숨겨져 있음
  await spage.fill('.kc-field textarea', '감사합니다! 한 문제 더요'); await spage.press('.kc-field textarea', 'Enter'); await sleep(1500);
  ok((await tpage.$$eval('.kt-chatpane .kc-row', (r) => r.length)) === 5 && (await tpage.$$eval('.kt-chatpane .kc-text', (e) => e.map((x) => x.textContent))).includes('감사합니다! 한 문제 더요'), '열려 있는 대화에 학생 글이 바로 나타남');
  ok((await db.ref('chatMeta/stuA/unreadForTeacher').once('value')).val() === 0, '선생님이 보고 있어서 자동으로 읽음 처리');
  // 다른 학생 방을 보고 있을 때 오는 새 메시지 → 알림
  await tpage.click('.kt-room[data-uid="stuB"]'); await sleep(900);
  await tpage.evaluate(() => { window.__toasts.length = 0; });
  await spage.fill('.kc-field textarea', '한 번 더 질문이요'); await sleep(3200); await spage.press('.kc-field textarea', 'Enter'); await sleep(1500);
  ok((await tpage.evaluate(() => window.__toasts)).some((t) => t.includes('김학생 학생의 새 메시지')), '다른 대화를 보는 중 새 메시지가 오면 안내 알림: ' + JSON.stringify(await tpage.evaluate(() => window.__toasts)));
  ok((await tpage.$eval('.kt-room[data-uid="stuA"] .kt-badge', (e) => e.textContent)) === '1' && (await tpage.textContent('#total')) === '1', '목록 배지 1, 전체 안 읽음 1');
  ok((await names())[0] === '김학생', '새 메시지가 온 방이 맨 위로 올라옴');
  await tpage.screenshot({ path: SHOT + '/chat_teacher_3_notify.png' });

  console.log('[5] 새 학생(대화방 없음)과 첫 대화');
  await tpage.click('.kt-room[data-uid="stuD"]'); await sleep(700);
  ok((await tpage.$eval('.kc-empty h3', (e) => e.textContent)).includes('신규학생 학생과의 첫 대화예요'), '빈 대화 안내');
  await tpage.fill('.kc-field textarea', '안녕하세요, 신규학생!'); await tpage.press('.kc-field textarea', 'Enter'); await sleep(1300);
  const md = (await db.ref('chatMeta/stuD').once('value')).val();
  ok(md && md.teacher === T && md.studentName === 'ENC:신규학생' && md.lastFrom === 'teacher' && md.unreadForStudent === 1, '대화방이 새로 만들어짐(담당·학생 이름·마지막 말)');
  ok((await tpage.$eval('.kt-room[data-uid="stuD"] .kt-prev', (e) => e.textContent)) === '나: 안녕하세요, 신규학생!', '목록에 반영');

  console.log('[6] 사진 보내기');
  await tpage.click('.kt-room[data-uid="stuA"]'); await sleep(900);
  await tpage.setInputFiles('.kt-chatpane input[type=file]', { name: 'solution.png', mimeType: 'image/png', buffer: L.samplePng() }); await sleep(800);
  ok(await tpage.isVisible('.kc-attach.on'), '풀이 사진 미리보기');
  await tpage.press('.kc-field textarea', 'Enter'); await sleep(1500);   // 글 없이 사진만: Enter로도 바로 전송
  const all = (await db.ref('chatMsgs/stuA').once('value')).val(); const imgKey = Object.keys(all).find((k) => all[k].img && all[k].from === 'teacher');
  ok(imgKey && (await db.ref('chatImages/stuA/' + imgKey).once('value')).val().startsWith('data:image/jpeg;base64,'), '사진이 저장됨(메시지 + chatImages)');
  await spage.evaluate(() => { window.__toasts.length = 0; }); await sleep(800);
  ok(await spage.isVisible('.kc-img img'), '학생 화면에도 선생님이 보낸 사진이 보임');

  console.log('[7] 자주 쓰는 답변');
  await tpage.click('.kt-tplbtn'); await sleep(300);
  ok(await tpage.isVisible('.kt-tplpop') && (await tpage.$$('.kt-tpl')).length === 5 && (await tpage.textContent('.kt-tplhead')).includes('예시'), '처음에는 예시 5개가 보임');
  await tpage.click('.kt-tpltext:has-text("좋아요, 잘했어요")'); await sleep(200);
  ok((await tpage.inputValue('.kc-field textarea')).startsWith('좋아요, 잘했어요') && !(await tpage.isVisible('.kt-tplpop')), '누르면 입력칸에 들어가고 창이 닫힘(바로 보내지 않음)');
  await tpage.fill('.kc-field textarea', '오늘 숙제는 교재 45쪽까지예요.');
  await tpage.click('.kt-tplbtn'); await sleep(200);
  await tpage.click('.kt-tplsave'); await sleep(800);
  const saved = (await db.ref('chatTemplates/' + T).once('value')).val();
  ok(saved && Object.values(saved).includes('오늘 숙제는 교재 45쪽까지예요.'), '입력한 글을 내 답변으로 저장(DB: chatTemplates/김동진)');
  ok((await tpage.textContent('.kt-tplhead')).includes('자주 쓰는 답변') && !(await tpage.textContent('.kt-tplhead')).includes('예시') && (await tpage.$$('.kt-tpl')).length === 1, '저장하면 내 답변만 보임');
  await tpage.click('.kt-tplact.danger'); await sleep(700);
  ok(!(await db.ref('chatTemplates/' + T).once('value')).exists(), '삭제하면 DB에서도 사라짐');
  await tpage.keyboard.press('Escape');

  console.log('[8] 긴 대화 · 좁은 화면');
  const bulk = {}; for (let i = 0; i < 60; i++) { const k = db.ref('chatMsgs/stuB').push().key; bulk['chatMsgs/stuB/' + k] = { from: i % 2 ? 'teacher' : 'student', ...(i % 2 ? { teacher: T } : {}), text: 'ENC:글 ' + i, at: 1700001000000 + i * 60000 }; await sleep(2); }
  await db.ref().update(bulk);
  await tpage.click('.kt-room[data-uid="stuB"]'); await sleep(1500);
  ok((await tpage.$$('.kt-chatpane .kc-row')).length === 40 && await tpage.isVisible('.kt-chatpane .kc-more'), '최근 40개 + "이전 대화 더 보기"');
  await tpage.click('.kt-chatpane .kc-more'); await sleep(1500);
  ok((await tpage.$$('.kt-chatpane .kc-row')).length >= 60 && !(await tpage.$('.kt-chatpane .kc-more')), '더 보기로 나머지가 붙음');
  const narrow = await L.openRolePage(browser, { host: 'http://localhost:8943/e2e-teacher-host.html', viewport: { width: 700, height: 800 }, cfg: { role: 'teacher', teacher: T, token: await L.tokenFor(ADMIN), students } });
  await sleep(900);
  ok(await narrow.isVisible('.kt-listpane') && !(await narrow.isVisible('.kt-chatpane')), '좁은 화면: 처음엔 목록만');
  await narrow.click('.kt-room[data-uid="stuA"]'); await sleep(900);
  ok(!(await narrow.isVisible('.kt-listpane')) && await narrow.isVisible('.kt-chatpane') && await narrow.isVisible('.kt-back'), '학생을 누르면 대화 화면으로 넘어가고 "뒤로" 버튼이 보임');
  await narrow.screenshot({ path: SHOT + '/chat_teacher_4_narrow.png' });
  await narrow.click('.kt-back'); await sleep(300);
  ok(await narrow.isVisible('.kt-listpane') && !(await narrow.isVisible('.kt-chatpane')), '"뒤로"로 목록으로 돌아감');
  ok(narrow.errs.length === 0, '좁은 화면 페이지 오류 없음 ' + narrow.errs.join(';'));

  console.log('[9] 안전성');
  ok(tpage.errs.length === 0, '선생님 페이지 오류 없음 ' + tpage.errs.join(';'));
  ok(spage.errs.length === 0, '학생 페이지 오류 없음 ' + spage.errs.join(';'));
  await spage.evaluate(() => { window.__xss = 0; });
  await db.ref().update({ ['chatMsgs/stuA/' + db.ref('chatMsgs/stuA').push().key]: { from: 'student', text: 'ENC:<img src=x onerror="window.__xss=1">', at: TS } }); await sleep(800);
  await tpage.click('.kt-room[data-uid="stuA"]'); await sleep(900);
  ok(!(await tpage.evaluate(() => window.__xss)) && (await tpage.$$eval('.kc-text', (e) => e.map((x) => x.textContent))).some((t) => t.startsWith('<img src=x')), '선생님 화면에서도 HTML은 글자로만 표시(실행 안 됨)');
  ok(!(await tpage.$$eval('.kt-name', (e) => e.map((x) => x.textContent))).includes('박학생'), '끝까지 다른 선생님 학생은 보이지 않음');

  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
