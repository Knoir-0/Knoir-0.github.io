// Regression test for TT1: 2048 keydown handler must ignore auto-repeat
// events for M (mute), N (new game), and Z/Backspace (undo).
// Before the fix, holding M strobed mute, holding N restarted the game,
// and holding Z drained the undo stack.
// Usage: node smoke-2048-repeat.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8812;
const CDP = 9242;
const PROFILE = '/tmp/smoke-2048-repeat-profile';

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

    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/2048/index.html` });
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

    // ==================== TT1 regression ====================
    console.log('\n[TT1] 2048 key-repeat guards');

    // 1. Repeat 'm' must NOT strobe mute.
    const beforeM = await evalJs('window.__game2048.state().muted');
    for (let i = 0; i < 5; i++) await repeatKey('m', 'KeyM', 77);
    const afterM = await evalJs('window.__game2048.state().muted');
    check('1. Repeated "m" keydown does not toggle mute', afterM === beforeM, `muted ${beforeM} -> ${afterM}`);

    // 2. Non-repeat 'm' STILL toggles mute (guard is not too broad).
    await realKey('m', 'KeyM', 77);
    const afterRealM = await evalJs('window.__game2048.state().muted');
    check('2. Single "m" keydown still toggles mute', afterRealM !== beforeM, `muted ${afterM} -> ${afterRealM}`);

    // 3. Repeat 'n' must NOT restart the game.
    const setupN = await evalJs(`(() => {
      const g = window.__game2048;
      g.start();
      g.setGrid([[2, 2, 0, 0], [4, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
      g.move('left');
      return g.state();
    })()`);
    for (let i = 0; i < 5; i++) await repeatKey('n', 'KeyN', 78);
    const afterN = await evalJs('window.__game2048.state()');
    check(
      '3. Repeated "n" keydown does not restart the game',
      afterN.score === setupN.score && afterN.moves === setupN.moves && afterN.undoCount === setupN.undoCount,
      `score/moves/undo ${setupN.score}/${setupN.moves}/${setupN.undoCount} -> ${afterN.score}/${afterN.moves}/${afterN.undoCount}`
    );

    // 4. Repeat 'z'/Backspace must NOT drain the undo stack.
    for (let i = 0; i < 5; i++) await repeatKey('z', 'KeyZ', 90);
    for (let i = 0; i < 5; i++) await repeatKey('Backspace', 'Backspace', 8);
    const afterZ = await evalJs('window.__game2048.state()');
    check(
      '4. Repeated "z"/Backspace does not undo or drain undo stack',
      afterZ.score === setupN.score && afterZ.undoCount === setupN.undoCount && afterZ.moves === setupN.moves,
      `undoCount ${setupN.undoCount} -> ${afterZ.undoCount}, moves ${setupN.moves} -> ${afterZ.moves}`
    );

    // 5. Non-repeat 'z' STILL undoes (guard is not too broad).
    await realKey('z', 'KeyZ', 90);
    const afterRealZ = await evalJs('window.__game2048.state()');
    check(
      '5. Single "z" keydown still undoes',
      afterRealZ.undoCount === setupN.undoCount - 1 && afterRealZ.moves === setupN.moves - 1,
      `undoCount ${afterZ.undoCount} -> ${afterRealZ.undoCount}`
    );

    // 6. Repeated arrow keydown does not crash and move() no-ops cleanly.
    const beforeArrows = await evalJs('window.__game2048.state()');
    for (let i = 0; i < 3; i++) await repeatKey('ArrowLeft', 'ArrowLeft', 37);
    const afterArrows = await evalJs('window.__game2048.state()');
    check('6. Repeated arrow keydown handled without errors', afterArrows.state === beforeArrows.state, JSON.stringify({ beforeArrows, afterArrows }));

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();