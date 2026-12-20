// Headless smoke test for Minesweeper, incl. regression check for MS1
// (cancelled touch / reset leaving the 500ms long-press flag timer alive,
// planting a phantom flag on a cell the user never pressed).
// Usage: node smoke-minesweeper.js  (needs native WebSocket, Node >= 22)
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8797;
const CDP_PORT = 9227;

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

async function openPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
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
  await send('Runtime.enable');
  await send('Page.enable');
  return { ws, send, evalJs, errors };
}

// Dispatch a TouchEvent on a cell. `type` e.g. 'touchstart' / 'touchcancel'.
const fireTouch = (idx, type) => `(function () {
  const el = document.querySelectorAll('.cell')[${idx}];
  el.dispatchEvent(new TouchEvent('${type}', { bubbles: true, cancelable: true }));
})()`;

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, '--user-data-dir=/tmp/smoke-minesweeper-profile',
    '--window-size=800,900', 'about:blank',
  ], { stdio: 'ignore' });

  const results = [];
  const check = (name, ok, extra = '') => results.push({ name, ok, extra });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; } catch {}
    }
    if (!targets) throw new Error('CDP not reachable');
    const page = targets.find((t) => t.type === 'page');

    const { ws, send, evalJs, errors } = await openPage(page.webSocketDebuggerUrl);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/minesweeper/index.html` });
    await sleep(1200);

    check('minesweeper: page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('minesweeper: 81 cells built', await evalJs(`document.querySelectorAll('.cell').length === 81`));
    check('minesweeper: HUD starts at 10', await evalJs(`document.getElementById('mines-count').textContent.trim() === '10'`));

    // --- MS1 regression A: cancelled touch must NOT plant a long-press flag.
    // touchstart on cell 40, then touchcancel before the 500ms timer fires.
    // Buggy code (no touchcancel listener) lets the timer fire and flag cell 40.
    await evalJs(fireTouch(40, 'touchstart'));
    await sleep(100);
    await evalJs(fireTouch(40, 'touchcancel'));
    await sleep(700); // wait past the 500ms long-press window
    check('minesweeper MS1: cancelled touch does not flag a cell',
      await evalJs(`!document.querySelectorAll('.cell')[40].classList.contains('flagged')`));
    check('minesweeper MS1: mine counter untouched after cancel',
      await evalJs(`document.getElementById('mines-count').textContent.trim() === '10'`));

    // --- Sanity: an UNcancelled long-press still flags (feature intact).
    await evalJs(fireTouch(44, 'touchstart'));
    await sleep(700);
    check('minesweeper: uncancelled long-press still flags a cell',
      await evalJs(`document.querySelectorAll('.cell')[44].classList.contains('flagged')`));
    check('minesweeper: mine counter decremented after flag',
      await evalJs(`document.getElementById('mines-count').textContent.trim() === '9'`));

    // --- MS1 regression B: New Game within the long-press window must not
    // let the stale timer flag a cell on the FRESH board.
    await evalJs(fireTouch(0, 'touchstart')); // arms 500ms timer on cell 0
    await sleep(100);
    await evalJs(`document.getElementById('new-game').click()`); // reset rebuilds board
    await sleep(700); // stale timer would have fired by now (buggy code)
    check('minesweeper MS1: reset kills pending long-press timer',
      await evalJs(`document.querySelectorAll('.cell')[0].classList.contains('flagged') === false`));
    check('minesweeper MS1: fresh board HUD still 10',
      await evalJs(`document.getElementById('mines-count').textContent.trim() === '10'`));

    // --- Sanity: normal click reveal works (flagMode off), timer starts.
    await evalJs(`document.querySelectorAll('.cell')[40].click()`);
    await sleep(1100);
    check('minesweeper: click reveals a cell',
      await evalJs(`document.querySelectorAll('.cell')[40].classList.contains('revealed')`));
    check('minesweeper: timer started (>= 1s shown)',
      await evalJs(`parseInt(document.getElementById('timer').textContent, 10) >= 1`));

    // --- Sanity: right-click (contextmenu) toggles a flag on a hidden cell.
    await evalJs(`(function () {
      document.querySelectorAll('.cell')[80].dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    })()`);
    check('minesweeper: contextmenu flags a hidden cell',
      await evalJs(`document.querySelectorAll('.cell')[80].classList.contains('flagged')`));

    // --- MS2 regression: contextmenu right after a long-press flag must be
    // swallowed by the longPressFired guard, otherwise the flag toggles
    // twice and cancels itself out (Android long-press + contextmenu).
    // Pick a hidden, unflagged cell dynamically (cell 40's reveal cascade
    // may have exposed nearby cells).
    const ms2Idx = await evalJs(`Array.from(document.querySelectorAll('.cell'))
      .findIndex(c => !c.classList.contains('revealed') && !c.classList.contains('flagged'))`);
    check('minesweeper MS2: found a hidden cell for the test', ms2Idx >= 0);
    await evalJs(fireTouch(ms2Idx, 'touchstart')); // arms 500ms long-press timer
    await sleep(700); // timer fires -> flags cell, longPressFired = true
    check('minesweeper: long-press flags cell before contextmenu check',
      await evalJs(`document.querySelectorAll('.cell')[${ms2Idx}].classList.contains('flagged')`));
    await evalJs(`(function () {
      document.querySelectorAll('.cell')[${ms2Idx}].dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    })()`);
    check('minesweeper MS2: contextmenu after long-press does not unflag',
      await evalJs(`document.querySelectorAll('.cell')[${ms2Idx}].classList.contains('flagged')`));
    check('minesweeper MS2: mine counter decremented exactly once (flag not self-canceled)',
      await evalJs(`document.getElementById('mines-count').textContent.trim() === '8'`));

    check('minesweeper: no runtime errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill();
    srv.close();
  }

  let failed = 0;
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
    if (!r.ok) failed++;
  }
  if (failed) { console.log(`\nSMOKE FAILED (${failed}/${results.length})`); process.exit(1); }
  console.log(`\nSMOKE OK (${results.length} checks)`);
  process.exit(0);
})();