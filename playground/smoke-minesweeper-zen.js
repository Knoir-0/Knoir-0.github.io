// Headless smoke test for the ZEN MODE easter egg in games/minesweeper.
// Usage: node smoke-minesweeper-zen.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8821;
const CDP_PORT = 9251;
const GAME_URL = `http://127.0.0.1:${PORT}/games/minesweeper/index.html`;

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
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/minesweeper-zen-smoke-profile',
    '--window-size=900,800', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; } catch {}
    }
    if (!targets) throw new Error('CDP not reachable');
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    const results = [];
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
    const check = (name, ok, extra) => results.push({ name, ok: !!ok, extra });
    const typeKey = async (key) => {
      const kc = key.toUpperCase();
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: 'Key' + kc, windowsVirtualKeyCode: kc.charCodeAt(0) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: 'Key' + kc, windowsVirtualKeyCode: kc.charCodeAt(0) });
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposes zen API', await evalJs(
      `!!window.__minesweeper && typeof window.__minesweeper.zen === 'function' &&
       typeof window.__minesweeper.zenActive === 'function'`));

    // 1. Partial word does nothing
    await typeKey('Z');
    await typeKey('E');
    check('partial word ZE does not activate zen', await evalJs(`window.__minesweeper.state().zen === 0`));

    // 2. Wrong letter resets
    await typeKey('X');
    await typeKey('E');
    check('wrong letter resets sequence (X kills ZE)', await evalJs(`window.__minesweeper.state().zen === 0`));

    // 3. Full word activates
    for (const k of ['Z', 'E', 'N']) await typeKey(k);
    check('full Z-E-N activates zen mode', await evalJs(`window.__minesweeper.state().zen >= 13`));
    check('body gets zen-mode class', await evalJs(`document.body.classList.contains('zen-mode')`));

    // 4. Clicking a mine in zen mode blooms it instead of exploding
    // 4. Clicking a mine in zen mode blooms it instead of exploding.
    // (reveal starts the timer, which the zen countdown rides on, so do
    // this BEFORE the timer-refresh check; reset clears zen so re-arm after.)
    await evalJs(`window.__minesweeper.reset();
      window.__minesweeper.zen();
      window.__minesweeper.placeKnownBoard([0, 1, 2]);
      window.__minesweeper.reveal(0);`);
    check('mine click in zen mode does NOT end the game', await evalJs(`
      window.__minesweeper.state().over === false`));
    check('mine cell blooms into a flower', await evalJs(
      `document.querySelectorAll('.cell')[0].textContent !== '' &&
       document.querySelectorAll('.cell')[0].classList.contains('zen-pop')`));

    // 5. Re-typing while active does not refresh the timer
    // (reveal a safe cell first so the timer runs and zen ticks down)
    await evalJs(`window.__minesweeper.reset();
      window.__minesweeper.zen();
      window.__minesweeper.placeKnownBoard([0]);
      window.__minesweeper.reveal(1);`);
    const t1 = await evalJs(`window.__minesweeper.state().zen`);
    await sleep(1200);
    for (const k of ['Z', 'E', 'N']) await typeKey(k);
    const t2 = await evalJs(`window.__minesweeper.state().zen`);
    check('re-typing while active does not refresh timer', t2 < t1, `t1=${t1} t2=${t2}`);

    // 6. Zen expires via reset; mines hurt again after
    await evalJs(`window.__minesweeper.resetZen()`);
    check('resetZen clears zen state', await evalJs(
      `window.__minesweeper.state().zen === 0 && !document.body.classList.contains('zen-mode')`));
    await evalJs(`window.__minesweeper.reset();
      window.__minesweeper.placeKnownBoard([0]);
      window.__minesweeper.reveal(0);`);
    check('after zen, mine click ends the game again', await evalJs(
      `window.__minesweeper.state().over === true`));

    // 6b. REGRESSION (BUG-MINE-1): in zen mode, bloomed mines must not
    // inflate revealedCount, or the exact-equality win check (71 safe cells)
    // can never fire and the board deadlocks. Use a 10-mine board so
    // "all safe cells revealed" == the win threshold.
    await evalJs(`window.__minesweeper.reset();
      try { localStorage.removeItem('minesweeper-best-time'); } catch (e) {}
      window.__minesweeper.zen();
      window.__minesweeper.placeKnownBoard([0,1,2,3,4,5,6,7,8,9]);
      window.__minesweeper.reveal(0);`);
    check('zen mine bloom does not count toward revealedCount', await evalJs(
      `window.__minesweeper.state().revealedCount === 0 &&
       window.__minesweeper.state().over === false`));
    await evalJs(`(function () {
      for (var i = 10; i < 81; i++) window.__minesweeper.reveal(i);
    })()`);
    check('win fires after bloomed mine + all safe cells revealed', await evalJs(
      `window.__minesweeper.state().over === true &&
       window.__minesweeper.state().revealedCount === 71 &&
       window.__minesweeper.state().flags === 10`));
    check('win overlay is shown', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent === 'Field Cleared!'`));
    check('best time saved on zen win', await evalJs(
      `localStorage.getItem('minesweeper-best-time') !== null`));

    // 6c. Non-zen path unchanged: mine click still ends the game.
    await evalJs(`window.__minesweeper.reset();
      window.__minesweeper.placeKnownBoard([0,1,2,3,4,5,6,7,8,9]);
      window.__minesweeper.reveal(0);`);
    check('non-zen mine click still explodes (regression guard)', await evalJs(
      `window.__minesweeper.state().over === true &&
       document.getElementById('overlay-title').textContent === 'Boom!'`));

    // 7. New game clears zen
    await evalJs(`window.__minesweeper.zen(); window.__minesweeper.reset();`);
    check('reset clears zen state', await evalJs(
      `window.__minesweeper.state().zen === 0 && window.__minesweeper.state().over === false`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'MINESWEEPER ZEN SMOKE OK' : `MINESWEEPER ZEN SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });