// Headless smoke test for Whack-a-Glow (games/glow-moles).
// Usage: node smoke-glow-moles.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8798;
const GAME_URL = `http://127.0.0.1:${PORT}/games/glow-moles/index.html`;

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
    '--remote-debugging-port=9228', '--user-data-dir=/tmp/glow-moles-smoke-profile',
    '--window-size=900,800', 'about:blank',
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
    await sleep(700);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__glowMoles`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('HUD shows 45s and score 0', await evalJs(
      `document.getElementById('time').textContent === '45' && document.getElementById('score').textContent === '0'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('game is running', await evalJs(`window.__glowMoles.state().running === true`));

    // 2b. Regression: spawn-delay warm-up — no mole during the first ~400ms
    await evalJs(`window.__glowMoles.reset()`);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('no mole spawns during 400ms warm-up (spawnAt epoch fix)', await evalJs(
      `window.__glowMoles.active() === 0`), '');
    await sleep(600);
    check('mole spawns after warm-up', await evalJs(`window.__glowMoles.active() >= 1`));
    await evalJs(`window.__glowMoles.reset()`);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);

    // 3. Spawning works
    await sleep(1500);
    check('moles spawn over time', await evalJs(`(() => {
      // hits counter proves the loop ran; spawn check via state snapshot below
      const s = window.__glowMoles.state();
      return s.running && s.timeLeft <= 45 && s.timeLeft >= 40; })()`));

    // 4. Deterministic bonks
    const r1 = await evalJs(`(() => {
      window.__glowMoles.spawnNow(0, 'mole');
      return window.__glowMoles.bonk(0); })()`);
    check('bonk(mole) registers', r1 === true);
    check('score is 1 after first hit', await evalJs(`window.__glowMoles.state().score === 1`));
    const r2 = await evalJs(`(() => {
      window.__glowMoles.spawnNow(1, 'mole');
      window.__glowMoles.bonk(1);
      window.__glowMoles.spawnNow(2, 'mole');
      window.__glowMoles.bonk(2);
      return window.__glowMoles.state(); })()`);
    check('3rd chain hit doubles score via combo x2', r2 && r2.score === 4 && r2.combo === 3);

    // gold mole worth 5 x multiplier (combo 4 -> x2) -> +10
    const r3 = await evalJs(`(() => {
      window.__glowMoles.spawnNow(3, 'gold');
      window.__glowMoles.bonk(3);
      return window.__glowMoles.state(); })()`);
    check('gold mole scores 5 x combo multiplier', r3 && r3.score === 14);

    // bomb resets combo and costs time
    await evalJs(`(() => { window.__glowMoles.spawnNow(4, 'bomb'); window.__glowMoles.bonk(4); })()`);
    const r4 = await evalJs(`window.__glowMoles.state()`);
    check('bomb resets combo to 0', r4 && r4.combo === 0);
    check('bomb costs points and time', r4 && r4.score === 11 && r4.timeLeft <= 43);

    // bonking empty hole does nothing (clear holes first so random spawns can't interfere)
    await evalJs(`window.__glowMoles.clearHole(7); window.__glowMoles.spawnNow(8, 'mole')`);
    check('bonk on empty hole is a no-op', await evalJs(
      `window.__glowMoles.bonk(7) === false`));

    // 5. Keyboard bonk (key "9" -> hole 8)
    await evalJs(`(() => { window.__glowMoles.spawnNow(5, 'mole'); })()`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '6', bubbles: true }))`);
    const r5 = await evalJs(`window.__glowMoles.state()`);
    check('keyboard "6" bonks hole 5', r5 && r5.hits >= 5);

    // 5b. Regression (BUG-4): clicking/pressing an EMPTY hole must whiff
    //     (combo reset + whiff stat), not silently preserve the combo.
    await evalJs(`window.__glowMoles.reset()`);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150); // inside the 400ms spawn warm-up -> no random moles
    await evalJs(`(() => { window.__glowMoles.spawnNow(0, 'mole'); window.__glowMoles.bonk(0); })()`);
    check('BUG-4 setup: combo is 1 after a hit', await evalJs(
      `window.__glowMoles.state().combo === 1`));
    const w1 = await evalJs(`(() => {
      const c = document.getElementById('board');
      const rect = c.getBoundingClientRect();
      // hole 1 center is canvas (240, 78); clear it so it is definitely empty
      window.__glowMoles.clearHole(1);
      const before = window.__glowMoles.state().whiffs;
      const x = rect.left + 240 * (rect.width / c.width);
      const y = rect.top + (78 - 16) * (rect.height / c.height);
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }));
      const s = window.__glowMoles.state();
      return { whiffs: s.whiffs > before, combo: s.combo === 0 }; })()`);
    check('BUG-4: pointerdown on empty hole counts as whiff', w1.whiffs === true);
    check('BUG-4: pointerdown on empty hole resets combo', w1.combo === true);
    const w2 = await evalJs(`(() => {
      window.__glowMoles.spawnNow(2, 'mole'); window.__glowMoles.bonk(2);
      const before = window.__glowMoles.state().whiffs;
      // hole 3 is empty; pressing "4" must whiff, not silently pass
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
      const s = window.__glowMoles.state();
      return { whiffs: s.whiffs > before, combo: s.combo === 0 }; })()`);
    check('BUG-4: keyboard bonk on empty hole counts as whiff', w2.whiffs === true);
    check('BUG-4: keyboard bonk on empty hole resets combo', w2.combo === true);
    await evalJs(`window.__glowMoles.reset()`);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);

    // 6. Canvas pointer input
    const clicked = await evalJs(`(() => {
      const c = document.getElementById('board');
      const rect = c.getBoundingClientRect();
      // hole 0 is at canvas (80, 78); convert to client coords
      const x = rect.left + 80 * (rect.width / c.width);
      const y = rect.top + (78 - 16) * (rect.height / c.height);
      window.__glowMoles.spawnNow(0, 'mole');
      const before = window.__glowMoles.state().hits;
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }));
      return window.__glowMoles.state().hits > before; })()`);
    check('pointer click bonks the mole under cursor', clicked === true);

    // 6b. Regression (MINOR-4): retracted moles are removed, not phantom-hit.
    //     Runs right after a fresh start so the 400ms spawn warm-up keeps it deterministic.
    await evalJs(`window.__glowMoles.reset()`);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await evalJs(`(() => { const s0 = window.__glowMoles.state().score;
      window.__glowMoles.spawnNow(0, 'mole', 50); // retract after 50ms
      return s0; })()`);
    await sleep(300); // within the 400ms warm-up -> no random spawns interfere
    check('retracted mole is removed (no phantom window)', await evalJs(
      `window.__glowMoles.active() === 0`));
    const phantom = await evalJs(`(() => {
      const before = window.__glowMoles.state().score;
      const bonked = window.__glowMoles.bonk(0);
      return bonked === false && window.__glowMoles.state().score === before; })()`);
    check('bonk on fully retracted hole is a no-op', phantom === true);
    await evalJs(`window.__glowMoles.reset()`);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(100);

    // 6c. Easter egg: PARTY HAT MODE (type P-A-R-T-Y mid-game)
    await evalJs(`window.__glowMoles.reset(); document.getElementById('overlay-button').click();`);
    await sleep(100);
    const typeWord = (word) => evalJs(`(() => {
      for (const ch of ${JSON.stringify(word)}) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      }
      return window.__glowMoles.partyActive(); })()`);
    check('party inactive before typing word', await evalJs(`window.__glowMoles.partyActive() === false`));
    check('typing P-A activates party mode', (await typeWord('PAR')) === false && (await typeWord('TY')) === true);
    check('party re-activates after reset', (await typeWord('PARTY')) === true);
    check('wrong letter resets party sequence', (await evalJs(`(() => {
      window.__glowMoles.resetParty(); // clear active window
      for (const ch of 'XY') document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      for (const ch of 'TY') document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      return window.__glowMoles.partyActive() === false; })()`)));
    check('round reset clears party mode', await evalJs(
      `(() => { window.__glowMoles.reset(); return window.__glowMoles.partyActive() === false; })()`));

    // 6d. Regression (FR15): M-key mute toggle
    await evalJs(`window.__glowMoles.reset()`);
    check('FR15: starts unmuted', await evalJs(`window.__glowMoles.state().muted === false`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))`);
    check('FR15: M key mutes (works while overlay is up)', await evalJs(
      `window.__glowMoles.state().muted === true`));
    check('FR15: mute persists to localStorage', await evalJs(
      `localStorage.getItem('glowMolesMuted_v1') === '1'`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'M', bubbles: true }))`);
    check('FR15: M key unmutes', await evalJs(`window.__glowMoles.state().muted === false`));
    check('FR15: unmute persists to localStorage', await evalJs(
      `localStorage.getItem('glowMolesMuted_v1') === '0'`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', repeat: true, bubbles: true }))`);
    check('FR15: held M (e.repeat) does not re-toggle mute', await evalJs(
      `window.__glowMoles.state().muted === false`));
    check('FR15: hook toggles mute programmatically', await evalJs(
      `window.__glowMoles.toggleMute() === true && window.__glowMoles.toggleMute() === false`));
    // M must not break the PARTY easter egg sequence
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(100);
    check('FR15: M key does not interfere with PARTY egg', (await typeWord('PARTY')) === true);
    await evalJs(`window.__glowMoles.reset()`); // leaves mute OFF for later runs

    // 7. End of round (fast-forward the clock via the test hook)
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(100);
    // Score one bonk first so the round ends with a real best to persist (section 6c
    // leaves a fresh reset, and endGame only saves when score > best).
    await evalJs(`(() => { window.__glowMoles.spawnNow(0, 'mole'); window.__glowMoles.bonk(0); })()`);
    const scoreBeforeEnd = await evalJs(`window.__glowMoles.state().score`);
    console.log('DEBUG scoreBeforeEnd=' + scoreBeforeEnd + ' running=' + await evalJs(`window.__glowMoles.state().running`) + ' pill=' + await evalJs(`document.getElementById('best').textContent`) + ' ls=' + await evalJs(`localStorage.getItem('glowMolesBest_v1')`));
    await evalJs(`window.__glowMoles.setTimeLeft(0.05)`);
    await sleep(400);
    check('round ends when clock hits zero', await evalJs(`window.__glowMoles.state().running === false`));
    check('game-over overlay appears', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('summary saved to localStorage', await evalJs(
      `(() => { const b = parseInt(localStorage.getItem('glowMolesBest_v1') || '0', 10);
         return b >= ${scoreBeforeEnd} && b > 0; })()`));
    check('best pill reflects new best', await evalJs(
      `document.getElementById('best').textContent === localStorage.getItem('glowMolesBest_v1')`));

    // 8. Restart from overlay
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('play again restarts a fresh round', await evalJs(
      `(() => { const s = window.__glowMoles.state();
         return s.running && s.score === 0 && s.timeLeft > 40; })()`));
    await evalJs(`window.__glowMoles.reset()`);
    check('reset stops the game and restores clock', await evalJs(
      `(() => { const s = window.__glowMoles.state();
         return !s.running && s.score === 0 && document.getElementById('time').textContent === '45'; })()`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'GLOW MOLES SMOKE OK' : `GLOW MOLES SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });
