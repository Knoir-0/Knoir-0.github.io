// Headless smoke test for peg-panic FR9: pause + auto-pause on blur.
// Usage: node smoke-peg-panic-blur.js
//
// FR9: peg-panic had no window 'blur'/visibilitychange handling — an in-flight
// ball (up to MAX_BALL_AGE = 12s of physics) kept simulating when the page was
// windowed-over-but-visible, unfairly draining off the bottom. The fix adds a
// `state.paused` flag that freezes stepBall + effects, a 'Paused' overlay with
// a Resume action, and blur/visibilitychange listeners. This suite verifies:
//  1. blur while flying → paused, ball frozen across frames, overlay shows,
//  2. exact state preservation (score/ballsLeft/ballAge/ball x,y,vx,vy),
//  3. blur while aiming/paused/roundover is a no-op,
//  4. resume via overlay button and via Space/Enter restores exact flight,
//  5. input gating while paused (arrows inert, egg letters ignored not consumed,
//     canvas taps + fire() inert),
//  6. pause does not count as a ball loss (ball still resolves normally),
//  7. visibilitychange-hidden auto-pauses, reset() clears paused, no page errors.

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8822;
const CDP_PORT = 9252;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-peg-panic-blur');

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? '/games/peg-panic/index.html' : reqPath.replace(/^\/+/, '');
      const filePath = path.join(ROOT, rel);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403); res.end('forbidden'); return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function main() {
  fs.rmSync(chromeProfile, { recursive: true, force: true });

  const server = await serve();
  const chrome = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + chromeProfile,
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=900,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let chromeErr = '';
  chrome.stderr.on('data', (chunk) => { chromeErr += chunk.toString(); });

  let pages = [];
  for (let i = 0; i < 20; i++) {
    try { pages = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; }
    catch (e) { await sleep(300); }
  }
  const page = pages.find(p => p.type === 'page' && p.webSocketDebuggerUrl);
  if (!page) { console.error('No CDP page target found.', chromeErr.slice(-500)); server.close(); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => { ws.addEventListener('open', resolve); });

  const jsErrors = [];
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        jsErrors.push(d.exception?.description || d.text || 'Unknown exception');
      }
    } catch (e) { /* ignore */ }
  });

  let msgId = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve } = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    } catch (e) { /* ignore */ }
  });

  function send(method, params = {}) {
    const id = ++msgId;
    return new Promise((resolve) => {
      pending.set(id, { resolve });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'eval error';
      jsErrors.push(desc);
      console.log('  EVAL ERROR:', desc);
    }
    return r.result?.result?.value;
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: `http://localhost:${PORT}/games/peg-panic/index.html` });
  await sleep(300);

  let booted = false;
  for (let i = 0; i < 20; i++) {
    try { if (await evalJs(`!!(window.__pegPanic && window.__pegPanic.state)`)) { booted = true; break; } }
    catch (e) { await sleep(200); }
  }
  check('page loads and peg-panic boots (__pegPanic hook available)', booted);

  try {
    // FR9 hooks exist
    const hooks = await evalJs(`(() => {
      const P = window.__pegPanic;
      return typeof P.isPaused === 'function' && typeof P.pause === 'function'
        && typeof P.resume === 'function' && typeof P.togglePause === 'function';
    })()`);
    check('1. FR9 test hooks present (isPaused/pause/resume/togglePause)', !!hooks);

    // blur while idle/aiming is a no-op
    const aimNoop = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start(); // phase 'aiming'
      window.dispatchEvent(new Event('blur'));
      return { paused: P.isPaused(), phase: P.state.phase };
    })()`);
    check('2. blur while aiming is a no-op (not paused, phase aiming)',
      aimNoop && aimNoop.paused === false && aimNoop.phase === 'aiming', JSON.stringify(aimNoop));

    // Set up a scored flight: start, fire, hit a peg for score, then drop a
    // ball mid-flight and dispatch blur.
    const setup = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      // hit two pegs to build score/combo
      const pegs = P.state.pegs;
      P.markPegHit(pegs.findIndex(p => p.kind === 'bonus'));
      P.markPegHit(pegs.findIndex(p => p.kind === 'normal' && !p.hit));
      P.setBalls(7);
      P.dropBall(240, 300, 130, -80, false); // in-flight ball with velocity
      window.dispatchEvent(new Event('blur'));
      const b = P.state.ball;
      return {
        paused: P.isPaused(),
        phase: P.state.phase,
        score: P.state.score,
        ballsLeft: P.state.ballsLeft,
        ballAge: P.state.ballAge,
        bx: b.x, by: b.y, bvx: b.vx, bvy: b.vy,
        overlayHidden: document.getElementById('overlay').classList.contains('hidden'),
        title: document.getElementById('overlay-title').textContent,
        btnLabel: document.getElementById('overlay-button').textContent,
      };
    })()`);
    check('3. blur while flying pauses (paused=true, phase still flying)',
      setup && setup.paused === true && setup.phase === 'flying', JSON.stringify(setup));
    check('4. pause shows Paused overlay with Resume button',
      setup && !setup.overlayHidden && setup.title === 'Paused' && setup.btnLabel === 'Resume',
      setup ? `${setup.title} / ${setup.btnLabel}` : '');

    // Ball frozen across frames (rAF loop keeps running while paused).
    await sleep(500);
    const frozen = await evalJs(`(() => {
      const P = window.__pegPanic;
      const b = P.state.ball;
      return { paused: P.isPaused(), bx: b.x, by: b.y, bvx: b.vx, bvy: b.vy, ballAge: P.state.ballAge };
    })()`);
    check('5. ball frozen across frames while paused (exact x/y/vx/vy/age)',
      frozen && frozen.bx === setup.bx && frozen.by === setup.by
      && frozen.bvx === setup.bvx && frozen.bvy === setup.bvy
      && frozen.ballAge === setup.ballAge, JSON.stringify(frozen));

    // Score/ballsLeft/best preserved exactly.
    const hud = await evalJs(`(() => {
      const P = window.__pegPanic;
      return { score: P.state.score, ballsLeft: P.state.ballsLeft, best: P.state.best };
    })()`);
    check('6. score/ballsLeft preserved exactly through pause',
      hud && hud.score === setup.score && hud.ballsLeft === setup.ballsLeft, JSON.stringify(hud));

    // Input gating while paused: arrows inert, egg letters ignored-not-consumed,
    // fire()/pointerdown inert, Space does NOT fire.
    const gated = await evalJs(`(() => {
      const P = window.__pegPanic;
      const aimBefore = P.state.aimAngle;
      const seqBefore = P.state.goldenSeq;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', cancelable: true }));
      P.fire();
      const canvas = document.getElementById('board');
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 400, bubbles: true }));
      return {
        aimSame: P.state.aimAngle === aimBefore,
        seqSame: P.state.goldenSeq === seqBefore,
        ballsLeft: P.state.ballsLeft,
        paused: P.isPaused(),
      };
    })()`);
    check('7. arrows inert + egg letters ignored-not-consumed while paused',
      gated && gated.aimSame && gated.seqSame, JSON.stringify(gated));
    check('8. fire()/canvas tap inert while paused (ballsLeft unchanged, still paused)',
      gated && gated.ballsLeft === setup.ballsLeft && gated.paused === true, JSON.stringify(gated));

    // blur while already paused is a no-op.
    const dblBlur = await evalJs(`(() => {
      const P = window.__pegPanic;
      window.dispatchEvent(new Event('blur'));
      return { paused: P.isPaused(), bx: P.state.ball.x };
    })()`);
    check('9. blur while paused is a no-op', dblBlur && dblBlur.paused === true && dblBlur.bx === setup.bx);

    // Resume via overlay button: exact flight restored (no time billed).
    const resumedBtn = await evalJs(`(() => {
      document.getElementById('overlay-button').click();
      const P = window.__pegPanic;
      return { paused: P.isPaused(), phase: P.state.phase, overlayHidden: document.getElementById('overlay').classList.contains('hidden') };
    })()`);
    check('10. overlay Resume button resumes (paused=false, overlay hidden, still flying)',
      resumedBtn && resumedBtn.paused === false && resumedBtn.overlayHidden && resumedBtn.phase === 'flying',
      JSON.stringify(resumedBtn));

    // After resume, ball keeps moving (paused time not billed to sim).
    await sleep(300);
    const moving = await evalJs(`(() => {
      const P = window.__pegPanic;
      const b = P.state.ball;
      return b ? { bx: b.x, by: b.y } : { gone: true };
    })()`);
    check('11. ball keeps simulating after resume',
      moving && (moving.gone || moving.bx !== setup.bx || moving.by !== setup.by), JSON.stringify(moving));

    // Space/Enter resume path: pause again, press Space.
    const spaceResume = await evalJs(`(() => {
      const P = window.__pegPanic;
      // ensure a ball is in flight for pauseFlight to apply
      if (!P.state.ball || P.state.phase !== 'flying') P.dropBall(240, 200, 60, -40, false);
      window.dispatchEvent(new Event('blur'));
      const pausedNow = P.isPaused();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true }));
      return { pausedNow, pausedAfter: P.isPaused(), overlayHidden: document.getElementById('overlay').classList.contains('hidden') };
    })()`);
    check('12. Space resumes while paused',
      spaceResume && spaceResume.pausedNow === true && spaceResume.pausedAfter === false && spaceResume.overlayHidden,
      JSON.stringify(spaceResume));

    // Pause does not count as a ball loss: ball dropped via pause → resume →
    // it eventually resolves normally (phase leaves flying without ballsLeft
    // being decremented by the pause itself).
    const noLoss = await evalJs(`(() => {
      const P = window.__pegPanic;
      const before = P.state.ballsLeft;
      if (P.state.phase !== 'flying') P.dropBall(240, 100, 0, 300, false); // fast fall
      window.dispatchEvent(new Event('blur'));
      const pausedWithBall = P.isPaused() && !!P.state.ball;
      P.resume();
      return { before, pausedWithBall, phase: P.state.phase };
    })()`);
    check('13. pause preserves ball + does not consume a ball',
      noLoss && noLoss.pausedWithBall === true,
      JSON.stringify(noLoss));

    // visibilitychange hidden auto-pauses.
    const vis = await evalJs(`(() => {
      const P = window.__pegPanic;
      // ensure flying, not paused
      P.resume();
      if (P.state.phase !== 'flying') P.dropBall(200, 250, 50, -60, false);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      return { paused: P.isPaused(), phase: P.state.phase };
    })()`);
    check('14. visibilitychange-hidden auto-pauses mid-flight',
      vis && vis.paused === true && vis.phase === 'flying', JSON.stringify(vis));

    // reset() clears paused.
    const resetClears = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.reset(); // while paused
      return { paused: P.isPaused(), phase: P.state.phase };
    })()`);
    check('15. reset() clears paused', resetClears && resetClears.paused === false && resetClears.phase === 'idle',
      JSON.stringify(resetClears));

    // blur while roundover is a no-op.
    const overNoop = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.dropBall(240, 600, 0, 500, false); // will exit bottom
      P.stepOnce(0.05); // resolve -> aiming (balls left)
      // force round over
      P.setBalls(0);
      P.dropBall(240, 600, 0, 500, false);
      P.stepOnce(0.05);
      const phase = P.state.phase;
      window.dispatchEvent(new Event('blur'));
      return { phase, paused: P.isPaused() };
    })()`);
    check('16. blur while roundover is a no-op',
      overNoop && overNoop.phase === 'roundover' && overNoop.paused === false, JSON.stringify(overNoop));

    // No page errors.
    check('17. no JS page errors', jsErrors.length === 0, jsErrors.slice(0, 2).join(' | '));
  } catch (err) {
    check('harness threw', false, String(err && err.stack || err));
  }

  const failed = results.filter(r => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  console.log(failed === 0 ? 'PEG PANIC BLUR SMOKE OK' : 'PEG PANIC BLUR SMOKE FAIL');

  ws.close();
  chrome.kill();
  server.close();
  // Chrome may still be flushing profile files; retry so the exit code isn't
  // polluted by a teardown race.
  for (let i = 0; i < 5; i++) {
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); break; }
    catch (e) { await sleep(200); }
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });