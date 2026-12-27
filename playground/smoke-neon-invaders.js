// Headless smoke test for Neon Invaders (games/neon-invaders).
// Usage: node smoke-neon-invaders.js
//
// Carries the regression check for NI2: hit-spark burst spawned off-screen.
// The non-lethal-hit branch used to burst at b.y AFTER the bullet was marked
// dead (b.y = -999), so sparks rendered off-screen and were invisible.
// The fix captures hitX/hitY before nullifying the bullet.
// Also regression-checks NI1: the "New high score!" banner on a TIE
// (gameOver captures prevBest and requires score > prevBest).
// Also regression-checks NI3: touch controls must release held keys on
// touchcancel (browsers fire it when a system gesture steals the touch;
// without a handler, fireHeld / move keys stuck on).
// Also regression-checks BUG-INV-1: pause toggle (P/Escape) must ignore OS
// key auto-repeat — holding P used to flicker playing<->paused ~30x/s.
// Also regression-checks the MOTHERSHIP easter egg: mystery ship spawns only
// while playing, the letter buffer expires on a typing pause, and shooting
// it banks 100 pts through the combo multiplier.
//
// Launches a local static server on PORT (or random if busy) plus a dedicated
// Chrome on CDP_PORT with --remote-debugging-pipe, drives the game via the
// window.__neonInvaders hook, and fails loudly on console/protocol errors.

const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = __dirname;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT_FILE = process.env.PORT || '8814';
const CDP_PORT_FILE = process.env.CDP_PORT || '9244';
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

(async () => {
  const port = await freePort(Number(PORT_FILE));
  const cdpPort = await freePort(Number(CDP_PORT_FILE));
  const server = makeServer(ROOT);
  await new Promise(r => server.listen(port, '127.0.0.1', r));

  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-allow-origins=*', `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${path.join(ROOT, '.chrome-smoke-profile')}`,
    `http://127.0.0.1:${port}/games/neon-invaders/index.html`,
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
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/games/neon-invaders/index.html` });
    await sleep(500);

    // Wait for boot + hook.
    let hookReady = false;
    for (let i = 0; i < 40; i++) {
      hookReady = await evalJs('!!window.__neonInvaders');
      if (hookReady) break;
      await sleep(250);
    }
    checks.push(['__neonInvaders hook present', hookReady === true]);

    // --- NI2: non-lethal hit spark must spawn at the bullet, on-screen ---
    // Geometry: bullets move UP before the collision check, so the bullet is
    // fired from BELOW the enemy and steps into its band. Enemy at y=150..176
    // (band for collisions: 148..178). Bullet from y=180 with dt=0.005 moves
    // 520*0.005=2.6px -> checked at 177.4, inside the band. Small dt keeps the
    // enemy's x-drift negligible so the x overlap stays exact.
    await evalJs(`(() => {
      const N = window.__neonInvaders;
      N.start();                  // clears particles, spawns wave, sets invincible
      N.placeEnemy(200, 150, 2);  // lone 2-hp enemy at 200..226 x 150..176
      N.fireBulletAt(213, 180);   // below the enemy, moving up into it
      N.step(0.005);              // one update: non-lethal hit -> burst(hitX, hitY)
      return true;
    })()`);
    const spark = await evalJs(`(() => {
      const s = window.__neonInvaders.state();
      const onScreen = s.particles.filter(p => p.y > 0 && p.y < 600);
      return { total: s.particles.length, onScreen: onScreen.length, enemyLeft: s.enemyCount };
    })()`);
    checks.push(['NI2 regression: non-lethal hit spawns 4 sparks', spark.total === 4]);
    checks.push(['NI2 regression: sparks are on-screen (not at y=-999)', spark.onScreen === 4]);
    checks.push(['NI2 setup: enemy survives non-lethal hit', spark.enemyLeft === 1]);

    // Kill it too, to confirm the lethal burst still centers on the enemy.
    // Re-fire (the previous bullet was nullified) with the same geometry.
    // Note: killing the last enemy triggers nextWave() in the SAME update step,
    // which immediately spawns wave 2's enemies. So the kill is proven by the
    // wave 1 -> 2 transition (it only fires when enemies drop to 0), and the
    // post-step enemy count is the NEW wave's count (> 0), not 0.
    const lethal = await evalJs(`(() => {
      const N = window.__neonInvaders;
      N.fireBulletAt(213, 180);
      N.step(0.005);
      const s = N.state();
      const onScreen = s.particles.filter(p => p.y > 0 && p.y < 600);
      return { enemyLeft: s.enemyCount, onScreen: onScreen.length, wave: s.wave };
    })()`);
    checks.push(['lethal hit kills the last enemy (wave 1 -> 2 clear)', lethal.wave === 2]);
    checks.push(['wave 2 spawned fresh enemies after the clear', lethal.enemyLeft > 0]);
    checks.push(['lethal burst sparks on-screen too', lethal.onScreen > 0]);

    // --- NI3: touchcancel must release held touch keys (fire + move) ---
    // Synthetic touchcancel dispatch proves the handler releases fireHeld.
    // CDP Input.dispatchTouchEvent proves the browser's own touchcancel
    // dispatch path (touchStart, then cancel) also releases it.
    const ni3Synthetic = await evalJs(`(() => {
      const N = window.__neonInvaders;
      N.start();
      const fireBtn = document.querySelector('.touch-btn[data-act="fire"]');
      const leftBtn = document.querySelector('.touch-btn[data-act="left"]');
      const mk = (type) => new TouchEvent(type, { bubbles: true, cancelable: true });
      fireBtn.dispatchEvent(mk('touchstart'));
      const heldAfterStart = N.isFiring();
      fireBtn.dispatchEvent(mk('touchcancel'));
      const heldAfterCancel = N.isFiring();
      leftBtn.dispatchEvent(mk('touchstart'));
      leftBtn.dispatchEvent(mk('touchcancel'));
      return { heldAfterStart, heldAfterCancel };
    })()`);
    checks.push(['NI3: touchstart sets fireHeld', ni3Synthetic.heldAfterStart === true]);
    checks.push(['NI3 regression: touchcancel clears fireHeld', ni3Synthetic.heldAfterCancel === false]);

    // CDP-level touchcancel: real browser dispatch path. The touch buttons
    // are display:none on non-coarse-pointer devices, so force them visible
    // inline BEFORE measuring. The FIRE button can sit below the fold in a
    // headless viewport, so scroll it into view too — CDP touch coordinates
    // outside the viewport never reach the element.
    await evalJs(`window.__neonInvaders.start();
      document.querySelector('.touch-controls').style.display = 'grid';
      document.querySelector('.touch-btn[data-act="fire"]').scrollIntoView({ block: 'center' });
      window.__neonInvaders.isFiring();`);
    const fireBtnPos = await evalJs(`(() => {
      const r = document.querySelector('.touch-btn[data-act="fire"]').getBoundingClientRect();
      return {
        x: r.left + r.width / 2, y: r.top + r.height / 2,
        visible: r.width > 0,
        inView: r.top >= 0 && r.bottom <= window.innerHeight,
      };
    })()`);
    if (!fireBtnPos.visible || !fireBtnPos.inView) {
      checks.push(['NI3: FIRE button visible in viewport for CDP touch test', false]);
    } else {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fireBtnPos.x, y: fireBtnPos.y }] });
      const heldBeforeCancel = await evalJs('window.__neonInvaders.isFiring()');
      await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      const heldAfterCdpCancel = await evalJs('window.__neonInvaders.isFiring()');
      await evalJs(`document.querySelector('.touch-controls').style.display = ''; true;`);
      checks.push(['NI3: CDP touchStart reaches FIRE button', heldBeforeCancel === true]);
      checks.push(['NI3 regression: CDP touchCancel clears fireHeld', heldAfterCdpCancel === false]);
    }

    // --- BUG-INV-1: pause toggle must ignore OS key auto-repeat ---
    // Holding P fires keydown repeatedly with repeat:true; without an
    // e.repeat guard, each repeat flips playing<->paused (~30/s flicker).
    // Synthetic KeyboardEvent dispatch exercises the real keydown handler.
    const pauseRepeat = await evalJs(`(() => {
      const N = window.__neonInvaders;
      N.start();
      const key = (code, repeat) => document.dispatchEvent(
        new KeyboardEvent('keydown', { code, repeat, bubbles: true, cancelable: true }));
      key('KeyP', false);                 // pause
      const afterFirst = N.state().state;
      const overlayAfterFirst = N.getOverlay().hidden;
      key('KeyP', true);                  // auto-repeat while paused: must be ignored
      key('KeyP', true);
      const afterRepeats = N.state().state;
      key('KeyP', false);                 // real keypress resumes
      const afterResume = N.state().state;
      const overlayAfterResume = N.getOverlay().hidden;
      // Escape must behave the same (also guarded)
      key('Escape', true);                // repeat while playing: ignored
      const escapeRepeat = N.state().state;
      return { afterFirst, overlayAfterFirst, afterRepeats, afterResume, overlayAfterResume, escapeRepeat };
    })()`);
    checks.push(['BUG-INV-1: KeyP pauses from playing', pauseRepeat.afterFirst === 'paused']);
    checks.push(['BUG-INV-1: pause shows overlay', pauseRepeat.overlayAfterFirst === false]);
    checks.push(['BUG-INV-1 regression: key repeat does NOT unpause', pauseRepeat.afterRepeats === 'paused']);
    checks.push(['BUG-INV-1: fresh KeyP press resumes', pauseRepeat.afterResume === 'playing']);
    checks.push(['BUG-INV-1: resume hides overlay', pauseRepeat.overlayAfterResume === true]);
    checks.push(['BUG-INV-1: Escape key repeat ignored too', pauseRepeat.escapeRepeat === 'playing']);

    // --- BUG-INV-2: window blur must un-latch keys + auto-pause ---
    // Holding arrows/Space while switching windows skips keyup, latching
    // keys.left/right/fireHeld on (player slides into a wall, auto-fires
    // forever). A blur listener must clear all keys and pause when playing.
    const blurTest = await evalJs(`(() => {
      const N = window.__neonInvaders;
      N.start();
      const key = (code) => document.dispatchEvent(
        new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
      key('ArrowLeft'); key('Space');          // latch move + fire (no keyup)
      const latched = N.keys();
      window.dispatchEvent(new Event('blur')); // switch windows
      const afterBlur = { keys: N.keys(), state: N.state().state };
      const overlay = N.getOverlay();
      // Resume via overlay button; score/wave/lives must be preserved.
      N.setScore(777);
      document.getElementById('overlay-button').click();
      const afterResume = { keys: N.keys(), state: N.state().state, score: N.state().score };
      // Blur in non-playing states must NOT change state.
      const menuBefore = N.state().state;
      // go to menu/gameover: gameOver sets 'gameover'
      N.gameOver();
      window.dispatchEvent(new Event('blur'));
      const afterGameOverBlur = N.state().state;
      // blur while paused must not unpause or double-toggle
      N.start();
      key('KeyP');                              // pause
      window.dispatchEvent(new Event('blur'));  // blur while paused
      const afterPausedBlur = N.state().state;
      return { latched, afterBlur, overlayTitle: overlay.title,
               overlayHidden: overlay.hidden, afterResume,
               menuBefore, afterGameOverBlur, afterPausedBlur };
    })()`);
    checks.push(['BUG-INV-2 setup: keys latch without keyup', blurTest.latched.left === true && blurTest.latched.fireHeld === true]);
    checks.push(['BUG-INV-2 regression: blur clears latched keys', blurTest.afterBlur.keys.left === false && blurTest.afterBlur.keys.right === false && blurTest.afterBlur.keys.fireHeld === false]);
    checks.push(['BUG-INV-2 regression: blur auto-pauses while playing', blurTest.afterBlur.state === 'paused']);
    checks.push(['BUG-INV-2: pause overlay shows Resume button', blurTest.overlayTitle === 'Paused' && blurTest.overlayHidden === false]);
    checks.push(['BUG-INV-2: resume restores playing with score intact', blurTest.afterResume.state === 'playing' && blurTest.afterResume.score === 777]);
    checks.push(['BUG-INV-2: blur in gameover does not change state', blurTest.afterGameOverBlur === 'gameover']);
    checks.push(['BUG-INV-2: blur while paused stays paused', blurTest.afterPausedBlur === 'paused']);

    // --- NI1: "New high score!" banner on tie / beat / under ---
    const reloadAndRun = async (storedBest, finalScore) => {
      await evalJs(`localStorage.setItem('neon-invaders-high-score', '${storedBest}'); true;`);
      await send('Page.reload', { ignoreCache: false });
      await sleep(600);
      await evalJs('!!window.__neonInvaders'); // wait for boot
      return evalJs(`(() => {
        const N = window.__neonInvaders;
        N.start();
        N.setScore(${finalScore});
        N.gameOver();
        const ov = N.getOverlay();
        return {
          banner: /new high score/i.test(ov.text),
          title: ov.title,
          high: N.state().highScore,
          stored: N.storedHighScore(),
        };
      })()`);
    };

    const tie = await reloadAndRun(100, 100);
    checks.push(['NI1 regression: tie (100 vs 100) shows NO banner', tie.banner === false]);
    checks.push(['NI1 regression: tie keeps stored best', tie.stored === 100 && tie.high === 100]);

    const beat = await reloadAndRun(50, 100);
    checks.push(['NI1 regression: beat (50 -> 100) shows banner', beat.banner === true]);
    checks.push(['NI1 regression: beat saves new best', beat.stored === 100 && beat.high === 100]);

    const under = await reloadAndRun(999, 100);
    checks.push(['NI1 regression: under (999 vs 100) shows no banner', under.banner === false]);
    checks.push(['NI1 regression: under keeps stored best', under.stored === 999 && under.high === 999]);

    const zero = await reloadAndRun(0, 0);
    checks.push(['NI1 regression: zero score never shows banner', zero.banner === false]);

    // --- Easter egg: MOTHERSHIP mystery ship ---
    // Typing MOTHERSHIP while playing summons a golden UFO across the top;
    // shooting it banks 100 pts through the combo multiplier (100 * 1.5 = 150
    // pending on a fresh combo of 1). Outside of 'playing' the word does
    // nothing, and the letter buffer expires after a typing pause.
    const egg = await evalJs(`(async () => {
      const N = window.__neonInvaders;
      const type = (word) => word.split('').forEach(ch => document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'Key' + ch, bubbles: true, cancelable: true })));
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      // 1) Not while playing (gameover): the word must do nothing.
      N.gameOver();
      type('MOTHERSHIP');
      const eggInMenu = N.ufo();
      // 2) While playing: the word summons the UFO.
      N.start();
      type('MOTHERSHIP');
      const spawned = N.ufo();
      // 3) Buffer expiry: pause between MOTHER and SHIP must reset the buffer.
      N.start();
      type('MOTHER');
      await sleep(1700);           // > EGG_GAP_MS (1500)
      N.start();                   // ensure still 'playing' (idle player may have died)
      type('SHIP');
      const afterExpiry = N.ufo();
      // 4) Full word again spawns; then shoot it down. Restart first: during
      // the sleep above the live rAF loop kept running and the idle player
      // may have been shot, flipping state to 'gameover' (which blocks spawns).
      N.start();
      type('MOTHERSHIP');
      const before = N.ufo();
      if (!before) return { eggInMenu, spawned, afterExpiry, killed: null, before: null };
      const stateAfterType = N.state().state; // completing the word must NOT pause (trailing P)
      const pendingBefore = N.state().pendingComboScore;
      // Bullet from just below the saucer band; one small step moves it up
      // 520*0.005 = 2.6px into the band while the UFO drifts < 0.4px.
      N.fireBulletAt(before.x + before.w / 2, before.y + before.h + 3);
      N.step(0.005);
      const s = N.state();
      return {
        eggInMenu, spawned, afterExpiry, stateAfterType,
        killed: { ufo: N.ufo(), pending: s.pendingComboScore, pendingBefore },
        before,
      };
    })()`);
    checks.push(['Easter egg: MOTHERSHIP does nothing outside playing', egg.eggInMenu === null]);
    checks.push(['Easter egg: MOTHERSHIP while playing spawns the UFO', egg.spawned !== null]);
    checks.push(['Easter egg: letter buffer expires after a typing pause', egg.afterExpiry === null]);
    checks.push(['Easter egg: typing MOTHERSHIP does not pause the game (trailing P)', egg.stateAfterType === 'playing']);
    checks.push(['Easter egg: UFO shootable (removed after hit)', egg.killed !== null && egg.killed.ufo === null]);
    checks.push(['Easter egg: UFO kill banks 150 pending (100 x 1.5 combo)',
      egg.killed !== null && egg.killed.pending === egg.killed.pendingBefore + 150]);

    console.log('--- smoke-neon-invaders results ---');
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