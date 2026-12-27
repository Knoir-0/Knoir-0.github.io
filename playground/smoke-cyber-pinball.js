// Headless smoke test for cyber-pinball.
// Usage: node smoke-cyber-pinball.js
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8837;
const CDP_PORT = 9267;
const chromeProfile = '/tmp/cyber-pinball-smoke-profile';

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('No Chrome/Chromium binary found');
  process.exit(1);
}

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
      res.on('data', (c) => { data += c; });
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
  '.svg': 'image/svg+xml',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'games/cyber-pinball/index.html' : reqPath.replace(/^\/+/, '');
      const filePath = path.join(ROOT, rel);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('forbidden');
        return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('not found');
          return;
        }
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
    CHROME,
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
  chrome.stderr.on('data', (c) => { chromeErr += c.toString(); });

  try {
    let pages = [];
    for (let i = 0; i < 30; i++) {
      try { pages = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; }
      catch { await sleep(250); }
    }
    const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
    if (!page) throw new Error('No CDP page target found: ' + chromeErr.slice(-400));

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve) => ws.addEventListener('open', resolve));

    let msgId = 0;
    const pending = new Map();
    const jsErrors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        jsErrors.push(d.exception?.description || d.text || 'runtime exception');
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        jsErrors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve) => {
        const id = ++msgId;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });

    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) {
        jsErrors.push(r.result.exceptionDetails.exception?.description || 'eval error');
      }
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/cyber-pinball/index.html` });
    await sleep(700);

    // 1. Boot state
    check('page loads with zero JS errors', jsErrors.length === 0, jsErrors.join(' | '));
    const boot = await evalJs('window.__cyberPinball.state()');
    check('boots in idle phase with overlay visible', boot.phase === 'idle' && !boot.overlayHidden);
    check('initial HUD values (ball 1/3, mult 1x)', boot.ballNum === 1 && boot.ballsLeft === 3 && boot.mult === 1);

    // 2. Start & plunger launch into playfield
    await evalJs('document.getElementById("overlay-button").click()');
    await sleep(60);
    const started = await evalJs('window.__cyberPinball.state()');
    check('clicking overlay starts game & spawns plunger ball', started.phase === 'playing' && started.overlayHidden && started.activeBalls === 1 && started.inPlayBalls === 0);

    await evalJs(`(() => {
      window.__cyberPinball.launch(0.85);
      for (let i = 0; i < 90; i++) window.__cyberPinball.step(1 / 60);
    })()`);
    const afterLaunch = await evalJs('window.__cyberPinball.state()');
    check('launched ball arcs over top dome into playfield', afterLaunch.inPlayBalls >= 1 && afterLaunch.ballSaverTimer > 0, JSON.stringify(afterLaunch));

    // 3. Flipper movement
    const restAngles = await evalJs('({ l: window.__cyberPinball.state().leftFlipperAngle, r: window.__cyberPinball.state().rightFlipperAngle })');
    await evalJs(`(() => {
      window.__cyberPinball.setFlippers(true, true);
      for (let i = 0; i < 12; i++) window.__cyberPinball.step(1 / 60);
    })()`);
    const upAngles = await evalJs('({ l: window.__cyberPinball.state().leftFlipperAngle, r: window.__cyberPinball.state().rightFlipperAngle })');
    check('both flippers raise cleanly when pressed', upAngles.l < restAngles.l - 0.5 && upAngles.r > restAngles.r + 0.5, `L:${restAngles.l.toFixed(2)}->${upAngles.l.toFixed(2)} R:${restAngles.r.toFixed(2)}->${upAngles.r.toFixed(2)}`);
    await evalJs('window.__cyberPinball.setFlippers(false, false)');

    // 4. Pop bumper hit & score
    const bumperResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      api.clearBalls();
      const b0 = api.bumpers()[0];
      api.spawnBall(b0.x, b0.y + b0.r + 14, 0, -320, true);
      const before = api.state().score;
      for (let i = 0; i < 10; i++) api.step(1 / 60);
      const after = api.state();
      const pos = api.ballPositions()[0];
      return { before, afterScore: after.score, combo: after.combo, vy: pos ? pos.vy : 0 };
    })()`);
    check('pop bumper rebounds ball & awards score + combo', bumperResult.afterScore > bumperResult.before && bumperResult.combo >= 1 && bumperResult.vy > 100, JSON.stringify(bumperResult));

    // 5. Drop target bank clear -> Multiball lock
    const bankResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      api.clearBalls();
      const leftTargets = api.dropTargets().filter(t => t.bank === 'left');
      for (const t of leftTargets) {
        const mx = (t.x1 + t.x2) * 0.5;
        const my = (t.y1 + t.y2) * 0.5;
        api.clearBalls();
        api.spawnBall(mx + 18, my, -380, 0, true);
        for (let i = 0; i < 12; i++) api.step(1 / 60);
      }
      return api.state();
    })()`);
    check('clearing all 3 left drop targets advances Multiball Lock & scores >= 2000', bankResult.multiballLocks === 1 && bankResult.score >= 2000, `locks=${bankResult.multiballLocks} score=${bankResult.score}`);

    // 6. Multiball & partial drain
    const multiResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      api.clearBalls();
      api.spawnBall(211, 350, 0, 0, true);
      api.triggerMultiball();
      const s1 = api.state();
      // Drop one ball out of bottom while others remain
      api.spawnBall(211, 790, 0, 200, true);
      api.step(1 / 60);
      const s2 = api.state();
      return { active1: s1.activeBalls, multi1: s1.multiballActive, ballsLeft2: s2.ballsLeft, active2: s2.activeBalls };
    })()`);
    check('multiball spawns 3 balls and partial drain preserves lives', multiResult.active1 === 3 && multiResult.multi1 && multiResult.ballsLeft2 === 3 && multiResult.active2 === 3, JSON.stringify(multiResult));

    // 7. Ball saver rescue (must actually arc into playfield, never get stuck below plunger)
    const saverResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      api.clearBalls();
      api.setBallSaver(5.0);
      api.spawnBall(211, 790, 0, 250, true);
      api.step(1 / 60);
      const immediate = api.state();
      let enteredPlayfield = false;
      let fellBelowPlunger = false;
      for (let i = 0; i < 120; i++) {
        api.step(1 / 60);
        const pos = api.ballPositions()[0];
        if (pos) {
          if (pos.inPlay && pos.x < 404) enteredPlayfield = true;
          if (pos.x > 404 && pos.y > 702) fellBelowPlunger = true;
        }
      }
      return { immediate, enteredPlayfield, fellBelowPlunger, endPos: api.ballPositions()[0] };
    })()`);
    check('ball saver rescues early drain without losing a ball', saverResult.immediate.ballsLeft === 3 && saverResult.immediate.activeBalls === 1 && saverResult.immediate.ballSaverTimer === 0, JSON.stringify(saverResult.immediate));
    check('ball saver auto-plunges rescued ball into playfield without trapping below plunger', saverResult.enteredPlayfield && !saverResult.fellBelowPlunger, JSON.stringify({ entered: saverResult.enteredPlayfield, fellBelowPlunger: saverResult.fellBelowPlunger, endPos: saverResult.endPos }));

    // 7b. Right drop-target bank reset while ball hugs divider wall must never shove ball into plunger lane
    const targetPinchResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      const rTargets = api.dropTargets().filter(t => t.bank === 'right');
      for (const t of rTargets) {
        api.clearBalls();
        api.spawnBall((t.x1 + t.x2) * 0.5 - 18, (t.y1 + t.y2) * 0.5, 380, 0, true);
        for (let i = 0; i < 12; i++) api.step(1 / 60);
      }
      api.clearBalls();
      for (let i = 0; i < 55; i++) api.step(1 / 60);
      api.spawnBall(392.5, 332, 0, 0, true);
      let crossedIntoChute = false;
      for (let i = 0; i < 90; i++) {
        api.step(1 / 60);
        const pos = api.ballPositions()[0];
        if (pos && pos.x > 404) crossedIntoChute = true;
      }
      return { crossedIntoChute, endPos: api.ballPositions()[0] };
    })()`);
    check('right drop-target reset never pushes ball through divider into plunger lane', !targetPinchResult.crossedIntoChute, JSON.stringify(targetPinchResult));

    // 7c. Any ball in plunger lane rests on plunger head (never below plunger) and remains launchable
    const plungerGuardResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      api.clearBalls();
      api.spawnBall(423, 600, 0, 200, true);
      for (let i = 0; i < 60; i++) api.step(1 / 60);
      const resting = api.ballPositions()[0];
      api.launch(0.85);
      let entered = false;
      for (let i = 0; i < 90; i++) {
        api.step(1 / 60);
        const pos = api.ballPositions()[0];
        if (pos && pos.inPlay && pos.x < 404) entered = true;
      }
      return { resting, entered };
    })()`);
    check('ball in plunger chute never falls below plunger head and remains launchable', plungerGuardResult.resting && plungerGuardResult.resting.y <= 693 && !plungerGuardResult.resting.inPlay && plungerGuardResult.entered, JSON.stringify(plungerGuardResult));

    // 8. Nudge & Tilt
    const tiltResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      api.clearBalls();
      api.spawnBall(211, 360, 0, 0, true);
      api.nudge();
      for (let i = 0; i < 20; i++) api.step(1 / 60);
      api.nudge();
      for (let i = 0; i < 20; i++) api.step(1 / 60);
      api.nudge();
      return api.state();
    })()`);
    check('3 rapid nudges trigger TILT', tiltResult.tilted === true, `tiltHeat=${tiltResult.tiltHeat}`);

    // 9. Pause, blur auto-pause, and HYPER egg ignored (not pre-buffered) while paused
    const pauseResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      window.dispatchEvent(new Event('blur'));
      const afterBlur = api.state();
      // Type 'h','y' while paused — must NOT pre-arm HYPER buffer
      for (const ch of 'hy') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, code: 'Key' + ch.toUpperCase(), bubbles: true }));
      }
      const afterPartialPaused = api.state();
      api.resume();
      const afterResume = api.state();
      // Now type 'e','r' (or 'p','e','r') — since 'h','y' were ignored while paused, 'p' must pause instead of continuing HYPER!
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', bubbles: true }));
      const afterP = api.state();
      api.resume();
      return { afterBlur, afterPartialPaused, afterResume, afterP };
    })()`);
    check('window blur auto-pauses playing game', pauseResult.afterBlur.phase === 'paused' && !pauseResult.afterBlur.overlayHidden);
    check('HYPER letters typed while paused are ignored & not pre-buffered', pauseResult.afterPartialPaused.phase === 'paused' && pauseResult.afterP.phase === 'paused' && pauseResult.afterP.hyperTimer === 0);
    check('resume restores playing phase & hides overlay', pauseResult.afterResume.phase === 'playing' && pauseResult.afterResume.overlayHidden);

    // 10. HYPER easter egg while playing (must NOT pause on mid-sequence 'p'!)
    const hyperResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      for (const ch of 'hyper') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, code: 'Key' + ch.toUpperCase(), bubbles: true }));
      }
      return { st: api.state(), multText: document.getElementById('mult-value').textContent };
    })()`);
    check('typing HYPER activates Hyperdrive without pausing on P', hyperResult.st.phase === 'playing' && hyperResult.st.hyperTimer > 10 && hyperResult.multText === '2x', JSON.stringify(hyperResult));

    // 11. Game Over & localStorage best score persistence
    const overResult = await evalJs(`(() => {
      const api = window.__cyberPinball;
      api.start();
      // Score some points via bumper
      const b0 = api.bumpers()[0];
      api.clearBalls();
      api.spawnBall(b0.x, b0.y + b0.r + 14, 0, -320, true);
      for (let i = 0; i < 8; i++) api.step(1 / 60);
      // Drain all 3 balls with ball saver off
      for (let d = 0; d < 3; d++) {
        api.setBallSaver(0);
        api.clearBalls();
        api.spawnBall(211, 790, 0, 250, true);
        api.step(1 / 60);
      }
      return { st: api.state(), storedBest: parseInt(localStorage.getItem('cyberPinballBest_v1') || '0', 10) };
    })()`);
    check('draining 3 balls ends game & persists high score', overResult.st.phase === 'gameover' && !overResult.st.overlayHidden && overResult.storedBest >= overResult.st.score && overResult.storedBest > 0, JSON.stringify(overResult));

    check('zero JS errors across full suite', jsErrors.length === 0, jsErrors.join(' | '));

    const passed = results.filter((r) => r.pass).length;
    console.log(`\nSummary: ${passed}/${results.length} passed`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    chrome.kill();
    server.close();
    await sleep(150);
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
