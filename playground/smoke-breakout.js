// Headless smoke test for Breakout (games/breakout).
// Usage: node smoke-breakout.js
//
// Carries a regression check for BRK-2: if the last ball drops in the same
// frame the last brick dies (e.g. explosive chain), the all-balls-lost block
// used to run before the level-clear check, so lives hitting 0 fired Game
// Over even though the board had just been cleared. The fix checks the
// level-clear condition first; a board-clearing shot now always advances.

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8797;
const CDP_PORT = 9227;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-breakout');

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
      const rel = reqPath === '/' ? 'games/breakout/index.html' : reqPath.replace(/^\/+/, '');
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

// BRK-2 regression: with lives=1, clear every brick but one, then in ONE
// synchronous frame destroy the last brick AND drop the ball off-screen.
// Before the fix: game-over fires despite the board being cleared.
// After the fix: level advances, run continues.
const BRK2_SRC = `(function () {
  const B = window.__breakout;
  B.start();
  B.launch();
  B.setLives(1);
  B.clearAllButOne();   // leaves exactly one non-explosive brick alive
  const before = B.state();
  if (before.aliveBricks !== 1) return { ok: false, reason: 'setup failed', before };
  B.dropBall();          // last ball below the floor
  B.destroyLastBrick();  // board cleared in the same frame
  B.step(0.016);
  return { ok: true, after: B.state(), before };
})()`;

// Sanity: with bricks still on the board, losing the last life must be
// Game Over (the fix must not swallow genuine life loss).
const GAMEOVER_SRC = `(function () {
  const B = window.__breakout;
  B.start();
  B.launch();
  B.setLives(1);
  B.dropBall();
  B.step(0.016);
  return { ok: true, after: B.state() };
})()`;

// Sanity: losing a life with lives > 1 keeps the run going and respawns.
const LIFEPATH_SRC = `(function () {
  const B = window.__breakout;
  B.start();
  B.launch();
  B.setLives(2);
  const livesBefore = B.state().lives;
  B.dropBall();
  B.step(0.016);
  return { ok: true, livesBefore, after: B.state() };
})()`;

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
      `http://localhost:${PORT}/games/breakout/index.html`,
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

  let booted = false;
  for (let i = 0; i < 20; i++) {
    try { if (await evalJs(ws, `!!(window.__breakout && window.__breakout.state())`)) { booted = true; break; } } catch (e) {}
    await new Promise(r => setTimeout(r, 200));
  }
  check('page loads and breakout boots (__breakout hook available)', booted);

  try {
    // 1. Fresh boot state.
    const st0 = await evalJs(ws, `window.__breakout.state()`);
    check('starts in idle phase', st0.phase === 'idle', `phase=${st0.phase}`);
    check('starts with bricks and balls', st0.aliveBricks > 0 && st0.ballCount >= 1,
      `bricks=${st0.aliveBricks} balls=${st0.ballCount}`);

    // 2. BRK-2 regression: last brick + last ball in the same frame.
    const brk2 = await evalJs(ws, BRK2_SRC);
    check('BRK-2 setup ran', brk2.ok, `res=${JSON.stringify(brk2).slice(0, 200)}`);
    check('BRK-2 regression: board clear on last ball advances level (not game over)',
      brk2.ok && brk2.after.phase === 'playing' && brk2.after.level === brk2.before.level + 1,
      `phase=${brk2.after && brk2.after.phase} level ${brk2.before && brk2.before.level} -> ${brk2.after && brk2.after.level}`);
    check('BRK-2 regression: lives preserved after simultaneous clear',
      brk2.ok && brk2.after.lives === 1, `lives=${brk2.after && brk2.after.lives}`);
    check('BRK-2 regression: new level has fresh bricks and a ball on paddle',
      brk2.ok && brk2.after.aliveBricks > 0 && brk2.after.ballCount >= 1,
      `bricks=${brk2.after && brk2.after.aliveBricks} balls=${brk2.after && brk2.after.ballCount}`);

    // 3. Sanity: genuine last-life loss is still Game Over.
    const over = await evalJs(ws, GAMEOVER_SRC);
    check('genuine last-life loss still ends the game',
      over.ok && over.after.phase === 'gameover' && over.after.lives === 0,
      `phase=${over.after && over.after.phase} lives=${over.after && over.after.lives}`);

    // 4. Sanity: losing a life with lives remaining keeps playing and respawns.
    const life = await evalJs(ws, LIFEPATH_SRC);
    check('non-fatal life loss decrements lives and respawns a ball',
      life.ok && life.after.phase === 'playing' && life.after.lives === life.livesBefore - 1 && life.after.ballCount >= 1,
      `lives ${life.livesBefore} -> ${life.after && life.after.lives} phase=${life.after && life.after.phase}`);

    check('no uncaught page exceptions', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
  } catch (e) {
    check('test execution', false, e.message);
  }

  ws.close();
  chrome.kill();
  server.close();
  try { fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* best-effort */ }

  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });