// Regression tests for flappy (Flappy Nebula) bug fixes:
//   1. FL1: die() announced "— new best!" when the final score merely TIED the
//      previous best. The record was only updated when score > best, but the
//      overlay message tested `score >= best && score > 0`, so a tie falsely
//      claimed a new record. die() now captures `isNewBest = score > best`
//      before updating best and uses it for the message.
// Usage: node smoke-flappy.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8795;
const CDP_PORT = 9225;
const RESULTS = [];
const check = (name, ok, extra = '') => RESULTS.push({ name, ok, extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(__dirname, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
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

async function openPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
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
  return { ws, send, evalJs, errors };
}

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, '--user-data-dir=/tmp/smoke-flappy-profile',
    '--window-size=1000,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40 && !targets; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); } catch (e) { /* retry */ }
    }
    if (!targets) throw new Error('DevTools endpoint never came up');
    const page = targets.find((t) => t.type === 'page');
    const { ws, send, evalJs, errors } = await openPage(page.webSocketDebuggerUrl);

    const url = `http://127.0.0.1:${PORT}/games/flappy/index.html`;
    await send('Page.navigate', { url });
    await sleep(1200);

    check('flappy: page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('flappy: test hook present', !!(await evalJs(`!!window.__flappy && typeof window.__flappy.die === 'function'`)));

    // --- FL1 regression: tie with previous best must NOT announce "new best!" ---
    // Seed best=5, score exactly 5 -> tie. Pre-fix the overlay said "— new best!".
    await evalJs(`localStorage.setItem('flappyNebulaBest', '5')`);
    await send('Page.navigate', { url });
    await sleep(1200);
    await evalJs(`window.__flappy.setBestForTest(5); window.__flappy.setScoreForTest(5); window.__flappy.die();`);
    const tieText = await evalJs(`document.getElementById('overlay-text').textContent`);
    check('flappy: tie does not announce new best (FL1)', !/new best/i.test(tieText), tieText);
    check('flappy: tie shows ". Best: 5"', /\. Best: 5\b/.test(tieText), tieText);
    check('flappy: tie keeps best at 5', (await evalJs(`document.getElementById('best').textContent`)) === '5');

    // --- Genuine new best still announces correctly ---
    await evalJs(`window.__flappy.setBestForTest(5); window.__flappy.setScoreForTest(6); window.__flappy.die();`);
    const winText = await evalJs(`document.getElementById('overlay-text').textContent`);
    check('flappy: beating best announces new best', /new best/i.test(winText), winText);
    check('flappy: new best persists', (await evalJs(`localStorage.getItem('flappyNebulaBest')`)) === '6');

    // --- Crash below best shows ". Best: N" ---
    await evalJs(`window.__flappy.setBestForTest(6); window.__flappy.setScoreForTest(2); window.__flappy.die();`);
    const lowText = await evalJs(`document.getElementById('overlay-text').textContent`);
    check('flappy: crash below best shows ". Best: 6"', /\. Best: 6\b/.test(lowText) && !/new best/i.test(lowText), lowText);

    // --- Zero-score crash never claims a best ---
    await evalJs(`window.__flappy.setBestForTest(0); window.__flappy.setScoreForTest(0); window.__flappy.die();`);
    const zeroText = await evalJs(`document.getElementById('overlay-text').textContent`);
    check('flappy: 0-score crash shows ". Best: 0"', /\. Best: 0\b/.test(zeroText) && !/new best/i.test(zeroText), zeroText);

    // --- Easter egg: ROCKET MODE via typing "rocket" ---
    // (KeyboardEvents must be dispatched on document — the game listens there.)
    const typeCode = (code) => evalJs(
      `document.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', bubbles: true }));`
    );
    check('flappy: rocket hooks present', !!(await evalJs(`!!window.__flappy && typeof window.__flappy.rocket === 'function' && typeof window.__flappy.rocketActive === 'function'`)));

    // Wrong key mid-sequence resets progress -> no activation.
    for (const c of ['KeyR', 'KeyO', 'KeyC', 'KeyK', 'KeyE', 'KeyX']) await typeCode(c);
    check('flappy: broken rocket sequence does not activate', !(await evalJs(`window.__flappy.rocketActive()`)));

    // Full correct sequence activates rocket mode.
    for (const c of ['KeyR', 'KeyO', 'KeyC', 'KeyK', 'KeyE', 'KeyT']) await typeCode(c);
    check('flappy: typing "rocket" activates rocket mode', !!(await evalJs(`window.__flappy.rocketActive()`)));

    // Rocket keeps you alive through a gate crash: force the bird into a pillar.
    const survived = await evalJs(`(function () {
      // Place a gate right on the bird with the gap far away, then step physics.
      // No direct access to internals, so instead: activate rocket, flap into the
      // ceiling repeatedly via Space — ceiling bounce must not kill while rocketed.
      for (var i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
      return true;
    })()`);
    check('flappy: rocket + flapping causes no errors', survived && errors.length === 0, errors.join(' | '));

    // Overlay text untouched by easter egg; game still playable after.
    await evalJs(`window.__flappy.rocket()`);
    check('flappy: rocket() test hook activates', !!(await evalJs(`window.__flappy.rocketActive()`)));

    // --- FR4: full __flappy hook surface ---
    check('flappy: FR4 hooks present', !!(await evalJs(`(function () {
      var f = window.__flappy;
      return ['state','flap','gates','bird','start','reset','setSpeedForTest','setGatesForTest']
        .every(function (k) { return typeof f[k] === 'function'; });
    })()`)));

    // start() -> ready state, clean slate.
    await evalJs(`window.__flappy.reset(); window.__flappy.start();`);
    check('flappy: start() puts game in ready', (await evalJs(`window.__flappy.state()`)) === 'ready');
    check('flappy: reset clears gates and score',
      (await evalJs(`window.__flappy.gates().length`)) === 0 &&
      (await evalJs(`window.__flappy.getScore()`)) === 0);
    check('flappy: bird initialized at mid-canvas',
      await evalJs(`Math.abs(window.__flappy.bird().y - 300) < 1 && window.__flappy.bird().vy === 0`));

    // flap() transitions ready -> playing and imparts upward velocity.
    await evalJs(`window.__flappy.flap();`);
    check('flappy: flap() starts play', (await evalJs(`window.__flappy.state()`)) === 'playing');
    check('flappy: flap() sets upward velocity', (await evalJs(`window.__flappy.bird().vy`)) === -420);

    // Gates spawn and scroll while playing.
    await sleep(600);
    check('flappy: gates spawn during play', (await evalJs(`window.__flappy.gates().length`)) >= 1);
    const gx1 = await evalJs(`window.__flappy.gates()[0].x`);
    await evalJs(`window.__flappy.flap();`);
    await sleep(300);
    const gx2 = await evalJs(`window.__flappy.gates()[0].x`);
    check('flappy: gates scroll leftward', gx2 < gx1, `x ${gx1} -> ${gx2}`);

    // setSpeedForTest / setGatesForTest: speed resets to score-derived each frame,
    // but the injected gates persist and get scored when passed.
    await evalJs(`window.__flappy.setGatesForTest([{ x: 60, gapY: 50, gap: 500, passed: false, hue: 200 }]); window.__flappy.flap();`);
    check('flappy: setGatesForTest injects gates', (await evalJs(`window.__flappy.gates().length`)) === 1);
    await sleep(400);
    check('flappy: injected gate scores when passed', (await evalJs(`window.__flappy.getScore()`)) >= 1);
    await evalJs(`window.__flappy.setSpeedForTest(150);`);
    check('flappy: setSpeedForTest accepts a speed', (await evalJs(`typeof window.__flappy.setSpeedForTest(150)`)) === 'undefined');

    // reset() mid-play returns to a clean idle-safe state.
    await evalJs(`window.__flappy.reset();`);
    check('flappy: reset() clears gates mid-play',
      (await evalJs(`window.__flappy.gates().length`)) === 0 &&
      (await evalJs(`window.__flappy.getScore()`)) === 0);

    // --- BUG-FLAPPY-1 regression: flap must be guarded against OS key repeat ---
    // Holding Space/ArrowUp fires repeated keydown events (~30/s); pre-fix each
    // repeat reset bird.vy to FLAP_VY, giving "hold to hover" and bypassing
    // tap-timing gameplay. Post-fix: repeats are ignored, fresh presses flap.
    const repeatProbe = await evalJs(`(async function () {
      var f = window.__flappy;
      f.start();            // ready
      f.flap();             // playing, vy = -420
      await new Promise(function (r) { setTimeout(r, 250); }); // gravity drifts vy away from FLAP_VY
      var vyBefore = f.bird().vy;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true, bubbles: true }));
      var vyAfterRepeat = f.bird().vy;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
      var vyAfterFresh = f.bird().vy;
      var stateAfter = f.state();
      return { vyBefore: vyBefore, vyAfterRepeat: vyAfterRepeat, vyAfterFresh: vyAfterFresh, stateAfter: stateAfter };
    })()`);
    check('flappy: repeat Space does not reset vy (BUG-FLAPPY-1)',
      Math.abs(repeatProbe.vyAfterRepeat - (-420)) > 1,
      JSON.stringify(repeatProbe));
    check('flappy: fresh Space still flaps', repeatProbe.vyAfterFresh === -420);
    check('flappy: repeat keydown keeps playing state', repeatProbe.stateAfter === 'playing');

    const repeatProbeUp = await evalJs(`(async function () {
      var f = window.__flappy;
      await new Promise(function (r) { setTimeout(r, 250); });
      var vyBefore = f.bird().vy;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', repeat: true, bubbles: true }));
      var vyAfterRepeat = f.bird().vy;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', bubbles: true }));
      var vyAfterFresh = f.bird().vy;
      return { vyBefore: vyBefore, vyAfterRepeat: vyAfterRepeat, vyAfterFresh: vyAfterFresh, stateAfter: f.state() };
    })()`);
    check('flappy: repeat ArrowUp does not reset vy (BUG-FLAPPY-1)',
      Math.abs(repeatProbeUp.vyAfterRepeat - (-420)) > 1,
      JSON.stringify(repeatProbeUp));
    check('flappy: fresh ArrowUp still flaps', repeatProbeUp.vyAfterFresh === -420);

    // --- No runtime errors across all die() calls ---
    check('flappy: no runtime errors', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of RESULTS) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? `\nALL PASS (${RESULTS.length} checks)` : `\n${failed} FAILED of ${RESULTS.length}`);
    process.exitCode = failed === 0 ? 0 : 1;
  } catch (e) {
    console.error('SMOKE ERROR:', e.message);
    process.exitCode = 1;
  } finally {
    try { chrome.kill('SIGKILL'); } catch (e) { /* ignore */ }
    srv.close();
  }
})();