// Headless regression smoke test for Minesweeper chord reveal (FR2).
// Deterministic boards are built via the __minesweeper test hooks so every
// check is reproducible. Usage: node smoke-minesweeper.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8798;
const GAME_URL = `http://127.0.0.1:${PORT}/games/minesweeper/index.html`;

// Shared deterministic board: mines wall off a 3-cell pocket (36,37,38) on
// row 4. 37 is a number (adjacent=6); 36 and 38 are numbers (adjacent=4)
// walled by 27,28,29 (above) and 45,46,47 (below), with 48 keeping 39
// non-zero so flood can never leak into the pocket. 0,8,80 pad to 10 mines.
const BOARDS = `[27,28,29,45,46,47,48,0,8,80]`;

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
    '--remote-debugging-port=9228', '--user-data-dir=/tmp/ms-smoke-profile',
    '--window-size=1000,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson('http://127.0.0.1:9228/json'); break; } catch {}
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
      if (r.result?.exceptionDetails) errors.push(r.result.exceptionDetails.exception?.description || 'eval error');
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(1000);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('board has 81 cells', await evalJs(`document.querySelectorAll('#board .cell').length === 81`));
    check('test hooks present', await evalJs(`!!window.__minesweeper && typeof window.__minesweeper.chord === 'function'`));

    // 2. Correct-flags chord opens the sealed neighbors (36, 38) via dblclick
    await evalJs(`(() => {
      window.__minesweeper.reset();
      window.__minesweeper.placeKnownBoard(${BOARDS});
      window.__minesweeper.reveal(37);
      [27, 28, 29, 45, 46, 47].forEach((i) => window.__minesweeper.toggleFlag(i));
      document.querySelectorAll('#board .cell')[37].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    })()`);
    check('dblclick chord reveals 36', await evalJs(`window.__minesweeper.state().cells[36].revealed === true`));
    check('dblclick chord reveals 38', await evalJs(`window.__minesweeper.state().cells[38].revealed === true`));
    check('chord keeps game running (no mine)', await evalJs(`window.__minesweeper.state().over === false`));
    check('chord revealed exactly 3 cells', await evalJs(`window.__minesweeper.state().revealedCount === 3`));
    check('no JS errors during chord', errors.length === 0, errors.join(' | '));

    // 3. Click-on-revealed-number branch (touch double-tap path) also chords
    await evalJs(`(() => {
      window.__minesweeper.reset();
      window.__minesweeper.placeKnownBoard(${BOARDS});
      window.__minesweeper.reveal(37);
      [27, 28, 29, 45, 46, 47].forEach((i) => window.__minesweeper.toggleFlag(i));
      document.querySelectorAll('#board .cell')[37].click();
    })()`);
    check('click on revealed number chords (touch path)', await evalJs(`(() => {
      const s = window.__minesweeper.state();
      return s.cells[36].revealed && s.cells[38].revealed && !s.over;
    })()`));

    // 4. Unsatisfied number: chord is a no-op; chord on unrevealed cell: no-op
    await evalJs(`(() => {
      window.__minesweeper.reset();
      window.__minesweeper.placeKnownBoard(${BOARDS});
      window.__minesweeper.reveal(37);
    })()`);
    await evalJs(`window.__minesweeper.chord(37); window.__minesweeper.chord(30);`);
    check('chord with wrong flag count is a no-op', await evalJs(`(() => {
      const s = window.__minesweeper.state();
      return !s.cells[36].revealed && !s.cells[38].revealed && !s.cells[30].revealed && s.revealedCount === 1;
    })()`));
    check('chord on unrevealed cell is a no-op', await evalJs(`window.__minesweeper.state().cells[30].revealed === false`));

    // 5. Wrong flags: chord explodes through the mis-flagged neighbor
    await evalJs(`(() => {
      window.__minesweeper.reset();
      window.__minesweeper.placeKnownBoard([0, 1, 2]);
      window.__minesweeper.reveal(10); // adjacent=3 (mines 0,1,2)
      window.__minesweeper.toggleFlag(0);
      window.__minesweeper.toggleFlag(1);
      window.__minesweeper.toggleFlag(11); // wrong flag (safe cell)
      window.__minesweeper.chord(10);
    })()`);
    check('wrong-flags chord hits a mine', await evalJs(`window.__minesweeper.state().over === true`));
    check('hit mine cell marked', await evalJs(`document.querySelectorAll('#board .cell')[2].classList.contains('mine-hit')`));
    check('boom overlay shown', await evalJs(`!document.getElementById('overlay').classList.contains('hidden') && document.getElementById('overlay-title').textContent === 'Boom!'`));

    // 6. Win via chord: reveal everything except the sealed 36/38, flag the
    //    wall around 37, then chord to sweep the last two cells and win.
    const won = await evalJs(`(() => {
      window.__minesweeper.reset();
      const M = window.__minesweeper;
      M.placeKnownBoard(${BOARDS});
      const s0 = M.state();
      for (let i = 0; i < 81; i++) {
        if (!s0.cells[i].mine && i !== 36 && i !== 38) M.reveal(i);
      }
      [27, 28, 29, 45, 46, 47].forEach((i) => M.toggleFlag(i));
      M.chord(37);
      const s = M.state();
      return { over: s.over, revealed: s.revealedCount, flags: s.flags };
    })()`);
    check('chord sweep reaches win', won && won.over === true, JSON.stringify(won));
    check('all 71 safe cells revealed on win', await evalJs(`window.__minesweeper.state().revealedCount === 71`));
    check('win auto-flags all 10 mines', await evalJs(`window.__minesweeper.state().flags === 10`));
    check('win overlay shown', await evalJs(`!document.getElementById('overlay').classList.contains('hidden') && document.getElementById('overlay-title').textContent === 'Field Cleared!'`));
    check('no JS errors across full suite', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'MS SMOKE OK' : `MS SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('MS SMOKE ERROR', e); process.exit(1); });