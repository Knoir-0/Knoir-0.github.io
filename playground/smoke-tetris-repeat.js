// Headless regression smoke test for Neon Tetris — BUG-TETRIS-2.
// The keydown handler must ignore OS key repeat for harmful actions:
//   - repeat Space must NOT hard-drop (score farm / rapid self-destruct)
//   - repeat KeyP/Escape must NOT toggle pause (overlay flicker)
// while standard DAS movement (repeat arrow keydowns) must still work.
// Usage: node smoke-tetris-repeat.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8793;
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
    '--remote-debugging-port=9223', '--user-data-dir=/tmp/tetris-repeat-smoke-profile',
    '--window-size=1000,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson('http://127.0.0.1:9223/json'); break; } catch {}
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
    const pressKey = (code, repeat = false) => evalJs(
      `document.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', repeat: ${repeat}, bubbles: true, cancelable: true }))`
    );

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(1200);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot + start
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('state is playing', (await evalJs(`window.__tetris.state().state`)) === 'playing');

    // 2. Repeat Space does NOT hard-drop
    const before = await evalJs('window.__tetris.state()');
    const pieceBefore = await evalJs('window.__tetris.piece()');
    await pressKey('Space', true); // repeat: true — OS key repeat
    const after = await evalJs('window.__tetris.state()');
    check('repeat Space does not change score', after.score === before.score, `before=${before.score} after=${after.score}`);
    check('repeat Space does not lock a piece (state still playing)', after.state === 'playing');
    const pieceAfter = await evalJs('window.__tetris.piece()');
    check('repeat Space leaves the active piece untouched',
      JSON.stringify(pieceBefore) === JSON.stringify(pieceAfter),
      `before=${JSON.stringify(pieceBefore)} after=${JSON.stringify(pieceAfter)}`);

    // 3. Fresh Space still hard-drops
    await pressKey('Space', false);
    const afterFresh = await evalJs('window.__tetris.state()');
    check('fresh Space still hard-drops (score increased)', afterFresh.score > after.score, `score=${afterFresh.score}`);
    await sleep(100);

    // 4. Repeat KeyP does NOT toggle pause; fresh KeyP does
    await pressKey('KeyP', true);
    check('repeat KeyP does not pause', (await evalJs(`window.__tetris.state().state`)) === 'playing');
    await pressKey('KeyP', false);
    check('fresh KeyP pauses', (await evalJs(`window.__tetris.state().state`)) === 'paused');
    await pressKey('KeyP', true);
    check('repeat KeyP does not resume', (await evalJs(`window.__tetris.state().state`)) === 'paused');
    await pressKey('KeyP', false);
    check('fresh KeyP resumes', (await evalJs(`window.__tetris.state().state`)) === 'playing');

    // 5. Repeat Escape does NOT toggle pause; fresh Escape does
    await pressKey('Escape', true);
    check('repeat Escape does not pause', (await evalJs(`window.__tetris.state().state`)) === 'playing');
    await pressKey('Escape', false);
    check('fresh Escape pauses', (await evalJs(`window.__tetris.state().state`)) === 'paused');
    await pressKey('Escape', false);
    check('fresh Escape resumes', (await evalJs(`window.__tetris.state().state`)) === 'playing');

    // 6. Holding arrows (DAS) still moves — repeat keydowns must NOT be gated
    const xBefore = (await evalJs('window.__tetris.piece()')).x;
    for (let i = 0; i < 3; i++) await pressKey('ArrowLeft', true); // repeat: true
    await sleep(50);
    const xAfter = (await evalJs('window.__tetris.piece()')).x;
    check('held ArrowLeft (repeat) still moves the piece', xAfter < xBefore, `x ${xBefore} -> ${xAfter}`);

    // 7. Game still plays on afterwards (no latched/broken state)
    check('game still playing after all repeat checks', (await evalJs(`window.__tetris.state().state`)) === 'playing');
    check('no JS errors during run', errors.length === 0, errors.join(' | '));

    // ---- report ----
    let pass = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (r.ok) pass++;
    }
    console.log(`\n${pass}/${results.length} checks passed`);
    console.log(pass === results.length ? 'TETRIC REPEAT SMOKE PASS' : 'TETRIS REPEAT SMOKE FAIL');
    ws.close();
  } finally {
    try { chrome.kill(); } catch {}
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });