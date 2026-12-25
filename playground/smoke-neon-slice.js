// Headless smoke test for Neon Slice (games/neon-slice).
// Usage: node smoke-neon-slice.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8801;
const CDP = 9231;
const GAME_URL = `http://127.0.0.1:${PORT}/games/neon-slice/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/neon-slice-smoke-profile',
    '--window-size=900,900', 'about:blank',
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
    check('test hook exposed', await evalJs(`!!window.__neonSlice`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('HUD shows 60s, score 0, 3 lives', await evalJs(
      `document.getElementById('time').textContent === '60' &&
       document.getElementById('score').textContent === '0' &&
       document.getElementById('lives').textContent.indexOf('\u2665') === 0`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));

    // 2. Start via button, then freeze spawning for determinism
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('game is running', await evalJs(`window.__neonSlice.state().running === true`));
    await evalJs(`window.__neonSlice.freezeSpawns()`);
    await evalJs(`window.__neonSlice.clearFruits()`);

    // 3. Deterministic slice: spawn an orange, cut through it.
    const s1 = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.spawnFruitNow(240, 200, 1); // orange, score 1
      h.slice(140, 200, 340, 200);
      const s = h.state();
      return { score: s.score, slices: s.slices, combo: s.combo, fruits: s.fruits.length };
    })()`);
    check('slice cuts fruit: score 1, slices 1, combo 1',
      s1.score === 1 && s1.slices === 1 && s1.combo === 1 && s1.fruits === 0,
      JSON.stringify(s1));

    // 4. Combo x2 at 5 slices (mult doubles the 5th cut)
    const s2 = await evalJs(`(() => {
      const h = window.__neonSlice;
      for (let i = 0; i < 4; i++) {
        h.spawnFruitNow(240, 200, 1);
        h.slice(140, 200, 340, 200);
      }
      const s = h.state();
      return { score: s.score, combo: s.combo,
               streak: document.getElementById('streak').textContent };
    })()`);
    check('5th slice triggers x2 combo (score 1+1+1+1+2=6)',
      s2.score === 6 && s2.combo === 5 && s2.streak === 'x2 (5)',
      JSON.stringify(s2));

    // 5. Golden star: +5 score and +3 seconds
    const s3 = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.setTimeLeft(30);
      h.spawnFruitNow(200, 250, 0, true); // golden watermelon
      h.slice(100, 250, 300, 250);
      const s = h.state();
      return { stars: s.stars, timeLeft: s.timeLeft, score: s.score };
    })()`);
    check('golden star: +3s and stars counted',
      s3.stars === 1 && s3.timeLeft > 32 && s3.timeLeft <= 33,
      JSON.stringify(s3));

    // 6. Bomb slice: costs a life, resets combo
    const s4 = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.setLives(3);
      h.spawnBombNow(240, 300);
      h.slice(140, 300, 340, 300);
      const s = h.state();
      return { lives: s.lives, bombsHit: s.bombsHit, combo: s.combo };
    })()`);
    check('bomb costs a life and resets combo',
      s4.lives === 2 && s4.bombsHit === 1 && s4.combo === 0,
      JSON.stringify(s4));
    check('shake class applied on bomb', await evalJs(
      `document.getElementById('board').classList.contains('shake')`));

    // 7. Dropped fruit costs a life
    const s5 = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.clearFruits();
      h.spawnFruitNow(240, 200, 2);
      h.dropAll();
      h.updateOnce(0.016);
      const s = h.state();
      return { lives: s.lives, drops: s.drops };
    })()`);
    check('dropped fruit costs a life', s5.lives === 1 && s5.drops === 1, JSON.stringify(s5));

    // 8. Missed golden star is forgiven (no life lost)
    const s6 = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.clearFruits();
      h.spawnFruitNow(240, 200, 0, true);
      h.dropAll();
      h.updateOnce(0.016);
      const s = h.state();
      return { lives: s.lives, drops: s.drops };
    })()`);
    check('missed golden star costs nothing (drops unchanged)', s6.lives === 1 && s6.drops === 1, JSON.stringify(s6));

    // 8b. BUG-SLICE-1: unsliced bombs falling off-screen must not inflate the dropped stat
    const s6b = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.clearFruits();
      h.spawnBombNow(240, 200);
      h.dropAll();
      h.updateOnce(0.016);
      const s = h.state();
      return { drops: s.drops, lives: s.lives, fruits: s.fruits.length };
    })()`);
    check('unsliced bomb does not count as dropped, costs no life',
      s6b.drops === 1 && s6b.lives === 1 && s6b.fruits === 0, JSON.stringify(s6b));

    // 9. End of round via clock
    await evalJs(`window.__neonSlice.setTimeLeft(0.01)`);
    await sleep(400);
    check('round ends when clock hits zero', await evalJs(`window.__neonSlice.state().running === false`));
    check('game-over overlay appears with title', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent.length > 0`));
    check('best saved to localStorage', await evalJs(
      `(() => { const b = parseInt(localStorage.getItem('neonSliceBest_v1') || '0', 10);
         return b >= 1; })()`));
    check('overlay reports slices', await evalJs(
      `document.getElementById('overlay-text').textContent.includes('slices')`));

    // 10. Restart from overlay
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('slice again restarts a fresh round', await evalJs(
      `(() => { const s = window.__neonSlice.state();
         return s.running && s.score === 0 && s.lives === 3 && s.timeLeft > 58; })()`));
    await evalJs(`window.__neonSlice.reset()`);
    check('reset stops the game and restores HUD', await evalJs(
      `(() => { const s = window.__neonSlice.state();
         return !s.running && s.score === 0 && document.getElementById('time').textContent === '60'; })()`));

    // 11. BUG-SLICE-2: pause keys guarded against OS key repeat
    await evalJs(`document.getElementById('overlay-button').click()`); // restart round
    await sleep(150);
    await evalJs(`window.__neonSlice.freezeSpawns()`);
    await evalJs(`window.__neonSlice.clearFruits()`);
    const pausedNow = () => evalJs(`window.__neonSlice.state().paused`);
    const runningNow = () => evalJs(`window.__neonSlice.state().running`);
    const keyEv = (code, key, repeat) => `document.body.dispatchEvent(new KeyboardEvent('keydown', {
      code: ${JSON.stringify(code)}, key: ${JSON.stringify(key)}, repeat: ${!!repeat}, bubbles: true }))`;
    // Round must be running or the keydown gate (state.running) no-ops.
    const ensureRunning = async () => {
      if (!(await runningNow())) {
        await evalJs(`document.getElementById('overlay-button').click()`);
        await sleep(150);
        await evalJs(`window.__neonSlice.freezeSpawns()`);
        await evalJs(`window.__neonSlice.clearFruits()`);
      }
    };
    check('restart via overlay-button puts round back in play', await runningNow());
    await evalJs(keyEv('KeyP', 'p', false));
    check('fresh KeyP pauses mid-play', await pausedNow());
    for (let i = 0; i < 9; i++) await evalJs(keyEv('KeyP', 'p', true)); // odd count: an even number would toggle pause back twice-even and mask the missing guard
    check('repeat KeyP does not flip pause back (BUG-SLICE-2)', await pausedNow());
    await evalJs(keyEv('Escape', 'Escape', false));
    check('fresh Escape resumes', !(await pausedNow()));
    await ensureRunning();
    await evalJs(keyEv('KeyP', 'p', false));
    check('fresh KeyP pauses again', await pausedNow());
    for (let i = 0; i < 9; i++) await evalJs(keyEv('Escape', 'Escape', true)); // odd count on purpose
    check('repeat Escape does not flip pause back (BUG-SLICE-2)', await pausedNow());
    await evalJs(keyEv('KeyP', 'p', false));
    check('fresh KeyP resumes', !(await pausedNow()));
    // blur auto-pause still works and is independent of the repeat guard
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('blur still auto-pauses mid-play', await pausedNow());
    await evalJs(`window.__neonSlice.resume()`);
    await evalJs(`window.__neonSlice.reset()`);

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'NEON SLICE SMOKE OK' : `NEON SLICE SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });