// Easter egg smoke test: 🌈 Rainbow Mode in games/2048 (type R-A-I-N-B-O-W mid-game).
// Checks: word activation, wrong-letter reset, re-activation while active is ignored,
// hook-driven activation + expiry, and no page errors.
// Usage: node smoke-2048-rainbow.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8813;
const CDP = 9243;
const PROFILE = '/tmp/smoke-2048-rainbow-profile';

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

    // Helper: dispatch a real keydown through the pipeline (game listens on document).
    const realKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };

    // ==================== 🌈 Rainbow Mode ====================
    console.log('\n[EE] 2048 Rainbow Mode');

    // Start a game and make sure it's not already in rainbow mode.
    await evalJs('window.__game2048.start(); window.__game2048.resetRainbow(); true');

    // 1. Incomplete word does nothing.
    for (const [k, c, n] of [['r','KeyR',82],['a','KeyA',65],['i','KeyI',73],['n','KeyN',78]]) await realKey(k, c, n);
    const s1 = await evalJs('window.__game2048.rainbowActive()');
    check('1. Partial word does not activate rainbow', s1 === false);

    // 2. Complete the word -> activated.
    for (const [k, c, n] of [['b','KeyB',66],['o','KeyO',79],['w','KeyW',87]]) await realKey(k, c, n);
    const s2 = await evalJs('({active: window.__game2048.rainbowActive(), cls: document.body.classList.contains("rainbow-mode"), confetti: document.querySelectorAll(".rainbow-confetti").length})');
    check('2. RAINBOW activates mode + body class + confetti', s2.active === true && s2.cls === true && s2.confetti > 0, JSON.stringify(s2));

    // 3. While active, finishing the word again is ignored (no crash, stays active).
    for (const [k, c, n] of [['r','KeyR',82],['a','KeyA',65],['i','KeyI',73],['n','KeyN',78],['b','KeyB',66],['o','KeyO',79],['w','KeyW',87]]) await realKey(k, c, n);
    const s3 = await evalJs('window.__game2048.rainbowActive()');
    check('3. Re-completing word while active is a no-op', s3 === true);

    // 4. Wrong letter resets the sequence (type RAINB then X -> inactive after fresh RAINBOW fails).
    await evalJs('window.__game2048.resetRainbow(); true');
    for (const [k, c, n] of [['r','KeyR',82],['a','KeyA',65],['i','KeyI',73],['n','KeyN',78],['b','KeyB',66],['x','KeyX',88]]) await realKey(k, c, n);
    for (const [k, c, n] of [['a','KeyA',65],['i','KeyI',73],['n','KeyN',78],['b','KeyB',66],['o','KeyO',79],['w','KeyW',87]]) await realKey(k, c, n);
    const s4 = await evalJs('window.__game2048.rainbowActive()');
    check('4. Wrong letter resets sequence (RAINB+X then AINBOW stays off)', s4 === false);

    // 5. Hook activation, then real-time expiry after ~6s.
    await evalJs('window.__game2048.rainbow(); true');
    const s5a = await evalJs('window.__game2048.rainbowActive()');
    await sleep(6500);
    const s5b = await evalJs('({active: window.__game2048.rainbowActive(), cls: document.body.classList.contains("rainbow-mode")})');
    check('5. Hook activates and mode expires after ~6s', s5a === true && s5b.active === false && s5b.cls === false, JSON.stringify({ s5a, s5b }));

    // 6. Rainbow letters do not break gameplay (moves still work).
    await evalJs('window.__game2048.resetRainbow(); window.__game2048.start(); window.__game2048.setGrid([[2,2,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]]); true');
    await evalJs('window.__game2048.move("left"); window.__game2048.state().score');
    const s6 = await evalJs('window.__game2048.state().score');
    check('6. Gameplay unaffected after easter egg code path', s6 >= 4, `score ${s6}`);

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();