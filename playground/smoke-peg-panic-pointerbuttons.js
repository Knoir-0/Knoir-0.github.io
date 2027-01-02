// Headless smoke test for peg-panic BUG-PEG-3: canvas pointerdown fired the
// ball on ANY mouse button — right-/middle-click launched a shot while the
// context menu opened over the board. Fix: the pointerdown handler now
// early-returns when `e.button !== 0`, so only the left button (primary
// pointer) aims + fires.
//
// Checks:
//  1. test hook present, game boots into 'aiming'
//  2. right-click (button 2) pointerdown: no fire, no aim change, phase stays aiming
//  3. middle-click (button 1) pointerdown: same
//  4. button 5 (back/forward) pointerdown: same
//  5. left-click (button 0) pointerdown: fires normally (phase flying, ball spawned)
//  6. left-click still inert while paused (FR9 regression guard)
//  7. no JS page errors
//
// Usage: node smoke-peg-panic-pointerbuttons.js

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8823;
const CDP_PORT = 9253;
const chromeProfile = '/tmp/peg-panic-pb-smoke-profile';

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
    const hooked = await evalJs(`(() => {
      const P = window.__pegPanic;
      return typeof P.start === 'function' && typeof P.state === 'object';
    })()`);
    check('1. hooks present, start() enters aiming', !!hooked);

    // Right-click: no fire, no aim change.
    const right = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      const before = { phase: P.state.phase, ballsLeft: P.state.ballsLeft, aim: P.state.aimAngle };
      const canvas = document.getElementById('board');
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 500, button: 2, buttons: 2, bubbles: true }));
      const after = { phase: P.state.phase, ballsLeft: P.state.ballsLeft, aim: P.state.aimAngle, ball: P.state.ball };
      return { before, after };
    })()`);
    check('2. right-click pointerdown does not fire or re-aim',
      right && right.before.phase === 'aiming'
      && right.after.phase === 'aiming' && right.after.ballsLeft === right.before.ballsLeft
      && right.after.aim === right.before.aim && right.after.ball === null,
      JSON.stringify(right));

    // Middle-click: same.
    const middle = await evalJs(`(() => {
      const P = window.__pegPanic;
      const before = { phase: P.state.phase, ballsLeft: P.state.ballsLeft, aim: P.state.aimAngle };
      const canvas = document.getElementById('board');
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 300, clientY: 520, button: 1, buttons: 4, bubbles: true }));
      const after = { phase: P.state.phase, ballsLeft: P.state.ballsLeft, aim: P.state.aimAngle, ball: P.state.ball };
      return { before, after };
    })()`);
    check('3. middle-click pointerdown does not fire or re-aim',
      middle && middle.after.phase === 'aiming' && middle.after.ballsLeft === middle.before.ballsLeft
      && middle.after.aim === middle.before.aim && middle.after.ball === null,
      JSON.stringify(middle));

    // Back/forward button (5): same.
    const back = await evalJs(`(() => {
      const P = window.__pegPanic;
      const before = { phase: P.state.phase, ballsLeft: P.state.ballsLeft, aim: P.state.aimAngle };
      const canvas = document.getElementById('board');
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 150, clientY: 480, button: 5, buttons: 16, bubbles: true }));
      const after = { phase: P.state.phase, ballsLeft: P.state.ballsLeft, aim: P.state.aimAngle, ball: P.state.ball };
      return { before, after };
    })()`);
    check('4. button-5 pointerdown does not fire or re-aim',
      back && back.after.phase === 'aiming' && back.after.ballsLeft === back.before.ballsLeft
      && back.after.aim === back.before.aim && back.after.ball === null,
      JSON.stringify(back));

    // Left-click: fires normally.
    const left = await evalJs(`(() => {
      const P = window.__pegPanic;
      const before = { phase: P.state.phase, ballsLeft: P.state.ballsLeft };
      const canvas = document.getElementById('board');
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 240, clientY: 500, button: 0, buttons: 1, bubbles: true }));
      const after = { phase: P.state.phase, ballsLeft: P.state.ballsLeft, hasBall: !!P.state.ball };
      return { before, after };
    })()`);
    check('5. left-click pointerdown fires normally',
      left && left.before.phase === 'aiming' && left.after.phase === 'flying'
      && left.after.ballsLeft === left.before.ballsLeft - 1 && left.after.hasBall === true,
      JSON.stringify(left));

    // FR9 regression guard: left-click still inert while paused.
    const pausedTap = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.pause(); // pause regardless of phase
      const before = { phase: P.state.phase, ballsLeft: P.state.ballsLeft };
      const canvas = document.getElementById('board');
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 240, clientY: 500, button: 0, buttons: 1, bubbles: true }));
      const after = { phase: P.state.phase, ballsLeft: P.state.ballsLeft };
      P.resume();
      return { before, after, paused: P.isPaused() };
    })()`);
    check('6. left-click still inert while paused (FR9 intact)',
      pausedTap && pausedTap.after.phase === pausedTap.before.phase
      && pausedTap.after.ballsLeft === pausedTap.before.ballsLeft && pausedTap.paused === false,
      JSON.stringify(pausedTap));

    check('7. no JS page errors', jsErrors.length === 0, jsErrors.slice(0, 2).join(' | '));
  } catch (err) {
    check('harness threw', false, String(err && err.stack || err));
  }

  const failed = results.filter(r => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  console.log(failed === 0 ? 'PEG PANIC POINTERBUTTONS SMOKE OK' : 'PEG PANIC POINTERBUTTONS SMOKE FAIL');

  ws.close();
  chrome.kill();
  server.close();
  for (let i = 0; i < 5; i++) {
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); break; }
    catch (e) { await sleep(200); }
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });