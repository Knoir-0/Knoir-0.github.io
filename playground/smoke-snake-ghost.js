// Regression test for the SNAKE GHOST MODE easter egg: typing H-O-O-V-E-R
// toggles ghost mode — translucent snake + wall-phasing (wrap) in classic
// mode, persisted via localStorage key 'snake-ghost'.
// Usage: node smoke-snake-ghost.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8816;
const CDP = 9246;
const PROFILE = '/tmp/smoke-snake-ghost-profile';

function serve() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css' };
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

    console.log('\n[EGG] snake ghost mode (H-O-O-V-E-R)');

    // 1. Boot state: ghost off by default (fresh profile).
    let st = await evalJs('window.__snake.state()');
    check('1. Boot: ghost mode off', st.ghostMode === false, JSON.stringify(st.ghostMode));

    // 2. Partial word (H-O-O) must NOT toggle.
    for (const [k, c, n] of [['h','KeyH',72],['o','KeyO',79],['o','KeyO',79]]) await realKey(k, c, n);
    st = await evalJs('window.__snake.state()');
    check('2. Partial H-O-O: no toggle', st.ghostMode === false);

    // 3. Wrong letter resets sequence; then complete HOVER.
    await realKey('x', 'KeyX', 88);
    for (const [k, c, n] of [['h','KeyH',72],['o','KeyO',79],['o','KeyO',79],['v','KeyV',86],['e','KeyE',69],['r','KeyR',82]]) await realKey(k, c, n);
    st = await evalJs('({ghost: window.__snake.state().ghostMode, ls: localStorage.getItem("snake-ghost")})');
    check('3. HOVER completes: ghost on + persisted', st.ghost === true && st.ls === '1', JSON.stringify(st));

    // 4. Ghost mode wall-phasing in classic mode: steer up into top wall,
    //    step must wrap (not crash).
    await evalJs('window.__snake.start(); window.__snake.setFoodAt(19, 19); window.__snake.queueDir("up"); true');
    // Run steps until head reaches row 0, then one more step wraps to row 19.
    st = await evalJs(`(function () {
      var wrapped = false, crashed = false;
      for (var i = 0; i < 30; i++) {
        window.__snake.stepTick();
        var s = window.__snake.state();
        if (s.state === 'over') { crashed = true; break; }
        if (s.head.y === 18) { wrapped = true; break; }
      }
      return { wrapped: wrapped, crashed: crashed, state: window.__snake.state().state };
    })()`);
    check('4. Ghost wrap through top wall (no crash)', st.wrapped === true && st.crashed === false, JSON.stringify(st));

    // 5. Control mode: wall collision still crashes with ghost off.
    await evalJs('window.__snake.setGhost(false); window.__snake.start(); window.__snake.setFoodAt(19, 19); window.__snake.queueDir("up"); true');
    st = await evalJs(`(function () {
      for (var i = 0; i < 30; i++) {
        window.__snake.stepTick();
        if (window.__snake.state().state === 'over') return true;
      }
      return false;
    })()`);
    check('5. Ghost off: wall still crashes (classic intact)', st === true);

    // 6. Toggling again turns ghost off + clears localStorage.
    await evalJs('window.__snake.setGhost(true); true');
    await realKey('x', 'KeyX', 88); // reset progress
    for (const [k, c, n] of [['h','KeyH',72],['o','KeyO',79],['o','KeyO',79],['v','KeyV',86],['e','KeyE',69],['r','KeyR',82]]) await realKey(k, c, n);
    st = await evalJs('({ghost: window.__snake.state().ghostMode, ls: localStorage.getItem("snake-ghost")})');
    check('6. Second HOVER toggles off + persisted', st.ghost === false && st.ls === '0', JSON.stringify(st));

    // 7. Persistence across reload.
    await evalJs('window.__snake.setGhost(true); true');
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/snake/index.html` });
    await sleep(600);
    st = await evalJs('window.__snake.state()');
    check('7. Ghost mode persists across reload', st.ghostMode === true);

    // 8. Egg letters don't break movement: 'a' still turns (state stays running).
    await evalJs('window.__snake.start(); true');
    await realKey('a', 'KeyA', 65);
    await realKey('s', 'KeyS', 83);
    st = await evalJs('window.__snake.state()');
    check('8. Egg letters no side effects on controls', st.state === 'running');

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();