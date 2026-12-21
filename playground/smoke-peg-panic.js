// Headless smoke test for Peg Panic (games/peg-panic).
// Usage: node smoke-peg-panic.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8802;
const CDP = 9232;
const GAME_URL = `http://127.0.0.1:${PORT}/games/peg-panic/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/peg-panic-smoke-profile',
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
    check('test hook exposed', await evalJs(`!!window.__pegPanic`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is Peg Panic', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Peg Panic'`));
    check('HUD shows score 0, 10 balls', await evalJs(
      `document.getElementById('score-value').textContent === '0' &&
       document.getElementById('balls-value').textContent === '10'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));
    check('peg field built with 30 pegs', await evalJs(
      `window.__pegPanic.state.pegs.length === 30`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('phase is aiming after start', await evalJs(`window.__pegPanic.state.phase === 'aiming'`));

    // 3. Combo scoring: 10 + 10 + 10 + 20 (x2 kicks in on 4th hit)
    const s1 = await evalJs(`(() => {
      const h = window.__pegPanic;
      for (let i = 0; i < 4; i++) h.markPegHit(i);
      return { score: h.state.score, combo: h.state.combo,
               badge: document.getElementById('combo-badge').textContent,
               badgeOn: document.getElementById('combo-badge').classList.contains('active') };
    })()`);
    check('4 peg hits: 10+10+10+20 with x2 on 4th (score 50)',
      s1.score === 50 && s1.combo === 4, JSON.stringify(s1));
    check('combo badge shows COMBO x4 and is active',
      s1.badge === 'COMBO x4' && s1.badgeOn, JSON.stringify(s1));
    check('targets decreased by 4', await evalJs(`window.__pegPanic.targetsLeft() === 25`));

    // 4. Bonus peg is worth 25 base
    const s2 = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.start();
      h.markPegHit(26); // first bonus peg
      return { score: h.state.score, combo: h.state.combo };
    })()`);
    check('bonus peg scores 25 (x1 combo)', s2.score === 25 && s2.combo === 1, JSON.stringify(s2));

    // 5. Fire: consumes a ball, spawns a flying ball
    const s3 = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.setAim(Math.PI / 2);
      h.fire();
      const before = h.state.ball.y;
      for (let i = 0; i < 10; i++) h.stepOnce(0.016);
      return { balls: h.state.ballsLeft, phase: h.state.phase,
               ballExists: !!h.state.ball, moved: h.state.ball.y > before };
    })()`);
    check('fire consumes a ball and launches (balls 9)', s3.balls === 9 && s3.phase === 'flying', JSON.stringify(s3));
    check('ball moves under gravity', s3.ballExists && s3.moved, JSON.stringify(s3));

    // 5b. Regression (P1): keyboard aim direction. Canvas y-axis points down,
    // so a larger angle aims leftward: ArrowLeft must increase aimAngle,
    // ArrowRight must decrease it. (Before the fix these were inverted.)
    const s3b = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.reset(); h.start();
      h.setAim(Math.PI / 2);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
      const afterLeft = h.state.aimAngle;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      const afterRight = h.state.aimAngle;
      return { afterLeft, afterRight };
    })()`);
    check('ArrowLeft aims leftward (angle increases)', s3b.afterLeft > Math.PI / 2, JSON.stringify(s3b));
    check('ArrowRight aims rightward (angle decreases)', s3b.afterRight < s3b.afterLeft, JSON.stringify(s3b));

    // 6. Ball out the bottom with 0 balls left ends the round
    const s4 = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.reset(); h.start(); h.setBalls(0);
      h.markPegHit(0); // score some points so the best is saved on round end
      h.dropBall(20, 400, 0, 300, false);
      for (let i = 0; i < 100 && h.state.phase === 'flying'; i++) h.stepOnce(0.016);
      return { phase: h.state.phase, reason: h.state.roundReason,
               overlay: !document.getElementById('overlay').classList.contains('hidden'),
               title: document.getElementById('overlay-title').textContent };
    })()`);
    check('drain last ball ends round (out of balls)',
      s4.phase === 'roundover' && s4.reason === 'out', JSON.stringify(s4));
    check('round-over overlay shows score summary',
      s4.overlay && s4.title === 'Round over' &&
      (await evalJs(`document.getElementById('overlay-text').textContent.includes('Score')`)));

    // 7. Best score persisted
    check('best saved to localStorage', await evalJs(
      `(() => { const b = parseInt(localStorage.getItem('pegPanicBest_v1') || '0', 10); return b >= 1; })()`));

    // 8. Clearing the board ends round as cleared
    const s5 = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.reset(); h.start();
      h.clearPegs();
      h.dropBall(20, 400, 0, 300, false);
      for (let i = 0; i < 100 && h.state.phase === 'flying'; i++) h.stepOnce(0.016);
      return { phase: h.state.phase, reason: h.state.roundReason,
               title: document.getElementById('overlay-title').textContent,
               left: h.targetsLeft() };
    })()`);
    check('clearing all pegs wins the round',
      s5.phase === 'roundover' && s5.reason === 'cleared' && s5.left === 0 && s5.title === 'Board cleared!',
      JSON.stringify(s5));

    // 9. Free-ball peg grants an extra ball
    const s6 = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.reset(); h.start();
      h.setBalls(3);
      // free peg sits at (240, 380); drop a ball straight onto it
      h.dropBall(240, 340, 0, 250, false);
      let saved = false;
      for (let i = 0; i < 400 && h.state.phase === 'flying'; i++) {
        h.stepOnce(0.016);
        if (h.state.ballsLeft > 3) { saved = true; break; }
      }
      return { saved, balls: h.state.ballsLeft, phase: h.state.phase };
    })()`);
    check('blue free peg saves the ball (+1)', s6.saved && s6.balls === 4, JSON.stringify(s6));

    // 9b. Regression (P2): hitting the free peg with no ball in flight must not
    // crash. awardHit() used to deref state.ball.free before its null guard,
    // throwing a TypeError when markPegHit ran on the free peg with ball === null.
    const s6b = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.reset();
      const freeIdx = h.state.pegs.findIndex(p => p.kind === 'free');
      try {
        h.markPegHit(freeIdx);
        return { threw: false, hit: h.state.pegs[freeIdx].hit };
      } catch (e) {
        return { threw: true, msg: String(e && e.message || e) };
      }
    })()`);
    check('free peg hit with no ball in flight does not crash',
      !s6b.threw && s6b.hit === true, JSON.stringify(s6b));

    // 9c. Regression (PP1): the stuck-ball safety grant for a free ball must show
    // the '+1 BALL' float, just like the bottom-bounce grant. Before the fix the
    // safety path incremented ballsLeft silently — the extra ball appeared in the
    // HUD with zero on-screen confirmation.
    const s6c = await evalJs(`(() => {
      const h = window.__pegPanic;
      h.reset();
      h.setBalls(3);
      // free ball, nearly stopped, sitting in the bottom band: the slow+low
      // safety condition (speed < MIN_SHOT_SPEED && y > H - 80) fires on the
      // first step, independent of ballAge.
      h.dropBall(240, 500, 10, 10, true);
      const before = h.state.ballsLeft;
      h.stepOnce(0.016);
      return {
        before,
        after: h.state.ballsLeft,
        floats: h.state.floats.map(f => f.text),
        freeCleared: !h.state.ball || h.state.ball.free === false
      };
    })()`);
    check('safety grant for stuck free ball shows +1 BALL float',
      s6c.after === s6c.before + 1 && s6c.floats.includes('+1 BALL') && s6c.freeCleared,
      JSON.stringify(s6c));

    // 10. Restart from overlay
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('play again starts a fresh round', await evalJs(
      `(() => { const s = window.__pegPanic.state;
         return s.phase === 'aiming' && s.score === 0 && s.ballsLeft === 10 && s.pegs.every(p => p.kind === 'free' || !p.hit); })()`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'PEG PANIC SMOKE OK' : `PEG PANIC SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });