// Headless smoke test for Snake (games/snake).
// Usage: node smoke-snake.js
//
// Also carries a regression check for SNK1: the "New Best!" banner on the
// game-over overlay used to fire whenever the final score merely TIED the
// stored high score, because crash() compared score >= highScore while
// highScore updates live during the run. The fix pins the previous best at
// run start (bestAtStart) and compares score > bestAtStart.

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SNAKE_DIR = path.join(ROOT, 'games', 'snake');
const PORT = 8794;
const CDP_PORT = 9224;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-snake');

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}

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

function fetchJson(url) {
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

function evalJs(ws, expr) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1000000);
    const timer = setTimeout(() => {
      ws.removeEventListener('message', handler);
      reject(new Error(`CDP evaluate timed out: ${expr.slice(0, 120)}`));
    }, 8000);
    function handler(ev) {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.id !== id) return;
        clearTimeout(timer);
        ws.removeEventListener('message', handler);
        if (msg.error) return reject(new Error(msg.error.message));
        if (msg.result && msg.result.exceptionDetails) {
          const d = msg.result.exceptionDetails;
          return reject(new Error('page exception: ' + (d.exception && d.exception.description || d.text)));
        }
        resolve(msg.result?.result?.value);
      } catch (e) {
        clearTimeout(timer);
        ws.removeEventListener('message', handler);
        reject(e);
      }
    }
    ws.addEventListener('message', handler);
    ws.send(JSON.stringify({
      id,
      method: 'Runtime.evaluate',
      params: { expression: expr, returnByValue: true, awaitPromise: true },
    }));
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
      const rel = reqPath === '/' ? 'games/snake/index.html' : reqPath.replace(/^\/+/, '');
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

// Drive a full run deterministically via window.__snake, all inside ONE
// synchronous Runtime.evaluate so the rAF auto-step loop can never interleave:
//   - seed the stored high score, restart (bestAtStart is pinned at start)
//   - eat exactly 4 apples by teleporting each apple one cell in front of the
//     head while moving right (no bonus star spawns: it needs 5 apples)
//   - combo streaks 1..4 give 10+20+30+40 = exactly 100 points
//   - then die by turning down, left, and back up into our own tail
const RUN_SRC = `(function (target) {
  const S = window.__snake;
  localStorage.setItem('snake-high-score', String(target));
  S.start();
  // The rAF loop can auto-step between evalJs calls and move the snake;
  // restart so the run begins cleanly from the initial position/heading.
  S.start();
  // Eat 4 apples heading right along the start row -> score exactly 100.
  for (let i = 0; i < 4; i++) {
    const before = S.state();
    if (before.state !== 'running') return { ok: false, reason: 'not running mid-run', st: before };
    S.setFoodAt(before.head.x + 1, before.head.y);
    S.stepTick();
  }
  const mid = S.state();
  if (mid.state !== 'running' || mid.score !== 100) {
    return { ok: false, reason: 'unexpected mid-run state', st: mid };
  }
  // Die: down, left, then up into the body we just laid in the start row.
  S.queueDir('down'); S.stepTick();
  S.queueDir('left'); S.stepTick();
  S.queueDir('up');   S.stepTick();
  const st = S.state();
  const overlayText = document.getElementById('overlay-text').innerHTML;
  return {
    ok: true,
    state: st.state,
    score: st.score,
    highScore: st.highScore,
    length: st.length,
    target,
    newBestShown: /new best/i.test(overlayText),
    overlayText,
  };
})`;

function runCaseExpr(target) {
  return `(${RUN_SRC})(${target})`;
}

async function runCase(ws, target) {
  const res = await evalJs(ws, runCaseExpr(target));
  return res;
}

async function main() {
  fs.rmSync(chromeProfile, { recursive: true, force: true });

  const server = await serve();
  const chrome = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      '--disable-gpu',
      '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + chromeProfile,
      '--autoplay-policy=no-user-gesture-required',
      `http://localhost:${PORT}/games/snake/index.html`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let chromeErr = '';
  chrome.stderr.on('data', (chunk) => { chromeErr += chunk.toString(); });

  let pages = [];
  for (let i = 0; i < 20; i++) {
    try { pages = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; }
    catch (e) { await new Promise(r => setTimeout(r, 300)); }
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
  await new Promise((resolve) => {
    const id = 1;
    function h(ev) {
      try { const m = JSON.parse(ev.data); if (m.id === id) { ws.removeEventListener('message', h); resolve(); } } catch (e) {}
    }
    ws.addEventListener('message', h);
    ws.send(JSON.stringify({ id, method: 'Runtime.enable' }));
  });

  // Wait for boot.
  let booted = false;
  for (let i = 0; i < 20; i++) {
    try { if (await evalJs(ws, `!!(window.__snake && window.__snake.state())`)) { booted = true; break; } } catch (e) {}
    await new Promise(r => setTimeout(r, 200));
  }
  check('page loads and snake boots (__snake hook available)', booted);

  try {
    // 1. Fresh boot state.
    const st0 = await evalJs(ws, `window.__snake.state()`);
    check('starts in ready state', st0.state === 'ready', `state=${st0.state}`);

    // 2. Start a run, step a tick, confirm it is running.
    await evalJs(ws, `window.__snake.start()`);
    const st1 = await evalJs(ws, `window.__snake.state()`);
    check('start() begins the run', st1.state === 'running', `state=${st1.state}`);

    // 3. SNK1 regression (tie): stored best 100, final score must equal it.
    const tie = await runCase(ws, 100);
    check('tie run reaches expected score', tie.ok && tie.score === 100 && tie.state === 'over',
      `res=${JSON.stringify(tie).slice(0, 200)}`);
    check('SNK1 regression: tied score does NOT show "New Best!"', tie.ok && !tie.newBestShown,
      `score=${tie.score} target=${tie.target} overlay="${(tie.overlayText || '').slice(0, 120)}"`);
    check('tie run persists high score unchanged', tie.ok && tie.highScore === 100,
      `highScore=${tie.highScore}`);

    // 4. SNK1 regression (beat): stored best 50, final score must exceed it.
    const beat = await runCase(ws, 50);
    check('beat run reaches expected score', beat.ok && beat.score === 100 && beat.state === 'over',
      `score=${beat.score} state=${beat.state}`);
    check('beating the stored best DOES show "New Best!"', beat.ok && beat.newBestShown,
      `score=${beat.score} target=${beat.target}`);
    check('beat run updates stored high score', beat.ok && beat.highScore === 100,
      `highScore=${beat.highScore}`);

    // 5. SNK1 regression (under): stored best 999, final score 100 must not claim a record.
    const under = await runCase(ws, 999);
    check('run under the best shows no record banner', under.ok && !under.newBestShown,
      `score=${under.score} target=${under.target}`);
    check('run under the best leaves high score intact', under.ok && under.highScore === 999,
      `highScore=${under.highScore}`);

    // 6. Restarting after game over works.
    await evalJs(ws, `window.__snake.start()`);
    const st2 = await evalJs(ws, `window.__snake.state()`);
    check('restart after game over works', st2.state === 'running' && st2.score === 0,
      `state=${st2.state} score=${st2.score}`);

    // 7. No uncaught exceptions during the whole session.
    check('no uncaught page exceptions', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));

    // 8. Easter egg: Konami code -> GLOW MODE.
    const glow = await evalJs(ws, `(() => {
      const S = window.__snake;
      const out = {};
      S.start();
      try { localStorage.removeItem('snake-glow'); } catch (e) {}
      out.before = document.body.classList.contains('glow-mode');
      ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','b','a'].forEach(k => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      });
      out.onAfterCode = S.state().glowMode;
      out.bodyOn = document.body.classList.contains('glow-mode');
      out.storedOn = localStorage.getItem('snake-glow');
      S.setGlow(false); // reset to off so the bad-key sequence is observed against a known state
      S.resetKonami();
      ['ArrowUp','x','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','b','a'].forEach(k => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      });
      out.offAfterBadKey = S.state().glowMode;
      out.bodyOff = !document.body.classList.contains('glow-mode');
      ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','B','A'].forEach(k => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      });
      out.onAgain = S.state().glowMode;
      S.setGlow(false);
      out.off = !S.state().glowMode && !document.body.classList.contains('glow-mode');
      return JSON.stringify(out);
    })()`);
    const gl = JSON.parse(glow);
    check('glow starts off', !gl.before);
    check('konami code toggles glowMode on', gl.onAfterCode === true);
    check('body gets .glow-mode', gl.bodyOn);
    check('glow persists to localStorage', gl.storedOn === '1');
    check('wrong key mid-code breaks sequence', gl.offAfterBadKey === false);
    check('body class removed when off', gl.bodyOff);
    check('uppercase B/A works', gl.onAgain === true);
    check('setGlow(false) turns glow off', gl.off);
  } catch (e) {
    check('smoke test execution', false, e.message);
  }

  ws.close();
  chrome.kill();
  server.close();
  try { fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* profile cleanup is best-effort */ }

  const failed = results.filter(r => !r.pass);
  if (failed.length) {
    console.error(`\n${failed.length} check(s) failed.`);
    process.exit(1);
  }
  console.log(`\nAll ${results.length} checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});