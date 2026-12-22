// Headless regression smoke test for Neon Tetris.
// Target: "👻 Ghost Mode" easter egg — typing G-H-O-S-T during play makes the
// piece translucent + hue-cycling for 5s and doubles scoring; the sequence
// resets on wrong letters and is ignored while paused / already active.
// Usage: node smoke-tetris.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8791;
const GAME_URL = `http://127.0.0.1:${PORT}/games/tetris/index.html`;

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
    '--remote-debugging-port=9222', '--user-data-dir=/tmp/tetris-smoke-profile',
    '--window-size=1000,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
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
    // GOTCHA: synthetic keydown must be dispatched on `document` (game listens there).
    const pressKey = (code) => evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', bubbles: true, cancelable: true }))`);

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(1200);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));

    // 2. Start game
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('overlay hides after start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('state is playing', (await evalJs(`window.__tetris.state().state`)) === 'playing');

    // 3. Wrong letter resets the sequence
    await pressKey('KeyG');
    await pressKey('KeyZ'); // wrong -> resets
    await pressKey('KeyG');
    await pressKey('KeyZ'); // wrong again
    check('wrong letters do not activate ghost', await evalJs(`window.__tetris.ghostActive() === false`));

    // 4. Full sequence activates ghost mode
    for (const code of ['KeyG', 'KeyH', 'KeyO', 'KeyS', 'KeyT']) await pressKey(code);
    check('GHOST activates ghost mode', await evalJs(`window.__tetris.ghostActive() === true`));
    check('ghostT counting down from 5', (await evalJs(`window.__tetris.state().ghostT`)) > 4);

    // 5. Score multiplier: hard drop scores 2x while ghosting
    await evalJs(`window.__tetris.resetGhost()`);
    const beforeNormal = await evalJs(`window.__tetris.state().score`);
    await pressKey('Space'); // hard drop, normal
    const gainNormal = (await evalJs(`window.__tetris.state().score`)) - beforeNormal;
    check('normal hard drop scores (even)', gainNormal % 2 === 0 && gainNormal > 0, `gain=${gainNormal}`);
    await evalJs(`window.__tetris.ghost()`);
    const beforeGhost = await evalJs(`window.__tetris.state().score`);
    await pressKey('Space');
    const gainGhost = (await evalJs(`window.__tetris.state().score`)) - beforeGhost;
    check('ghost hard drop scores double', gainGhost === gainNormal * 2, `normal=${gainNormal} ghost=${gainGhost}`);

    // 6. Typing during ghost mode is ignored (no re-trigger)
    await evalJs(`window.__tetris.resetGhost()`);
    await evalJs(`window.__tetris.ghost()`);
    for (const code of ['KeyG', 'KeyH', 'KeyO', 'KeyS', 'KeyT']) await pressKey(code);
    const tAfter = await evalJs(`window.__tetris.state().ghostT`);
    check('sequence ignored while ghost already active', tAfter > 4, `ghostT=${tAfter}`);

    // 7. Sequence ignored while paused
    await evalJs(`window.__tetris.resetGhost()`);
    await pressKey('KeyP'); // pause
    check('paused', (await evalJs(`window.__tetris.state().state`)) === 'paused');
    for (const code of ['KeyG', 'KeyH', 'KeyO', 'KeyS', 'KeyT']) await pressKey(code);
    check('sequence ignored while paused', await evalJs(`window.__tetris.ghostActive() === false`));
    await pressKey('KeyP'); // resume
    check('resumed', (await evalJs(`window.__tetris.state().state`)) === 'playing');

    // 8. Ghost decays back to normal after the timer expires
    await evalJs(`window.__tetris.ghost()`);
    await sleep(5300);
    check('ghost expires after ~5s', await evalJs(`window.__tetris.ghostActive() === false`));
    check('no runtime errors during the session', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    ws.close();
    chrome.kill();
    srv.close();
    process.exit(failed ? 1 : 0);
  } catch (err) {
    console.error('SMOKE ERROR:', err);
    try { chrome.kill(); srv.close(); } catch {}
    process.exit(1);
  }
})();