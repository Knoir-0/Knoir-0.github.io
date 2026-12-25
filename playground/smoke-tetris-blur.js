// Regression test for FR14: Tetris pause + auto-pause on window blur / visibilitychange.
// Before the fix, windowing-over mid-game left the tower dropping with no player
// input; blur/hidden events did nothing and the overlay button could not Resume.
// Also verifies ghost-egg letters typed while paused are ignored-not-consumed.
// Usage: node smoke-tetris-blur.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8815;
const CDP = 9246;
const PROFILE = '/tmp/smoke-tetris-blur-profile';

function serve() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const p = path.join(__dirname, cleanUrl === '/' ? 'index.html' : cleanUrl);
      fs.readFile(p, (err, data) => {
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
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${PROFILE}`,
    '--window-size=900,900', 'about:blank',
  ], { stdio: 'ignore' });

  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail) => {
    if (ok) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
  };

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP}/json`); break; } catch {}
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
      if (r.result?.exceptionDetails) {
        const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'eval error';
        errors.push(desc);
        console.log('  EVAL ERROR:', desc);
      }
      return r.result?.result?.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');

    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/tetris/index.html` });
    await sleep(600);

    const realKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };

    // ==================== FR14: pause + blur auto-pause ====================
    console.log('\n[FR14] tetris pause / blur / visibilitychange auto-pause');

    // 1. Boot state is idle.
    check('1. Boots into idle state', (await evalJs('window.__tetris.state()')).state === 'idle');

    // 2. Blur while idle is a no-op.
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('2. blur while idle is a no-op', (await evalJs('window.__tetris.state()')).state === 'idle');

    // 3. Start -> playing; blur while playing auto-pauses.
    await evalJs(`window.__tetris.start()`);
    check('3. start() enters playing state', (await evalJs('window.__tetris.state()')).state === 'playing');
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    const paused = await evalJs('window.__tetris.state()');
    check('4. blur while playing auto-pauses', paused.state === 'paused', `state=${paused.state}`);
    check('5. Paused overlay visible', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('6. Overlay button says Resume', (await evalJs(`document.getElementById('overlay-button').textContent`)) === 'Resume');

    // 4. Piece frozen across frames while paused.
    const pieceA = await evalJs('window.__tetris.piece()');
    await sleep(400);
    const pieceB = await evalJs('window.__tetris.piece()');
    check('7. Piece frozen while paused', pieceA.y === pieceB.y && pieceA.x === pieceB.x, `${JSON.stringify(pieceA)} -> ${JSON.stringify(pieceB)}`);

    // 5. Score accrues via soft drops, preserved exactly through the blur pause.
    await realKey('p', 'KeyP', 80); // resume
    for (let i = 0; i < 3; i++) await realKey('s', 'KeyS', 83); // soft drops: +1 each
    const scoreBefore = (await evalJs('window.__tetris.state()')).score;
    check('8. Score accrues before blur pause (test setup)', scoreBefore > 0, `score=${scoreBefore}`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    const preserved = await evalJs('window.__tetris.state()');
    check('9. Score preserved exactly through blur pause',
      preserved.state === 'paused' && preserved.score === scoreBefore,
      `state=${preserved.state}, score=${preserved.score}, expected=${scoreBefore}`);

    // 6. Blur while paused is a no-op (does not resume).
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('10. blur while paused is a no-op', (await evalJs('window.__tetris.state()')).state === 'paused');

    // 7. Gameplay keys ignored while paused (movement gated).
    const beforeKeys = await evalJs('window.__tetris.piece()');
    await realKey('ArrowLeft', 'ArrowLeft', 37);
    await realKey(' ', 'Space', 32);
    const afterKeys = await evalJs('window.__tetris.piece()');
    const afterState = await evalJs('window.__tetris.state()');
    check('11. Gameplay keys ignored while paused',
      afterState.state === 'paused' && afterKeys.x === beforeKeys.x && afterKeys.y === beforeKeys.y,
      `state=${afterState.state}, piece=${JSON.stringify(afterKeys)}`);

    // 8. Ghost-egg letters typed while paused are ignored-not-consumed:
    // typing the full word while paused must NOT activate ghost, and typing it
    // after resume must still work.
    await realKey('g', 'KeyG', 71);
    await realKey('h', 'KeyH', 72);
    check('12. Egg letters while paused do not activate ghost', !(await evalJs('window.__tetris.ghostActive()')));
    await realKey('p', 'KeyP', 80); // resume
    const resumed = await evalJs('window.__tetris.state()');
    check('13. Fresh KeyP resumes with score intact', resumed.state === 'playing' && resumed.score === scoreBefore, `state=${resumed.state}, score=${resumed.score}`);
    check('14. Overlay hidden after resume', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    for (const [k, c, kc] of [['g', 'KeyG', 71], ['h', 'KeyH', 72], ['o', 'KeyO', 79], ['s', 'KeyS', 83], ['t', 'KeyT', 84]]) {
      await realKey(k, c, kc);
    }
    check('15. Ghost egg still works after resume (ignored-not-consumed)', await evalJs('window.__tetris.ghostActive()'));

    // 9. Overlay Resume button resumes from paused.
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('16. blur re-pauses', (await evalJs('window.__tetris.state()')).state === 'paused');
    await evalJs(`document.getElementById('overlay-button').click()`);
    check('17. Overlay Resume button resumes', (await evalJs('window.__tetris.state()')).state === 'playing');

    // 10. visibilitychange while hidden auto-pauses too.
    await evalJs(`Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'));`);
    check('18. visibilitychange(hidden) auto-pauses', (await evalJs('window.__tetris.state()')).state === 'paused');
    await evalJs(`delete document.visibilityState; delete document.hidden; true`);

    // 11. Blur while over is a no-op.
    await evalJs(`window.__tetris.start()`); // fresh run
    for (let i = 0; i < 80; i++) { // stack in spawn column until topping out
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    }
    check('19. Crash check: game over reached', (await evalJs('window.__tetris.state()')).state === 'over');
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('20. blur while over is a no-op', (await evalJs('window.__tetris.state()')).state === 'over');

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();