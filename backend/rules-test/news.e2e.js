// 로그인 화면의 "학원 소식" 카드: 실제 login.html 을 에뮬레이터(실제 규칙)에 붙여 확인한다.
// 로그인하지 않은 상태에서 읽을 수 있는지, 기간이 맞는 것만 보이는지, 여러 개일 때 넘겨 보이는지, 글이 HTML로 해석되지 않는지.
const fs = require('fs'), path = require('path');
const L = require('./e2e-lib');
const { db } = L;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOT = process.env.SHOT_DIR || require('os').tmpdir();
const FB = path.join(__dirname, 'node_modules', 'firebase');
const bundle = (f) => fs.readFileSync(path.join(FB, f), 'utf8');
const DAY = 86400000;

(async () => {
  const server = await L.staticServer(8943);
  const browser = await L.playwright.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.route(/.*/, async (route) => {
    const u = route.request().url();
    if (u.startsWith('http://localhost:8943') || u.startsWith('http://127.0.0.1')) return route.continue();
    if (/firebase-app\.js/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle('firebase-app-compat.js') + `\n;(function(){var _i=firebase.initializeApp;firebase.initializeApp=function(c){c=Object.assign({},c,{projectId:'demo-kst',databaseURL:'http://127.0.0.1:9199?ns=demo-kst-default-rtdb'});return _i.call(firebase,c);};})();` });
    if (/firebase-auth\.js/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle('firebase-auth-compat.js') + `\n;(function(){var _a=firebase.auth;firebase.auth=function(){var a=_a.apply(firebase,arguments);if(!a.__emu){a.useEmulator('http://127.0.0.1:9099',{disableWarnings:true});a.__emu=true;}return a;};for(var k in _a){firebase.auth[k]=_a[k];}})();` });
    if (/firebase-database\.js/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle('firebase-database-compat.js') });
    if (/\.js(\?|$)/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    if (/\.css(\?|$)/.test(u)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  await page.addInitScript(() => { window.alert = () => {}; });
  const visible = () => page.isVisible('#newsCard');
  const text = () => page.textContent('#newsText');
  const now = Date.now();

  console.log('[1] 소식이 없을 때');
  await page.goto('http://localhost:8943/login.html');
  await sleep(1500);
  ok(!(await visible()), '소식이 없으면 카드가 보이지 않음');

  console.log('[2] 소식 한 개 — 로그인하지 않은 상태에서 실시간으로 나타남');
  await db.ref('academyNews').push({ text: '김동진 선생님 결혼 축하드립니다!', icon: '💐', startAt: now - DAY, endAt: now + DAY, createdAt: now });
  await sleep(800);
  ok(await visible(), '기간 안의 소식은 카드로 보임');
  ok((await text()) === '김동진 선생님 결혼 축하드립니다!', '글이 그대로 보임');
  ok((await page.textContent('#newsIcon')) === '💐', '고른 아이콘이 보임');
  ok((await page.locator('.news-dot').count()) === 0, '한 개일 땐 점 표시가 없음');
  await page.screenshot({ path: SHOT + '/news_1_one.png' });

  console.log('[3] 기간이 아닌 소식·잘못된 소식은 숨김');
  await db.ref('academyNews').push({ text: '지난 소식', icon: '🎉', startAt: now - 5 * DAY, endAt: now - 2 * DAY, createdAt: now });
  await db.ref('academyNews').push({ text: '앞으로 올 소식', icon: '🎉', startAt: now + 2 * DAY, endAt: now + 5 * DAY, createdAt: now });
  await sleep(800);
  ok((await text()) === '김동진 선생님 결혼 축하드립니다!' && (await page.locator('.news-dot').count()) === 0, '끝난 소식·아직 안 된 소식은 보이지 않음');

  console.log('[4] 여러 개일 때 넘겨 보임');
  await db.ref('academyNews').push({ text: '박다희 선생님 생일을 축하해요!', icon: '🎂', startAt: now - 1000, endAt: now + DAY, createdAt: now });
  await sleep(800);
  ok((await page.locator('.news-dot').count()) === 2, '점 표시 2개');
  const first = await text();
  await page.click('#newsCard'); await sleep(300);
  const second = await text();
  ok(first !== second && [first, second].includes('박다희 선생님 생일을 축하해요!'), '누르면 다음 소식으로 넘어감');
  await page.screenshot({ path: SHOT + '/news_2_two.png' });

  console.log('[5] 글이 HTML로 해석되지 않음');
  await db.ref('academyNews').remove();
  await db.ref('academyNews').push({ text: '<img src=x onerror="window.__xss=1">축하해요', icon: '🎉', startAt: now - 1000, endAt: now + DAY, createdAt: now });
  await sleep(800);
  ok((await text()).includes('<img') && !(await page.evaluate(() => window.__xss)) && (await page.locator('#newsText img').count()) === 0, '태그가 글자로만 보이고 실행되지 않음');

  console.log('[6] 지우면 사라짐 · 좁은 화면');
  await db.ref('academyNews').remove(); await sleep(800);
  ok(!(await visible()), '소식을 모두 지우면 카드가 사라짐');
  await db.ref('academyNews').push({ text: '긴 글 줄바꿈 확인용입니다. 학원 전체가 함께 축하해 주세요. 정말 축하드립니다!', icon: '🏆', startAt: now - 1000, endAt: now + DAY, createdAt: now });
  await page.setViewportSize({ width: 360, height: 740 }); await sleep(800);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  ok(!overflow && await visible(), '폰 폭(360px)에서도 넘치지 않고 보임');
  await page.screenshot({ path: SHOT + '/news_3_phone.png' });
  ok(errs.length === 0, '페이지 오류 없음' + (errs.length ? ' → ' + errs[0] : ''));

  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
