// BUG-BUBBLE-2 regression smoke test for Bubble Pop (games/bubble-pop).
// Bug: in landShot() the row-pressure block ran BEFORE the win check, so
// clearing the board on the exact turn a new row was due let addTopRow()
// refill the emptied board — countBubbles() === 0 became false and the
// earned level-up was silently lost.
// Fix: win check now runs first; row pressure is skipped once the board is
// empty (danger/gameOver still evaluated for non-empty boards).
// Usage: node smoke-bubble-pop-rowpress.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8816;
const CDP = 9271;
const GAME_URL = `http://127.0.0.1:${PORT}/games/bubble-pop/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/bubble-pop-rowpress-smoke-profile',
    '--window-size=700,900', 'about:blank',
  ], { stdio: 'ignore' });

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
        const d = msg.params.exceptionDetails;
        errors.push((d.exception && d.exception.description) || d.text);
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
        const d = r.result.exceptionDetails;
        errors.push((d.exception && d.exception.description) || 'eval error: ' + (d.text || ''));
      }
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(900);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok: !!ok, extra });

    check('page loads without JS errors', errors.length === 0, errors.join(' | '));

    // ------------------------------------------- A) clear board ON the pressure turn
    // Setup: empty board, a pair of color-0 bubbles at (0,1)+(0,2), pressure
    // row due on the very next landing, and a color-0 shot placed at the
    // center of empty cell (0,0) so it lands there on its first physics step
    // and pops the 3-cluster — emptying the board exactly when a new row
    // would be pushed in. The armed-state assertions run in the SAME eval as
    // the setup so no rAF frame can land the shot before we snapshot state.
    const armed = await evalJs(`(() => {
      const B = window.__bubblePop;
      B.start();
      B.clearGrid();
      B.place(0, 1, 0);
      B.place(0, 2, 0);
      B.setShotsLeft(1); // next landing triggers row pressure
      const ok = B.state.shotsPerRow - B.state.shotsSinceRow === 1 && B.countBubbles() === 2;
      B.setShot(B.cellX(0, 0), B.cellY(0), 0, -100, 0);
      return ok;
    })()`);
    check('1. pressure turn armed (1 shot until row, board has 2 bubbles)', armed);
    await sleep(250); // rAF loop lands the shot within a frame or two

    check('2. shot landed and resolved (fresh board after level-up)',
      await evalJs(`window.__bubblePop.state.shot === null && window.__bubblePop.countBubbles() > 0`),
      // countBubbles > 0 here because levelCleared() must have rebuilt the board
      `countBubbles=${await evalJs(`window.__bubblePop.countBubbles()`)}`);
    check('3. level incremented (win not denied by row pressure)',
      await evalJs(`window.__bubblePop.state.level === 2`),
      `level=${await evalJs(`window.__bubblePop.state.level`)}`);
    check('4. phase stays "playing" (no gameOver, no stuck state)',
      await evalJs(`window.__bubblePop.state.phase === 'playing'`));
    check('5. pressure counter reset for the new level',
      await evalJs(`window.__bubblePop.state.shotsSinceRow === 0`));
    check('6. fresh board built for level 2 (6 rows)',
      await evalJs(`window.__bubblePop.state.grid.length === 6 && window.__bubblePop.countBubbles() > 0`));

    // ------------------------------------------- B) control: pressure row still
    // lands when the board is NOT cleared (fix must not break row pressure).
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.start();
      B.clearGrid();
      B.place(0, 4, 1); // lone bubble, far from landing spot
      B.setShotsLeft(1);
      B.setShot(B.cellX(0, 0), B.cellY(0), 0, -100, 0);
      return true;
    })()`);
    await sleep(250);
    check('7. lone shot lands without popping',
      await evalJs(`window.__bubblePop.state.shot === null && window.__bubblePop.countBubbles() >= 1`));
    check('8. pressure row added on non-clearing turn (5 -> 6 rows)',
      await evalJs(`window.__bubblePop.state.grid.length === 6`),
      `rows=${await evalJs(`window.__bubblePop.state.grid.length`)}`);
    check('9. new top row is full (parity 1 -> 10 cells) + placed + landed = 12',
      await evalJs(`window.__bubblePop.countBubbles() === 12`),
      `count=${await evalJs(`window.__bubblePop.countBubbles()`)}`);
    check('10. level unchanged, still playing',
      await evalJs(`window.__bubblePop.state.level === 1 && window.__bubblePop.state.phase === 'playing'`));

    // ------------------------------------------- C) danger check still runs after
    // a pressure row on a non-empty board (lose path intact).
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.reset();
      B.start();
      B.clearGrid();
      // Stack rows down near the danger line: a bubble whose center is one
      // ROW_H above the trigger row means the pressure row (unshift) pushes
      // it past DANGER_Y.
      const rTrigger = Math.round((B.DANGER_Y - B.TOP_Y - B.R) / B.ROW_H); // center crosses here
      for (let r = rTrigger - 1; r >= 0; r--) B.place(r, 5, 0);
      B.setShotsLeft(1);
      B.setShot(B.cellX(0, 0), B.cellY(0), 0, -100, 1);
      return true;
    })()`);
    await sleep(250);
    check('11. gameOver still fires when a pressure row crosses the danger line',
      await evalJs(`window.__bubblePop.state.phase === 'over'`),
      `phase=${await evalJs(`window.__bubblePop.state.phase`)}`);

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'BUBBLE POP ROWPRESS SMOKE OK' : `BUBBLE POP ROWPRESS SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });