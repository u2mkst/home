// 학생 대화 화면 e2e: 실제 규칙이 적용된 Realtime Database 에뮬레이터에 붙여, 보내기·받기·읽음·사진·이전 대화·실패 재시도를 확인한다.
const L = require('./e2e-lib');
const { db, TS } = L;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UID = 'stuA', TEACHER = '김동진';

(async () => {
  const server = await L.staticServer(8943);
  const browser = await L.playwright.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  await db.ref().update({ [`students/${UID}`]: { teacher: TEACHER, name: 'ENC:김학생' } });
  const cfg = { role: 'student', uid: UID, token: await L.tokenFor(UID), student: { teacher: TEACHER, name: 'ENC:김학생' } };
  const page = await L.openRolePage(browser, { host: 'http://localhost:8943/e2e-host.html', cfg });
  const txt = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => null);

  console.log('[1] 처음 열기 — 빈 대화방');
  await page.evaluate(() => KpChatStudent.open()); await sleep(500);
  ok(await page.isVisible('.kc-screen.open'), '전체 화면 대화방이 열림');
  ok((await txt('.kc-head-name')) === '김동진 선생님' && (await txt('.kc-head-avatar')) === '김', '머리글: 담당 "김동진 선생님"');
  ok((await txt('.kc-empty h3')).includes('김동진 선생님께 물어보세요'), '빈 화면 안내: ' + await txt('.kc-empty h3'));
  ok(await page.$eval('.kc-send', (b) => b.disabled), '입력 전에는 보내기 버튼 비활성');
  await page.screenshot({ path: (process.env.SHOT_DIR || require('os').tmpdir()) + '/chat_student_1_empty.png' });

  console.log('[2] 보내기');
  await page.fill('.kc-field textarea', '3번 문제 모르겠어요');
  ok(!(await page.$eval('.kc-send', (b) => b.disabled)), '글을 쓰면 버튼 활성');
  await page.click('.kc-send'); await sleep(900);
  const rows = await page.$$eval('.kc-row', (rs) => rs.map((r) => ({ mine: r.classList.contains('mine'), pending: r.classList.contains('pending'), text: r.querySelector('.kc-text') && r.querySelector('.kc-text').textContent })));
  ok(rows.length === 1 && rows[0].mine && !rows[0].pending && rows[0].text === '3번 문제 모르겠어요', '내 말풍선이 오른쪽에 나타나고 전송 완료: ' + JSON.stringify(rows));
  const sent = (await db.ref(`chatMsgs/${UID}`).once('value')).val(); const sid = Object.keys(sent)[0];
  ok(Object.keys(sent).length === 1 && sent[sid].from === 'student' && sent[sid].text === 'ENC:3번 문제 모르겠어요' && typeof sent[sid].at === 'number', '서버에 암호화된 글이 저장됨(실제 규칙 통과)');
  const m1 = (await db.ref(`chatMeta/${UID}`).once('value')).val();
  ok(m1.teacher === TEACHER && m1.lastFrom === 'student' && m1.unreadForTeacher === 1 && m1.lastText === 'ENC:3번 문제 모르겠어요' && m1.studentName === 'ENC:김학생', '대화방 요약: 담당·마지막 말·선생님 안 읽은 수 1: ' + JSON.stringify(m1));
  ok(await page.$eval('.kc-field textarea', (t) => t.value) === '' && await page.$eval('.kc-send', (b) => b.disabled), '보낸 뒤 입력칸이 비워짐');
  await page.fill('.kc-field textarea', '바로 또 보내요'); await page.click('.kc-send'); await sleep(300);
  ok((await page.evaluate(() => window.__toasts)).some((t) => t.includes('뒤에 다시 보낼 수 있어요')), '3초 안에 또 누르면 안내(규칙에 막히기 전에 화면이 먼저 알려 줌)');
  ok((await page.$$('.kc-row')).length === 1 && (await page.inputValue('.kc-field textarea')) === '바로 또 보내요', '그때는 입력한 글이 지워지지 않음');
  await sleep(2900); await page.click('.kc-send'); await sleep(900);
  ok((await page.$$('.kc-row.mine')).length === 2, '3초 뒤에는 보내짐');

  console.log('[3] 선생님 답장 받기 · 읽음 표시');
  await page.evaluate(() => KpChatStudent.close()); await sleep(200);
  const pushReply = async (text) => { const id = db.ref(`chatMsgs/${UID}`).push().key; await db.ref().update({ [`chatMsgs/${UID}/${id}`]: { from: 'teacher', teacher: TEACHER, text: 'ENC:' + text, at: TS }, [`chatMeta/${UID}/lastAt`]: TS, [`chatMeta/${UID}/lastFrom`]: 'teacher', [`chatMeta/${UID}/lastText`]: 'ENC:' + text, [`chatMeta/${UID}/unreadForStudent`]: L.admin.database.ServerValue.increment(1) }); return id; };
  await pushReply('어느 단원이니?'); await sleep(900);
  ok((await page.evaluate(() => window.__unread)).slice(-1)[0] === 1 && (await txt('#badge')) === '1', '대화창이 닫혀 있어도 안 읽은 수(배지)가 1로 올라감');
  ok((await page.evaluate(() => window.__toasts)).some((t) => t.includes('새 메시지가 왔어요')) && !(await page.$('.kc-viewer')), '닫혀 있을 때는 팝업 대신 작은 안내만(내용은 보이지 않음)');
  await page.evaluate(() => KpChatStudent.open()); await sleep(1200);
  const m2 = (await db.ref(`chatMeta/${UID}`).once('value')).val();
  ok(m2.unreadForStudent === 0 && typeof m2.studentReadAt === 'number', '열면 읽음 처리(안 읽은 수 0, 읽은 시각 기록)');
  ok((await txt('#badge')) === '0', '배지가 0으로 돌아감');
  const rows3 = await page.$$eval('.kc-row', (rs) => rs.map((r) => (r.classList.contains('mine') ? 'M' : 'T') + ':' + (r.querySelector('.kc-text') || {}).textContent));
  ok(rows3.join('|') === 'M:3번 문제 모르겠어요|M:바로 또 보내요|T:어느 단원이니?', '대화가 시간순으로 섞여 보임: ' + rows3.join('|'));
  ok((await txt('.kc-sender')).includes('김동진 선생님'), '선생님 말풍선 위에 이름');
  ok(!(await page.$('.kc-read')), '선생님이 아직 안 읽었으면 "읽음" 표시 없음');
  await db.ref(`chatMeta/${UID}`).update({ teacherReadAt: Date.now() + 1000 }); await sleep(600);
  ok(await page.isVisible('.kc-read') && (await txt('.kc-read')) === '읽음', '선생님이 읽으면 내 마지막 글에 "읽음"');
  await page.screenshot({ path: (process.env.SHOT_DIR || require('os').tmpdir()) + '/chat_student_2_thread.png' });
  await pushReply('<img src=x onerror="window.__xss=1"> 사진 보내줘'); await sleep(900);
  ok(!(await page.evaluate(() => window.__xss)) && (await page.$$eval('.kc-text', (e) => e.map((x) => x.textContent))).some((t) => t.startsWith('<img src=x')), '글에 HTML이 있어도 그대로 글자로만 보임(실행 안 됨)');
  ok((await page.$$('.kc-row.theirs')).length === 2 && await page.$eval('.kc-list', (l) => l.scrollHeight - l.scrollTop - l.clientHeight < 8), '새 답장이 오면 맨 아래로 스크롤');

  console.log('[4] 사진 보내기');
  await sleep(3200);
  await page.setInputFiles('.kc-inputrow input[type=file]', { name: 'problem.png', mimeType: 'image/png', buffer: L.samplePng() }); await sleep(800);
  ok(await page.isVisible('.kc-attach.on') && (await page.$eval('.kc-attach img', (i) => i.src)).startsWith('data:image/jpeg;base64,'), '사진을 고르면 미리보기(JPEG로 줄여짐)');
  ok(!(await page.$eval('.kc-send', (b) => b.disabled)), '글 없이 사진만 있어도 보내기 가능');
  const attachedLen = (await page.$eval('.kc-attach img', (i) => i.src)).length;
  ok(attachedLen < 280000, '줄인 사진은 규칙 한도 안: ' + attachedLen + '자');
  await page.fill('.kc-field textarea', '이 문제요'); await page.click('.kc-send'); await sleep(1200);
  const all = (await db.ref(`chatMsgs/${UID}`).once('value')).val(); const imgId = Object.keys(all).find((k) => all[k].img);
  ok(imgId && all[imgId].from === 'student' && all[imgId].text === 'ENC:이 문제요', '사진 글이 저장됨(캡션 포함)');
  const imgData = (await db.ref(`chatImages/${UID}/${imgId}`).once('value')).val();
  ok(typeof imgData === 'string' && imgData.startsWith('data:image/jpeg;base64,'), '사진 데이터가 chatImages에 저장됨');
  ok(await page.isVisible('.kc-img img') && !(await page.isVisible('.kc-attach.on')), '말풍선에 사진이 보이고 첨부 미리보기는 닫힘');
  ok((await db.ref(`chatMeta/${UID}/lastText`).once('value')).val() === 'ENC:이 문제요', '대화 목록용 마지막 말은 캡션');
  await page.click('.kc-img img'); await sleep(300);
  ok(await page.isVisible('.kc-viewer img'), '사진을 누르면 크게 보임');
  await page.keyboard.press('Escape'); await sleep(200);
  ok(!(await page.$('.kc-viewer')) && await page.isVisible('.kc-screen.open'), 'Esc로 사진만 닫히고 대화방은 그대로');
  // 선생님이 보낸 사진은 서버에서 받아와서 보여 줌
  const tid = db.ref(`chatMsgs/${UID}`).push().key; const TIMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBD' + 'A'.repeat(200);
  await db.ref().update({ [`chatMsgs/${UID}/${tid}`]: { from: 'teacher', teacher: TEACHER, img: true, at: TS }, [`chatImages/${UID}/${tid}`]: TIMG, [`chatMeta/${UID}/lastAt`]: TS, [`chatMeta/${UID}/lastFrom`]: 'teacher', [`chatMeta/${UID}/lastText`]: 'ENC:사진을 보냈어요' }); await sleep(1200);
  ok((await page.$$('.kc-img')).length === 2, '선생님이 보낸 사진 자리도 생김');
  const expiredAndLoaded = await page.$$eval('.kc-img', (hs) => hs.map((h) => (h.querySelector('img') ? 'img' : h.className)));
  ok(expiredAndLoaded.filter((x) => x === 'img').length >= 1, '사진이 로드됨: ' + expiredAndLoaded.join(','));
  await db.ref(`chatImages/${UID}/${tid}`).remove();
  const tid2 = db.ref(`chatMsgs/${UID}`).push().key; await db.ref().update({ [`chatMsgs/${UID}/${tid2}`]: { from: 'teacher', teacher: TEACHER, img: true, at: TS } }); await sleep(1200);
  ok((await page.$$eval('.kc-img.expired', (e) => e.map((x) => x.textContent))).some((t) => t.includes('사진을 볼 수 없어요')), '지워진(만료된) 사진은 "사진을 볼 수 없어요"로 안내');
  await page.screenshot({ path: (process.env.SHOT_DIR || require('os').tmpdir()) + '/chat_student_3_photo.png' });

  console.log('[5] 보내기 실패 → 다시 보내기');
  await sleep(3200);
  await db.ref(`writeThrottle/${UID}/messages`).set(Date.now() + 100000);     // 서버 기록상 방금 보낸 것으로 만들어 규칙이 막게 한다(연타 방어)
  await page.fill('.kc-field textarea', '실패할 메시지'); await page.click('.kc-send'); await sleep(1200);
  ok(await page.isVisible('.kc-retry') && (await txt('.kc-retry')).includes('다시 보내기'), '규칙이 막으면 "보내지 못했어요 · 다시 보내기"');
  ok((await page.evaluate(() => window.__toasts)).some((t) => t.includes('너무 빨리') || t.includes('보내지 못했어요')), '안내 문구가 뜸(오류 코드 노출 없음)');
  ok(!(await page.evaluate(() => window.__toasts)).some((t) => /PERMISSION/.test(t)), '"PERMISSION_DENIED" 같은 코드는 보이지 않음');
  await db.ref(`writeThrottle/${UID}/messages`).remove(); await sleep(3300);
  await page.click('.kc-retry'); await sleep(1200);
  ok(!(await page.$('.kc-retry')) && (await page.$$eval('.kc-text', (e) => e.map((x) => x.textContent))).includes('실패할 메시지'), '다시 보내기로 성공');

  console.log('[6] 긴 대화: 이전 대화 더 보기');
  const UID2 = 'stuB';
  await db.ref(`students/${UID2}`).set({ teacher: TEACHER, name: 'ENC:이학생' });
  const bulk = {}; for (let i = 0; i < 70; i++) { const k = db.ref(`chatMsgs/${UID2}`).push().key; bulk[`chatMsgs/${UID2}/${k}`] = { from: i % 2 ? 'teacher' : 'student', ...(i % 2 ? { teacher: TEACHER } : {}), text: 'ENC:메시지 ' + i, at: 1700000000000 + i * 60000 }; await sleep(2); }
  bulk[`chatMeta/${UID2}`] = { teacher: TEACHER, lastAt: 1700000000000 + 69 * 60000, lastFrom: 'teacher', unreadForStudent: 0 };
  await db.ref().update(bulk);
  const page2 = await L.openRolePage(browser, { host: 'http://localhost:8943/e2e-host.html', cfg: { role: 'student', uid: UID2, token: await L.tokenFor(UID2), student: { teacher: TEACHER, name: 'ENC:이학생' } } });
  await page2.evaluate(() => KpChatStudent.open()); await sleep(1500);
  ok((await page2.$$('.kc-row')).length === 40 && await page2.isVisible('.kc-more'), '처음에는 최근 40개만, "이전 대화 더 보기" 표시');
  ok((await page2.$$eval('.kc-text', (e) => e[e.length - 1].textContent)) === '메시지 69', '맨 아래가 가장 최근 글');
  await page2.click('.kc-more'); await sleep(1500);
  ok((await page2.$$('.kc-row')).length === 70 && !(await page2.$('.kc-more')), '더 보기를 누르면 나머지 30개가 위에 붙고 버튼 사라짐');
  ok((await page2.$$eval('.kc-text', (e) => e[0].textContent)) === '메시지 0', '맨 위가 가장 오래된 글(시간순)');
  ok(page2.errs.length === 0, '학생2 페이지 오류 없음 ' + page2.errs.join(';'));
  ok(page.errs.length === 0, '학생1 페이지 오류 없음 ' + page.errs.join(';'));

  console.log('[7] 담당 선생님이 없을 때');
  const UID3 = 'stuC'; await db.ref(`students/${UID3}`).set({ name: 'ENC:박학생' });
  const page3 = await L.openRolePage(browser, { host: 'http://localhost:8943/e2e-host.html', cfg: { role: 'student', uid: UID3, token: await L.tokenFor(UID3), student: { name: 'ENC:박학생' } } });
  await page3.evaluate(() => KpChatStudent.open()); await sleep(600);
  ok((await page3.$eval('.kc-empty h3', (e) => e.textContent)).includes('담당 선생님을 정해 주세요'), '담당 선생님이 없으면 안내(보내기 불가)');
  await page3.fill('.kc-field textarea', '안녕하세요'); await page3.click('.kc-send'); await sleep(300);
  ok((await page3.evaluate(() => window.__toasts)).some((t) => t.includes('담당 선생님이 정해지면')) && !(await db.ref(`chatMsgs/${UID3}`).once('value')).exists(), '담당이 없으면 서버에 아무것도 보내지 않고 안내');

  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
