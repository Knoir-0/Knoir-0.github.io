// Regression test for FR13: Snake auto-pause on window blur / visibilitychange.
// Before the fix, windowing-over with the page visible left the snake stepping
// and a run could die with no player input; blur/hidden events did nothing.
// Usage: node smoke-snake-blur.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8814;
const CDP = 9245;
const PROFILE = '/tmp/smoke-snake-blur-profile';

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

    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/snake/index.html` });
    await sleep(600);

    const realKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };

    // ==================== FR13: blur auto-pause ====================
    console.log('\n[FR13] snake blur / visibilitychange auto-pause');

    // 1. Blur while running auto-pauses.
    await evalJs(`window.__snake.start()`);
    check('1. Boots into running state', (await evalJs('window.__snake.state()')).state === 'running');
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('2. blur while running auto-pauses', (await evalJs('window.__snake.state()')).state === 'paused');
    check('3. Paused overlay visible', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));

    // 2. Head frozen across frames while paused.
    const headA = await evalJs('window.__snake.head()');
    await sleep(400);
    const headB = await evalJs('window.__snake.head()');
    check('4. Head frozen while paused', headA.x === headB.x && headA.y === headB.y, `${JSON.stringify(headA)} -> ${JSON.stringify(headB)}`);

    // 3. Score preserved through the pause: resume, eat one apple, then blur.
    await realKey('p', 'KeyP', 80); // resume
    await evalJs(`(function () {
      var s = window.__snake.state();
      var targetY = s.head.y > 10 ? 2 : 17;
      window.__snake.queueDir(s.head.y > 10 ? 'up' : 'down');
      for (var i = 0; i < 20 && window.__snake.state().head.y !== targetY; i++) window.__snake.stepTick();
      s = window.__snake.state();
      var x = s.head.x > 10 ? s.head.x - 1 : s.head.x + 1;
      window.__snake.setFoodAt(x, targetY);
      window.__snake.queueDir(s.head.x > 10 ? 'left' : 'right');
      for (var j = 0; j < 3; j++) window.__snake.stepTick();
      return true;
    })()`);
    const scoreAfterEat = (await evalJs('window.__snake.state()')).score;
    check('5. Score accrues before blur pause (test setup)', scoreAfterEat > 0, `score=${scoreAfterEat}`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    const preserved = await evalJs('window.__snake.state()');
    check('6. Score preserved exactly through blur pause',
      preserved.state === 'paused' && preserved.score === scoreAfterEat,
      `state=${preserved.state}, score=${preserved.score}, expected=${scoreAfterEat}`);

    // 4. Blur while paused is a no-op (does not resume).
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('7. blur while paused is a no-op', (await evalJs('window.__snake.state()')).state === 'paused');

    // 5. Fresh KeyP resumes with score intact.
    await realKey('p', 'KeyP', 80);
    const afterResume = await evalJs('window.__snake.state()');
    check('8. Fresh KeyP resumes with score intact', afterResume.state === 'running' && afterResume.score === scoreAfterEat, `state=${afterResume.state}, score=${afterResume.score}`);

    // 6. visibilitychange while hidden auto-pauses too.
    await evalJs(`window.__snake.start()`); // fresh run -> ready-to-go
    await evalJs(`Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'));`);
    check('9. visibilitychange(hidden) auto-pauses', (await evalJs('window.__snake.state()')).state === 'paused');
    await evalJs(`delete document.visibilityState; delete document.hidden; true`);

    // 7. Resume via the paused-aware overlay button.
    await evalJs(`document.getElementById('overlay-button').click()`);
    check('10. Overlay Resume button resumes', (await evalJs('window.__snake.state()')).state === 'running');

    // 8. Blur in ready/over states is a no-op.
    await evalJs(`window.__snake.setSpeed('chill'); window.__snake.start(); window.__snake.setFoodAt(19, 19); window.__snake.queueDir('up'); for (var i = 0; i < 30; i++) window.__snake.stepTick(); true`);
    check('11. Crash check: game over reached', (await evalJs('window.__snake.state()')).state === 'over');
    await evalJs(`window.__snake.setSpeed('normal'); true`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('12. blur while ready is a no-op', (await evalJs('window.__snake.state()')).state === 'ready');
    await evalJs(`window.__snake.start(); window.__snake.setFoodAt(19, 19); window.__snake.queueDir('up'); for (var i = 0; i < 30; i++) window.__snake.stepTick(); true`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('13. blur while over is a no-op', (await evalJs('window.__snake.state()')).state === 'over');

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();