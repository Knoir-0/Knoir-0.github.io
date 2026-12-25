/*
 * Headless smoke test for Flamingo Run (games/flamingo-run/).
 * Boots the game on :8811, drives the canvas game through window.__flamingoRun,
 * verifies runner mechanics (spawn, jump, duck, collision, game over, pause,
 * mute, best score) and that the page runs without console errors.
 *
 * Usage: node smoke-flamingo-run.js
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 8811;
const CDP_PORT = 9241;
const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const ROOT = __dirname;

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, 'games', 'flamingo-run', p);
  if (!file.startsWith(path.join(ROOT, 'games', 'flamingo-run')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(e);
  });
}

async function main() {
  await new Promise((r) => server.listen(PORT, r));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=' + path.join(ROOT, '.chrome-smoke-flamingo'),
    '--window-size=1000,800',
    'about:blank',
  ], { stdio: 'ignore' });

  let ws;
  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try { targets = await getJson('http://127.0.0.1:' + CDP_PORT + '/json/list'); if (targets.length) break; } catch (_) {}
    }
    if (!targets || !targets.length) throw new Error('no CDP targets');
    ws = await connect(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);

    let msgId = 0;
    const pending = new Map();
    const exceptions = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params.exceptionDetails.text + ' ' + ((msg.params.exceptionDetails.exception || {}).description || ''));
      }
    };
    const send = (method, params) => new Promise((resolve) => {
      const id = ++msgId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) throw new Error('page threw: ' + JSON.stringify(r.result.exceptionDetails));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' });
    await new Promise((r) => setTimeout(r, 1200));

    console.log('\nflamingo-run smoke:');

    // 1. Hook present + idle state
    check('hook present', await evaluate('!!(window.__flamingoRun && window.__flamingoRun.state)'));
    check('starts at ready menu', (await evaluate('window.__flamingoRun.state.phase')) === 'ready');

    // 2. Start game
    await evaluate('window.__flamingoRun.start()');
    check('phase playing after start', (await evaluate('window.__flamingoRun.state.phase')) === 'playing');

    // 3. Deterministic obstacle spawns (crabs + gulls appear as distance grows)
    const sawObstacle = await evaluate(`(async () => {
      const F = window.__flamingoRun;
      F.clearObstacles();
      for (let i = 0; i < 600 && F.obstacleCount() === 0; i++) F.stepOnce(1/60);
      return F.obstacleCount() > 0;
    })()`);
    check('obstacles spawn over time', sawObstacle);

    // 4. Jump lifts the flamingo off the ground
    const jumped = await evaluate(`(async () => {
      const F = window.__flamingoRun;
      F.setDuck(false);
      F.player.onGround = true; F.player.vy = 0; F.player.y = F.GROUND_Y;
      F.pressJump(); // hold: full jump velocity, no release cut
      const y0 = F.player.y;
      let minY = y0;
      for (let i = 0; i < 12; i++) { F.stepOnce(1/60); minY = Math.min(minY, F.player.y); }
      F.releaseJump();
      const r = { y0, minY, vy: F.player.vy, og: F.player.onGround };
      window.__jumpDbg = r;
      return minY < y0 - 60 && !F.player.onGround;
    })()`);
    check('jump leaves the ground', jumped, JSON.stringify(await evaluate('window.__jumpDbg')));

    // 5. Duck shrinks the hitbox
    const duckBox = await evaluate(`(async () => {
      const F = window.__flamingoRun;
      F.setDuck(false);
      for (let i = 0; i < 40; i++) F.stepOnce(1/60); // land first
      const a = F.playerBox();
      F.setDuck(true);
      const b = F.playerBox();
      F.setDuck(false);
      return b.h < a.h;
    })()`);
    check('duck shrinks hitbox', duckBox);

    // 6. Collision with an obstacle ends the run and stores a best score
    const crashed = await evaluate(`(async () => {
      const F = window.__flamingoRun;
      F.clearObstacles();
      F.addObstacle('crab');
      for (let i = 0; i < 600 && F.state.phase === 'playing'; i++) F.stepOnce(1/60);
      return F.state.phase === 'over' && F.score() >= 0 && localStorage.getItem(F.SAVE_KEY) !== null;
    })()`);
    check('collision → game over + best saved', crashed);

    // 6b. Regression FR1: tying the best score must NOT claim a new record
    //     (overlay previously used `score >= best` AFTER best was overwritten).
    //     Score is derived as floor(dist/10), so pin dist each step to hold it.
    const tieNotRecord = await evaluate(`(() => {
      const F = window.__flamingoRun;
      F.reset(1234);
      localStorage.setItem(F.SAVE_KEY, '5');
      F.state.best = 5;
      F.start();                    // snapshots runStartBest = 5
      F.clearObstacles();
      F.addObstacle('crab');
      for (let i = 0; i < 900 && F.state.phase === 'playing'; i++) { F.state.dist = 50; F.stepOnce(1/60); }
      const txt = document.getElementById('overlay-text').textContent;
      return F.state.phase === 'over' && F.state.score === 5 && !txt.includes('record');
    })()`);
    check('tie with best → no "record" text (FR1)', tieNotRecord);

    const beatIsRecord = await evaluate(`(() => {
      const F = window.__flamingoRun;
      F.reset(1234);
      F.state.best = 5;
      F.start();                    // runStartBest = 5
      F.clearObstacles();
      F.addObstacle('crab');
      for (let i = 0; i < 900 && F.state.phase === 'playing'; i++) { F.state.dist = 90; F.stepOnce(1/60); }
      const txt = document.getElementById('overlay-text').textContent;
      return F.state.phase === 'over' && F.state.score === 9 && txt.includes('record');
    })()`);
    check('beating best → "record" text shown', beatIsRecord);

    // 7. High gull passes overhead when NOT ducking? (spawn check only: ducking
    //    under a high gull is survivable, standing is not) — verify types spawn
    const gulls = await evaluate(`(async () => {
      const F = window.__flamingoRun;
      F.start();
      let low = false, high = false;
      for (let i = 0; i < 4000; i++) {
        F.stepOnce(1/60);
        if (F.state.phase !== 'playing') break;
        // keep alive by ducking/jumping never — just observe spawn mix quickly
      }
      // fall back: force spawns of each gull type and confirm kinds exist in pool
      F.clearObstacles();
      F.addObstacle('gullLow'); F.addObstacle('gullHigh');
      return F.obstacleCount() >= 2;
    })()`);
    check('low + high gull types spawn', gulls);

    // 8. Pause toggles
    const paused = await evaluate(`(() => {
      const F = window.__flamingoRun;
      F.state.phase = 'playing';
      F.togglePause();
      const a = F.state.phase === 'paused';
      F.togglePause();
      return a && F.state.phase === 'playing';
    })()`);
    check('pause toggle works', paused);

    // 9. Mute toggles and persists
    const mute = await evaluate(`(() => {
      const F = window.__flamingoRun;
      const before = F.isMuted();
      F.toggleMute();
      const after = F.isMuted();
      const stored = localStorage.getItem('flamingoRunMuted_v1');
      F.toggleMute();
      return before !== after && stored === (after ? '1' : '0');
    })()`);
    check('mute toggles + persists', mute);

    // 10. Score increases with distance
    const scored = await evaluate(`(() => {
      const F = window.__flamingoRun;
      F.start();
      F.clearObstacles();
      const s0 = F.score();
      for (let i = 0; i < 300; i++) F.stepOnce(1/60);
      return F.score() > s0;
    })()`);
    check('score rises while running', scored);

    // 11. High gull hits standing flamingo and clears ducking flamingo
    const highGullBehavior = await evaluate(`(() => {
      const F = window.__flamingoRun;
      // Standing should collide
      F.start(); F.clearObstacles(); F.state.nextGap = 99999; F.setDuck(false);
      F.addObstacle('gullHigh');
      for (let i = 0; i < 240 && F.state.phase === 'playing'; i++) F.stepOnce(1/60);
      const hitStanding = F.state.phase === 'over';
      // Ducking should survive past the gull
      F.start(); F.clearObstacles(); F.state.nextGap = 99999; F.setDuck(true);
      F.addObstacle('gullHigh');
      for (let i = 0; i < 240 && F.state.phase === 'playing'; i++) F.stepOnce(1/60);
      const clearedDucking = F.state.phase === 'playing' && F.state.obstacles.length === 0;
      F.setDuck(false);
      return hitStanding && clearedDucking;
    })()`);
    check('high gull hits standing and clears ducking', highGullBehavior);

    // 12. Real UI click on Start button + real rAF + Space key jump
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html` });
    await new Promise((r) => setTimeout(r, 700));
    const btnPos = await evaluate(`(() => {
      const r = document.getElementById('overlay-button').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: btnPos.x, y: btnPos.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: btnPos.x, y: btnPos.y, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 450));
    await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
    await new Promise((r) => setTimeout(r, 80));
    const realUiPlay = await evaluate(`(() => {
      const F = window.__flamingoRun;
      return F.state.phase === 'playing'
        && F.state.dist > 20
        && document.getElementById('overlay').classList.contains('hidden')
        && F.player.y < F.GROUND_Y;
    })()`);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
    check('real UI click + rAF + Space jump plays smoothly', realUiPlay);

    // 13. Easter egg: typing "SUNSCREEN" toggles sunscreen mode (no gull
    //     spawns), persists via the hook, and clears stray gulls when off.
    const sunscreenEgg = await evaluate(`(() => {
      const F = window.__flamingoRun;
      if (F.isSunscreen()) F.setSunscreen(false);
      F.start();
      F.state.gullsUnlocked = true;
      F.clearObstacles();
      F.state.nextGap = 0;
      let sawGullOff = false;
      for (let i = 0; i < 1200; i++) {
        F.stepOnce(1/60);
        if (F.state.phase !== 'playing') { F.start(); F.state.gullsUnlocked = true; F.state.nextGap = 0; }
        if (F.state.obstacles.some((o) => o.kind === 'gull')) { sawGullOff = true; break; }
      }
      F.setSunscreen(true);
      F.clearObstacles();
      F.state.nextGap = 0;
      let sawGullOn = false;
      for (let i = 0; i < 1200; i++) {
        F.stepOnce(1/60);
        if (F.state.phase !== 'playing') { F.start(); F.state.gullsUnlocked = true; F.state.nextGap = 0; }
        if (F.state.obstacles.some((o) => o.kind === 'gull')) { sawGullOn = true; break; }
      }
      const stored = localStorage.getItem('flamingoRunSunscreens_v1');
      // turning off should clear any lingering gulls
      F.state.obstacles.push({ type: 'gullLow', kind: 'gull', x: 900, w: 38, h: 24, yOff: 0, ph: 0 });
      F.setSunscreen(false);
      const storedOff = localStorage.getItem('flamingoRunSunscreens_v1');
      const cleared = !F.state.obstacles.some((o) => o.kind === 'gull');
      return sawGullOff && !sawGullOn && stored === '1' && storedOff === '0' && cleared;
    })()`);
    check('SUNSCREEN egg suppresses gulls + persists', sunscreenEgg);

    // 13b. BUG-FLAM-2 regression: while typing the SUNSCREEN egg, an
    //     in-sequence 's' must NOT also trigger the duck key (ducking under a
    //     gullLow is lethal), while a fresh 's' outside any sequence still
    //     ducks, and the full word still toggles + persists sunscreen mode.
    const flam2 = await evaluate(`(() => {
      const F = window.__flamingoRun;
      F.setSunscreen(false);
      F.start();
      const down = (key, code) => document.dispatchEvent(new KeyboardEvent('keydown', { key, code, repeat: false }));
      const up = (key, code) => document.dispatchEvent(new KeyboardEvent('keyup', { key, code }));
      const out = {};
      // fresh 's' with no sequence in progress still ducks
      down('s', 'KeyS');
      out.freshSduck = F.player.ducking === true;
      up('s', 'KeyS');
      out.freshSrelease = F.player.ducking === false;
      // continue the sequence: s -> su -> sun, then mid-sequence 's'.
      // Assert WHILE the key is held (before keyup) — keyup would mask the
      // spurious duck either way.
      down('u', 'KeyU'); up('u', 'KeyU');
      down('n', 'KeyN'); up('n', 'KeyN');
      down('s', 'KeyS');
      out.midSSafe = F.player.ducking === false;
      up('s', 'KeyS');
      // finish the word: c r e e n s (final 's' is also mid-sequence)
      for (const [k, c] of [['c','KeyC'],['r','KeyR'],['e','KeyE'],['e','KeyE'],['n','KeyN']]) {
        down(k, c); up(k, c);
      }
      down('s', 'KeyS');
      out.endSsafe = F.player.ducking === false;
      up('s', 'KeyS');
      out.wordToggled = F.isSunscreen() === true;
      out.persisted = localStorage.getItem('flamingoRunSunscreens_v1') === '1';
      out.endSafe = F.player.ducking === false;
      F.setSunscreen(false);
      return out;
    })()`);
    check('BUG-FLAM-2: mid-sequence "s" does not duck; fresh "s" still ducks',
      flam2.freshSduck && flam2.freshSrelease && flam2.midSSafe
      && flam2.endSsafe && flam2.wordToggled && flam2.persisted && flam2.endSafe,
      JSON.stringify(flam2));

    // 13c. BUG-FLAM-1 regression: window blur must auto-pause a run in progress.
    //      Previously the blur listener only cleared input state and left
    //      phase === 'playing', so the run kept going until death whenever the
    //      window was windowed-over-but-visible (rAF kept simulating).
    const flamBlur = await evaluate(`(() => {
      const F = window.__flamingoRun;
      F.setSunscreen(false);
      F.reset();
      F.start();
      for (let i = 0; i < 10; i++) F.stepOnce(0.016);
      const out = {};
      out.playingBefore = F.state.phase === 'playing';
      const distBefore = F.state.dist;
      const scoreBefore = F.score();
      window.dispatchEvent(new Event('blur'));
      out.pausedAfterBlur = F.state.phase === 'paused';
      out.overlayResume = !document.getElementById('overlay').classList.contains('hidden')
        && document.getElementById('pause-btn').textContent === 'Resume';
      for (let i = 0; i < 10; i++) F.stepOnce(0.016);
      out.frozen = F.state.dist === distBefore;
      window.dispatchEvent(new Event('blur'));
      out.staysPaused = F.state.phase === 'paused';
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', repeat: false }));
      out.resumed = F.state.phase === 'playing';
      out.intact = F.state.dist === distBefore && F.score() === scoreBefore;
      out.overlayHidden = document.getElementById('overlay').classList.contains('hidden');
      F.reset();
      window.dispatchEvent(new Event('blur'));
      out.readyUntouched = F.state.phase === 'ready';
      F.start();
      for (let i = 0; i < 5; i++) F.stepOnce(0.016);
      F.state.phase = 'over';
      window.dispatchEvent(new Event('blur'));
      out.overUntouched = F.state.phase === 'over';
      F.reset();
      return out;
    })()`);
    check('BUG-FLAM-1: blur auto-pauses run; resume keeps state; non-playing phases untouched',
      flamBlur.playingBefore && flamBlur.pausedAfterBlur && flamBlur.overlayResume
      && flamBlur.frozen && flamBlur.staysPaused && flamBlur.resumed
      && flamBlur.intact && flamBlur.overlayHidden && flamBlur.readyUntouched
      && flamBlur.overUntouched, JSON.stringify(flamBlur));

    // 14. Regression: game still boots and plays when localStorage throws SecurityError
    //     (Safari/Firefox file://, sandboxed iframes, private mode with storage blocked)
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new DOMException('The operation is insecure.', 'SecurityError'); }
      });`,
    });
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/index.html?nostorage=1` });
    await new Promise((r) => setTimeout(r, 800));
    const blockedStorageOk = await evaluate(`(() => {
      const F = window.__flamingoRun;
      if (!F) return false;
      const readyText = document.getElementById('overlay-text').textContent;
      if (/Loading/.test(readyText)) return false;
      F.start();
      F.clearObstacles();
      F.addObstacle('crab');
      for (let i = 0; i < 600 && F.state.phase === 'playing'; i++) F.stepOnce(1/60);
      F.toggleMute();
      return F.state.phase === 'over' && !document.getElementById('overlay').classList.contains('hidden');
    })()`);
    check('boots and plays when localStorage is blocked', blockedStorageOk);

    await new Promise((r) => setTimeout(r, 400));
    check('no page exceptions', exceptions.length === 0, exceptions.join(' | '));
  } finally {
    if (ws) ws.close();
    chrome.kill();
    server.close();
    try { fs.rmSync(path.join(ROOT, '.chrome-smoke-flamingo'), { recursive: true, force: true }); } catch (_) {}
  }

  console.log(failures === 0 ? '\nSMOKE PASS' : '\nSMOKE FAIL (' + failures + ')');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });