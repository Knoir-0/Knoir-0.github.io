// Headless smoke test for Neon Pong, incl. regression check for PO1
// (ball tunneling through the player paddle at low frame rates).
// Usage: node smoke-pong.js  (needs native WebSocket, Node >= 22)
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8796;
const CDP_PORT = 9226;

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
    `--remote-debugging-port=${CDP_PORT}`, '--user-data-dir=/tmp/smoke-pong-profile',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=800,900', 'about:blank',
  ], { stdio: 'ignore' });

  const results = [];
  const check = (name, ok, extra = '') => results.push({ name, ok, extra });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; } catch {}
    }
    if (!targets) throw new Error('CDP not reachable');
    const page = targets.find((t) => t.type === 'page');

    const { ws, send, evalJs, errors } = await openPage(page.webSocketDebuggerUrl);
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/pong/index.html` });
    await sleep(1200);

    check('pong: page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('pong: canvas present', await evalJs(`!!document.getElementById('board')`));
    check('pong: overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('pong: test hook present', await evalJs(`!!window.__pong`));

    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('pong: overlay hides after start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('pong: game running', await evalJs(`window.__pong.state.running === true`));

    // --- PO1 regression: ball approaches the player paddle from the front
    // (vx < 0) at MAX_SPEED, positioned 11px right of the paddle front face
    // (inside the 24px collision window), then take ONE worst-case frame
    // (dt clamped to 0.05s). Buggy code moves the ball ~19px in one
    // substep, jumping past the paddle and the left wall (AI scores, no
    // rally). Fixed code bounces off the paddle (vx > 0, rally = 1).
    const po1 = await evalJs(`(function () {
      const p = window.__pong;
      p.startGame();
      p.setPaddleY(270 - 45); // paddle centered at y=270
      // |v| = 11 (MAX_SPEED), purely horizontal, heading at the player.
      // x=32 puts the ball 11px right of the paddle front face (x=32..38).
      p.setBall(32, 270, -11, 0);
      p.step(0.05); // dt clamped to DT_CLAMP by the game loop
      return { vx: p.state.ball.vx, rally: p.state.rally,
               scoreAi: p.state.scoreAi, x: p.state.ball.x };
    })()`);
    check('pong PO1: ball bounces off paddle at low framerate (no tunnel)',
      po1.vx > 0, JSON.stringify(po1));
    check('pong PO1: rally incremented after bounce', po1.rally === 1, JSON.stringify(po1));
    check('pong PO1: no point conceded', po1.scoreAi === 0, JSON.stringify(po1));

    // --- Ball still passes a paddle it moves away from (vx > 0 near left
    // paddle) and scores against the AI side sanity check.
    const leak = await evalJs(`(function () {
      const p = window.__pong;
      p.startGame();
      // Ball moving right, far below both paddles: no collision possible,
      // exits the right side => player scores, rally stays 0.
      p.setBall(360, 500, 5.5, 0);
      for (let i = 0; i < 160; i++) p.step(1 / 60);
      return { scorePlayer: p.state.scorePlayer, rally: p.state.rally };
    })()`);
    check('pong: clean fly-by scores without phantom collision',
      leak.scorePlayer === 1 && leak.rally === 0, JSON.stringify(leak));

    // --- AI paddle bounce at max speed with worst-case frame (same math,
    // mirrored side).
    const aiSide = await evalJs(`(function () {
      const p = window.__pong;
      p.startGame();
      p.setBall(689, 270, 11, 0); // 11px left of AI paddle face (x=700)
      p.step(0.05);
      return { vx: p.state.ball.vx, rally: p.state.rally };
    })()`);
    check('pong PO1: AI-side bounce also tunnel-free', aiSide.vx < 0 && aiSide.rally >= 1,
      JSON.stringify(aiSide));

    // --- Wall bounce keeps ball in bounds at max speed + clamped frame.
    const walls = await evalJs(`(function () {
      const p = window.__pong;
      p.startGame();
      p.setBall(360, 8, 0, -11); // straight up at max speed
      p.step(0.05);
      return { y: p.state.ball.y, vy: p.state.ball.vy };
    })()`);
    check('pong: top wall bounce clamped in bounds',
      walls.y >= 6 && walls.vy > 0, JSON.stringify(walls));

    // --- Neon trail feature: points are recorded while the ball moves,
    // decay over time, and are cleared on ball reset (point scored).
    const trail = await evalJs(`(function () {
      const p = window.__pong;
      p.startGame();
      p.setBall(360, 270, 5, 0);
      p.step(1 / 60); p.step(1 / 60); p.step(1 / 60);
      const grew = p.state.trail.length;
      const life0 = p.state.trail[0].life;
      p.step(0.5); // long frame: old points should have decayed away
      const decayed = p.state.trail.every((t) => t.life <= 0.35);
      p.setBall(719, 270, 11, 0); // just off the right edge => scores
      p.step(1 / 60);
      return { grew: grew, decayed: decayed, life0: life0,
               afterScore: p.state.trail.length, scorePlayer: p.state.scorePlayer };
    })()`);
    check('pong trail: points recorded while ball moves', trail.grew >= 3, JSON.stringify(trail));
    check('pong trail: point lifetimes decay with dt', trail.decayed && trail.life0 <= 0.35, JSON.stringify(trail));
    check('pong trail: cleared on ball reset after scoring', trail.afterScore <= 1 && trail.scorePlayer === 1, JSON.stringify(trail));

    // --- 🕺 Disco mode easter egg: typing "disco" during play lights up
    // the arena for a few seconds. Wrong letters reset progress; typing is
    // ignored when the game is paused; startGame clears the effect.
    // (Pong listens on window keydown, so dispatch there.)
    const disco = await evalJs(`(async function () {
      const p = window.__pong;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const type = (s) => { for (const ch of s) window.dispatchEvent(new KeyboardEvent('keydown', { key: ch })); };
      p.startGame();
      const offAtBoot = p.discoActive();
      // wrong letter mid-word resets progress
      type('dis'); type('x'); type('co');
      const offAfterBad = p.discoActive();
      // full word activates
      type('disco');
      const onAfterWord = p.discoActive();
      const t1 = p.state.discoT;
      await sleep(150); // let the live loop decay discoT
      // typing while already lit is ignored (no retrigger: t2 < t1, not back to 5)
      type('disco');
      const t2 = p.state.discoT;
      // live loop decays the timer and the effect ends
      p.state.discoT = 0.05;
      await sleep(150);
      const offAfterDecay = p.discoActive();
      // startGame clears it
      p.disco();
      const onForClear = p.discoActive();
      p.startGame();
      const offAfterRestart = p.discoActive();
      return { offAtBoot, offAfterBad, onAfterWord, t1, t2, offAfterDecay, onForClear, offAfterRestart };
    })()`);
    check('pong disco: inactive before typing', disco.offAtBoot === false, JSON.stringify(disco));
    check('pong disco: wrong letter resets sequence', disco.offAfterBad === false, JSON.stringify(disco));
    check('pong disco: typing "disco" activates', disco.onAfterWord === true && disco.t1 > 4.9 && disco.t1 <= 5, JSON.stringify(disco));
    check('pong disco: retype while lit does not retrigger', disco.t2 <= disco.t1, JSON.stringify(disco));
    check('pong disco: effect ends when timer decays', disco.offAfterDecay === false, JSON.stringify(disco));
    check('pong disco: startGame clears disco', disco.onForClear === true && disco.offAfterRestart === false, JSON.stringify(disco));

    // --- Let the real rAF loop run a bit, then check for runtime errors.
    await sleep(1500);
    check('pong: no runtime errors during live loop', errors.length === 0, errors.join(' | '));

    check('pong: HUD score numeric', await evalJs(`/^\\d+$/.test(document.getElementById('score-player').textContent)`));
  } finally {
    chrome.kill();
    srv.close();
  }

  let failed = 0;
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
    if (!r.ok) failed++;
  }
  if (failed) { console.log(`\nSMOKE FAILED (${failed}/${results.length})`); process.exit(1); }
  console.log(`\nSMOKE OK (${results.length} checks)`);
  process.exit(0);
})();