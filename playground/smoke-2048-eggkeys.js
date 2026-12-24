// Regression test for BUG-2048-1: easter-egg letter keys must be consumed while a
// secret word (RAINBOW / CHICKEN) is partially typed, so 'A'/'W'/'N' etc. do not
// fall through to tile movement or startGame().
// Usage: node smoke-2048-eggkeys.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8815;
const CDP = 9245;
const PROFILE = '/tmp/smoke-2048-eggkeys-profile';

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

    const realKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };

    console.log('\n[REG] 2048 egg-key consumption (BUG-2048-1)');

    // ==================== BUG-2048-1: egg keys consumed ====================
    // Grid: two 2s side by side. A left move merges them (score 4).
    const setupGrid = () => evalJs(
      'window.__game2048.start(); window.__game2048.resetRainbow(); window.__game2048.resetChicken();' +
      'window.__game2048.setGrid([[2,2,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]]); true');

    // 1. Typing 'R' then 'A' (RAINBOW partial) must NOT move tiles.
    await setupGrid();
    let moves0 = (await evalJs('window.__game2048.state().moves'));
    await realKey('r', 'KeyR', 82);
    await realKey('a', 'KeyA', 65);
    let st = await evalJs('({moves: window.__game2048.state().moves, score: window.__game2048.state().score})');
    check('1. R->A partial word: no move, no merge', st.moves === moves0 && st.score === 0, JSON.stringify(st));

    // 2. Continue RAINB-O-W; final 'W' must NOT move up, but egg must activate.
    for (const [k, c, n] of [['i','KeyI',73],['n','KeyN',78],['b','KeyB',66],['o','KeyO',79],['w','KeyW',87]]) await realKey(k, c, n);
    st = await evalJs('({moves: window.__game2048.state().moves, score: window.__game2048.state().score, active: window.__game2048.rainbowActive()})');
    check('2. RAINBOW completes: activated, no move/restart from W or N', st.moves === moves0 && st.score === 0 && st.active === true, JSON.stringify(st));

    // 3. Typing CHICKEN: final 'N' must NOT restart the game (score preserved).
    await setupGrid();
    moves0 = (await evalJs('window.__game2048.state().moves'));
    for (const [k, c, n] of [['c','KeyC',67],['h','KeyH',72],['i','KeyI',73],['c','KeyC',67],['k','KeyK',75],['e','KeyE',69],['n','KeyN',78]]) await realKey(k, c, n);
    st = await evalJs('({moves: window.__game2048.state().moves, score: window.__game2048.state().score, active: window.__game2048.chickenActive(), cls: document.body.classList.contains("chicken-mode")})');
    check('3. CHICKEN completes: active, no restart from N, moves preserved', st.moves === moves0 && st.active === true && st.cls === true, JSON.stringify(st));

    // 4. Outside a word, keys still work: 'a' moves left and merges.
    await setupGrid();
    await evalJs('window.__game2048.resetRainbow(); window.__game2048.resetChicken(); true');
    moves0 = (await evalJs('window.__game2048.state().moves'));
    await realKey('a', 'KeyA', 65);
    st = await evalJs('({moves: window.__game2048.state().moves, score: window.__game2048.state().score})');
    check('4. No-seq "a" still moves + merges (movement intact)', st.moves === moves0 + 1 && st.score === 4, JSON.stringify(st));

    // 5. 'n' outside a word still restarts.
    await setupGrid();
    await evalJs('window.__game2048.resetRainbow(); window.__game2048.resetChicken(); true');
    await realKey('a', 'KeyA', 65); // merge, score 4
    await realKey('n', 'KeyN', 78); // restart -> score 0
    st = await evalJs('window.__game2048.state().score');
    check('5. No-seq "n" still restarts (score cleared)', st === 0, `score ${st}`);

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();