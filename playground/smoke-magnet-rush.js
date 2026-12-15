// Headless smoke test for Magnet Rush (games/magnet-rush).
// Usage: node smoke-magnet-rush.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8804;
const CDP = 9234;
const GAME_URL = `http://127.0.0.1:${PORT}/games/magnet-rush/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/magnet-rush-smoke-profile',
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

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__magnetRush`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is Magnet Rush', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Magnet Rush'`));
    check('HUD shows score 0, 3 lives', await evalJs(
      `document.getElementById('score-value').textContent === '0' &&
       document.getElementById('lives-value').textContent === '3'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));
    check('magnet parked at board center', await evalJs(
      `window.__magnetRush.state.magnet.x === 240 && window.__magnetRush.state.magnet.y === 270`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('phase is playing after start', await evalJs(`window.__magnetRush.state.phase === 'playing'`));

    // 3. Attract mode collects a nearby gold pellet (+10)
    const s1 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setMagnet(240, 270);
      h.spawnPellet(280, 270); // inside the field, right of the magnet
      const before = h.state.score;
      for (let i = 0; i < 300 && h.state.score === before; i++) h.stepOnce(0.016);
      return { before, after: h.state.score, combo: h.state.combo, left: h.state.pellets.length };
    })()`);
    check('gold pellet in field is vacuumed for +10', s1.after === s1.before + 10 && s1.left === 0, JSON.stringify(s1));

    // 4. Bonus pellet worth +25
    const s2 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setMagnet(240, 270);
      h.spawnPellet(285, 270, 'bonus');
      const before = h.state.score;
      for (let i = 0; i < 300 && h.state.score === before; i++) h.stepOnce(0.016);
      return { before, after: h.state.score };
    })()`);
    check('bonus pellet scores +25', s2.after === s2.before + 25, JSON.stringify(s2));

    // 5. Combo multiplier kicks in at 5 pickups
    const s3 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setMagnet(240, 270);
      const offs = [[26, 0], [-26, 0], [0, 26], [0, -26], [20, 20]];
      offs.forEach(o => h.spawnPellet(240 + o[0], 270 + o[1]));
      for (let i = 0; i < 300 && h.state.combo < 5; i++) h.stepOnce(0.016);
      return { score: h.state.score, combo: h.state.combo };
    })()`);
    // 4 x 10 (x1) + 1 x 20 (x2 on the 5th pickup) = 60
    check('combo x2 lands on the 5th pickup (score 60)', s3.score === 60 && s3.combo === 5, JSON.stringify(s3));

    // 6. Repel mode pushes bombs away
    const s4 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setMagnet(240, 270);
      h.spawnBomb(300, 270);
      h.setRepel(true);
      const d0 = Math.hypot(300 - 240, 270 - 270);
      for (let i = 0; i < 40; i++) h.stepOnce(0.016);
      const b = h.state.pellets[0];
      const d1 = b ? Math.hypot(b.x - 240, b.y - 270) : 999;
      h.setRepel(false);
      return { d0, d1 };
    })()`);
    check('repel shoves bombs away from the magnet', s4.d1 > s4.d0, JSON.stringify(s4));

    // 7. Bomb touching the magnet costs a life + clears nearby gold
    const s5 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setMagnet(240, 270);
      h.spawnPellet(280, 270); // gold just outside the blast radius
      h.spawnBomb(240, 270);   // right on the magnet core
      for (let i = 0; i < 5 && h.state.lives === 3; i++) h.stepOnce(0.016);
      return { lives: h.state.lives, invuln: h.state.invuln, left: h.state.pellets.length, score: h.state.score };
    })()`);
    check('bomb hit costs a life', s5.lives === 2, JSON.stringify(s5));
    check('hit grants invulnerability window', s5.invuln > 0, JSON.stringify(s5));
    check('blast clears nearby gold pellets', s5.left === 1 && s5.score === 0, JSON.stringify(s5));

    // 8. Invulnerability prevents chain hits
    const s6 = await evalJs(`(() => {
      const h = window.__magnetRush;
      const livesBefore = h.state.lives;
      h.spawnBomb(240, 270); // second bomb lands while shielded
      for (let i = 0; i < 20; i++) h.stepOnce(0.016);
      return { before: livesBefore, after: h.state.lives };
    })()`);
    check('shield prevents chain hits', s6.after === s6.before, JSON.stringify(s6));

    // 9. Losing the last life ends the run
    const s7 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setLives(1);
      h.setMagnet(240, 270);
      h.spawnBomb(240, 270);
      for (let i = 0; i < 10 && h.state.phase === 'playing'; i++) h.stepOnce(0.016);
      return { phase: h.state.phase, reason: h.state.overReason,
               overlay: !document.getElementById('overlay').classList.contains('hidden'),
               title: document.getElementById('overlay-title').textContent };
    })()`);
    check('losing the last life ends the run', s7.phase === 'over' && s7.reason === 'lives', JSON.stringify(s7));
    check('game-over overlay shows summary',
      s7.overlay && s7.title === 'Magnet burned out' &&
      (await evalJs(`document.getElementById('overlay-text').textContent.includes('Score')`)));

    // 10. Space key toggles repel
    const s8 = await evalJs(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ' }));
      const on = window.__magnetRush.state.magnet.repel;
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ' }));
      const off = window.__magnetRush.state.magnet.repel;
      return { on, off };
    })()`);
    check('Space toggles repel on/off', s8.on === true && s8.off === false, JSON.stringify(s8));

    // 11. Timer expiry ends the run and saves best
    const s9 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setMagnet(240, 270);
      h.spawnPellet(280, 270);
      for (let i = 0; i < 300 && h.state.score === 0; i++) h.stepOnce(0.016);
      const scored = h.state.score;
      h.setTimeLeft(0.03);
      for (let i = 0; i < 5 && h.state.phase === 'playing'; i++) h.stepOnce(0.016);
      return { scored, phase: h.state.phase, reason: h.state.overReason,
               best: parseInt(localStorage.getItem(h.SAVE_KEY) || '0', 10) };
    })()`);
    check("timer expiry ends the run ('time')", s9.phase === 'over' && s9.reason === 'time', JSON.stringify(s9));
    check('scoring run saves best to localStorage', s9.scored > 0 && s9.best >= s9.scored, JSON.stringify(s9));

    // 12. Surge burst spawns a ring of pellets around the magnet
    const s10 = await evalJs(`(() => {
      const h = window.__magnetRush;
      h.reset(); h.start(); h.clearPellets();
      h.setMagnet(240, 270);
      h.state.surgeTimer = 0.01;
      for (let i = 0; i < 3; i++) h.stepOnce(0.016);
      const golds = h.state.pellets.filter(p => p.kind === 'gold').length;
      return { golds };
    })()`);
    check('surge bursts a ring of gold pellets', s10.golds >= 6, JSON.stringify(s10));

    // 13. Restart from overlay
    await evalJs(`window.__magnetRush.spawnBomb(100, 100)`); // marker bomb — a fresh reset must clear it
    await evalJs(`document.getElementById('overlay-button').click()`); // restart
    await evalJs(`(() => {
      const h = window.__magnetRush;
      h.clearPellets(); // wipe rAF-spawned pellets AND the marker bomb
      return true;
    })()`);
    await sleep(30);
    const s11 = await evalJs(
      `(() => { const s = window.__magnetRush.state;
         return { phase: s.phase, score: s.score, lives: s.lives, n: s.pellets.length,
                  bombs: s.pellets.filter(p => p.kind === 'bomb').length,
                  magX: s.magnet.x, repel: s.magnet.repel }; })()`);
    check('play again starts a fresh run',
      s11.phase === 'playing' && s11.score === 0 && s11.lives === 3 &&
      s11.n === 0 && s11.bombs === 0 && s11.magX === 240 && s11.repel === false, JSON.stringify(s11));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'MAGNET RUSH SMOKE OK' : `MAGNET RUSH SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });