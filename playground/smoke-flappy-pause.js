// FR10 regression tests for flappy (Flappy Nebula) pause feature:
//   - P / Escape toggles pause during play; overlay shows "Paused" / "Resume"
//   - world freezes while paused (bird y, gate x, rocket timer)
//   - flap() and easter-egg letters are ignored (and not consumed) while paused
//   - window blur auto-pauses mid-game
//   - overlay button resumes
//   - die() clears the paused flag
// Usage: node smoke-flappy-pause.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8796;
const CDP_PORT = 9226;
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
    `--remote-debugging-port=${CDP_PORT}`, '--user-data-dir=/tmp/smoke-flappy-pause-profile',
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

    const typeCode = (code, opts = '') =>
      evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', bubbles: true${opts} }));`);

    check('pause: page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('pause: FR10 hooks present', !!(await evalJs(
      `!!window.__flappy && typeof window.__flappy.pause === 'function' && typeof window.__flappy.resume === 'function' && typeof window.__flappy.isPaused === 'function'`)));

    // Enter play state.
    await evalJs(`window.__flappy.reset(); window.__flappy.start(); window.__flappy.flap();`);
    check('pause: game is playing', (await evalJs(`window.__flappy.state()`)) === 'playing');

    // --- P toggles pause on, overlay appears ---
    await typeCode('KeyP');
    check('pause: P pauses mid-game', !!(await evalJs(`window.__flappy.isPaused()`)));
    check('pause: overlay shows Paused', (await evalJs(`document.getElementById('overlay-title').textContent`)) === 'Paused');
    check('pause: overlay not hidden', !(await evalJs(`document.getElementById('overlay').classList.contains('hidden')`)));
    check('pause: button reads Resume', (await evalJs(`document.getElementById('overlay-button').textContent`)) === 'Resume');

    // --- World frozen while paused ---
    const y1 = await evalJs(`window.__flappy.bird().y`);
    await sleep(500);
    const y2 = await evalJs(`window.__flappy.bird().y`);
    check('pause: bird frozen while paused', y1 === y2, `y ${y1} -> ${y2}`);
    const gx1 = await evalJs(`window.__flappy.gates().length ? window.__flappy.gates()[0].x : null`);
    await sleep(300);
    const gx2 = await evalJs(`window.__flappy.gates().length ? window.__flappy.gates()[0].x : null`);
    check('pause: gates frozen while paused', gx1 === null || gx1 === gx2, `x ${gx1} -> ${gx2}`);

    // --- flap ignored while paused ---
    const vy1 = await evalJs(`window.__flappy.bird().vy`);
    await typeCode('Space');
    await typeCode('ArrowUp');
    const vy2 = await evalJs(`window.__flappy.bird().vy`);
    check('pause: flap ignored while paused', vy1 === vy2, `vy ${vy1} -> ${vy2}`);

    // --- egg letters ignored and NOT consumed while paused ---
    await typeCode('KeyR');
    await typeCode('KeyP'); // unpause via key while "typing" the egg
    check('pause: P resumes from pause', !(await evalJs(`window.__flappy.isPaused()`)));
    check('pause: overlay hidden after resume', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    // Finish the egg after resume: r (ignored while paused) should not count,
    // so "ocket" alone must not activate — but "rocket" typed fresh must.
    await typeCode('KeyO'); await typeCode('KeyC'); await typeCode('KeyK'); await typeCode('KeyE'); await typeCode('KeyT');
    check('pause: paused letters not consumed (egg needs full fresh sequence)', !(await evalJs(`window.__flappy.rocketActive()`)));
    await typeCode('KeyR'); await typeCode('KeyO'); await typeCode('KeyC'); await typeCode('KeyK'); await typeCode('KeyE'); await typeCode('KeyT');
    check('pause: fresh "rocket" still activates after resume', !!(await evalJs(`window.__flappy.rocketActive()`)));

    // --- Rocket timer frozen while paused ---
    await typeCode('KeyP');
    const r1 = await evalJs(`window.__flappy.rocketActive()`);
    await sleep(600);
    const r2 = await evalJs(`window.__flappy.rocketActive()`);
    check('pause: rocket countdown frozen while paused', r1 && r2);
    await typeCode('KeyP'); // resume

    // --- Escape toggles pause too ---
    await typeCode('Escape');
    check('pause: Escape pauses', !!(await evalJs(`window.__flappy.isPaused()`)));
    await typeCode('Escape');
    check('pause: Escape resumes', !(await evalJs(`window.__flappy.isPaused()`)));

    // --- pause() hook is a no-op outside 'playing' ---
    await evalJs(`window.__flappy.die(); window.__flappy.reset();`);
    await evalJs(`window.__flappy.pause();`);
    check('pause: pause() no-op outside playing (state over)', !(await evalJs(`window.__flappy.isPaused()`)));

    // --- blur auto-pause ---
    await evalJs(`window.__flappy.reset(); window.__flappy.start(); window.__flappy.flap();`);
    await evalJs(`window.dispatchEvent(new Event('blur'));`);
    check('pause: window blur auto-pauses mid-game', !!(await evalJs(`window.__flappy.isPaused()`)));
    // blur while paused stays paused (no double-toggle)
    await evalJs(`window.dispatchEvent(new Event('blur'));`);
    check('pause: repeat blur does not unpause', !!(await evalJs(`window.__flappy.isPaused()`)));

    // --- overlay Resume button ---
    await evalJs(`document.getElementById('overlay-button').click();`);
    check('pause: overlay button resumes', !(await evalJs(`window.__flappy.isPaused()`)));

    // --- die() clears paused ---
    await typeCode('KeyP');
    check('pause: paused before die', !!(await evalJs(`window.__flappy.isPaused()`)));
    await evalJs(`window.__flappy.die();`);
    check('pause: die() clears paused flag', !(await evalJs(`window.__flappy.isPaused()`)));
    check('pause: die() shows Crashed overlay', (await evalJs(`document.getElementById('overlay-title').textContent`)) === 'Crashed!');

    // --- OS key repeat does not spam-toggle pause ---
    await evalJs(`window.__flappy.reset(); window.__flappy.start(); window.__flappy.flap();`);
    await typeCode('KeyP', ', repeat: true');
    check('pause: repeat keydown ignored for pause toggle', !(await evalJs(`window.__flappy.isPaused()`)));

    check('pause: no runtime errors across session', errors.length === 0, errors.join(' | '));
  } finally {
    try { chrome.kill(); } catch (e) { /* already gone */ }
    srv.close();
  }

  let failed = 0;
  for (const r of RESULTS) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
    if (!r.ok) failed++;
  }
  console.log(failed === 0 ? `\nALL PASS (${RESULTS.length} checks)` : `\n${failed} FAILED of ${RESULTS.length}`);
  process.exit(failed === 0 ? 0 : 1);
})();