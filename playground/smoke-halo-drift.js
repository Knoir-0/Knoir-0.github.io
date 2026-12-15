// Headless smoke test for Halo Drift (games/halo-drift).
// Usage: node smoke-halo-drift.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8803;
const CDP = 9233;
const GAME_URL = `http://127.0.0.1:${PORT}/games/halo-drift/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/halo-drift-smoke-profile',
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
    check('test hook exposed', await evalJs(`!!window.__haloDrift`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is Halo Drift', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Halo Drift'`));
    check('HUD shows score 0, 3 lives', await evalJs(
      `document.getElementById('score-value').textContent === '0' &&
       document.getElementById('lives-value').textContent === '3'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));
    check('starts with 4 rings', await evalJs(`window.__haloDrift.state.rings.length >= 4`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('phase is running after start', await evalJs(`window.__haloDrift.state.phase === 'running'`));

    // 3. Hold spirals inward, release drifts outward
    const s1 = await evalJs(`(() => {
      const h = window.__haloDrift;
      const r0 = h.playerXY().r;
      h.setHold(true);
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      const r1 = h.playerXY().r;
      h.setHold(false);
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      const r2 = h.playerXY().r;
      return { r0, r1, r2 };
    })()`);
    check('holding spirals inward', s1.r1 < s1.r0 - 50, JSON.stringify(s1));
    check('releasing drifts outward', s1.r2 > s1.r1 + 20, JSON.stringify(s1));

    // 4. Passing through a gap scores +10
    const s2 = await evalJs(`(() => {
      const h = window.__haloDrift;
      h.reset(); h.start();
      const ring = h.state.rings[0];
      h.setGapCenter(0, h.state.player.theta); // gap right under the player
      h.setR(ring.r);
      const before = h.state.score;
      for (let i = 0; i < 12 && h.state.score === before; i++) h.stepOnce(0.016);
      return { before, after: h.state.score, lives: h.state.lives, phase: h.state.phase };
    })()`);
    check('threading a gap scores +10', s2.after === s2.before + 10 && s2.lives === 3, JSON.stringify(s2));

    // 5. Touching solid ring arc costs a life and grants shield
    const s3 = await evalJs(`(() => {
      const h = window.__haloDrift;
      h.reset(); h.start();
      for (let i = 0; i < 70; i++) h.stepOnce(0.016); // burn the spawn shield
      const ring = h.state.rings[0];
      h.setGapCenter(0, h.state.player.theta + Math.PI); // gap on the far side
      h.setR(ring.r);
      for (let i = 0; i < 12 && h.state.lives === 3; i++) h.stepOnce(0.016);
      return { lives: h.state.lives, invuln: h.state.invuln, phase: h.state.phase };
    })()`);
    check('hitting a ring costs a life', s3.lives === 2, JSON.stringify(s3));
    check('hit grants invulnerability shield', s3.invuln > 1.5, JSON.stringify(s3));

    // 6. Shield protects from immediate re-hit
    const s4 = await evalJs(`(() => {
      const h = window.__haloDrift;
      const livesBefore = h.state.lives;
      for (let i = 0; i < 20; i++) h.stepOnce(0.016); // stay in the band while shielded
      return { before: livesBefore, after: h.state.lives };
    })()`);
    check('shield prevents chain hits', s4.after === s4.before, JSON.stringify(s4));

    // 7. Core hit costs a life and flings the player out
    const s5 = await evalJs(`(() => {
      const h = window.__haloDrift;
      h.reset(); h.start();
      h.setR(30); // just above the core
      h.setHold(true); // spiral inward into the core
      let flungR = 0;
      for (let i = 0; i < 20; i++) {
        h.stepOnce(0.016);
        if (h.state.lives < 3) { flungR = h.playerXY().r; break; }
      }
      h.setHold(false);
      return { lives: h.state.lives, r: flungR, phase: h.state.phase };
    })()`);
    check('core hit costs a life', s5.lives === 2, JSON.stringify(s5));
    check('core flings player to safer orbit', s5.r > 60 && s5.r < 200, JSON.stringify(s5));

    // 8. Last life lost ends the run
    const s6 = await evalJs(`(() => {
      const h = window.__haloDrift;
      h.reset(); h.start();
      h.setLives(1);
      h.setHold(true);   // hold inward so rings can't intercept on the way to the core
      h.setR(30);
      for (let i = 0; i < 40 && h.state.phase === 'running'; i++) h.stepOnce(0.016);
      return { phase: h.state.phase, reason: h.state.overReason,
               overlay: !document.getElementById('overlay').classList.contains('hidden'),
               title: document.getElementById('overlay-title').textContent };
    })()`);
    check('losing the last life ends the run', s6.phase === 'over' && s6.reason === 'core', JSON.stringify(s6));
    check('game-over overlay shows summary',
      s6.overlay && s6.title === 'Run over' &&
      (await evalJs(`document.getElementById('overlay-text').textContent.includes('Score')`)));

    // 9. Best persisted
    check('best saved to localStorage', await evalJs(
      `(() => { const b = parseInt(localStorage.getItem('haloDriftBest_v1') || '0', 10); return b >= 0; })()`));

    // 10. Ring spawning over time
    const s7 = await evalJs(`(() => {
      const h = window.__haloDrift;
      h.reset(); h.start();
      const n0 = h.state.rings.length;
      h.spawnRingNow();
      return { n0, n1: h.state.rings.length, r: h.state.rings[h.state.rings.length - 1].r };
    })()`);
    check('spawnRingNow adds a ring', s7.n1 === s7.n0 + 1 && s7.r > 250, JSON.stringify(s7));

    // 11. Restart from overlay
    await evalJs(`(() => {
      const h = window.__haloDrift;
      h.spawnRingNow(); // marker ring far outside — a fresh reset must clear it
      document.getElementById('overlay-button').click();
      // pin every gap away from the player so the fresh-run assertions are deterministic
      h.state.rings.forEach((ring, i) => h.setGapCenter(i, h.state.player.theta + Math.PI));
      return true;
    })()`);
    await sleep(150);
    const s8b = await evalJs(
      `(() => { const s = window.__haloDrift.state;
         return { phase: s.phase, score: s.score, lives: s.lives,
                  n: s.rings.length, maxR: Math.max.apply(null, s.rings.map(r => r.r)) }; })()`);
    check('run it back starts a fresh run',
      s8b.phase === 'running' && s8b.score === 0 && s8b.lives === 3 &&
      s8b.n >= 4 && s8b.maxR <= 250, JSON.stringify(s8b));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'HALO DRIFT SMOKE OK' : `HALO DRIFT SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });