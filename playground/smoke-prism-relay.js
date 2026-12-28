// Headless smoke test for prism-relay.
// Usage: node smoke-prism-relay.js
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8842;
const CDP_PORT = 9272;
const chromeProfile = '/tmp/prism-relay-smoke-profile';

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
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  let filePath = path.join(ROOT, cleanUrl === '/' ? 'index.html' : cleanUrl);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

async function run() {
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  fs.rmSync(chromeProfile, { recursive: true, force: true });

  const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${chromeProfile}`,
    '--window-size=1280,840',
    `http://127.0.0.1:${PORT}/games/prism-relay/index.html`,
  ], { stdio: 'ignore' });

  let ws = null;
  try {
    let target = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
        target = list.find((t) => t.type === 'page' && t.url.includes('prism-relay'));
        if (target && target.webSocketDebuggerUrl) break;
      } catch (_) {}
      await sleep(150);
    }
    if (!target) throw new Error('Timed out waiting for Chrome CDP target');

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });

    let cmdId = 0;
    const pending = new Map();
    const errors = [];

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(`Exception: ${d.text} ${(d.exception && d.exception.description) || ''}`);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(`Console error: ${msg.params.args.map((a) => a.value || a.description).join(' ')}`);
      }
    });

    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++cmdId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    const evalJs = async (expr) => {
      const res = await send('Runtime.evaluate', {
        expression: expr,
        returnByValue: true,
        awaitPromise: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.text + ' ' + ((res.exceptionDetails.exception && res.exceptionDetails.exception.description) || ''));
      }
      return res.result ? res.result.value : undefined;
    };

    const clickAt = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(40);
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await sleep(300);

    // 1. Boot & DOM checks
    const boot = await evalJs(`({
      title: document.title,
      hasHook: !!window.__prismRelay,
      state: window.__prismRelay && window.__prismRelay.state(),
      levelCount: window.__prismRelay && window.__prismRelay.levelCount(),
      canvasW: document.getElementById('board').width,
      canvasH: document.getElementById('board').height,
      backHref: document.querySelector('.back-link').getAttribute('href'),
      overlayVisible: !document.getElementById('overlay').classList.contains('is-hidden'),
    })`);

    check('boots cleanly on title overlay', boot.hasHook && boot.state === 'title' && boot.overlayVisible, JSON.stringify(boot));
    check('12 handcrafted campaign levels registered', boot.levelCount === 12);
    check('canvas sized & back link valid', boot.canvasW >= 720 && boot.canvasH >= 480 && boot.backHref === '../../index.html');

    // 2. Verify ALL 12 handcrafted campaign levels mathematically
    const allLevels = await evalJs(`(() => {
      const out = [];
      for (let i = 0; i < window.__prismRelay.levelCount(); i++) {
        out.push(window.__prismRelay.traceSolution(i));
      }
      return out;
    })()`);

    const allUnsolvedAtStart = allLevels.every((l) => !l.emptySolved);
    const allSolvedByRef = allLevels.every((l) => l.solutionSolved && l.solutionPieces <= l.par);
    check('all 12 campaign levels start unsolved', allUnsolvedAtStart,
      allLevels.filter((l) => l.emptySolved).map((l) => l.name).join(', '));
    check('all 12 campaign levels solve cleanly within par', allSolvedByRef,
      allLevels.filter((l) => !l.solutionSolved || l.solutionPieces > l.par).map((l) => `${l.name}(${l.solutionPieces}/${l.par})`).join(', '));

    // 3. Start game & solve Level 1 via real pointer clicks + undo
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(100);
    check('clicking Ignite Relay enters playing state', await evalJs(`window.__prismRelay.state() === 'playing'`));

    // Place mirror at (2, 1) and rotate to "\" (rot=1)
    const p1 = await evalJs(`window.__prismRelay.cellToClient(2, 1)`);
    await clickAt(p1.x, p1.y); // place rot=0
    await clickAt(p1.x, p1.y); // rotate rot=1
    const afterP1 = await evalJs(`window.__prismRelay.placed()`);
    check('click places and second click rotates mirror at (2,1)',
      afterP1.length === 1 && afterP1[0][0] === '2,1' && afterP1[0][1].rot === 1,
      JSON.stringify(afterP1));

    // Test Undo via Z key
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }))`);
    await sleep(40);
    const afterUndo = await evalJs(`window.__prismRelay.placed()`);
    check('Z key undoes last rotation cleanly', afterUndo.length === 1 && afterUndo[0][1].rot === 0);

    // Re-rotate (2,1) and place+rotate (2,3) to solve Level 1
    await clickAt(p1.x, p1.y);
    const p2 = await evalJs(`window.__prismRelay.cellToClient(2, 3)`);
    await clickAt(p2.x, p2.y);
    await clickAt(p2.x, p2.y);
    check('Level 1 targets lock after routing cyan beam', await evalJs(`window.__prismRelay.allLocked() === true`));

    // Wait for celebration beat -> Level Clear overlay
    await sleep(750);
    const afterWin = await evalJs(`({
      state: window.__prismRelay.state(),
      stars: window.__prismRelay.stars(),
      title: document.getElementById('overlay-title').textContent,
      saved: !!localStorage.getItem('prismRelaySave_v1'),
    })`);
    check('Level 1 completes with 3 stars & saves progress',
      afterWin.state === 'levelclear' && afterWin.stars === 3 && afterWin.saved && afterWin.title.includes('★★★'),
      JSON.stringify(afterWin));

    // Advance to Level 2
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(80);
    check('Next Level advances to Level 2', await evalJs(`window.__prismRelay.levelIndex() === 1 && window.__prismRelay.state() === 'playing'`));

    // 4. Verify Prism (Level 5), Portal (Level 7), Filter (Level 8), and Finale (Level 12) live
    const opticsCheck = await evalJs(`(() => {
      const checks = {};
      // Level 5 (index 4): Prism disperses W -> R(1), G(2), B(4)
      window.__prismRelay.loadLevel(4);
      window.__prismRelay.applySolution();
      const l5 = window.__prismRelay.targets();
      checks.prism = l5.length === 3 && l5.every(t => t.locked) && l5.map(t => t.got).join(',') === '1,2,4';

      // Level 7 (index 6): Portal teleports C(6) across wall
      window.__prismRelay.loadLevel(6);
      window.__prismRelay.applySolution();
      const l7 = window.__prismRelay.targets();
      checks.portal = l7.length === 2 && l7.every(t => t.locked && t.got === 6);

      // Level 8 (index 7): Filters isolate R(1) and B(4) -> fuse M(5)
      window.__prismRelay.loadLevel(7);
      window.__prismRelay.applySolution();
      const l8 = window.__prismRelay.targets();
      checks.filter = l8.length === 2 && l8.every(t => t.locked) && l8.map(t => t.got).join(',') === '1,5';

      // Level 12 (index 11): Finale locks B(4), C(6), Y(3), M(5)
      window.__prismRelay.loadLevel(11);
      window.__prismRelay.applySolution();
      const l12 = window.__prismRelay.targets();
      checks.finale = l12.length === 4 && l12.every(t => t.locked) && l12.map(t => t.got).join(',') === '4,6,3,5';

      return checks;
    })()`);
    check('Prism RGB dispersion works accurately', opticsCheck.prism);
    check('Phase Portals teleport beams across walls', opticsCheck.portal);
    check('Fixed Color Filters strip channels & enable Magenta fusion', opticsCheck.filter);
    check('Level 12 Finale locks all 4 chromatic targets (B,C,Y,M)', opticsCheck.finale);

    // 5. Endless Mode verification
    await evalJs(`document.getElementById('mode-btn').click()`);
    await sleep(100);
    const endlessCheck = await evalJs(`(() => {
      const mode = window.__prismRelay.mode();
      const round = window.__prismRelay.endlessRound();
      const emptyLocked = window.__prismRelay.allLocked();
      const solved = window.__prismRelay.applySolution();
      return { mode, round, emptyLocked, solved };
    })()`);
    check('Endless mode generates unsolved, solvable puzzle',
      endlessCheck.mode === 'endless' && endlessCheck.round === 1 && !endlessCheck.emptyLocked && endlessCheck.solved,
      JSON.stringify(endlessCheck));

    // Switch back to Level 1 fresh for Pause & Mute tests
    await evalJs(`window.__prismRelay.loadLevel(0)`);
    await sleep(120);

    // 6. Pause (P / Esc), Input Gating, and Auto-Pause on Blur
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }))`);
    await sleep(80);
    const tAtPause = await evalJs(`window.__prismRelay.elapsedMs()`);
    await sleep(220);
    const pausedCheck = await evalJs(`({
      state: window.__prismRelay.state(),
      paused: window.__prismRelay.paused(),
      overlayVisible: !document.getElementById('overlay').classList.contains('is-hidden'),
      timerDelta: Math.abs(window.__prismRelay.elapsedMs() - ${tAtPause}),
      placeBlocked: window.__prismRelay.placeOrRotate(2, 1),
      placedCount: window.__prismRelay.placed().length,
    })`);
    check('P pauses game, freezes timer, and gates board input',
      pausedCheck.state === 'paused' && pausedCheck.paused && pausedCheck.overlayVisible &&
      pausedCheck.timerDelta < 1 && !pausedCheck.placeBlocked && pausedCheck.placedCount === 0,
      JSON.stringify(pausedCheck));

    // Resume via Escape
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(80);
    check('Escape resumes cleanly from pause', await evalJs(`window.__prismRelay.state() === 'playing' && document.getElementById('overlay').classList.contains('is-hidden')`));

    // Auto-pause on window blur
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    await sleep(80);
    check('window blur auto-pauses active gameplay', await evalJs(`window.__prismRelay.state() === 'paused'`));

    // Resume via pause button
    await evalJs(`document.getElementById('pause-btn').click()`);
    await sleep(80);
    check('HUD pause button resumes game', await evalJs(`window.__prismRelay.state() === 'playing'`));

    // 7. Mute (M key, repeat guard, persistence)
    const muteBefore = await evalJs(`window.__prismRelay.muted()`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))`);
    await sleep(40);
    const muteAfter1 = await evalJs(`({
      muted: window.__prismRelay.muted(),
      icon: document.getElementById('mute-btn').textContent,
      stored: localStorage.getItem('prismRelayMuted_v1'),
    })`);
    // Repeated M keydown should be ignored
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', repeat: true, bubbles: true }))`);
    await sleep(40);
    const muteAfterRepeat = await evalJs(`window.__prismRelay.muted()`);
    // Toggle back
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))`);
    await sleep(40);
    const muteAfter2 = await evalJs(`window.__prismRelay.muted()`);

    check('M key toggles mute, updates HUD icon, persists & ignores key repeat',
      muteBefore === false && muteAfter1.muted === true && muteAfter1.icon === '🔇' &&
      muteAfter1.stored === '1' && muteAfterRepeat === true && muteAfter2 === false,
      JSON.stringify({ muteBefore, muteAfter1, muteAfterRepeat, muteAfter2 }));

    // 8. Zero runtime/console errors
    check('zero JS or console errors', errors.length === 0, errors.join(' | '));
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    chrome.kill('SIGKILL');
    await sleep(120);
    server.close();
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch (_) {}
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

run().catch((err) => {
  console.error('Smoke test crashed:', err);
  server.close();
  process.exit(1);
});
