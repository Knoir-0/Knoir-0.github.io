// Headless smoke test for Gravity Garden (games/gravity-garden).
// Usage: node smoke-gravity-garden.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8800;
const CDP = 9231;
const GAME_URL = `http://127.0.0.1:${PORT}/games/gravity-garden/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/gravity-garden-smoke-profile',
    '--window-size=900,800', 'about:blank',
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
    await sleep(900);
    // fresh garden each run (profile localStorage persists between smoke runs):
    // wipe the stored best, then reload so the game boots with a clean slate
    await evalJs(`localStorage.removeItem('gravityGarden.best')`);
    await send('Page.navigate', { url: GAME_URL });
    await sleep(900);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__gravityGarden`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('HUD shows 8 moons, score 0, combo x1', await evalJs(
      `document.getElementById('moons').textContent === '8' &&
       document.getElementById('score').textContent === '0' &&
       document.getElementById('combo').textContent === 'x1' &&
       document.getElementById('best').textContent === localStorage.getItem('gravityGarden.best')`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('game is running', await evalJs(`window.__gravityGarden.state().running === true`));

    // 3. Deterministic capture on the outer planet (100 pts, combo 1 -> 2)
    await evalJs(`window.__gravityGarden.seedCapture(2)`);
    let s = await evalJs(`window.__gravityGarden.state()`);
    check('seeded moon in flight, moons left 7', s.active === 1 && s.moonsLeft === 7, JSON.stringify(s));
    await sleep(1200); // hold >= 0.6s until bloom
    s = await evalJs(`window.__gravityGarden.state()`);
    check('moon bloomed: 100 x combo 2 = 200 score, combo x2', s.score === 200 && s.combo === 2 && s.blooms === 1, JSON.stringify(s));
    check('HUD reflects score and combo', await evalJs(
      `document.getElementById('score').textContent === '200' &&
       document.getElementById('combo').textContent === 'x2'`));

    // 4. Second capture on the inner planet (300 pts, combo 2 -> 3)
    await evalJs(`window.__gravityGarden.seedCapture(0)`);
    await sleep(1200);
    s = await evalJs(`window.__gravityGarden.state()`);
    check('inner bloom scores 300 x combo 3 = 900 more', s.score === 1100 && s.combo === 3, JSON.stringify(s));

    // 5. Moon thrown into the star is lost and combo resets
    await evalJs(`window.__gravityGarden.selfDestruct()`);
    await sleep(1200);
    s = await evalJs(`window.__gravityGarden.state()`);
    check('star crash loses the moon, combo resets to x1', s.combo === 1 && s.active === 0, JSON.stringify(s));

    // 6. Burn through the remaining moons to end the round
    //    (5 moons left after the two captures + one crash)
    for (let i = 0; i < 5; i++) {
      await evalJs(`window.__gravityGarden.selfDestruct()`);
      await sleep(900);
    }
    check('round ends when moons run out', await evalJs(`window.__gravityGarden.state().running === false`));
    check('game-over overlay appears', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay reports blooms and score', await evalJs(
      `/bloom/i.test(document.getElementById('overlay-text').textContent) &&
       document.getElementById('overlay-text').textContent.includes('1100')`));
    check('best saved to localStorage', await evalJs(
      `parseInt(localStorage.getItem('gravityGarden.best') || '0', 10) >= 1100`));
    check('best pill reflects saved best', await evalJs(
      `document.getElementById('best').textContent === localStorage.getItem('gravityGarden.best')`));

    // 7. Restart from overlay
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('play again restarts a fresh garden', await evalJs(
      `(() => { const s = window.__gravityGarden.state();
         return s.running && s.score === 0 && s.moonsLeft === 8 && s.combo === 1; })()`));
    check('HUD reset after restart', await evalJs(
      `document.getElementById('moons').textContent === '8' &&
       document.getElementById('score').textContent === '0'`));

    // 8. launch() hook obeys moon budget
    await evalJs(`window.__gravityGarden.launch(100, 100, 50, 0)`);
    await evalJs(`window.__gravityGarden.launch(120, 100, 50, 0)`);
    s = await evalJs(`window.__gravityGarden.state()`);
    check('launch spends moons and spawns flight', s.moonsLeft === 6 && s.active >= 1, JSON.stringify(s));

    // 9. GG1 regression: matching the best exactly must NOT claim a new personal best.
    //    Score exactly 200 (outer-planet bloom, combo 1 -> 2) and end with best = 200.
    await evalJs(`localStorage.setItem('gravityGarden.best', '200')`);
    await send('Page.navigate', { url: GAME_URL });
    await sleep(900);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    await evalJs(`window.__gravityGarden.seedCapture(2)`);
    await sleep(1200);
    s = await evalJs(`window.__gravityGarden.state()`);
    check('tie setup: score 200 matches seeded best 200', s.score === 200 && s.best === 200, JSON.stringify(s));
    // burn the remaining 7 moons; each star crash removes one, round ends at 0 moons
    for (let i = 0; i < 7; i++) {
      await evalJs(`window.__gravityGarden.selfDestruct()`);
      await sleep(900);
    }
    check('round ends for tie run', await evalJs(`window.__gravityGarden.state().running === false`));
    check('GG1: mere tie does not claim a new personal best', await evalJs(
      `!/personal best/i.test(document.getElementById('overlay-text').textContent)`));
    // beat test: fresh page with best = 100, then score 200 must claim the record
    await evalJs(`localStorage.setItem('gravityGarden.best', '100')`);
    await send('Page.navigate', { url: GAME_URL });
    await sleep(900);
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    await evalJs(`window.__gravityGarden.seedCapture(2)`);
    await sleep(1200);
    s = await evalJs(`window.__gravityGarden.state()`);
    check('beat setup: score 200 > best 100', s.score === 200 && s.best === 100, JSON.stringify(s));
    for (let i = 0; i < 7; i++) {
      await evalJs(`window.__gravityGarden.selfDestruct()`);
      await sleep(900);
    }
    check('GG1: beating best still claims a new personal best', await evalJs(
      `/personal best/i.test(document.getElementById('overlay-text').textContent)`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'GRAVITY GARDEN SMOKE OK' : `GRAVITY GARDEN SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });