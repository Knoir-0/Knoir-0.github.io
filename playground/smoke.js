// Headless smoke test for Neon Invaders using Chromium via CDP.
// Usage: node smoke.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8791;
const GAME_URL = `http://127.0.0.1:${PORT}/games/neon-invaders/index.html`;

function serve() {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(__dirname, req.url === '/' ? 'index.html' : req.url);
      require('fs').readFile(p, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'text/plain' });
        res.end(data);
      });
    }).listen(PORT, () => resolve(srv));
  });
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9222', '--user-data-dir=/tmp/ni-smoke-profile',
    '--window-size=800,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    // Wait for CDP
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson('http://127.0.0.1:9222/json'); break; } catch {}
    }
    if (!targets) throw new Error('CDP not reachable');
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value).join(' '));
      }
    };
    await new Promise((r) => (ws.onopen = r));
    const send = (method, params = {}) =>
      new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) errors.push(r.result.exceptionDetails.exception?.description || 'eval error');
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(1200);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Page loaded, canvas present, no boot errors
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('canvas present', await evalJs(`!!document.getElementById('board')`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));

    // 2. Start the game via overlay button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('overlay hides after start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));

    // 3. Hold fire for 2.5s and check bullets get created / score can change.
    //    Simulate Space keydown.
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }))`);
    await sleep(2500);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }))`);
    const scoreAfterFire = await evalJs(`parseInt(document.getElementById('score').textContent, 10)`);
    check('firing produces score (bullets reach enemies)', scoreAfterFire > 0, `score=${scoreAfterFire}`);

    // 4. Movement: hold ArrowLeft, player should move (check via canvas pixel? use internal? not exposed).
    //    Instead check no errors during movement.
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', bubbles: true }))`);
    await sleep(600);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowLeft', bubbles: true }))`);

    // 5. Pause / resume
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true }))`);
    await sleep(200);
    check('pause shows overlay', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('resume hides overlay', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));

    // 6. Bank key doesn't crash
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', bubbles: true }))`);
    await sleep(200);

    // 7. Let the game run 5 more seconds with fire held to exercise enemy fire, collisions, wave logic.
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }))`);
    await sleep(5000);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }))`);

    check('no runtime errors during 8s of play', errors.length === 0, errors.join(' | '));

    // 8. HUD sanity
    check('wave HUD numeric', await evalJs(`/^\\d+$/.test(document.getElementById('wave').textContent)`));
    check('lives rendered', await evalJs(`document.getElementById('lives').children.length > 0`));
    check('combo label rendered', await evalJs(`/Combo/.test(document.getElementById('combo-label').textContent)`));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'SMOKE OK' : `SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });