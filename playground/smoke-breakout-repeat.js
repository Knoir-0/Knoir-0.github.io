// Headless smoke test for BUG-BOSS-2 (games/breakout):
// Pause/mute/restart keys unguarded against OS key repeat + no blur auto-pause.
// Fix: `if (e.repeat) return;` at top of keydown handler, plus a window
// 'blur' listener that un-latches held movement keys and auto-pauses.
// Usage: node smoke-breakout-repeat.js

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8799;
const CDP_PORT = 9229;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-breakout-repeat');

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

// Helper injected once: synthetic key + blur dispatchers.
const HELPERS = `
window.__press = function (key, opts) {
  document.dispatchEvent(new KeyboardEvent('keydown', Object.assign({
    key: key, code: 'Key' + key.toUpperCase(), bubbles: true, cancelable: true,
  }, opts || {})));
};
window.__release = function (key) {
  document.dispatchEvent(new KeyboardEvent('keyup', { key: key, bubbles: true, cancelable: true }));
};
window.__blur = function () { window.dispatchEvent(new Event('blur')); };
`;

// 1. Repeat guards: repeat KeyP mid-play must not flip pause; fresh KeyP pauses/resumes.
const REPEAT_P_SRC = `(function () {
  const B = window.__breakout;
  B.start(); B.launch();
  __press('p', { repeat: true });
  const afterRepeat = B.state().phase;
  __press('p');
  const afterFresh = B.state().phase;
  __press('Escape', { repeat: true });
  const afterRepeatEsc = B.state().phase;
  __press('Escape');
  const afterFreshEsc = B.state().phase;
  return { afterRepeat, afterFresh, afterRepeatEsc, afterFreshEsc };
})()`;

// 2. Repeat KeyM must not re-toggle mute; fresh KeyM still toggles.
const REPEAT_M_SRC = `(function () {
  const B = window.__breakout;
  const before = B.state().muted;
  __press('m', { repeat: true });
  const afterRepeat = B.state().muted;
  __press('m');
  const afterFresh = B.state().muted;
  __press('m');
  const afterFresh2 = B.state().muted;
  return { before, afterRepeat, afterFresh, afterFresh2 };
})()`;

// 3. Repeat Space in 'idle' must not start the game; fresh Space still does.
const REPEAT_SPACE_SRC = `(function () {
  const B = window.__breakout;
  B.start(); // -> playing
  B.togglePause(); // back out via pause, then gameover path not needed; use idle check separately
  // Fresh boot check: restart to gameover first is heavy; test idle branch directly:
  return { note: 'covered by fresh boot test below' };
})()`;

const REPEAT_SPACE_BOOT_SRC = `(function () {
  // Page is freshly booted in 'idle' only at load; instead simulate via gameover:
  const B = window.__breakout;
  B.start();
  B.launch(); // unstick the ball so dropBall() can actually drop it
  B.setLives(1);
  B.dropBall();
  for (var i = 0; i < 30; i++) B.step(0.05);
  const phase = B.state().phase;
  __press(' ', { repeat: true });
  const afterRepeat = B.state().phase;
  __press(' ');
  const afterFresh = B.state().phase;
  return { phase, afterRepeat, afterFresh };
})()`;

// 4. Blur while playing: auto-pauses and un-latches held keys; resume restores.
const BLUR_SRC = `(function () {
  const B = window.__breakout;
  B.start(); B.launch();
  __press('ArrowLeft'); // latch left
  const latched = B.keys();
  __blur();
  const afterBlur = { phase: B.state().phase, keys: B.keys(), score: B.state().score };
  __press('p'); // resume
  const afterResume = { phase: B.state().phase, keys: B.keys(), score: B.state().score };
  // Blur while paused is a no-op (stay paused)
  __press('p'); // pause again
  __blur();
  const afterBlurPaused = B.state().phase;
  return { latched, afterBlur, afterResume, afterBlurPaused };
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
    await evalJs(ws, HELPERS);

    // Fresh-boot idle branch: repeat Space must not start a game from 'idle'.
    const idle0 = await evalJs(ws, `(function () {
      __press(' ', { repeat: true });
      return window.__breakout.state().phase;
    })()`);
    check("repeat Space in 'idle' does not start the game", idle0 === 'idle', `phase=${idle0}`);
    const freshIdle = await evalJs(ws, `(function () {
      __press(' ');
      return window.__breakout.state().phase;
    })()`);
    check("fresh Space in 'idle' still starts the game", freshIdle === 'playing', `phase=${freshIdle}`);

    // Repeat pause keys.
    const p = await evalJs(ws, REPEAT_P_SRC);
    check('repeat KeyP mid-play does not pause', p.afterRepeat === 'playing', `phase=${p.afterRepeat}`);
    check('fresh KeyP pauses', p.afterFresh === 'paused', `phase=${p.afterFresh}`);
    check('repeat Escape while paused does not resume', p.afterRepeatEsc === 'paused', `phase=${p.afterRepeatEsc}`);
    check('fresh Escape resumes', p.afterFreshEsc === 'playing', `phase=${p.afterFreshEsc}`);

    // Repeat mute keys.
    const m = await evalJs(ws, REPEAT_M_SRC);
    check('repeat KeyM does not toggle mute', m.afterRepeat === m.before, `muted ${m.before} -> ${m.afterRepeat}`);
    check('fresh KeyM toggles mute', m.afterFresh !== m.before, `muted ${m.before} -> ${m.afterFresh}`);
    check('second fresh KeyM toggles back', m.afterFresh2 === m.before, `muted ${m.afterFresh} -> ${m.afterFresh2}`);

    // Repeat Space in gameover.
    const s = await evalJs(ws, REPEAT_SPACE_BOOT_SRC);
    check('gameover reached for restart test', s.phase === 'gameover', `phase=${s.phase}`);
    check('repeat Space in gameover does not restart', s.afterRepeat === 'gameover', `phase=${s.afterRepeat}`);
    check('fresh Space in gameover restarts', s.afterFresh === 'playing', `phase=${s.afterFresh}`);

    // Blur auto-pause + un-latch.
    const b = await evalJs(ws, BLUR_SRC);
    check('fresh ArrowLeft latches keys.left', b.latched.left === true, JSON.stringify(b.latched));
    check('blur while playing auto-pauses', b.afterBlur.phase === 'paused', `phase=${b.afterBlur.phase}`);
    check('blur un-latches held ArrowLeft', b.afterBlur.keys.left === false, JSON.stringify(b.afterBlur.keys));
    check('resume after blur restores playing with keys still clear',
      b.afterResume.phase === 'playing' && b.afterResume.keys.left === false,
      `phase=${b.afterResume.phase} keys=${JSON.stringify(b.afterResume.keys)}`);
    check('blur while paused is a no-op (stays paused)', b.afterBlurPaused === 'paused', `phase=${b.afterBlurPaused}`);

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