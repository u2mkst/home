// 대화 화면 e2e 공용 도구: 에뮬레이터(Auth+DB, 실제 규칙) + 로컬 정적 서버 + Playwright.
// 실행은 `npm run test:e2e` (firebase emulators:exec --config firebase.e2e.json ...)
const fs = require('fs'), path = require('path'), http = require('http');
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.NODE_PATH = path.join(__dirname, 'node_modules'); require('module').Module._initPaths();
const admin = require('firebase-admin');
let playwright; try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/node22/lib/node_modules/playwright'); }

const ROOT = path.join(__dirname, '..', '..');
const FB = path.join(__dirname, 'node_modules', 'firebase');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

admin.initializeApp({ projectId: 'demo-kst', databaseURL: 'http://127.0.0.1:9199?ns=demo-kst-default-rtdb' });
const db = admin.database();
const TS = admin.database.ServerValue.TIMESTAMP;

function staticServer(port) {
  return new Promise((resolve) => {
    const server = http.createServer((q, r) => {
      let p = decodeURIComponent(q.url.split('?')[0]);
      let f;
      if (p === '/e2e-host.html') f = path.join(__dirname, 'e2e-host.html');
      else if (p === '/e2e-teacher-host.html') f = path.join(__dirname, 'e2e-teacher-host.html');
      else if (p.startsWith('/__fb/')) f = path.join(FB, p.slice(6));
      else { if (p === '/') p = '/index.html'; if (!path.extname(p)) p += '.html'; f = path.join(ROOT, p); }
      if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end('nf'); }
      r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(f).pipe(r);
    });
    server.listen(port, () => resolve(server));
  });
}

async function tokenFor(uid) { return admin.auth().createCustomToken(uid); }

// 1x1 짜리가 아니라 실제로 줄이기 로직이 도는 크기의 PNG를 만든다(브라우저 쪽 canvas로 JPEG 변환됨).
function samplePng(w = 900, h = 600) {
  const { PNG } = (() => { try { return require('pngjs'); } catch (e) { return {}; } })();
  if (PNG) { const png = new PNG({ width: w, height: h }); for (let i = 0; i < w * h; i++) { png.data[i * 4] = (i * 7) % 255; png.data[i * 4 + 1] = (i / w) % 255; png.data[i * 4 + 2] = 120; png.data[i * 4 + 3] = 255; } return PNG.sync.write(png); }
  // pngjs가 없으면 작은 고정 PNG(1x1)로 대체
  return Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
}

async function openRolePage(browser, { host, cfg, viewport }) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 420, height: 800 } });
  const page = await ctx.newPage();
  page.errs = []; page.on('pageerror', (e) => page.errs.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) page.errs.push('console: ' + m.text().slice(0, 160)); });
  await page.addInitScript((c) => { window.__cfg = c; }, cfg);
  await page.goto(host);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  return page;
}

module.exports = { admin, db, TS, playwright, staticServer, tokenFor, samplePng, openRolePage, ROOT };
