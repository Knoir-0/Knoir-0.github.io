// Headless smoke test for Bubble Pop (games/bubble-pop).
// Usage: node smoke-bubble-pop.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8805;
const CDP = 9235;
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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/bubble-pop-smoke-profile',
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

    // Fresh profile guarantee: the smoke profile persists across runs, and a stale
    // best would break the "new best" assertions. Reset saved state and in-memory best.
    await evalJs(`localStorage.clear(); if (window.__bubblePop) window.__bubblePop.state.best = 0;`);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok: !!ok, extra });

    // Helper: run deterministic physics steps until a condition holds (or give up).
    const stepUntil = async (condExpr, maxSteps = 400) => evalJs(`(() => {
      const B = window.__bubblePop;
      for (let i = 0; i < ${maxSteps}; i++) {
        B.stepOnce(0.02);
        if (${condExpr}) return i;
      }
      return -1;
    })()`);

    // ---------------------------------------------------------------- boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__bubblePop`));
    check('overlay visible at boot', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is "Bubble Pop"', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Bubble Pop'`));
    check('back link points to hub', await evalJs(
      `document.querySelector('.back-link').getAttribute('href').indexOf('../../index.html') === 0`));
    check('HUD starts at score 0 / level 1', await evalJs(
      `document.getElementById('score-value').textContent === '0' &&
       document.getElementById('level-value').textContent === '1'`));
    check('initial board has bubbles', await evalJs(
      `window.__bubblePop.countBubbles() > 0`));
    check('HUD bubbles count matches board', await evalJs(
      `parseInt(document.getElementById('bubbles-value').textContent, 10) === window.__bubblePop.countBubbles()`));
    check('phase starts ready', await evalJs(`window.__bubblePop.state.phase === 'ready'`));

    // ---------------------------------------------------------------- start
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(100);
    check('start button begins the game', await evalJs(
      `window.__bubblePop.state.phase === 'playing' &&
       document.getElementById('overlay').classList.contains('hidden')`));

    // ---------------------------------------------------------------- (a) shot lands and joins the grid
    await evalJs(`window.__bubblePop.clearGrid()`);
    const beforeLand = await evalJs(`window.__bubblePop.countBubbles()`);
    await evalJs(`window.__bubblePop.setShot(240, 300, 0, -900, 0)`);
    const landedIdx = await stepUntil(`!window.__bubblePop.state.shot`);
    check('shot flies and lands in the grid', landedIdx >= 0 &&
      (await evalJs(`window.__bubblePop.countBubbles()`)) === beforeLand + 1);
    check('landing counts as a shot', await evalJs(`window.__bubblePop.state.shots >= 1`));

    // Real fire path: aim straight up from the launcher.
    await evalJs(`window.__bubblePop.start()`);
    await evalJs(`window.__bubblePop.clearGrid()`);
    const beforeFire = await evalJs(`window.__bubblePop.countBubbles()`);
    await evalJs(`window.__bubblePop.setAim(Math.PI / 2); window.__bubblePop.fire()`);
    const firedIdx = await stepUntil(`!window.__bubblePop.state.shot`);
    check('fire() + physics lands a bubble too', firedIdx >= 0 &&
      (await evalJs(`window.__bubblePop.countBubbles()`)) === beforeFire + 1);

    // ---------------------------------------------------------------- (e) new row pushes in
    await evalJs(`window.__bubblePop.start()`);
    await evalJs(`(() => { const B = window.__bubblePop; B.clearGrid(); B.setShotsLeft(0); })()`);
    const rowsBefore = await evalJs(`window.__bubblePop.state.grid.length`);
    const parityBefore = await evalJs(`window.__bubblePop.state.parity`);
    await evalJs(`(() => { const B = window.__bubblePop;
      B.setShot(240, 300, 0, -900, 1); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    check('row pressure adds a top row', await evalJs(
      `window.__bubblePop.state.grid.length === ${rowsBefore} + 1`));
    check('row push flips grid parity', await evalJs(
      `window.__bubblePop.state.parity !== ${parityBefore}`));
    check('new top row length matches rowLen (no phantom bubble)', await evalJs(
      `window.__bubblePop.state.grid[0].length === window.__bubblePop.rowLen(0)`));
    check('new row is full + landed shot present', await evalJs(
      `window.__bubblePop.countBubbles() === 11`)); // 10-cell top row + 1 landed shot

    // ---------------------------------------------------------------- (a2) fresh board rows respect parity (MAJOR-1 regression)
    // buildBoard() used to make every row COLS-wide even for odd-parity rows,
    // leaving phantom cells that inflated countBubbles() and could trigger
    // dangerReached()/free fall score. Every row must match rowLen(r).
    await evalJs(`window.__bubblePop.start()`);
    check('fresh board: every row length matches rowLen (no phantom cells)', await evalJs(
      `window.__bubblePop.state.grid.every((row, r) => row.length === window.__bubblePop.rowLen(r))`));
    check('fresh board: parity 0 alternates row widths 11/10', await evalJs(
      `(() => { const B = window.__bubblePop; return B.state.parity === 0 &&
        B.state.grid[0].length === 11 && B.state.grid[1].length === 10; })()`));
    check('fresh board: level 1 board has 5 rows', await evalJs(
      `window.__bubblePop.state.grid.length === 5`));
    // After level-up refills too (buildBoard is re-entered).
    await evalJs(`(() => { const B = window.__bubblePop; B.start(); B.clearGrid();
      B.place(0, 4, 0); B.place(0, 5, 0);
      B.setShot(B.cellX(0, 3), B.cellY(0) + 60, 0, -100, 0); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    check('level-up clears board and refills', await evalJs(
      `window.__bubblePop.state.level === 2 && window.__bubblePop.countBubbles() > 0`));
    check('level-up refill rows also respect parity', await evalJs(
      `window.__bubblePop.state.grid.every((row, r) => row.length === window.__bubblePop.rowLen(r))`));

    // ---------------------------------------------------------------- (b) match-3 pops
    await evalJs(`window.__bubblePop.start()`);
    await evalJs(`(() => { const B = window.__bubblePop; B.clearGrid();
      B.place(0, 0, 3);   // ceiling anchor so the board survives (not cleared)
      B.place(0, 4, 0); B.place(0, 5, 0); })()`);
    const scoreBefore = await evalJs(`window.__bubblePop.state.score`);
    await evalJs(`(() => { const B = window.__bubblePop;
      B.setShot(B.cellX(0, 3), B.cellY(0) + 60, 0, -100, 0); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    check('match-3 cluster pops', await evalJs(`window.__bubblePop.countBubbles() === 1`));
    check('pop scores 3 x 10 at combo x1', await evalJs(
      `window.__bubblePop.state.score === ${scoreBefore} + 30`));
    check('pop increments combo', await evalJs(`window.__bubblePop.state.combo === 1`));

    // ---------------------------------------------------------------- (c) floaters drop for bonus
    await evalJs(`window.__bubblePop.start()`);
    await evalJs(`(() => { const B = window.__bubblePop; B.clearGrid();
      B.place(0, 0, 3);                          // anchor
      B.place(0, 4, 0); B.place(0, 5, 0);        // will pop
      B.place(1, 4, 2); B.place(1, 5, 2); })()`); // hang below the pair
    await evalJs(`(() => { const B = window.__bubblePop;
      B.setShot(B.cellX(0, 3), B.cellY(0) + 60, 0, -100, 0); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    check('orphans drop after cluster pops', await evalJs(
      `window.__bubblePop.countBubbles() === 1`)); // only the anchor survives
    check('floaters score 20 each (30 pop + 40 fall = 70)', await evalJs(
      `window.__bubblePop.state.score === 70`));

    // ---------------------------------------------------------------- (d) combo x2 on 3rd straight pop
    await evalJs(`window.__bubblePop.start()`);
    await evalJs(`(() => { const B = window.__bubblePop; B.clearGrid(); B.place(0, 0, 3); })()`);
    // pop 1
    await evalJs(`(() => { const B = window.__bubblePop;
      B.place(0, 4, 0); B.place(0, 5, 0);
      B.setShot(B.cellX(0, 3), B.cellY(0) + 60, 0, -100, 0); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    // pop 2
    await evalJs(`(() => { const B = window.__bubblePop;
      B.place(0, 7, 1); B.place(0, 8, 1);
      B.setShot(B.cellX(0, 6), B.cellY(0) + 60, 0, -100, 1); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    check('two straight pops keep combo at 2', await evalJs(`window.__bubblePop.state.combo === 2`));
    // pop 3 -> multiplier x2
    await evalJs(`(() => { const B = window.__bubblePop;
      B.place(0, 3, 2); B.place(0, 4, 2);
      B.setShot(B.cellX(0, 5), B.cellY(0) + 60, 0, -100, 2); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    check('third straight pop hits combo x2 (score 30+30+60=120)', await evalJs(
      `window.__bubblePop.state.combo === 3 && window.__bubblePop.state.score === 120`));
    check('combo badge shows x2', await evalJs(
      `document.getElementById('combo-badge').textContent.indexOf('x2') !== -1`));

    // ---------------------------------------------------------------- (g) clearing the board levels up
    await evalJs(`window.__bubblePop.start()`);
    await evalJs(`(() => { const B = window.__bubblePop; B.clearGrid();
      B.place(0, 4, 0); B.place(0, 5, 0); })()`);
    await evalJs(`(() => { const B = window.__bubblePop;
      B.setShot(B.cellX(0, 3), B.cellY(0) + 60, 0, -100, 0); })()`);
    await stepUntil(`!window.__bubblePop.state.shot`);
    check('empty board levels up to 2', await evalJs(`window.__bubblePop.state.level === 2`));
    check('level bonus + pop score = 230', await evalJs(`window.__bubblePop.state.score === 230`));
    check('next level refills the board', await evalJs(
      `window.__bubblePop.countBubbles() > 0 && window.__bubblePop.state.phase === 'playing'`));

    // ---------------------------------------------------------------- (f) danger line ends the run + best saved
    await evalJs(`(() => { const B = window.__bubblePop; B.start(); B.clearGrid();
      B.state.score = 500; B.place(12, 0, 0); })()`);
    await evalJs(`(() => { const B = window.__bubblePop;
      B.setShot(240, 300, 0, -900, 1); })()`);
    await stepUntil(`window.__bubblePop.state.phase === 'over'`);
    check('bubble past the danger line ends the run', await evalJs(
      `window.__bubblePop.state.phase === 'over' && window.__bubblePop.state.overReason === 'line'`));
    check('game-over overlay shows', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent === 'The bubbles won'`));
    check('new best is saved to localStorage', await evalJs(
      `window.__bubblePop.loadBest() === 500 &&
       localStorage.getItem(window.__bubblePop.SAVE_KEY) === '500'`));
    check('overlay text celebrates the new best', await evalJs(
      `document.getElementById('overlay-text').textContent.indexOf('new best') !== -1`));

    // ---------------------------------------------------------------- restart
    await evalJs(`document.getElementById('overlay-button').click()`);
    await evalJs(`window.__bubblePop.clearGrid()`); // rAF keeps running; neutralize board races
    await sleep(150);
    check('restart returns fresh state', await evalJs(
      `window.__bubblePop.state.phase === 'playing' &&
       window.__bubblePop.state.score === 0 &&
       window.__bubblePop.state.level === 1 &&
       window.__bubblePop.state.combo === 0`));
    check('best persists across restart', await evalJs(`window.__bubblePop.state.best === 500`));

    // ---------------------------------------------------------------- disco mode (easter egg)
    // Type a partial/wrong sequence first: must NOT activate.
    await evalJs(`(() => {
      const fire = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
      ['d', 'i', 'x', 'd'].forEach(fire);
      return true;
    })()`);
    check('1. Wrong letters do not activate disco', await evalJs(
      `window.__bubblePop.discoActive() === false &&
       !document.getElementById('board-wrap').classList.contains('disco-mode')`));

    await evalJs(`(() => {
      const fire = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
      ['d', 'i', 's', 'c', 'o'].forEach(fire);
      return true;
    })()`);
    const d1 = await evalJs(`({
      active: window.__bubblePop.discoActive(),
      cls: document.getElementById('board-wrap').classList.contains('disco-mode'),
      parts: window.__bubblePop.state.particles.length,
      discoT: window.__bubblePop.state.discoT
    })`);
    check('2. D-I-S-C-O activates disco mode + board class + confetti',
      d1.active === true && d1.cls === true && d1.parts > 0, JSON.stringify(d1));

    // Re-completing the word while active is a no-op (timer not extended).
    await sleep(500);
    await evalJs(`(() => {
      const fire = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
      ['d', 'i', 's', 'c', 'o'].forEach(fire);
      return true;
    })()`);
    const d2 = await evalJs(`window.__bubblePop.state.discoT`);
    check('3. Re-completing word while active does not extend timer',
      d2 < d1.discoT && d2 > 0, `t ${d1.discoT} -> ${d2}`);

    // Gameplay unaffected by disco.
    check('4. Disco does not change bubble count', await evalJs(`(() => {
      window.__bubblePop.clearGrid();
      window.__bubblePop.place(0, 0, 0);
      window.__bubblePop.place(0, 1, 0);
      return window.__bubblePop.countBubbles() === 2;
    })()`));

    // Expiry: timer drains to 0 and class removed.
    await sleep(6500);
    const d3 = await evalJs(`({
      active: window.__bubblePop.discoActive(),
      cls: document.getElementById('board-wrap').classList.contains('disco-mode')
    })`);
    check('5. Disco expires after ~6s', d3.active === false && d3.cls === false, JSON.stringify(d3));

    // reset clears it.
    await evalJs(`window.__bubblePop.disco(); true`);
    check('6. Disco re-activates after expiry', await evalJs(`window.__bubblePop.discoActive() === true`));
    await evalJs(`window.__bubblePop.resetDisco(); true`);
    check('7. resetDisco clears disco', await evalJs(
      `window.__bubblePop.discoActive() === false &&
       !document.getElementById('board-wrap').classList.contains('disco-mode')`));

    // ---------------------------------------------------------------- (h) confetti leak regression (BUG: leftover disco confetti)
    // Confetti particles used to survive disco expiry, resetDisco(), and game restart,
    // so stale rainbow bits kept floating over fresh boards / game-over overlays.
    await evalJs(`(() => { window.__bubblePop.disco(); })()`); // ensure disco active
    const leakBefore = await evalJs(`window.__bubblePop.state.particles.length`);
    await evalJs(`window.__bubblePop.resetDisco(); true`);
    check('8. resetDisco() clears confetti particles', await evalJs(
      `window.__bubblePop.state.particles.length === 0`), `had ${leakBefore} particles`);

    await evalJs(`(() => { window.__bubblePop.disco(); })()`); // re-activate
    await evalJs(`window.__bubblePop.start()`); // restart mid-disco (game-over path goes through start too)
    check('9. restart clears leftover confetti particles', await evalJs(
      `window.__bubblePop.state.particles.length === 0`));
    await evalJs(`window.__bubblePop.resetDisco(); true`);
    check('10. cleanup: disco reset after leak checks', await evalJs(
      `window.__bubblePop.discoActive() === false`));

    // ---------------------------------------------- BUG-BUBBLE-1: blur un-latches held aim keys
    // Held ArrowLeft/ArrowRight on window switch skips keyup; a blur listener
    // must clear the keys map so the aim stops spinning at its limit.
    await evalJs(`(() => { const B = window.__bubblePop; B.start(); B.setAim(Math.PI / 2); })()`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    // Wait a few frames; rAF frame() applies keys each tick, so the aim must stay put.
    await sleep(200);
    check('BUG-BUBBLE-1: blur un-latches held ArrowLeft (aim frozen)', await evalJs(
      `Math.abs(window.__bubblePop.state.aim - Math.PI / 2) < 1e-9`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }))`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    await sleep(200);
    check('BUG-BUBBLE-1: blur un-latches held ArrowRight (aim frozen)', await evalJs(
      `Math.abs(window.__bubblePop.state.aim - Math.PI / 2) < 1e-9`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }))`);
    // FR11: the blur above auto-paused the run — resume before the sanity check.
    await evalJs(`window.__bubblePop.resume()`);
    // Sanity: held keys still work when focus is retained.
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))`);
    await sleep(200);
    check('BUG-BUBBLE-1: held ArrowLeft still turns aim while focused', await evalJs(
      `window.__bubblePop.state.aim > Math.PI / 2`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }))`);

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'BUBBLE POP SMOKE OK' : `BUBBLE POP SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });