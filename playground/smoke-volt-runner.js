// Headless smoke test for Volt Runner (games/volt-runner).
// Usage: node smoke-volt-runner.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8808;
const CDP = 9238;
const GAME_URL = `http://127.0.0.1:${PORT}/games/volt-runner/index.html`;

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
  require('fs').rmSync('/tmp/volt-runner-smoke-profile', { recursive: true, force: true });
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/volt-runner-smoke-profile',
    '--window-size=900,900', 'about:blank',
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
      if (r.result?.exceptionDetails) {
        const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'eval error';
        errors.push(desc);
        console.log('EVAL ERROR:', desc);
      }
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // Fresh profile every run so best-score assertions are clean.
    await evalJs(`localStorage.clear()`);

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__voltRunner`));
    check('overlay visible at boot', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is Volt Runner', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Volt Runner'`));
    check('HUD shows score 0', await evalJs(
      `document.getElementById('score-value').textContent === '0'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));
    check('terrain generated at boot', await evalJs(
      `window.__voltRunner.platformCount() >= 2`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('overlay hides on start', await evalJs(
      `document.getElementById('overlay').classList.contains('hidden')`));
    check('phase is playing after start', await evalJs(
      `window.__voltRunner.state.phase === 'playing'`));

    // 3. Auto-run: player accelerates right and distance grows
    const s1 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      h.setPlayer(h.player.x, h.player.y, 0, 0);
      const before = h.distance();
      for (let i = 0; i < 125; i++) h.stepOnce(0.016);  // ~2s
      return { before, after: h.distance(), vx: h.player.vx, phase: h.state.phase };
    })()`);
    check('auto-run moves the player right (~2s -> 30m+)',
      s1.after >= s1.before + 30 && s1.phase === 'playing', JSON.stringify(s1));

    // 4. Jump: vy goes negative and the player leaves the ground
    const s2 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      for (let i = 0; i < 10; i++) h.stepOnce(0.016);  // settle on ground
      const grounded = h.player.onGround;
      h.pressJump();
      for (let i = 0; i < 6; i++) h.stepOnce(0.016);
      return { grounded, vy: h.player.vy, onGround: h.player.onGround, y: h.player.y };
    })()`);
    check('jump launches upward and leaves ground',
      s2.grounded && s2.vy < 0 && !s2.onGround, JSON.stringify(s2));

    // 5. Spark pickup: 5 sparks arm the dash
    const s3 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      let armed = false;
      for (let i = 0; i < 6 && !armed; i++) {
        h.addSpark(h.player.x + 10, h.player.y + 10);  // on top of the player
        h.stepOnce(0.016);
        armed = h.state.dashArmed;
      }
      return { armed, sparks: h.state.sparks, score: h.score() };
    })()`);
    check('5 sparks arm the dash', s3.armed && s3.sparks >= 5 && s3.score >= 75, JSON.stringify(s3));

    // 6. Dash: vx spikes to DASH_SPEED then decays, dash disarms
    const s4 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      h.armDash();
      h.tryDash();
      h.stepOnce(0.016);
      const dashVx = h.player.vx;
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);  // ~0.5s, dash expires
      return { dashVx, vx: h.player.vx, armed: h.state.dashArmed };
    })()`);
    check('dash gives a speed burst and consumes the charge',
      s4.dashVx >= 550 && !s4.armed && s4.vx < s4.dashVx, JSON.stringify(s4));

    // 7. Spike kills when not invulnerable
    const s5 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      h.setInvuln(0);
      h.addSpike(h.player.x + 8, h.player.y + 13);
      h.stepOnce(0.016);
      return { phase: h.state.phase, reason: h.state.deathReason };
    })()`);
    check('spike hit ends the run', s5.phase === 'over' && s5.reason === 'hit', JSON.stringify(s5));
    check('overlay reappears on game over', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));

    // 8. Falling into the void ends the run with reason 'fall'
    const s6 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      h.setInvuln(999);
      h.setPlayer(h.player.x, 700, h.player.vx, 200);  // below the death line
      h.stepOnce(0.016);
      return { phase: h.state.phase, reason: h.state.deathReason };
    })()`);
    check('falling off the world ends the run',
      s6.phase === 'over' && s6.reason === 'fall', JSON.stringify(s6));

    // 9. Best score persists
    const s7 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      for (let i = 0; i < 300; i++) h.stepOnce(0.016);  // ~5s of running
      const mid = h.score();
      h.setInvuln(0);
      h.setPlayer(h.player.x, 700, h.player.vx, 200);
      h.stepOnce(0.016);
      return { mid, phase: h.state.phase, stored: localStorage.getItem(h.SAVE_KEY) };
    })()`);
    check('best score saved to localStorage on game over',
      s7.phase === 'over' && Number(s7.stored) === s7.mid && s7.mid > 0, JSON.stringify(s7));

    // 10. Play again resets cleanly (rAF also steps concurrently — allow small drift,
    //     same gotcha as orbit-dodge/jelly-jump smokes)
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    const s8 = await evalJs(`(() => {
      const h = window.__voltRunner;
      const s = h.state;
      return { phase: s.phase, score: h.score(), dashes: s.dashArmed, sparks: s.sparks,
               invuln: h.player.invuln > 0, vx: h.player.vx,
               plat: h.platformCount() };
    })()`);
    check('play again starts a fresh run',
      s8.phase === 'playing' && s8.score <= 5 && !s8.dashes && s8.sparks === 0 &&
      s8.invuln && s8.vx > 0 && s8.vx < 260 && s8.plat >= 2, JSON.stringify(s8));

    // 11. VR1 regression: double-tap jump in mid-air spends the armed dash
    const s9 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      h.armDash();
      // first tap: launch off the ground
      h.pressJump();
      for (let i = 0; i < 10; i++) h.stepOnce(0.016);  // ~160ms airborne
      const airborne = !h.player.onGround && h.state.dashArmed;
      // second tap inside the double-tap window
      h.pressJump();
      const dashed = h.player.dashT > 0 && !h.state.dashArmed;
      for (let i = 0; i < 5; i++) h.stepOnce(0.016);
      return { airborne, dashed, dashT: h.player.dashT };
    })()`);
    check('double-tap jump mid-air spends the dash (VR1)',
      s9.airborne && s9.dashed, JSON.stringify(s9));

    // 12. VR1 regression: a single mid-air tap does NOT spend the dash
    const s10 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      h.armDash();
      h.pressJump();                       // launch (grounded tap #1)
      for (let i = 0; i < 10; i++) h.stepOnce(0.016);
      h.pressJump();                       // tap #2 -> dash fires (window open)
      for (let i = 0; i < 3; i++) h.stepOnce(0.016);
      // wait past the double-tap window (buffered dash-jump on landing is fine),
      // then re-arm immediately before the final single tap — no steps after
      // re-arming, so nothing can consume the dash between arm and press.
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);  // ~0.5s > 0.3s window
      h.armDash();
      const armedBefore = h.state.dashArmed;
      h.pressJump();
      return { armedBefore, stillArmed: h.state.dashArmed, dashT: h.player.dashT,
               onGround: h.player.onGround, coyote: h.player.coyote };
    })()`);
    check('single mid-air tap after the window keeps the dash (VR1)',
      s10.armedBefore && s10.stillArmed && s10.dashT <= 0, JSON.stringify(s10));

    // 13. VR4 regression: crumble body stays at its true collision x while wobbling.
    // (Fix: draw() now wobbles only the top accent stripe, never the body rect —
    //  collision uses p.x, so the body must render at p.x too.)
    const s11 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.clearHazards(); h.clearSparks();
      h.clearPlatforms(p => p.type === 'ground' && p.w === 420);  // keep start runway only
      h.setTime(0);
      // Park the runner just short of the crumble and push it right at a healthy
      // speed so it lands on the crumble within a handful of steps — well inside
      // the crumble's 0.35s (~22-step) collapse window, unlike a 0->215px/s run-up
      // from x=200 which needs ~60+ steps and never reaches it in time.
      const PH = h.player.h;
      h.setPlayer(395, 430 - PH, 260, 0);  // x just left of crumble@420, moving right
      // crumble flush with the runway top (same y=430): the runner walks straight onto it
      h.addPlatform(420, 430, 64, 'crumble');
      // sample every step while the crumble is crumbling (p.t>0, not gone)
      let best = null;
      for (let i = 0; i < 40; i++) {
        h.stepOnce(0.016);
        const p = h.platforms().find(q => q.type === 'crumble');
        if (p && p.t > 0 && !p.gone) {
          const wob = Math.sin(p.t * 40) * 2;
          if (!best || Math.abs(wob) > Math.abs(best.wob)) {
            best = { wob, x: p.x, y: p.y, w: p.w, t: p.t };
          }
        }
      }
      return { best, px: h.player.x, py: h.player.y, phase: h.state.phase };
    })()`);
    const crumble = s11.best;
    check('crumble wobbles (render effect active) (VR4)',
      !!crumble && Math.abs(crumble.wob) > 1, JSON.stringify(s11));
    check('crumble body x/y/w stay at collision geometry while wobbling (VR4)',
      !!crumble && crumble.x === 420 && crumble.y === 430 && crumble.w === 64,
      JSON.stringify(crumble));

    // 14. VR2 regression: wall-jump spends the one air jump (fix: the wall-jump
    // branch in stepPhysics now zeroes P.airJumps like the dash-jump branch),
    // so no dash-jump is available afterwards without landing.
    // Wall = a ground-type platform (h=40). Wall contact needs !onGround and
    // vy > -50, so the player is dropped from above onto the face — no floor
    // under the lane, because landing would refill airJumps and mask the bug.
    // The wall sits ahead of the camera prune line (camX - 200) and past genX,
    // so per-step generate() can neither remove it nor spawn terrain near it.
    const s12 = await evalJs(`(() => {
      const h = window.__voltRunner;
      h.reset(7); h.start();
      h.setTime(0);
      h.setInvuln(999);
      h.clearHazards(); h.clearSparks();
      h.clearPlatforms(() => false);
      h.addPlatform(3080, 300, 40, 'ground');   // wall face at x=3080, y 300..340
      h.armDash();                              // dashArmed=true; airJumps=1 from reset
      h.setPlayer(3000, 200, 215, 0);           // airborne, falling toward the face
      let contact = false;
      const trace = [];
      for (let i = 0; i < 120 && !contact; i++) {
        h.stepOnce(0.016);
        if (i % 10 === 0) {
          const P = h.player;
          trace.push([P.x.toFixed(0), P.y.toFixed(0), P.vy.toFixed(0), P.wallDir, P.onGround ? 1 : 0, P.airJumps]);
        }
        if (h.player.wallDir === 1) {
          contact = true;
          h.pressJump();                        // buffer the jump while on the wall
          h.stepOnce(0.016);                    // wall-jump fires (coyote long expired)
        }
      }
      const P = h.player;
      const wallJumped = P.vy <= -450 && P.wallDir === 0;
      const airAfterWall = P.airJumps;

      // Positive control: with the air jump still available, the dash-jump
      // branch must still consume it (guards against "fixing" by deletion).
      h.reset(7); h.start();
      h.setTime(0);
      h.setInvuln(999);
      h.clearHazards(); h.clearSparks();
      h.clearPlatforms(() => false);
      h.armDash();
      h.setPlayer(3000, 200, 215, 0);
      for (let i = 0; i < 10; i++) h.stepOnce(0.016);   // let coyote (0.09s) expire
      h.player.buffer = 0.12;                            // jump buffer, no double-tap side effects
      h.stepOnce(0.016);                                 // dash-jump branch: dashArmed && airJumps > 0
      const airAfterDashJump = h.player.airJumps;
      return { contact, wallJumped, airAfterWall, airAfterDashJump,
               dashArmedLeft: h.state.dashArmed, trace: trace.slice(-4) };
    })()`);
    check('wall contact + wall-jump fired (VR2 setup)',
      s12.contact && s12.wallJumped, JSON.stringify(s12));
    check('wall-jump spends the air jump (VR2)',
      s12.wallJumped && s12.airAfterWall === 0, JSON.stringify(s12));
    check('dash-jump still spends the air jump when armed (VR2 control)',
      s12.airAfterDashJump === 0, JSON.stringify(s12));

    // ---- BUG-VOLT-1: key-repeat guards + blur auto-pause/un-latch ----
    {
      const h = 'window.__voltRunner';
      const key = (type, k, code, repeat) => send('Input.dispatchKeyEvent', {
        type, key: k, code,
        windowsVirtualKeyCode: code === 'KeyP' ? 80 : code === 'Escape' ? 27 : code === 'KeyM' ? 77 : 32,
        autoRepeat: !!repeat,
      });
      const startPlay = async () => {
        await evalJs(`${h}.reset(42); ${h}.start(); ${h}.state.phase === 'playing'`);
      };

      await startPlay();
      // fresh KeyP pauses
      await key('keyDown', 'p', 'KeyP', false); await key('keyUp', 'p', 'KeyP', false);
      const pausedFresh = await evalJs(`${h}.state.phase`);
      check('fresh KeyP pauses', pausedFresh === 'paused', pausedFresh);
      // repeat KeyP does NOT resume (no pause flicker)
      for (let i = 0; i < 5; i++) await key('keyDown', 'p', 'KeyP', true);
      const stillPaused = await evalJs(`${h}.state.phase`);
      check('repeat KeyP does not unpause', stillPaused === 'paused', stillPaused);
      // repeat Escape ignored
      for (let i = 0; i < 3; i++) await key('keyDown', 'Escape', 'Escape', true);
      const stillPaused2 = await evalJs(`${h}.state.phase`);
      check('repeat Escape ignored', stillPaused2 === 'paused', stillPaused2);
      // fresh Escape resumes
      await key('keyDown', 'Escape', 'Escape', false); await key('keyUp', 'Escape', 'Escape', false);
      const resumed = await evalJs(`${h}.state.phase`);
      check('fresh Escape resumes', resumed === 'playing', resumed);
      // blur while playing auto-pauses and clears held inputs
      await evalJs(`${h}.setInput({ left: true, right: true });`);
      await send('Runtime.evaluate', { expression: `window.dispatchEvent(new Event('blur'))` });
      const blurRes = await evalJs(`JSON.stringify({ phase: ${h}.state.phase, input: ${h}.input() })`);
      const blurObj = JSON.parse(blurRes);
      check('blur auto-pauses while playing', blurObj.phase === 'paused', blurRes);
      check('blur clears held inputs', !blurObj.input.left && !blurObj.input.right && !blurObj.input.jumpHeld, blurRes);
      // blur while paused is a no-op (stays paused)
      await send('Runtime.evaluate', { expression: `window.dispatchEvent(new Event('blur'))` });
      check('blur while paused stays paused', (await evalJs(`${h}.state.phase`)) === 'paused');
      // resume via pause button restores playing with score/distance intact
      const distBefore = await evalJs(`${h}.distance()`);
      await evalJs(`document.getElementById('overlay-button').click()`);
      const resumeRes = await evalJs(`JSON.stringify({ phase: ${h}.state.phase, dist: ${h}.distance(), overlay: document.getElementById('overlay').classList.contains('hidden') })`);
      const resumeObj = JSON.parse(resumeRes);
      check('overlay button resumes to playing', resumeObj.phase === 'playing', resumeRes);
      check('resume preserves distance', resumeObj.dist === distBefore, resumeRes);
      check('resume hides overlay', resumeObj.overlay === true, resumeRes);
      // held ArrowLeft repeat still moves (movement is level-triggered, not repeat-gated)
      await evalJs(`${h}.clearHazards(); ${h}.clearSparks(); ${h}.setPlayer(90, 200, 0, 0);`);
      await key('keyDown', 'ArrowRight', 'ArrowRight', false);
      for (let i = 0; i < 3; i++) await key('keyDown', 'ArrowRight', 'ArrowRight', true);
      await sleep(120);
      await key('keyUp', 'ArrowRight', 'ArrowRight', false);
      const moved = await evalJs(`window.__voltRunner.player.vx`);
      check('held direction key still moves player', moved > 0, String(moved));
      check('no runtime errors after BUG-VOLT-1 section', errors.length === 0, errors.join(' | '));

    // ---- NEON OVERDRIVE easter egg ----
    {
      const h = 'window.__voltRunner';

      // Activation: typing the word arms the overdrive timer
      const a1 = await evalJs(`(() => {
        const h = window.__voltRunner;
        h.reset(42); h.start();
        h.typeNeon();
        return { active: h.overdriveActive(), t: h.state.overdriveT,
                 dur: h.OVERDRIVE_DURATION, seq: h.neonSeq() };
      })()`);
      check('typing NEON activates NEON OVERDRIVE',
        a1.active && a1.t === a1.dur && a1.seq === 0, JSON.stringify(a1));

      // Timer ticks down over time
      const a2 = await evalJs(`(() => {
        const h = window.__voltRunner;
        for (let i = 0; i < 125; i++) h.stepOnce(0.016);  // ~2s
        return { t: h.state.overdriveT, active: h.overdriveActive() };
      })()`);
      check('NEON OVERDRIVE timer counts down',
        a2.t > 0 && a2.t < a1.dur - 1.5, JSON.stringify(a2));

      // Magnet: a distant-but-within-aura spark gets pulled in and collected.
      // generate() can spawn extra sparks during stepping, so track the test
      // spark by object identity, not by count.
      const a3 = await evalJs(`(() => {
        const h = window.__voltRunner;
        h.reset(42); h.start();
        h.setInvuln(999); h.clearHazards(); h.clearSparks();
        h.activateOverdrive();
        const px = h.player.x + h.player.w / 2, py = h.player.y + h.player.h / 2;
        // spark ~141px up-right: inside magnet aura (150), far outside pickup (26)
        h.addSpark(px + 100, py - 100);
        const sp = h.sparks()[h.sparks().length - 1];
        for (let i = 0; i < 90 && h.sparks().includes(sp); i++) h.stepOnce(0.016);
        return { collected: !h.sparks().includes(sp) };
      })()`);
      check('NEON OVERDRIVE magnet pulls in sparks', a3.collected, JSON.stringify(a3));

      // Control: without overdrive the same distant spark is NOT pulled in
      // (stays >26px away the whole time even as the runner passes below it)
      const a4 = await evalJs(`(() => {
        const h = window.__voltRunner;
        h.reset(42); h.start();
        h.setInvuln(999); h.clearHazards(); h.clearSparks();
        const px = h.player.x + h.player.w / 2, py = h.player.y + h.player.h / 2;
        h.addSpark(px + 100, py - 100);
        const sp = h.sparks()[h.sparks().length - 1];
        for (let i = 0; i < 90 && h.sparks().includes(sp); i++) h.stepOnce(0.016);
        return { stillThere: h.sparks().includes(sp) };
      })()`);
      check('no magnet pull without overdrive (control)',
        a4.stillThere, JSON.stringify(a4));

      // 2x score during overdrive vs normal pickup (state.score isolates the
      // pickup bonus from distance-based score)
      const a5 = await evalJs(`(() => {
        const h = window.__voltRunner;
        const collectOnce = (od) => {
          h.reset(42); h.start();
          h.setInvuln(999); h.clearHazards(); h.clearSparks();
          if (od) h.activateOverdrive();
          const before = h.state.score;
          h.addSpark(h.player.x + h.player.w / 2, h.player.y + h.player.h / 2);
          h.stepOnce(0.016);
          return h.state.score - before;
        };
        return { od: collectOnce(true), normal: collectOnce(false) };
      })()`);
      check('NEON OVERDRIVE doubles spark score',
        a5.od === a5.normal * 2 && a5.od > 0, JSON.stringify(a5));

      // Overdrive clears on reset
      const a6 = await evalJs(`(() => {
        const h = window.__voltRunner;
        h.activateOverdrive();
        h.reset(42);
        return { t: h.state.overdriveT, active: h.overdriveActive() };
      })()`);
      check('reset clears NEON OVERDRIVE', !a6.active && a6.t === 0, JSON.stringify(a6));

      check('no runtime errors after NEON OVERDRIVE section', errors.length === 0, errors.join(' | '));
    }
    }

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'VOLT RUNNER SMOKE OK' : `VOLT RUNNER SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });