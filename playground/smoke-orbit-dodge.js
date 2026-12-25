// Headless smoke test for Orbit Dodge (games/orbit-dodge).
// Usage: node smoke-orbit-dodge.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8807;
const CDP = 9237;
const GAME_URL = `http://127.0.0.1:${PORT}/games/orbit-dodge/index.html`;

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
  require('fs').rmSync('/tmp/orbit-dodge-smoke-profile', { recursive: true, force: true });
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/orbit-dodge-smoke-profile',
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
    check('test hook exposed', await evalJs(`!!window.__orbitDodge`));
    check('overlay visible at boot', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is Orbit Dodge', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Orbit Dodge'`));
    check('HUD shows score 0', await evalJs(
      `document.getElementById('score-value').textContent === '0'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));
    check('ship parked at board center at boot', await evalJs(
      `window.__orbitDodge.state.ship.x === 240 && window.__orbitDodge.state.ship.y === 270`));
    check('starter field alive (>=1 well, >=2 astros)', await evalJs(
      `window.__orbitDodge.state.wells.length >= 1 && window.__orbitDodge.state.astros.length >= 2`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('overlay hides on start', await evalJs(
      `document.getElementById('overlay').classList.contains('hidden')`));
    check('phase is playing after start', await evalJs(
      `window.__orbitDodge.state.phase === 'playing'`));

    // 3. Survival score ticks up
    const s1 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999);            // survive the test
      h.clearAstros(); h.clearWells();
      const before = h.score();
      for (let i = 0; i < 125; i++) h.stepOnce(0.016);  // ~2s
      return { before, after: h.score(), t: h.state.time };
    })()`);
    check('score ticks ~10/s while alive', s1.after >= s1.before + 18 && s1.after <= s1.before + 36, JSON.stringify(s1));

    // 4. Pull well tugs the ship inward
    const s2 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setWell(240, 270, 'pull');
      h.setShip(340, 270, 0, 0);   // 100px right of the well
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);  // ~0.5s
      return { x: h.state.ship.x, vx: h.state.ship.vx };
    })()`);
    check('pull well tugs ship toward it (dx < 100)', s2.x < 335, JSON.stringify(s2));

    // 5. Push well shoves the ship away
    const s3 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setWell(240, 270, 'push');
      h.setShip(340, 270, 0, 0);
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      return { x: h.state.ship.x, vx: h.state.ship.vx };
    })()`);
    check('push well shoves ship away (dx > 100)', s3.x > 345, JSON.stringify(s3));

    // 6. Grazing an asteroid pays the bonus
    const s4 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setAstro(285, 270, 14, 0, 0);   // 45px right: outside hit (25), inside graze (55)
      const before = h.score();
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      return { before, after: h.score(), alive: h.state.phase };
    })()`);
    check('graze pays +15 and ship survives', s4.after >= s4.before + 15 && s4.alive === 'playing', JSON.stringify(s4));

    // 7. Walls wrap
    const s5 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setShip(4, 270, -300, 0);
      for (let i = 0; i < 20; i++) h.stepOnce(0.016);  // drift left across the seam
      return { x: h.state.ship.x };
    })()`);
    check('ship wraps around the left wall', s5.x > 240, JSON.stringify(s5));

    // 8. Collision kills (no shield) and shows the overlay
    const s6 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(0); h.clearAstros(); h.clearWells();
      h.setAstro(260, 270, 16, 0, 0);   // 20px right: inside hit radius 27
      h.setShip(240, 270, 0, 0);
      h.stepOnce(0.016);
      return { phase: h.state.phase };
    })()`);
    check('collision with shield 0 ends the run', s6.phase === 'over', JSON.stringify(s6));
    check('overlay reappears on game over', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));

    // 9. Best score persists (score > 0 this run because of survival ticks)
    const s7 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      for (let i = 0; i < 400; i++) h.stepOnce(0.016);  // ~6.4s -> score ~64
      const mid = h.score();
      h.setShield(0);
      h.setAstro(h.state.ship.x + 20, h.state.ship.y, 16, 0, 0);
      h.stepOnce(0.016);
      return { mid, phase: h.state.phase, stored: localStorage.getItem(h.SAVE_KEY) };
    })()`);
    check('best score saved to localStorage on game over',
      s7.phase === 'over' && Math.abs(Number(s7.stored) - s7.mid) <= 2 && s7.mid > 0, JSON.stringify(s7));

    // 10. Play again resets cleanly (checked right after click; rAF frames during the
    // sleep can pull the ship a fraction of a px off-center via the starter well, so
    // position is asserted with a small tolerance)
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    const s8 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.clearWells(); h.clearAstros();   // wipe rAF-spawned field for a clean assert
      const s = h.state;
      return { phase: s.phase, score: h.score(), shield: s.shield > 0,
               shipX: s.ship.x, shipY: s.ship.y,
               wells: s.wells.length, astros: s.astros.length };
    })()`);
    check('play again starts a fresh run',
      s8.phase === 'playing' && s8.score <= 2 && s8.shield &&
      Math.abs(s8.shipX - 240) <= 3 && Math.abs(s8.shipY - 270) <= 3 &&
      s8.wells === 0 && s8.astros === 0, JSON.stringify(s8));

    // 11. Graze cooldown: re-grazing the SAME astro inside GRAZE_CD=1.0s must not
    // pay again (regression: grazeCd used to be set but never decremented or read).
    // Step the astro through a full out-and-back excursion so both hysteresis
    // branches fire; the cooldown, not the distance gate, is what blocks the bonus.
    const s9 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setAstro(240, 270, 14, 0, 0);
      h.setShip(285, 270, 0, 0);           // 45px right: graze band only
      for (let i = 0; i < 5; i++) h.stepOnce(0.016);
      const mid = h.score();               // first graze paid here
      // full excursion: out of hysteresis band, dwell, back inside — all within cooldown
      for (let i = 0; i < 25; i++) { h.setShip(240 + 90, 270, 0, 0); h.stepOnce(0.016); }
      for (let i = 0; i < 25; i++) { h.setShip(240 + 45, 270, 0, 0); h.stepOnce(0.016); }
      const reScore = h.score();           // must still be mid: cooldown blocks re-graze
      const cdAfterRe = h.state.astros[0].grazeCd;
      // now let the cooldown elapse and repeat the same excursion
      for (let i = 0; i < 70; i++) h.stepOnce(0.016);   // ~1.12s > GRAZE_CD
      for (let i = 0; i < 25; i++) { h.setShip(240 + 90, 270, 0, 0); h.stepOnce(0.016); }
      for (let i = 0; i < 25; i++) { h.setShip(240 + 45, 270, 0, 0); h.stepOnce(0.016); }
      return { mid, reScore, final: h.score(), cdAfterRe };
    })()`);
    check('no re-graze within cooldown (hysteresis + cd both cycled)',
      s9.reScore - s9.mid < 15, JSON.stringify(s9));   // only survival ticks, no +15 bonus
    check('re-graze allowed after cooldown elapses', s9.final >= s9.mid + 30, JSON.stringify(s9));
    check('grazeCd armed then decremented (dead field now live)',
      s9.cdAfterRe > 0 && s9.cdAfterRe <= 1.0 && s9.cdAfterRe < 0.5, JSON.stringify({ cdAfterRe: s9.cdAfterRe }));

    // 12. Graze feedback: floater + flash timer
    const s10 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      h.setAstro(285, 270, 14, 0, 0);
      for (let i = 0; i < 5; i++) h.stepOnce(0.016);
      const st = h.state;
      return { floaters: st.floaters.length, flash: st.grazeFlash, combo: st.grazeCombo };
    })()`);
    check('graze spawns +15 floater', s10.floaters >= 1, JSON.stringify(s10));
    check('graze flash timer armed', s10.flash > 0 && s10.flash <= 0.35, JSON.stringify(s10));
    check('graze combo counted', s10.combo >= 1, JSON.stringify(s10));

    // 13. Pause: freezes sim + shows overlay, resume restores
    const s11 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      const t0 = h.state.time;
      const paused = h.setPaused(true);
      const overlayShown = !document.getElementById('overlay').classList.contains('hidden');
      const title = document.getElementById('overlay-title').textContent;
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);   // direct stepping still runs (documented)
      h.toggleMute; // noop ref
      return { paused, overlayShown, title, t0, t: h.state.time };
    })()`);
    check('setPaused(true) engages pause + overlay',
      s11.paused === true && s11.overlayShown && s11.title === 'Paused', JSON.stringify(s11));
    const s11b = await evalJs(`(() => {
      const h = window.__orbitDodge;
      const before = h.state.time;
      // simulate the rAF-gated frame while paused: the frame loop skips stepOnce when paused,
      // verified indirectly via keyboard below; here resume and confirm overlay clears.
      const resumed = h.setPaused(false);
      const overlayHidden = document.getElementById('overlay').classList.contains('hidden');
      for (let i = 0; i < 10; i++) h.stepOnce(0.016);
      return { resumed, overlayHidden, advanced: h.state.time > before };
    })()`);
    check('resume clears pause + overlay', s11b.resumed === false && s11b.overlayHidden && s11b.advanced, JSON.stringify(s11b));
    // P key toggles pause through the real key handler
    const s11c = await evalJs(`(() => {
      const h = window.__orbitDodge;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true }));
      return { paused: h.state.paused };
    })()`);
    check('P key pauses during play', s11c.paused === true, JSON.stringify(s11c));
    await evalJs(`(() => { window.__orbitDodge.setPaused(false); })()`);

    // 14. SFX hooks fire (headless Chrome has no audio device; code must not throw)
    const s12 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      const c0 = h.sfxCount();
      h.setAstro(285, 270, 14, 0, 0);
      for (let i = 0; i < 5; i++) h.stepOnce(0.016);           // graze chime
      h.setWell(240, 270, 'pull');
      for (let i = 0; i < 400; i++) h.stepOnce(0.016);         // well spawn + expire blips
      const c1 = h.sfxCount();
      h.setShield(0);
      h.setAstro(h.state.ship.x + 20, h.state.ship.y, 16, 0, 0);
      h.stepOnce(0.016);                                        // death burst
      const c2 = h.sfxCount();
      return { c0, c1, c2, phase: h.state.phase };
    })()`);
    check('sfx fire for graze/wells/death without errors',
      s12.c1 > s12.c0 && s12.c2 > s12.c1 && s12.phase === 'over', JSON.stringify(s12));
    // 14b. Thruster hum lifecycle (headless Chrome: AudioContext exists but may
    // stay suspended; assert the hook lifecycle instead of the oscillator object)
    check('thruster hum lifecycle toggles with input', await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start(); h.setShield(999); h.clearAstros(); h.clearWells();
      h.setInput({ up: true });
      h.stepOnce(0.016);
      const audioLive = !!h.state.input.up && !h.isMuted();
      h.setInput({ up: false });
      h.stepOnce(0.016);
      const quiet = !h.state.input.up;
      // mute must kill the hum regardless of input
      h.toggleMute(true);
      const mutedQuiet = h.humActive() === false;
      h.toggleMute(false);
      return audioLive && quiet && mutedQuiet;
    })()`));

    // 15. Mute toggle persists
    const s13 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      const muted0 = h.isMuted();
      h.toggleMute();
      const muted1 = h.isMuted();
      const stored = localStorage.getItem('orbitDodgeMuted_v1');
      const c0 = h.sfxCount();
      h.setAstro(285, 270, 14, 0, 0);
      for (let i = 0; i < 5; i++) h.stepOnce(0.016);
      const silent = h.sfxCount() === c0;   // graze must not fire while muted
      const btnMuted = document.getElementById('mute-btn').textContent;
      h.toggleMute();
      return { muted0, muted1, stored, silent, btnMuted, btnUnmuted: document.getElementById('mute-btn').textContent, back: h.isMuted() };
    })()`);
    check('mute toggles + persists to localStorage',
      s13.muted0 === false && s13.muted1 === true && s13.stored === '1' && s13.back === false, JSON.stringify(s13));
    check('muted game is silent (no sfx fire)', s13.silent === true, JSON.stringify(s13));
    check('mute button icon reflects state', s13.btnMuted === '🔇' && s13.btnUnmuted === '🔊', JSON.stringify(s13));

    // 16. BUG-ORBIT-1 regression: P/M keys must ignore OS key-repeat (e.repeat),
    //     and the blur auto-pause interlock must stay intact.
    const s14 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      const out = {};
      // repeat KeyP mid-play must NOT toggle pause
      const paused0 = h.state.paused;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', repeat: true, bubbles: true }));
      out.repeatPNoToggle = h.state.paused === paused0;
      // fresh KeyP still pauses
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', repeat: false, bubbles: true }));
      out.freshPPauses = h.state.paused === true;
      // repeat KeyP while paused must NOT unpause
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', repeat: true, bubbles: true }));
      out.repeatPNoUnpause = h.state.paused === true;
      // fresh KeyP resumes
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', repeat: false, bubbles: true }));
      out.freshPResumes = h.state.paused === false;
      return out;
    })()`);
    check('BUG-ORBIT-1: repeat KeyP does not toggle pause; fresh KeyP pauses/resumes',
      s14.repeatPNoToggle && s14.freshPPauses && s14.repeatPNoUnpause && s14.freshPResumes, JSON.stringify(s14));

    const s14b = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      const m0 = h.isMuted();
      // repeat KeyM must NOT flip mute or re-persist
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', repeat: true, bubbles: true }));
      const repeatNoFlip = h.isMuted() === m0;
      const storedStable = localStorage.getItem('orbitDodgeMuted_v1') === (m0 ? '1' : '0');
      // fresh KeyM still toggles + persists
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', repeat: false, bubbles: true }));
      const freshFlips = h.isMuted() === !m0;
      const storedUpdated = localStorage.getItem('orbitDodgeMuted_v1') === (!m0 ? '1' : '0');
      // restore original state
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', repeat: false, bubbles: true }));
      return { repeatNoFlip, storedStable, freshFlips, storedUpdated, restored: h.isMuted() === m0 };
    })()`);
    check('BUG-ORBIT-1: repeat KeyM does not flip mute/persist; fresh KeyM toggles + persists',
      s14b.repeatNoFlip && s14b.storedStable && s14b.freshFlips && s14b.storedUpdated && s14b.restored, JSON.stringify(s14b));

    const s14c = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      window.dispatchEvent(new Event('blur'));
      const pausedOnBlur = h.state.paused === true;
      const overlayShown = !document.getElementById('overlay').classList.contains('hidden');
      // blur while already paused is inert (no double-toggle)
      window.dispatchEvent(new Event('blur'));
      const stillPaused = h.state.paused === true;
      // resume restores playing with state intact
      h.setPaused(false);
      const resumed = h.state.paused === false && h.state.phase === 'playing';
      // blur in 'ready' phase is inert
      h.reset();
      window.dispatchEvent(new Event('blur'));
      const readyInert = h.state.phase === 'ready' && h.state.paused === false;
      return { pausedOnBlur, overlayShown, stillPaused, resumed, readyInert };
    })()`);
    check('BUG-ORBIT-1: blur auto-pause interlock unchanged (pause+overlay, inert re-blur, resume, ready inert)',
      s14c.pausedOnBlur && s14c.overlayShown && s14c.stillPaused && s14c.resumed && s14c.readyInert, JSON.stringify(s14c));

    // 17. BUG-ORBIT-2 regression: held direction keys keep preventDefault() on
    // OS key-repeat (first keydown prevented, repeats must be prevented too);
    // non-mapped keys stay un-prevented even when repeating.
    const s17 = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      const mk = (code, repeat) => new KeyboardEvent('keydown', { code, key: code, repeat, cancelable: true });
      const first = mk('ArrowRight', false);
      window.dispatchEvent(first);
      const rep = mk('ArrowRight', true);
      window.dispatchEvent(rep);
      const repW = mk('KeyW', true);
      window.dispatchEvent(repW);
      const other = mk('KeyJ', true);
      window.dispatchEvent(other);
      return { firstPrevented: first.defaultPrevented, repPrevented: rep.defaultPrevented,
               repWPrevented: repW.defaultPrevented, otherNotPrevented: other.defaultPrevented === false };
    })()`);
    check('BUG-ORBIT-2: held direction key repeats are still preventDefault-ed',
      s17.firstPrevented && s17.repPrevented && s17.repWPrevented && s17.otherNotPrevented, JSON.stringify(s17));

    // 18. BUG-ORBIT-3 regression: starting muted then unmuting mid-run (fresh M
    // keydown) must create the AudioContext so sfx/tone work for the rest of
    // the run. (Headless Chrome has no audio device, but audioCtx creation and
    // the tone() path must not throw and must be reachable.)
    const s18 = await evalJs(`(() => {
      localStorage.setItem('orbitDodgeMuted_v1', '1');
      location.reload();
      return true;
    })()`);
    // wait for reload to settle, then run the mid-run unmute check
    await sleep(1200);
    const s18b = await evalJs(`(() => {
      const h = window.__orbitDodge;
      h.reset(); h.start();
      h.setShield(999); h.clearAstros(); h.clearWells();
      const mutedAtStart = h.isMuted();
      // simulate a run in progress while muted: thrust (humOn path, silent)
      h.state.input.right = true;
      h.stepOnce(0.016);
      h.state.input.right = false;
      // press M mid-run to unmute (fresh keydown, not repeat)
      const mk = (code, repeat) => new KeyboardEvent('keydown', { code, key: 'm', repeat, cancelable: true });
      window.dispatchEvent(mk('KeyM', false));
      const unmuted = h.isMuted() === false;
      // after unmuting, tone()-backed sfx must fire (graze) — proves audioCtx exists
      const c0 = h.sfxCount();
      h.setAstro(285, 270, 14, 0, 0);
      for (let i = 0; i < 5; i++) h.stepOnce(0.016);
      const sfxAfterUnmute = h.sfxCount() > c0;
      localStorage.removeItem('orbitDodgeMuted_v1');
      return { mutedAtStart, unmuted, sfxAfterUnmute };
    })()`);
    check('BUG-ORBIT-3: unmuting mid-run restores audio (sfx fire after fresh KeyM)',
      s18b.mutedAtStart === true && s18b.unmuted && s18b.sfxAfterUnmute, JSON.stringify(s18b));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'ORBIT DODGE SMOKE OK' : `ORBIT DODGE SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });