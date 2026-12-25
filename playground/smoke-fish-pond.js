// Headless smoke test for Fish Pond Frenzy (games/fish-pond).
// Usage: node smoke-fish-pond.js
//
// Covers: boot + hook, start flow, wave-vs-fish collision (normal + gold
// combo scoring), one-wave-one-catch dedup, toad penalty (time/-20 score,
// combo reset, score floor at 0), toad-caused game over, and the
// end-of-round high-score banner logic (tie / beat / under / zero).
//
// Launches a local static server on PORT (or random if busy) plus a dedicated
// Chrome on CDP_PORT, drives the game via the window.__fishPond hook, and
// fails loudly on console/protocol errors.

const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = __dirname;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT_FILE = process.env.PORT || '8816';
const CDP_PORT_FILE = process.env.CDP_PORT || '9246';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
};

async function freePort(start) {
  for (let p = start; p < start + 40; p++) {
    const ok = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(p, '127.0.0.1');
    });
    if (ok) return p;
  }
  throw new Error('No free port found');
}

function makeServer(root) {
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent(req.url.split('?')[0]);
    let file;
    if (urlPath === '/' || urlPath === '') file = path.join(root, 'index.html');
    else file = path.join(root, urlPath);
    if (!file.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
}

async function getJSON(url) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('CDP endpoint not ready: ' + url);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// The smoke harness runs Chrome headless; the rAF loop can fire between CDP
// evals and despawn/respawn entities. To stay deterministic, every placement
// eval pins the timers high (fishTimer/toadTimer/rippleTimer) so no spawn or
// despawn happens, zeroes all motion, and taps + steps inside ONE synchronous
// eval (tap -> wave -> single step -> snapshot).
const PLACE_FISH = (x, y, gold) => `(() => {
  const S = window.__fishPond;
  const s = S.state;
  s.running = true;                      // tap() is a no-op while not running
  s.fish.length = 0;
  s.toads.length = 0;
  s.waves.length = 0;
  s.fishTimer = 999;
  s.toadTimer = 999;
  s.rippleTimer = 999;
  S.spawnFish(${gold ? 'true' : 'false'});
  const f = s.fish[s.fish.length - 1];
  f.x = ${x}; f.y = ${y}; f.vx = 0; f.vy = 0; f.wiggle = 0;
  return true;
})()`;

const PLACE_TOAD = (x, y) => `(() => {
  const S = window.__fishPond;
  const s = S.state;
  s.running = true;
  s.timeLeft = 45;                       // pin the clock for deterministic deltas
  s.fish.length = 0;
  s.toads.length = 0;
  s.waves.length = 0;
  s.fishTimer = 999;
  s.toadTimer = 999;
  s.rippleTimer = 999;
  S.spawnToad();
  const t = s.toads[s.toads.length - 1];
  t.x = ${x}; t.y = ${y}; t.vx = 0; t.vy = 0; t.hop = 0;
  return true;
})()`;

// One synchronous round: wave centered exactly on the placed entity, then a
// single step so the rAF loop cannot interfere. Returns post-step snapshot.
const TAP_AND_STEP = `(() => {
  const S = window.__fishPond;
  const s = S.state;
  const target = s.fish[0] || s.toads[0];
  if (!target) return { missing: true };
  S.tap(target.x, target.y);
  S.step(0.001);
  return {
    score: s.score, combo: s.combo, timeLeft: s.timeLeft,
    fishLeft: s.fish.length, toadLeft: s.toads.length,
    droplets: s.droplets.length, waves: s.waves.length,
    running: s.running,
  };
})()`;

(async () => {
  const port = await freePort(Number(PORT_FILE));
  const cdpPort = await freePort(Number(CDP_PORT_FILE));
  const server = makeServer(ROOT);
  await new Promise(r => server.listen(port, '127.0.0.1', r));

  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-allow-origins=*', `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${path.join(ROOT, '.chrome-smoke-profile')}`,
    `http://127.0.0.1:${port}/games/fish-pond/index.html`,
  ], { stdio: 'ignore' });

  const problems = [];
  const checks = [];
  let ws = null;
  try {
    const list = await getJSON(`http://127.0.0.1:${cdpPort}/json/list`);
    const page = list.find(t => t.type === 'page' && t.url && t.url.startsWith('http')) ||
                 list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!page) throw new Error('No page target');

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let nextId = 1;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') {
        problems.push('PAGE EXCEPTION: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        problems.push('CONSOLE ERROR: ' + msg.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 200));
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (msg) => msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result));
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (res.exceptionDetails) throw new Error('Eval threw: ' + JSON.stringify(res.exceptionDetails).slice(0, 400));
      return res.result.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/games/fish-pond/index.html` });
    await sleep(500);

    // Wait for boot + hook.
    let hookReady = false;
    for (let i = 0; i < 40; i++) {
      hookReady = await evalJs('!!window.__fishPond');
      if (hookReady) break;
      await sleep(250);
    }
    checks.push(['__fishPond hook present', hookReady === true]);

    // --- boot state ---
    const boot = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      return { running: s.running, timeLeft: s.timeLeft, score: s.score,
               overlayHidden: S.getOverlay().hidden };
    })()`);
    checks.push(['boots idle with overlay visible', boot.running === false && boot.overlayHidden === false]);
    checks.push(['starts with 45s on the clock', boot.timeLeft === 45 && boot.score === 0]);

    // --- start flow ---
    await evalJs(`(() => { window.__fishPond.clearStorage(); window.__fishPond.start(); return true; })()`);
    const started = await evalJs(`(() => {
      const S = window.__fishPond;
      return { running: S.state.running, hidden: S.getOverlay().hidden };
    })()`);
    checks.push(['start hides overlay and runs', started.running === true && started.hidden === true]);

    // --- normal fish catch: +10 at combo 1 (x2) = +20 ---
    await evalJs(PLACE_FISH(200, 150, false));
    const normal = await evalJs(TAP_AND_STEP);
    checks.push(['wave catch removes the fish', normal.fishLeft === 0]);
    checks.push(['normal fish scores 20 (10 x combo x2)', normal.score === 20]);
    checks.push(['catch bumps combo to 1 and spawns droplets', normal.combo === 1 && normal.droplets === 8]);
    checks.push(['wave stays alive briefly after the catch', normal.waves === 1]);

    // --- one wave catches each fish only once (ring band + inner band) ---
    const dedup = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      s.running = true;
      s.score = 0; s.combo = 0; s.comboTimer = 0;
      s.fish.length = 0; s.toads.length = 0; s.waves.length = 0;
      s.fishTimer = 999; s.toadTimer = 999; s.rippleTimer = 999;
      S.tap(200, 150);                   // r=6, wave alive
      S.step(0.001);                     // r sweeps up past the inner band
      S.spawnFish(false);                // fish INSIDE the ring (d ~ 0)
      const f = s.fish[s.fish.length - 1];
      f.x = 200; f.y = 150; f.vx = 0; f.vy = 0; f.wiggle = 0;
      S.step(0.001);                     // inner band must NOT re-score it
      return { score: s.score, combo: s.combo, running: s.running,
               waves: s.waves.length, caught: s.waves[0] ? s.waves[0].caught.length : -1,
               fishLeft: s.fish.length };
    })()`);
    checks.push(['same wave does not double-count fish',
      dedup.score === 20 && dedup.combo === 1 && dedup.fishLeft === 0]);

    // --- regression: hit area is a tight fixed radius (HIT_R=18) around the
    // tap, independent of the expanding ring ---
    const edge = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      s.running = true;
      s.score = 0; s.combo = 0; s.comboTimer = 0;
      s.fish.length = 0; s.toads.length = 0; s.waves.length = 0;
      s.fishTimer = 999; s.toadTimer = 999; s.rippleTimer = 999;
      S.tap(200, 150);                   // hit disc centered here
      S.spawnFish(false);
      const f = s.fish[s.fish.length - 1];
      f.x = 215; f.y = 150; f.vx = 0; f.vy = 0; f.wiggle = 0;   // d = 15, inside HIT_R
      S.step(0.05);                      // must catch
      const caughtNear = { fishLeft: s.fish.length, score: s.score };
      // now a fish OUTSIDE the tight radius must survive the whole wave lifetime
      s.fish.length = 0; s.waves.length = 0;
      S.tap(200, 150);
      S.spawnFish(false);
      const f2 = s.fish[s.fish.length - 1];
      f2.x = 230; f2.y = 150; f2.vx = 0; f2.vy = 0; f2.wiggle = 0;  // d = 30
      for (let i = 0; i < 10; i++) S.step(0.02);  // wave expands past WAVE_MAX
      const missedFar = { fishLeft: s.fish.length, score: s.score, waves: s.waves.length };
      return { caughtNear, missedFar };
    })()`);
    checks.push(['fish within HIT_R is caught in one frame',
      edge.caughtNear.fishLeft === 0 && edge.caughtNear.score === 20]);
    checks.push(['fish outside HIT_R survives the entire wave',
      edge.missedFar.fishLeft === 1 && edge.missedFar.score === 20 && edge.missedFar.waves === 0]);

    // --- gold koi with combo chain: +50 x combo mult ---
    await evalJs(PLACE_FISH(200, 150, true));
    const gold = await evalJs(TAP_AND_STEP);
    checks.push(['gold koi scores 50 x combo mult (x3 -> 150)', gold.score === 170 && gold.combo === 2]);

    // --- gold koi shimmer trail: emitted while swimming, gone when caught ---
    const trail = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      s.running = true;
      s.fish.length = 0; s.toads.length = 0; s.waves.length = 0;
      s.fishTimer = 999; s.toadTimer = 999; s.rippleTimer = 999;
      S.spawnFish(true);
      const f = s.fish[s.fish.length - 1];
      f.x = 200; f.y = 150; f.vx = 120; f.vy = 0; f.wiggle = 0; f.trailTimer = 0;
      S.step(0.05);                      // frame 1: emit
      S.step(0.05);                      // frame 2: emit again
      S.step(0.05);                      // frame 3: emit (life still > 0)
      const grew = f.trail.length;
      S.tap(f.x, f.y);                   // wave r=6 on the fish
      S.step(0.001);                     // caught -> filtered out of state.fish
      // restore score/combo so the following toad checks see the same state
      s.score = 170; s.combo = 2; s.comboTimer = 2.5;
      return { grew: grew, left: s.fish.length };
    })()`);
    checks.push(['gold koi emits a shimmer trail while swimming', trail.grew >= 2]);
    checks.push(['trail fish is removed when caught', trail.left === 0]);

    // --- bonus bubbles: rise, direct-tap pops +5s, wave catches don't score ---
    const bubbles = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      const clean = () => {
        s.fish.length = 0; s.toads.length = 0; s.waves.length = 0; s.bubbles.length = 0;
        s.fishTimer = 999; s.toadTimer = 999; s.rippleTimer = 999; s.bubbleTimer = 999;
        s.score = 0; s.combo = 0; s.comboTimer = 0;
      };
      s.running = true;

      // 1) ambient bubble rises
      clean();
      S.spawnBubble();
      const b0 = s.bubbles[s.bubbles.length - 1];
      const y0 = b0.y;
      S.step(0.1);
      const rose = b0.y < y0;

      // 2) direct tap pops it for +5s (clamped at 60), no score, no combo
      clean();
      S.spawnBubble();
      const b1 = s.bubbles[s.bubbles.length - 1];
      b1.x = 200; b1.y = 150; b1.vy = 0;
      s.timeLeft = 30;
      S.tap(200, 150);
      S.step(0.001);
      const direct = { left: s.bubbles.length, timeLeft: s.timeLeft, score: s.score, combo: s.combo };

      // 2b) clamp at 60 (fresh bubble: b1 is already popped)
      S.spawnBubble();
      const bClamp = s.bubbles[s.bubbles.length - 1];
      bClamp.x = 200; bClamp.y = 150; bClamp.vy = 0;
      s.timeLeft = 58;
      S.popBubble(bClamp);
      const clamped = s.timeLeft;

      // 3) wave crossing the bubble catches it (+5s, no score/combo)
      clean();
      S.spawnBubble();
      const b2 = s.bubbles[s.bubbles.length - 1];
      b2.x = 200; b2.y = 150; b2.vy = 0;
      s.timeLeft = 30;
      S.tap(200, 150);              // r=6, inner band d <= r + b.r
      S.step(0.001);
      const viaWave = { left: s.bubbles.length, timeLeft: s.timeLeft, score: s.score, combo: s.combo };

      // 4) no re-catch on later frames
      s.timeLeft = 30;
      for (let i = 0; i < 10; i++) S.step(0.02);
      const timeAfter = s.timeLeft;

      // 5) bubbles pop at the surface and free the slot
      clean();
      S.spawnBubble();
      const b3 = s.bubbles[s.bubbles.length - 1];
      b3.x = 200; b3.y = 30; b3.vy = 500;
      S.step(0.05);
      const surfaced = s.bubbles.length;

      // 6) bubbleTimer spawns ambient bubbles while running
      clean();
      s.bubbleTimer = 0.01;
      S.step(0.02);
      const spawned = s.bubbles.length;

      // leave the pond empty + idle-ish for the following toad checks
      clean();
      s.score = 170; s.combo = 2; s.comboTimer = 2.5;
      return { rose, direct, clamped, viaWave, timeAfter, surfaced, spawned };
    })()`);
    checks.push(['ambient bubbles rise from the pond floor', bubbles.rose === true]);
    checks.push(['direct tap pops a bubble for +5s, no score/combo',
      bubbles.direct.left === 0 && Math.abs(bubbles.direct.timeLeft - 35) < 0.001
      && bubbles.direct.score === 0 && bubbles.direct.combo === 0]);
    checks.push(['bubble time bonus is clamped at 60s', bubbles.clamped === 60]);
    checks.push(['shockwave crossing a bubble catches it (+5s)',
      bubbles.viaWave.left === 0 && Math.abs(bubbles.viaWave.timeLeft - 35) < 0.001
      && bubbles.viaWave.score === 0 && bubbles.viaWave.combo === 0]);
    checks.push(['wave does not re-catch the same bubble', bubbles.timeAfter <= 30]);
    checks.push(['bubbles pop at the surface', bubbles.surfaced === 0]);
    checks.push(['bubbleTimer spawns ambient bubbles', bubbles.spawned === 1]);

    // --- toad: -20 score, -3s, combo reset, score floors at 0 ---
    await evalJs(PLACE_TOAD(200, 150));
    const toad = await evalJs(TAP_AND_STEP);
    checks.push(['toad splash costs 20 points (170 -> 150)', toad.score === 150]);
    checks.push(['toad splash costs 3 seconds', Math.abs(toad.timeLeft - 41.999) < 0.002]);
    checks.push(['toad splash resets the combo', toad.combo === 0 && toad.toadLeft === 0]);

    await evalJs(`(() => { const s = window.__fishPond.state; s.score = 10; return true; })()`);
    await evalJs(PLACE_TOAD(200, 150));
    const floor = await evalJs(TAP_AND_STEP);
    checks.push(['score never drops below 0', floor.score === 0]);

    // --- toad can drain the clock to game over ---
    await evalJs(PLACE_TOAD(200, 150));
    await evalJs(`window.__fishPond.setTime(2); true;`);
    const timedOut = await evalJs(TAP_AND_STEP);
    checks.push(['toad at 2s ends the round', timedOut.running === false && timedOut.timeLeft === 0]);
    const overOv = await evalJs(`window.__fishPond.getOverlay()`);
    checks.push(["game-over overlay shows Time's Up!", overOv.hidden === false && overOv.title === "Time's Up!"]);

    // --- regression (FP-1): no score/time mutations after endGame in the
    // same frame. Two waves overlap: wave 1 splashes a toad that drains the
    // clock to 0 (endGame snapshots best); wave 2 contains a fish that must
    // NOT be caught afterwards, and a bubble at the toad center must NOT pop
    // afterwards (which would revive timeLeft above 0). ---
    const midWaveEnd = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      s.running = true;
      s.score = 100; s.combo = 0; s.comboTimer = 0;
      s.best = 50;
      s.fish.length = 0; s.toads.length = 0; s.waves.length = 0; s.bubbles.length = 0;
      s.fishTimer = 999; s.toadTimer = 999; s.rippleTimer = 999; s.bubbleTimer = 999;
      s.timeLeft = 2;
      S.tap(200, 150);                    // wave 1: centered on the toad
      S.tap(220, 150);                    // wave 2: centered on the fish (d=20 > HIT_R from wave 1)
      S.spawnToad();
      const t = s.toads[s.toads.length - 1];
      t.x = 200; t.y = 150; t.vx = 0; t.vy = 0; t.hop = 0;
      S.spawnFish(false);
      const f = s.fish[s.fish.length - 1];
      f.x = 220; f.y = 150; f.vx = 0; f.vy = 0; f.wiggle = 0;
      S.step(0.001);                      // wave 1 -> toad -> endGame; wave 2 must not score
      const midWave = { score: s.score, fishLeft: s.fish.length, running: s.running,
                        timeLeft: s.timeLeft, best: s.best, stored: S.storedHighScore() };
      return midWave;
    })()`);
    checks.push(['toad mid-wave: fish in a later wave is NOT caught after endGame',
      midWaveEnd.running === false && midWaveEnd.fishLeft === 1]);
    checks.push(['toad mid-wave: score only includes the toad penalty (100 -> 80)',
      midWaveEnd.score === 80]);
    checks.push(['toad mid-wave: saved best matches the frozen final score (80)',
      midWaveEnd.best === 80 && midWaveEnd.stored === 80]);
    checks.push(['toad mid-wave: clock stays at 0 after game over',
      midWaveEnd.timeLeft === 0]);

    const bubbleAfterEnd = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      s.running = true;
      s.score = 100; s.combo = 0; s.comboTimer = 0;
      s.fish.length = 0; s.toads.length = 0; s.waves.length = 0; s.bubbles.length = 0;
      s.fishTimer = 999; s.toadTimer = 999; s.rippleTimer = 999; s.bubbleTimer = 999;
      s.timeLeft = 2;
      S.tap(200, 150);
      S.spawnToad();
      const t = s.toads[s.toads.length - 1];
      t.x = 200; t.y = 150; t.vx = 0; t.vy = 0; t.hop = 0;
      S.spawnBubble();
      const b = s.bubbles[s.bubbles.length - 1];
      b.x = 200; b.y = 150; b.vy = 0;     // same center: would pop right after the toad
      S.step(0.001);
      return { running: s.running, timeLeft: s.timeLeft, bubblesLeft: s.bubbles.length };
    })()`);
    checks.push(['bubble in the toad wave does NOT pop after endGame',
      bubbleAfterEnd.running === false && bubbleAfterEnd.timeLeft === 0
      && bubbleAfterEnd.bubblesLeft === 1]);

    // --- regression (BUG-FISH-1): state.floats lifecycle. floatText() pushes
    // score popups on every catch/toad/bubble/shark event; update() must decay
    // them to zero, and startGame() must clear leftover entries. ---
    const floats = await evalJs(`(() => {
      const S = window.__fishPond;
      const s = S.state;
      s.running = true;
      s.floats.length = 0;
      s.fish.length = 0; s.toads.length = 0; s.waves.length = 0; s.bubbles.length = 0;
      s.fishTimer = 999; s.toadTimer = 999; s.rippleTimer = 999; s.bubbleTimer = 999;
      s.score = 0; s.combo = 0; s.comboTimer = 0; s.timeLeft = 45;
      // 1) catching a fish pushes a float popup
      S.spawnFish(false);
      const f = s.fish[s.fish.length - 1];
      f.x = 200; f.y = 150; f.vx = 0; f.vy = 0; f.wiggle = 0;
      S.tap(200, 150);
      S.step(0.001);
      const afterCatch = s.floats.length;
      // 2) floats rise + decay: gone after ~1.2s of steps
      const y0 = s.floats[0] ? s.floats[0].y : null;
      for (let i = 0; i < 30; i++) S.step(0.05);   // 1.5s > 0.9s life
      const decayed = s.floats.length;
      const yAfter = y0; // (float removed; rise checked via pre-decay sample below)
      // 3) float actually rises while alive
      s.floats.length = 0;
      S.floatText(200, 150, 'x');
      const fy0 = s.floats[s.floats.length - 1].y;
      S.step(0.2);
      const rose = s.floats.length > 0 && s.floats[s.floats.length - 1].y < fy0;
      for (let i = 0; i < 10; i++) S.step(0.2);
      // 4) startGame clears leftover floats
      s.floats.length = 0;
      S.floatText(100, 100, 'leftover');
      const dirty = s.floats.length;
      S.start();
      const afterStart = s.floats.length;
      return { afterCatch, decayed, rose, dirty, afterStart, yAfter };
    })()`);
    checks.push(['catching a fish pushes a float popup', floats.afterCatch >= 1]);
    checks.push(['floats decay to zero after their lifetime', floats.decayed === 0]);
    checks.push(['floats rise while alive', floats.rose === true]);
    checks.push(['startGame clears leftover floats', floats.dirty >= 1 && floats.afterStart === 0]);

    // --- high-score banner logic: beat / tie / under / zero ---
    const reloadAndRun = async (storedBest, finalScore) => {
      await evalJs(`localStorage.setItem('fish-pond-high-score', '${storedBest}'); true;`);
      await send('Page.reload', { ignoreCache: false });
      await sleep(600);
      await evalJs('!!window.__fishPond'); // wait for boot
      return evalJs(`(() => {
        const S = window.__fishPond;
        S.start();
        S.setScore(${finalScore});
        S.end();
        const ov = S.getOverlay();
        return {
          banner: /new high score/i.test(ov.text),
          tied: /right at your best/i.test(ov.text),
          best: S.state.best,
          stored: S.storedHighScore(),
        };
      })()`);
    };

    const beat = await reloadAndRun(50, 100);
    checks.push(['beat (50 -> 100) shows the new-high-score banner', beat.banner === true]);
    checks.push(['beat saves the new best', beat.stored === 100 && beat.best === 100]);

    const tie = await reloadAndRun(100, 100);
    checks.push(['tie (100 vs 100) shows NO new-high-score banner', tie.banner === false]);
    checks.push(['tie points out matching the best', tie.tied === true && tie.stored === 100]);

    const under = await reloadAndRun(999, 100);
    checks.push(['under (999 vs 100) shows no banner', under.banner === false && under.stored === 999]);

    const zero = await reloadAndRun(0, 0);
    checks.push(['zero score never shows a banner', zero.banner === false]);

    console.log('--- smoke-fish-pond results ---');
    let failed = 0;
    for (const [name, ok] of checks) {
      if (!ok) failed++;
      console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    }
    console.log('--- page problems ---');
    if (problems.length === 0) console.log('(none)');
    for (const p of problems) console.log(p);
    console.log('TOTAL: ' + checks.length + ' checks, ' + failed + ' failed, ' + problems.length + ' problems');
    process.exitCode = (failed || problems.length) ? 1 : 0;
  } catch (err) {
    console.error('SMOKE ERROR:', err);
    process.exitCode = 2;
  } finally {
    try { if (ws) ws.close(); } catch {}
    try { chrome.kill('SIGKILL'); } catch {}
    server.close();
  }
})();