// 실제 admin.html 을 에뮬레이터(실제 규칙)에 붙여, 새 대화 스위치 켜기/끄기·탭·안 읽은 수 표시·가이드·설치 버튼을 확인한다.
const fs = require('fs'), path = require('path');
const L = require('./e2e-lib');
const { db, TS } = L;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ADMIN = '9temrm7WfSXRKo5v5jJiz65t8yF2', T = '김동진';
const SHOT = process.env.SHOT_DIR || require('os').tmpdir();
const FB = path.join(__dirname, 'node_modules', 'firebase');
const bundle = (f) => fs.readFileSync(path.join(FB, f), 'utf8');

(async () => {
  const server = await L.staticServer(8943);
  const browser = await L.playwright.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  await db.ref().update({
    'students/stuA': { teacher: T, name: 'ENC:김학생', u2mId: 'ufes1', grade: '중1' },
    'students/stuB': { teacher: T, name: 'ENC:이학생', u2mId: 'ufes2', grade: '중2' },
    'chatMeta/stuA': { teacher: T, studentName: 'ENC:김학생', lastAt: 1700000005000, lastFrom: 'student', lastText: 'ENC:3번 모르겠어요', unreadForTeacher: 1 },
    'chatMsgs/stuA/-Mm0003': { from: 'student', text: 'ENC:3번 모르겠어요', at: 1700000005000 },
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const token = await L.tokenFor(ADMIN);
  await page.route(/.*/, async (route) => {
    const req = route.request(), u = req.url();
    if (u.startsWith('http://localhost:8943') || u.startsWith('http://127.0.0.1')) return route.continue();   // 정적 서버·에뮬레이터는 그대로
    // Firebase 라이브러리 → 로컬 compat 번들 + 에뮬레이터로 향하게 하는 보정
    if (/gstatic\.com\/firebasejs\/8\.10\.1\/firebase-app\.js/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle('firebase-app-compat.js') + `\n;(function(){var _i=firebase.initializeApp;firebase.initializeApp=function(c){c=Object.assign({},c,{projectId:'demo-kst',databaseURL:'http://127.0.0.1:9199?ns=demo-kst-default-rtdb'});return _i.call(firebase,c);};})();` });
    if (/firebase-auth\.js/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle('firebase-auth-compat.js') + `\n;(function(){var _a=firebase.auth;firebase.auth=function(){var a=_a.apply(firebase,arguments);if(!a.__emu){a.useEmulator('http://127.0.0.1:9099',{disableWarnings:true});a.__emu=true;}return a;};for(var k in _a){firebase.auth[k]=_a[k];}})();` });
    if (/firebase-database\.js/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle('firebase-database-compat.js') });
    if (u.includes('vercel.app')) {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const body = JSON.parse(req.postData() || '{}');
      let out = {};
      if (u.endsWith('/api/student-login')) out = { token };
      else if (u.endsWith('/api/decrypt')) out = { results: (body.items || []).map((i) => (String(i.text).startsWith('ENC:') ? String(i.text).slice(4) : '')) };
      else if (u.endsWith('/api/encrypt')) out = { results: (body.texts || []).map((t) => 'ENC:' + t) };
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(out) });
    }
    if (/crypto-js|cdnjs/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    return route.abort();
  });
  await page.addInitScript(() => { window.alert = () => {}; window.confirm = () => true; });
  await db.ref('siteSettings/chatV2/enabled').set(false);
  await page.goto('http://localhost:8943/admin.html'); await sleep(1500);
  await page.evaluate(() => { const o = document.getElementById('kstLoadingOverlay'); if (o) o.style.display = 'none'; });

  console.log('[1] 로그인 (스위치 꺼짐 = 옛 화면)');
  await page.click('#tlTeachers .tl-teacher:has-text("김동진")'); await sleep(300);
  await page.fill('#adminPassword', 'pw'); await page.press('#adminPassword', 'Enter'); await sleep(2500);
  ok(await page.isVisible('#controlPanel') && !(await page.isVisible('#tlStepPick')), '로그인되어 관리 화면이 열림(실제 Firebase 로그인 흐름)');
  ok(await page.isVisible('#studentCard') && await page.isVisible('#msgFabBtn') && !(await page.isVisible('#tlTabs')) && !(await page.$('.kt-wrap')), '새 대화가 꺼져 있으면: 옛 학생 목록·메시지함 버튼이 그대로, 탭과 새 대화 화면은 없음');
  ok(!(await page.evaluate(() => document.body.classList.contains('chat-v2'))), 'body에 chat-v2 표시 없음');
  // 첫 사용 안내(옛 화면용)가 뜨고 닫음
  await sleep(500);
  if (await page.isVisible('.tl-sheet')) await page.click('.tl-sheet-later');

  console.log('[2] 마스터가 스위치를 켬');
  await db.ref('siteSettings/chatV2/enabled').set(true); await sleep(1800);
  ok(await page.evaluate(() => document.body.classList.contains('chat-v2')) && await page.isVisible('#tlTabs'), '새 대화로 바뀜: 탭([대화]·[방송])이 나타남');
  ok(!(await page.isVisible('#studentCard')) && !(await page.isVisible('#adminChatCard')) && !(await page.isVisible('#msgFabBtn')), '옛 학생 목록·대화방·메시지함 버튼은 숨겨짐');
  ok(await page.isVisible('.kt-wrap') && (await page.$$('.kt-room')).length === 2, '대화 목록이 보임(담당 학생 2명)');
  ok((await page.$$eval('.kt-room .kt-name', (e) => e.map((x) => x.textContent))).join() === '김학생,이학생', '학생 이름이 복호화되어 표시(실제 이름: 선생님 화면은 서버가 복호화)');
  ok(await page.isVisible('#tlTabChatBadge') && (await page.textContent('#tlTabChatBadge')) === '1', '[대화] 탭에 안 읽은 수 1');
  ok((await page.title()) === '(1) K&P 수학입시학원 관리자', '창 제목에도 "(1)" 표시(다른 창에 가려져도 보임): ' + await page.title());
  ok(!(await page.isVisible('.dashboard-grid')), '대화 탭에서는 공지·자막 카드가 안 보임');
  await page.screenshot({ path: SHOT + '/chat_admin_1_workspace.png' });

  console.log('[3] 새 대화 가이드(처음 한 번)');
  await sleep(500);
  ok(await page.isVisible('.tl-sheet') && (await page.textContent('.tl-sheet h2')).includes('처음 오셨네요'), '새 화면이 켜지면 새 안내를 다시 권함');
  await page.click('.tl-sheet .tl-cta'); await sleep(600);
  ok((await page.textContent('.kg-step')) === '1 / 5' && (await page.textContent('.kg-title')).includes('학생들이 여기 모여'), '가이드 1: 대화 목록');
  await page.click('.kg-next'); await sleep(350);
  ok((await page.textContent('.kg-title')).includes('답장할 학생만'), '가이드 2: 필터');
  await page.click('.kg-next'); await sleep(350);
  ok((await page.textContent('.kg-title')).includes('카톡처럼'), '가이드 3: 대화창');
  await page.click('.kg-next'); await sleep(350);
  ok((await page.textContent('.kg-title')).includes('소리로'), '가이드 4: 알림');
  await page.screenshot({ path: SHOT + '/chat_admin_2_guide.png' });
  await page.click('.kg-next'); await sleep(350);
  ok((await page.textContent('.kg-title')).includes('[방송] 탭'), '가이드 5: 방송 탭');
  await page.click('.kg-next'); await sleep(400);
  ok(await page.evaluate(() => localStorage.getItem('kp_admin_guide_v2_김동진')) === 'done', '새 안내를 봤다고 기록(옛 안내 기록과 별개)');

  console.log('[4] 탭 전환');
  await page.click('#tlTabCast'); await sleep(300);
  ok(await page.isVisible('#noticeCard') && await page.isVisible('#reminderCard') && !(await page.isVisible('.kt-wrap')), '[방송] 탭: 공지·자막 카드가 보이고 대화 화면은 숨김');
  ok(!(await page.isVisible('#studentCard')), '방송 탭에서도 옛 학생 목록은 안 보임');
  ok((await page.getAttribute('#tlTabCast', 'aria-selected')) === 'true' && (await page.getAttribute('#tlTabChat', 'aria-selected')) === 'false', '탭 접근성 표시(aria-selected)');
  await page.screenshot({ path: SHOT + '/chat_admin_3_broadcast.png' });
  await page.click('#tlTabChat'); await sleep(300);
  ok(await page.isVisible('.kt-wrap') && !(await page.isVisible('#noticeCard')), '[대화] 탭으로 돌아오면 대화 화면');

  console.log('[5] 학생이 메시지를 보내면');
  await db.ref().update({ ['chatMsgs/stuB/' + db.ref('chatMsgs/stuB').push().key]: { from: 'student', text: 'ENC:질문이요', at: TS }, 'chatMeta/stuB': { teacher: T, studentName: 'ENC:이학생', lastAt: TS, lastFrom: 'student', lastText: 'ENC:질문이요', unreadForTeacher: 1 } }); await sleep(1500);
  ok((await page.textContent('#tlTabChatBadge')) === '2' && (await page.title()).startsWith('(2)'), '탭 배지와 창 제목이 2로 올라감');
  await page.click('.kt-room[data-uid="stuB"]'); await sleep(1200);
  ok((await page.evaluate(() => document.getElementById('tlTabChatBadge').hidden)) === false && (await page.textContent('#tlTabChatBadge')) === '1', '대화를 열어 읽으면 1로 줄어듦');

  console.log('[6] 설치형 앱(PWA)');
  const manifestHref = await page.getAttribute('link[rel=manifest]', 'href');
  const man = JSON.parse(fs.readFileSync(path.join(L.ROOT, manifestHref), 'utf8'));
  ok(man.display === 'standalone' && man.start_url === 'admin.html' && man.icons.some((i) => i.sizes === '512x512') && man.icons.some((i) => i.purpose === 'maskable'), '매니페스트: 독립 창, 시작 주소, 512 아이콘, 마스커블 아이콘');
  ok(man.icons.every((i) => fs.existsSync(path.join(L.ROOT, i.src))), '아이콘 파일이 모두 존재');
  ok((await page.getAttribute('meta[name=theme-color]', 'content')) === '#004bbf', '테마 색');
  // 이 크롬은 매니페스트·서비스 워커를 보고 실제로 "설치 가능" 이벤트를 먼저 보낼 수 있다(= 설치형 요건이 맞게 갖춰졌다는 뜻).
  const realInstallable = await page.isVisible('#tlInstallBtn');
  console.log('    (이 브라우저가 실제로 설치 가능하다고 판정: ' + (realInstallable ? '예' : '아니오') + ')');
  // 진짜 이벤트와 섞이지 않게, 설치 요청 객체를 직접 바꿔 끼워 동작만 확인한다.
  await page.evaluate(() => { window.addEventListener('beforeinstallprompt', (e) => e.stopImmediatePropagation(), true); document.getElementById('tlInstallBtn').hidden = true; deferredInstall = { prompt() { window.__prompted = true; }, userChoice: Promise.resolve({ outcome: 'accepted' }) }; document.getElementById('tlInstallBtn').hidden = false; });
  ok(await page.isVisible('#tlInstallBtn'), '설치 가능하면 [앱으로 설치] 버튼이 보임');
  await page.click('#tlInstallBtn'); await sleep(300);
  ok(await page.evaluate(() => window.__prompted === true) && !(await page.isVisible('#tlInstallBtn')), '누르면 설치 창을 띄우고 버튼은 사라짐');
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled'))); await sleep(300);
  ok((await page.textContent('body')).includes('앱으로 설치했어요'), '설치가 끝나면 안내');

  console.log('[7] 스위치를 다시 끔 → 옛 화면으로');
  await db.ref('siteSettings/chatV2/enabled').set(false); await sleep(1500);
  ok(!(await page.evaluate(() => document.body.classList.contains('chat-v2'))) && !(await page.isVisible('#tlTabs')) && !(await page.$('.kt-wrap')), '새 대화 화면과 탭이 사라짐');
  ok(await page.isVisible('#studentCard') && await page.isVisible('#msgFabBtn') && await page.isVisible('#noticeCard'), '옛 학생 목록·메시지함 버튼·공지 카드가 다시 보임');
  ok((await page.title()) === 'K&P 수학입시학원 관리자', '창 제목의 숫자도 사라짐');
  await db.ref('siteSettings/chatV2/enabled').set(true); await sleep(1500);
  ok(await page.isVisible('.kt-wrap'), '다시 켜면 새 대화로(여러 번 전환해도 안정)');

  console.log('[7-2] 학원 소식(로그인 화면 카드) 올리기·지우기');
  await page.click('#tlTabCast'); await sleep(400);
  ok(await page.isVisible('#newsCard') && (await page.inputValue('#newsStart')) !== '' && (await page.inputValue('#newsEnd')) !== '', '방송 영역에 소식 카드가 있고 기간 기본값(오늘~일주일)이 채워짐');
  await page.click('#newsCard button:has-text("소식 올리기")'); await sleep(300);
  ok((await db.ref('academyNews').get()).numChildren() === 0, '내용이 비어 있으면 올라가지 않음');
  await page.selectOption('#newsIconSel', '💐');
  await page.fill('#newsTextInput', '김동진 선생님 결혼 축하드립니다!');
  await page.click('#newsCard button:has-text("소식 올리기")'); await sleep(800);
  const nv = Object.values((await db.ref('academyNews').get()).val() || {});
  ok(nv.length === 1 && nv[0].text === '김동진 선생님 결혼 축하드립니다!' && nv[0].icon === '💐' && nv[0].endAt > nv[0].startAt && nv[0].startAt <= Date.now() && nv[0].endAt > Date.now(), '규칙을 통과해 저장되고, 오늘이 기간 안에 들어감');
  ok((await page.textContent('#newsList')).includes('표시 중') && (await page.textContent('#newsList')).includes('결혼 축하'), '목록에 "표시 중"으로 보임');
  ok((await page.inputValue('#newsTextInput')) === '', '올린 뒤 입력칸이 비워짐');
  page.once('dialog', (d) => d.accept());
  await page.click('#newsList button:has-text("삭제")'); await sleep(800);
  ok((await db.ref('academyNews').get()).numChildren() === 0 && (await page.textContent('#newsList')).includes('올린 소식이 없어요'), '삭제하면 DB와 목록에서 사라짐');

  console.log('[8] 로그아웃');
  await page.evaluate(() => handleLogout()); await sleep(1500);
  ok(await page.isVisible('#tlStepPick') && !(await page.$('.kt-wrap')) && !(await page.evaluate(() => document.body.classList.contains('chat-v2'))), '로그아웃하면 새 대화 화면이 정리되고 로그인 화면으로');
  ok(errs.filter((e) => !/CryptoJS|grecaptcha/.test(e)).length === 0, '페이지 오류 없음 ' + errs.slice(0, 3).join(';'));

  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
