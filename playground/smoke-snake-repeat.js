// Regression test for BUG-SNAKE-1: Snake keydown handler must ignore
// OS auto-repeat events for 'm' (mute) and 'p'/'Escape' (pause).
// Before the fix, holding M flipped mute ~30x/s with a localStorage write
// per flip, and holding P/Escape strobed running<->paused with overlay churn.
// Usage: node smoke-snake-repeat.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8813;
const CDP = 9243;
const PROFILE = '/tmp/smoke-snake-repeat-profile';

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

    // Helper: dispatch one (auto-repeat) keydown through the real event pipeline.
    const repeatKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, autoRepeat: true });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };
    const realKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };

    // Boot into a running game.
    await evalJs(`window.__snake.start()`);
    const boot = await evalJs('window.__snake.state()');
    check('1. __snake.start() boots into running state', boot.state === 'running', `state=${boot.state}`);

    // ==================== BUG-SNAKE-1 regression ====================
    console.log('\n[BUG-SNAKE-1] snake key-repeat guards');

    // 1. Repeated 'p' must NOT strobe pause.
    for (let i = 0; i < 5; i++) await repeatKey('p', 'KeyP', 80);
    const afterRepeatP = await evalJs('window.__snake.state()');
    check('1. Repeated "p" keydown does not pause the game', afterRepeatP.state === 'running', `state -> ${afterRepeatP.state}`);

    // 2. Fresh 'p' still pauses (guard is not too broad).
    await realKey('p', 'KeyP', 80);
    const afterRealP = await evalJs('window.__snake.state()');
    check('2. Single "p" keydown still pauses', afterRealP.state === 'paused', `state -> ${afterRealP.state}`);

    // 3. Repeated 'p' while paused must NOT resume.
    for (let i = 0; i < 5; i++) await repeatKey('p', 'KeyP', 80);
    const afterRepeatP2 = await evalJs('window.__snake.state()');
    check('3. Repeated "p" keydown while paused does not resume', afterRepeatP2.state === 'paused', `state -> ${afterRepeatP2.state}`);

    // 4. Fresh 'p' resumes.
    await realKey('p', 'KeyP', 80);
    const afterRealP2 = await evalJs('window.__snake.state()');
    check('4. Single "p" keydown resumes', afterRealP2.state === 'running', `state -> ${afterRealP2.state}`);

    // 5. Repeated 'Escape' must NOT strobe pause either.
    for (let i = 0; i < 5; i++) await repeatKey('Escape', 'Escape', 27);
    const afterRepeatEsc = await evalJs('window.__snake.state()');
    check('5. Repeated "Escape" keydown does not pause', afterRepeatEsc.state === 'running', `state -> ${afterRepeatEsc.state}`);

    // 6. Repeated 'm' must NOT strobe mute or re-persist.
    const beforeM = await evalJs('window.__snake.state().muted');
    const lsBeforeM = await evalJs(`localStorage.getItem('snake-muted')`);
    for (let i = 0; i < 5; i++) await repeatKey('m', 'KeyM', 77);
    const afterRepeatM = await evalJs('window.__snake.state().muted');
    const lsAfterRepeatM = await evalJs(`localStorage.getItem('snake-muted')`);
    check('6. Repeated "m" keydown does not toggle mute', afterRepeatM === beforeM, `muted ${beforeM} -> ${afterRepeatM}`);
    check('7. Repeated "m" keydown does not rewrite localStorage', lsAfterRepeatM === lsBeforeM, `ls ${lsBeforeM} -> ${lsAfterRepeatM}`);

    // 8. Fresh 'm' still toggles mute + persists.
    await realKey('m', 'KeyM', 77);
    const afterRealM = await evalJs('window.__snake.state().muted');
    const lsAfterRealM = await evalJs(`localStorage.getItem('snake-muted')`);
    check('8. Single "m" keydown still toggles mute + persists', afterRealM !== beforeM && lsAfterRealM === (afterRealM ? '1' : '0'), `muted ${afterRepeatM} -> ${afterRealM}, ls=${lsAfterRealM}`);

    // 9. Held arrow (repeat: true) is handled without errors; game keeps running.
    for (let i = 0; i < 3; i++) await repeatKey('ArrowUp', 'ArrowUp', 38);
    const afterArrows = await evalJs('window.__snake.state()');
    check('9. Repeated arrow keydown handled without errors', afterArrows.state === 'running', `state -> ${afterArrows.state}`);

    // 10. Fresh arrow keydown still turns (guard is not too broad).
    await realKey('ArrowUp', 'ArrowUp', 38);
    const afterRealArrow = await evalJs('window.__snake.state()');
    check('10. Single "ArrowUp" keydown still queues a turn', afterRealArrow.state === 'running' && afterRealArrow.queueLen >= 1, `queueLen=${afterRealArrow.queueLen}`);

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();