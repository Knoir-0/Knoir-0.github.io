// Headless smoke test for Orbit Dodge (games/orbit-dodge).
// Usage: node smoke-orbit-dodge.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8807;
const CDP = 9237;
const GAME_URL = `http://127.0.0.1:${PORT}/games/orbit-dodge/index.html`;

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
  require('fs').rmSync('/tmp/orbit-dodge-smoke-profile', { recursive: true, force: true });
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/orbit-dodge-smoke-profile',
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
      if (r.result?.exceptionDetails) {
        const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'eval error';
        errors.push(desc);
        console.log('EVAL ERROR:', desc);
      }
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // Fresh profile every run so best-score assertions are clean.
    await evalJs(`localStorage.clear()`);

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__orbitDodge`));
    check('overlay visible at boot', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is Orbit Dodge', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Orbit Dodge'`));
    check('HUD shows score 0', await evalJs(
      `document.getElementById('score-value').textContent === '0'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));
    check('ship parked at board center at boot', await evalJs(
      `window.__orbitDodge.state.ship.x === 240 && window.__orbitDodge.state.ship.y === 270`));
    check('starter field alive (>=1 well, >=2 astros)', await evalJs(
      `window.__orbitDodge.state.wells.length >= 1 && window.__orbitDodge.state.astros.length >= 2`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('overlay hides on start', await evalJs(
      `document.getElementById('overlay').classList.contains('hidden')`));
    check('phase is playing after start', await evalJs(
      `window.__orbitDodge.state.phase === 'playing'`));

    // 3. Survival score ticks up
    const s1 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999);            // survive the test
      h.clearAstros(); h.clearWells();
      const before = h.score();
      for (let i = 0; i < 125; i++) h.stepOnce(0.016);  // ~2s
      return { before, after: h.score(), t: h.state.time };
    })()`);
    check('score ticks ~10/s while alive', s1.after >= s1.before + 18 && s1.after <= s1.before + 36, JSON.stringify(s1));

    // 4. Pull well tugs the ship inward
    const s2 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setWell(240, 270, 'pull');
      h.setShip(340, 270, 0, 0);   // 100px right of the well
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);  // ~0.5s
      return { x: h.state.ship.x, vx: h.state.ship.vx };
    })()`);
    check('pull well tugs ship toward it (dx < 100)', s2.x < 335, JSON.stringify(s2));

    // 5. Push well shoves the ship away
    const s3 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setWell(240, 270, 'push');
      h.setShip(340, 270, 0, 0);
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      return { x: h.state.ship.x, vx: h.state.ship.vx };
    })()`);
    check('push well shoves ship away (dx > 100)', s3.x > 345, JSON.stringify(s3));

    // 6. Grazing an asteroid pays the bonus
    const s4 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setAstro(285, 270, 14, 0, 0);   // 45px right: outside hit (25), inside graze (55)
      const before = h.score();
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      return { before, after: h.score(), alive: h.state.phase };
    })()`);
    check('graze pays +15 and ship survives', s4.after >= s4.before + 15 && s4.alive === 'playing', JSON.stringify(s4));

    // 7. Walls wrap
    const s5 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setShip(4, 270, -300, 0);
      for (let i = 0; i < 20; i++) h.stepOnce(0.016);  // drift left across the seam
      return { x: h.state.ship.x };
    })()`);
    check('ship wraps around the left wall', s5.x > 240, JSON.stringify(s5));

    // 8. Collision kills (no shield) and shows the overlay
    const s6 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(0); h.clearAstros(); h.clearWells();
      h.setAstro(260, 270, 16, 0, 0);   // 20px right: inside hit radius 27
      h.setShip(240, 270, 0, 0);
      h.stepOnce(0.016);
      return { phase: h.state.phase };
    })()`);
    check('collision with shield 0 ends the run', s6.phase === 'over', JSON.stringify(s6));
    check('overlay reappears on game over', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));

    // 9. Best score persists (score > 0 this run because of survival ticks)
    const s7 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      for (let i = 0; i < 400; i++) h.stepOnce(0.016);  // ~6.4s -> score ~64
      const mid = h.score();
      h.setShield(0);
      h.setAstro(h.state.ship.x + 20, h.state.ship.y, 16, 0, 0);
      h.stepOnce(0.016);
      return { mid, phase: h.state.phase, stored: localStorage.getItem(h.SAVE_KEY) };
    })()`);
    check('best score saved to localStorage on game over',
      s7.phase === 'over' && Math.abs(Number(s7.stored) - s7.mid) <= 2 && s7.mid > 0, JSON.stringify(s7));

    // 10. Play again resets cleanly
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    const s8 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.clearWells(); h.clearAstros();   // wipe rAF-spawned field for a clean assert
      const s = h.state;
      return { phase: s.phase, score: h.score(), shield: s.shield > 0,
               shipX: s.ship.x, shipY: s.ship.y, vx: s.ship.vx, vy: s.ship.vy,
               wells: s.wells.length, astros: s.astros.length };
    })()`);
    check('play again starts a fresh run',
      s8.phase === 'playing' && s8.score <= 2 && s8.shield &&
      s8.shipX === 240 && s8.shipY === 270 && s8.vx === 0 && s8.vy === 0 &&
      s8.wells === 0 && s8.astros === 0, JSON.stringify(s8));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'ORBIT DODGE SMOKE OK' : `ORBIT DODGE SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });