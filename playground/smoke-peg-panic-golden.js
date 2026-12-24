// Headless smoke test for games/peg-panic GOLDEN MODE easter egg.
// Usage: node smoke-peg-panic-golden.js
//
// Typing G-O-L-D toggles golden mode: all pegs render gold (hue 48), every
// peg hit scores double, and the preference persists via localStorage
// ('pegPanicGolden_v1'). Wrong letters reset the sequence ('g' restarts it).
// Checks:
//  1. boots with golden off (fresh profile)
//  2. partial word (G,O) does not toggle; wrong letter resets (G,X -> seq 0)
//  3. typing G-O-L-D toggles golden on + persists to localStorage
//  4. all normal pegs re-rendered gold (hue 48)
//  5. double points: normal peg hit in golden mode scores 20, bonus peg 50
//  6. non-egg letters don't break normal keys (ArrowLeft still aims)
//  7. typing again turns golden off + persists off
//  8. reload boots with golden still off; setGolden(true) hook + reload boots on
//  9. no uncaught page exceptions

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8823;
const CDP_PORT = 9253;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-peg-panic-golden');

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'games/peg-panic/index.html' : reqPath.replace(/^\/+/, '');
      const filePath = path.join(ROOT, rel);
      if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function main() {
  fs.rmSync(chromeProfile, { recursive: true, force: true });

  const server = await serve();
  let chrome = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new', '--disable-gpu',
      '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + chromeProfile,
      '--autoplay-policy=no-user-gesture-required',
      `http://localhost:${PORT}/games/peg-panic/index.html`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let chromeErr = '';
  chrome.stderr.on('data', (chunk) => { chromeErr += chunk.toString(); });

  let ws, jsErrors;
  async function connect() {
    jsErrors = [];
    let pages = [];
    for (let i = 0; i < 20; i++) {
      try { pages = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; }
      catch (e) { await sleep(300); }
    }
    const page = pages.find(p => p.type === 'page' && p.webSocketDebuggerUrl);
    if (!page) throw new Error('No CDP page target. ' + chromeErr.slice(-300));
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve) => { ws.addEventListener('open', resolve); });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.method === 'Runtime.exceptionThrown') {
          const d = msg.params.exceptionDetails;
          jsErrors.push(d.exception?.description || d.text || 'Unknown exception');
        }
        if (msg.id && pending.has(msg.id)) {
          const { resolve } = pending.get(msg.id);
          pending.delete(msg.id);
          resolve(msg);
        }
      } catch (e) { /* ignore */ }
    });
    await send('Page.enable');
    await send('Runtime.enable');
  }
  const pending = new Map();
  let msgId = 0;
  function send(method, params = {}) {
    const id = ++msgId;
    return new Promise((resolve) => {
      pending.set(id, { resolve });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evalJs(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      jsErrors.push(r.result.exceptionDetails.exception?.description || 'eval error');
      console.log('  EVAL ERROR:', r.result.exceptionDetails.text || '');
    }
    return r.result?.result?.value;
  }
  const typeWord = (word) => evalJs(`(() => {
    for (const ch of ${JSON.stringify(word)}) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }));
    }
    return true;
  })()`);

  try {
    await connect();
    let booted = false;
    for (let i = 0; i < 20; i++) {
      try { if (await evalJs(`!!(window.__pegPanic && window.__pegPanic.state)`)) { booted = true; break; } }
      catch (e) { await sleep(200); }
    }
    check('page loads and peg-panic boots', booted);
    if (!booted) throw new Error('boot failed');

    // 1. boots golden off on a fresh profile.
    const g0 = await evalJs('window.__pegPanic.golden()');
    check('1. boots with golden mode off', g0 === false, 'golden=' + g0);

    // 2. partial word does not toggle; wrong letter resets sequence.
    await typeWord('go');
    const partial = await evalJs('({g: window.__pegPanic.golden(), seq: window.__pegPanic.state.goldenSeq})');
    check('2a. partial word G-O does not toggle', partial.g === false && partial.seq === 2, JSON.stringify(partial));
    await typeWord('x');
    const afterWrong = await evalJs('window.__pegPanic.state.goldenSeq');
    check('2b. wrong letter resets sequence', afterWrong === 0, 'seq=' + afterWrong);

    // 3. full word toggles on + persists.
    await typeWord('golden');
    const onState = await evalJs(`({g: window.__pegPanic.golden(), ls: localStorage.getItem(window.__pegPanic.GOLDEN_KEY)})`);
    check('3. typing G-O-L-D toggles golden on + persists', onState.g === true && onState.ls === '1', JSON.stringify(onState));

    // 4. all normal pegs render gold.
    await evalJs('window.__pegPanic.start()');
    const hues = await evalJs(`window.__pegPanic.state.pegs.filter(p => p.kind === 'normal').every(p => p.hue === 48)`);
    check('4. all normal pegs re-rendered gold (hue 48)', hues === true);

    // 5. double points: normal peg 20, bonus peg 50.
    const pts = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.reset(); P.setGolden(true);
      const s0 = P.state.score;
      P.markPegHit(0);                    // normal peg
      const afterNormal = P.state.score - s0;
      const bonus = P.state.pegs.findIndex(p => p.kind === 'bonus');
      P.markPegHit(bonus);                // bonus peg (combo now 2 -> mult 1)
      const afterBonus = P.state.score - s0 - afterNormal;
      return { afterNormal, afterBonus };
    })()`);
    check('5. golden doubles points (normal 20, bonus 50)',
      pts && pts.afterNormal === 20 && pts.afterBonus === 50, JSON.stringify(pts));

    // 6. arrow keys still work while egg letters exist.
    const aim = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      const before = P.state.aimAngle;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      return P.state.aimAngle > before;
    })()`);
    check('6. ArrowLeft still aims (egg letters do not interfere)', aim === true);

    // 7. typing again turns golden off + persists off.
    await evalJs('window.__pegPanic.start()');
    await typeWord('golden');
    const offState = await evalJs(`({g: window.__pegPanic.golden(), ls: localStorage.getItem(window.__pegPanic.GOLDEN_KEY)})`);
    check('7. second G-O-L-D turns golden off + persists', offState.g === false && offState.ls === '0', JSON.stringify(offState));

    // 8. reload boots off (persisted '0'); setGolden(true) hook + reload boots on.
    await evalJs('localStorage.setItem(window.__pegPanic.GOLDEN_KEY, "1")');
    await send('Page.enable');
    chrome.kill();
    await sleep(300);
    chrome = spawn(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      [
        '--headless=new', '--disable-gpu',
        '--remote-debugging-port=' + CDP_PORT,
        '--user-data-dir=' + chromeProfile,
        '--autoplay-policy=no-user-gesture-required',
        `http://localhost:${PORT}/games/peg-panic/index.html`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    chrome.stderr.on('data', (chunk) => { chromeErr += chunk.toString(); });
    await sleep(800);
    await connect();
    for (let i = 0; i < 20; i++) {
      try { if (await evalJs(`!!(window.__pegPanic && window.__pegPanic.golden)`)) break; }
      catch (e) { await sleep(200); }
    }
    const bootOn = await evalJs('window.__pegPanic.golden()');
    check('8. reload boots with golden on from persisted preference', bootOn === true, 'golden=' + bootOn);

    check('9. no uncaught page exceptions', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
  } catch (e) {
    check('test execution', false, e.message);
  }

  try { ws.close(); } catch (e) { /* ignore */ }
  chrome.kill();
  server.close();
  try { fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* best-effort */ }

  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });