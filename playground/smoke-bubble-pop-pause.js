// FR11 pause smoke test for Bubble Pop (games/bubble-pop).
// Covers: P/Escape toggle, frozen shot/score/discoT while paused, blur
// auto-pause (with key-clear), resume restores exact state, fire/pointer
// ignored while paused, overlay shows/hides, game-over flow unaffected,
// DISCO egg letters ignored (not consumed) while paused.
// Usage: node smoke-bubble-pop-pause.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8806;
const CDP = 9263;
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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/bubble-pop-pause-smoke-profile',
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
    const key = (type, k) => evalJs(
      `document.dispatchEvent(new KeyboardEvent('${type}', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`);

    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('pause hooks exposed', await evalJs(
      `typeof window.__bubblePop.pause === 'function' &&
       typeof window.__bubblePop.resume === 'function' &&
       typeof window.__bubblePop.isPaused === 'function'`));

    // ---------------------------------------------------------------- P toggle
    await evalJs(`window.__bubblePop.start()`);
    check('1. start() leaves game unpaused', await evalJs(`window.__bubblePop.isPaused() === false`));

    await key('keydown', 'p');
    await key('keyup', 'p');
    check('2. P pauses during play', await evalJs(`window.__bubblePop.isPaused() === true`));
    check('3. phase stays "playing" while paused (paused is a flag, not a phase)',
      await evalJs(`window.__bubblePop.state.phase === 'playing'`));
    check('4. overlay visible with "Paused" title and "Resume" button', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent === 'Paused' &&
       document.getElementById('overlay-button').textContent === 'Resume'`));

    await key('keydown', 'p');
    await key('keyup', 'p');
    check('5. P again resumes', await evalJs(
      `window.__bubblePop.isPaused() === false &&
       document.getElementById('overlay').classList.contains('hidden')`));

    await key('keydown', 'Escape');
    await key('keyup', 'Escape');
    check('6. Escape also pauses', await evalJs(`window.__bubblePop.isPaused() === true`));
    await key('keydown', 'Escape');
    await key('keyup', 'Escape');
    check('7. Escape again resumes', await evalJs(`window.__bubblePop.isPaused() === false`));

    // ------------------------------------------------ frozen sim while paused
    // Pause FIRST, then place a shot at a known position via setShot, so the
    // rAF loop cannot race the snapshot: any movement while paused is the bug.
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.start();
      B.pause();
      B.setShot(240, 300, 0, -400);
    })()`);
    check('8. shot placed while paused', await evalJs(`!!window.__bubblePop.state.shot`));
    await sleep(300); // several rAF frames pass while paused
    const afterFreeze = await evalJs(`(() => {
      const s = window.__bubblePop.state.shot;
      return s ? JSON.stringify({ x: s.x, y: s.y }) : null;
    })()`);
    check('9. shot position frozen across frames while paused',
      afterFreeze === JSON.stringify({ x: 240, y: 300 }), `got ${afterFreeze}`);

    // score/best/level/combo/shotsSinceRow preserved exactly
    const beforeState = await evalJs(`(() => {
      const s = window.__bubblePop.state;
      return JSON.stringify({ score: s.score, best: s.best, level: s.level, combo: s.combo, shotsSinceRow: s.shotsSinceRow });
    })()`);
    // pause, then resume and confirm the same state comes back
    await key('keydown', 'p');
    await key('keyup', 'p');
    await sleep(150);
    await key('keydown', 'p');
    await key('keyup', 'p');
    const afterState = await evalJs(`(() => {
      const s = window.__bubblePop.state;
      return JSON.stringify({ score: s.score, best: s.best, level: s.level, combo: s.combo, shotsSinceRow: s.shotsSinceRow });
    })()`);
    check('10. pause/resume preserves score/best/level/combo/shotsSinceRow exactly',
      afterState === beforeState, `${beforeState} -> ${afterState}`);

    // discoT decay frozen while paused
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.resetDisco();
      B.start();
      B.state.discoT = 3; // pretend disco is mid-flight
    })()`);
    const discoBefore = await evalJs(`window.__bubblePop.state.discoT`);
    await key('keydown', 'p');
    await key('keyup', 'p');
    await sleep(300);
    const discoAfter = await evalJs(`window.__bubblePop.state.discoT`);
    check('11. discoT decay frozen while paused', discoAfter === discoBefore,
      `${discoBefore} -> ${discoAfter}`);
    await evalJs(`window.__bubblePop.resume(); window.__bubblePop.resetDisco(); true`);

    // ------------------------------------------------ input gated while paused
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.resetDisco();
      B.start();
      B.state.shot = null;
    })()`);
    await key('keydown', 'p');
    await key('keyup', 'p');
    await evalJs(`window.__bubblePop.fire()`); // direct fire() call must also be gated
    check('12. fire() ignored while paused', await evalJs(`window.__bubblePop.state.shot === null`));
    await key('keydown', ' ');
    await key('keyup', ' ');
    check('13. Space ignored while paused (no shot, no restart)', await evalJs(
      `window.__bubblePop.state.shot === null && window.__bubblePop.state.paused === true &&
       window.__bubblePop.state.phase === 'playing'`));
    // pointerdown on the canvas must not aim or fire while paused
    const aimBefore = await evalJs(`window.__bubblePop.state.aim`);
    await evalJs(`(() => {
      const c = document.getElementById('board');
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 20, clientY: r.top + 40, bubbles: true }));
      c.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 30, clientY: r.top + 60, bubbles: true }));
      return true;
    })()`);
    check('14. pointer aim/fire ignored while paused', await evalJs(
      `window.__bubblePop.state.aim === ${aimBefore} && window.__bubblePop.state.shot === null`));

    // ------------------------------------------------ DISCO letters while paused
    await evalJs(`window.__bubblePop.resetDisco(); window.__bubblePop.start(); true`);
    await key('keydown', 'd'); await key('keyup', 'd');
    await key('keydown', 'p'); await key('keyup', 'p');
    // typing the rest of "isco" while paused must not feed the buffer (ignore)
    for (const k of ['i', 's', 'c', 'o']) { await key('keydown', k); await key('keyup', k); }
    check('15. disco letters while paused do not activate disco (ignored)',
      await evalJs(`window.__bubblePop.discoActive() === false`));
    await key('keydown', 'p'); await key('keyup', 'p'); // resume
    // after resume the buffer was NOT advanced by paused letters, so a fresh
    // 'd' still starts the sequence cleanly; typing the full word works.
    for (const k of ['d', 'i', 's', 'c', 'o']) { await key('keydown', k); await key('keyup', k); }
    check('16. disco word still activates after resume (paused letters not consumed)',
      await evalJs(`window.__bubblePop.discoActive() === true`));
    await evalJs(`window.__bubblePop.resetDisco(); window.__bubblePop.start(); true`);

    // ------------------------------------------------ blur auto-pause
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.start();
      B.setAim(Math.PI / 2);
      B.setShot(B.LAUNCH_X, B.LAUNCH_Y - 60, 0, -400);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    })()`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('17. blur auto-pauses a run in progress', await evalJs(`window.__bubblePop.isPaused() === true`));
    // aim must not keep turning after blur (keys un-latched AND sim paused)
    const aimAtBlur = await evalJs(`window.__bubblePop.state.aim`);
    await sleep(250);
    check('18. aim frozen after blur (keys un-latched AND sim paused)',
      Math.abs(await evalJs(`window.__bubblePop.state.aim`) - aimAtBlur) < 1e-9);
    // blur while already paused must not double-pause or break state
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('19. second blur while paused is a no-op', await evalJs(`window.__bubblePop.isPaused() === true`));
    // blur while not playing is a no-op (reset() keeps phase; set 'ready' like boot does)
    await evalJs(`window.__bubblePop.resume(); window.__bubblePop.reset(); window.__bubblePop.state.phase = 'ready'; true`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('20. blur outside "playing" does not pause', await evalJs(
      `window.__bubblePop.isPaused() === false && window.__bubblePop.state.phase === 'ready'`));

    // ------------------------------------------------ overlay button resumes
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.start();
      B.pause();
    })()`);
    check('21. overlay shows "Resume" while paused', await evalJs(
      `document.getElementById('overlay-button').textContent === 'Resume' &&
       !document.getElementById('overlay').classList.contains('hidden')`));
    await evalJs(`document.getElementById('overlay-button').click()`);
    check('22. overlay button resumes (no restart)', await evalJs(
      `window.__bubblePop.isPaused() === false &&
       document.getElementById('overlay').classList.contains('hidden') &&
       window.__bubblePop.state.phase === 'playing'`));

    // ------------------------------------------------ restart clears paused
    await evalJs(`(() => { const B = window.__bubblePop; B.start(); B.pause(); B.start(); })()`);
    check('23. start() clears paused state', await evalJs(
      `window.__bubblePop.isPaused() === false &&
       document.getElementById('overlay').classList.contains('hidden')`));
    await evalJs(`(() => { const B = window.__bubblePop; B.pause(); B.reset(); })()`);
    check('24. reset() clears paused state', await evalJs(`window.__bubblePop.isPaused() === false`));

    // ------------------------------------------------ game-over flow unaffected
    // Drive a game over: drop a bubble across the danger line, then resolve.
    await evalJs(`(() => {
      const B = window.__bubblePop;
      B.reset();
      B.start();
      B.clearGrid();
      const r = Math.round((B.DANGER_Y - B.TOP_Y - B.R) / B.ROW_H);
      B.place(r, 5, 0); // center column: straight-up shot lands on it -> danger line
      B.setAim(Math.PI / 2);
      B.fire();
    })()`);
    // stepUntil-style: run deterministic steps until the shot lands and resolves
    await evalJs(`(() => {
      const B = window.__bubblePop;
      for (let i = 0; i < 400 && B.state.phase === 'playing'; i++) B.stepOnce(0.02);
      return true;
    })()`);
    check('25. game-over flow reached (danger line)', await evalJs(
      `window.__bubblePop.state.phase === 'over'`),
      `phase=${await evalJs(`window.__bubblePop.state.phase`)}`);
    await evalJs(`(() => { const B = window.__bubblePop; B.pause(); })()`);
    check('26. pause() is a no-op after game over', await evalJs(
      `window.__bubblePop.isPaused() === false && window.__bubblePop.state.phase === 'over' &&
       document.getElementById('overlay-title').textContent === 'The bubbles won'`));
    // P must not toggle anything once the run is over
    await key('keydown', 'p'); await key('keyup', 'p');
    check('27. P ignored after game over', await evalJs(
      `window.__bubblePop.isPaused() === false && window.__bubblePop.state.phase === 'over'`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'BUBBLE POP PAUSE SMOKE OK' : `BUBBLE POP PAUSE SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });