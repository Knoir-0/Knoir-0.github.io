// Orbit Dodge — steer a thruster ship through gravity fields,
// slingshot around gravity wells, and don't kiss the asteroids.
//
// Controls: WASD / arrows, or hold pointer (ship accelerates toward it).
// Walls wrap. One life. Score = survival time + graze bonuses.

'use strict';

(() => {
  const W = 480;
  const H = 540;
  const SAVE_KEY = 'orbitDodgeBest_v1';

  const SHIP_R = 11;
  const THRUST = 540;          // px/s^2 from input
  const MAX_SPEED = 430;       // soft cap on player speed
  const WELL_PULL = 220000;    // attractive gravity strength
  const WELL_MIN = 70;         // force clamp (px/s^2)
  const WELL_MAX = 480;
  const REP_PUSH = 260000;     // repulsive gravity strength
  const REP_MAX = 520;
  const INFL_R = 150;          // influence radius drawn / felt
  const SPAWN_SAFE = 95;       // min distance from ship on (re)spawn

  const ASTRO_R_MIN = 10;
  const ASTRO_R_MAX = 22;
  const GRAZE_DIST = SHIP_R + 30; // graze band beyond ship radius
  const GRAZE_BONUS = 15;
  const GRAZE_CD = 1.0;        // per-asteroid cooldown

  const WELL_EVERY = 6.5;      // seconds between well spawns
  const MAX_WELLS = 3;
  const WELL_LIFE = 16;        // seconds
  const ASTRO_EVERY = 2.6;     // seconds between asteroid spawns
  const MAX_ASTROS = 14;
  const SPAWN_SHIELD = 2.0;    // seconds of invulnerability at run start
  const SFX_KEY = 'orbitDodgeMuted_v1';
  const GRAZE_COMBO_WINDOW = 3.0; // seconds to keep a graze combo alive
  const GRAZE_FLASH = 0.35;    // seconds of graze ring flash / trail tint

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
  const timeEl = document.getElementById('time-value');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayBtn = document.getElementById('overlay-button');

  function loadBest() {
    try { return Number(localStorage.getItem(SAVE_KEY)) || 0; } catch { return 0; }
  }
  function loadMuted() {
    try { return localStorage.getItem(SFX_KEY) === '1'; } catch { return false; }
  }

  const state = {
    phase: 'ready',            // ready | playing | over
    score: 0,
    best: loadBest(),
    time: 0,
    ship: { x: W / 2, y: H / 2, vx: 0, vy: 0, angle: -Math.PI / 2 },
    wells: [],                 // {x, y, kind: 'pull'|'push', r, life, maxLife}
    astros: [],                // {x, y, vx, vy, r, grazed}
    particles: [],             // {x, y, vx, vy, life, maxLife, color}
    shield: 0,
    wellTimer: 0,
    astroTimer: 0,
    wellCount: 0,              // wells spawned this run (for kind selection)
    input: { up: false, down: false, left: false, right: false, pointer: false, px: 0, py: 0 },
    paused: false,
    grazeFlash: 0,             // seconds left of graze ring flash / trail tint
    grazeCombo: 0,             // consecutive grazes (drives chime pitch)
    grazeComboT: 0,            // seconds left before the combo resets
    floaters: [],              // {x, y, life, maxLife, text} score popups
  };

  // ---- audio (tiny WebAudio synth, lazily created, mute-persisted) -------

  let audioCtx = null;
  let muted = loadMuted();
  let sfxCount = 0;            // total sounds played this session (test hook)
  let hum = null;              // thruster hum {osc, gain}

  function ensureAudio() {
    if (audioCtx || muted) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch { audioCtx = null; }
  }

  function tone(freq, dur = 0.12, type = 'sine', vol = 0.07, slideTo = null) {
    if (muted || !audioCtx) return;
    try {
      const t0 = audioCtx.currentTime;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
      sfxCount++;
    } catch {}
  }

  function humOn() {
    if (muted || !audioCtx) return;
    try {
      if (!hum) {
        const osc = audioCtx.createOscillator();
        const filt = audioCtx.createBiquadFilter();
        const g = audioCtx.createGain();
        osc.type = 'sawtooth'; osc.frequency.value = 55;
        filt.type = 'lowpass'; filt.frequency.value = 240;
        g.gain.value = 0;
        osc.connect(filt); filt.connect(g); g.connect(audioCtx.destination);
        osc.start();
        hum = { osc, gain: g };
      }
      hum.gain.gain.setTargetAtTime(0.05, audioCtx.currentTime, 0.05);
    } catch {}
  }

  function humOff() {
    if (hum) { try { hum.gain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.04); } catch {} }
  }

  function sfxGraze(combo) {
    const semis = Math.min(combo - 1, 12); // pitch climbs an octave max
    tone(440 * Math.pow(2, semis / 12), 0.14, 'triangle', 0.09);
  }
  function sfxWellSpawn(kind) {
    tone(kind === 'pull' ? 300 : 520, 0.18, 'sine', 0.05, kind === 'pull' ? 540 : 280);
  }
  function sfxWellExpire() { tone(420, 0.2, 'sine', 0.04, 200); }
  function sfxDeath() { tone(190, 0.5, 'sawtooth', 0.1, 40); }

  function toggleMute(force) {
    muted = force !== undefined ? !!force : !muted;
    try { localStorage.setItem(SFX_KEY, muted ? '1' : '0'); } catch {}
    if (muted) humOff();
    else { ensureAudio(); humOn(); } // create ctx when unmuting mid-run (BUG-ORBIT-3)
    syncMuteBtn();
    return muted;
  }

  // ---- helpers ----------------------------------------------------------

  function wrapDx(ax, bx) {
    let d = bx - ax;
    if (d > W / 2) d -= W;
    if (d < -W / 2) d += W;
    return d;
  }
  function wrapDy(ay, by) {
    let d = by - ay;
    if (d > H / 2) d -= H;
    if (d < -H / 2) d += H;
    return d;
  }
  function wrapBody(b) {
    if (b.x < 0) b.x += W; else if (b.x >= W) b.x -= W;
    if (b.y < 0) b.y += H; else if (b.y >= H) b.y -= H;
  }
  function safeSpawnPoint() {
    for (let tries = 0; tries < 30; tries++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const dx = wrapDx(state.ship.x, x);
      const dy = wrapDy(state.ship.y, y);
      if (dx * dx + dy * dy >= SPAWN_SAFE * SPAWN_SAFE) return { x, y };
    }
    return { x: (state.ship.x + W / 2) % W, y: (state.ship.y + H / 2) % H };
  }
  function rand(a, b) { return a + Math.random() * (b - a); }

  // ---- spawning ---------------------------------------------------------

  function spawnWell() {
    if (state.wells.length >= MAX_WELLS) return;
    const p = safeSpawnPoint();
    // first well is always attractive; repulsors start at the 3rd
    const kind = state.wellCount >= 2 && Math.random() < 0.35 ? 'push' : 'pull';
    state.wellCount++;
    state.wells.push({ x: p.x, y: p.y, kind, r: kind === 'pull' ? 24 : 20, life: WELL_LIFE, maxLife: WELL_LIFE });
    sfxWellSpawn(kind);
  }

  function spawnAstro() {
    if (state.astros.length >= MAX_ASTROS) return;
    const p = safeSpawnPoint();
    const r = rand(ASTRO_R_MIN, ASTRO_R_MAX);
    const speed = rand(28, 85) + Math.min(60, state.time * 1.2);
    const a = Math.random() * Math.PI * 2;
    state.astros.push({ x: p.x, y: p.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, r, grazed: false });
  }

  function burst(x, y, color, n = 14) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = rand(40, 220);
      state.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: rand(0.35, 0.9), maxLife: 0.9, color,
      });
    }
  }

  // ---- game flow --------------------------------------------------------

  function reset() {
    state.phase = 'ready';
    state.score = 0;
    state.time = 0;
    state.ship = { x: W / 2, y: H / 2, vx: 0, vy: 0, angle: -Math.PI / 2 };
    state.wells = [];
    state.astros = [];
    state.particles = [];
    state.shield = SPAWN_SHIELD;
    state.wellTimer = 0;
    state.astroTimer = 0;
    state.wellCount = 0;
    state.input.pointer = false;
    state.paused = false;
    state.grazeFlash = 0;
    state.grazeCombo = 0;
    state.grazeComboT = 0;
    state.floaters = [];
    humOff();
    // one starter well + two asteroids so the field is alive at t=0
    spawnWell();
    spawnAstro();
    spawnAstro();
    syncHud();
  }

  function start() {
    reset();
    ensureAudio();
    state.phase = 'playing';
    overlay.classList.add('hidden');
    syncHud();
  }

  function gameOver() {
    state.phase = 'over';
    const finalScore = Math.floor(state.score);
    const isBest = finalScore > state.best;
    if (isBest) {
      state.best = finalScore;
      try { localStorage.setItem(SAVE_KEY, String(finalScore)); } catch {}
    }
    burst(state.ship.x, state.ship.y, '#ff5d8f', 26);
    humOff();
    sfxDeath();
    overlayTitle.textContent = 'Orbit Dodge';
    overlayText.textContent =
      `Wobbled right into an asteroid. Score ${finalScore} in ${state.time.toFixed(1)}s` +
      (isBest ? ' — new best!' : ` — best ${state.best}`);
    overlayBtn.textContent = 'Drift again';
    overlay.classList.remove('hidden');
    syncHud();
  }

  function setPaused(v) {
    const want = v === undefined ? !state.paused : !!v;
    if (state.phase !== 'playing') return state.paused;
    state.paused = want;
    if (state.paused) {
      humOff();
      overlayTitle.textContent = 'Paused';
      overlayText.textContent = `Score ${Math.floor(state.score)} at ${state.time.toFixed(1)}s — press P to resume`;
      overlayBtn.textContent = 'Resume';
      overlay.classList.remove('hidden');
    } else {
      overlay.classList.add('hidden');
    }
    return state.paused;
  }

  function syncHud() {
    scoreEl.textContent = String(Math.floor(state.score));
    bestEl.textContent = String(state.best);
    timeEl.textContent = `${state.time.toFixed(1)}s`;
  }

  // ---- update -----------------------------------------------------------

  function stepOnce(dt) {
    // rAF drives rendering only; the smoke test drives this manually,
    // so never gate physics on phase — only score/time/ship are gated.
    stepParticles(dt);
    if (state.phase !== 'playing') return;
    state.time += dt;
    state.score += 10 * dt;
    if (state.shield > 0) state.shield -= dt;

    // --- input -> thrust ---
    const inp = state.input;
    let ax = 0, ay = 0;
    if (inp.up) ay -= 1;
    if (inp.down) ay += 1;
    if (inp.left) ax -= 1;
    if (inp.right) ax += 1;
    if (inp.pointer) {
      const dx = wrapDx(state.ship.x, inp.px);
      const dy = wrapDy(state.ship.y, inp.py);
      const d = Math.hypot(dx, dy);
      if (d > 6) { ax += dx / d; ay += dy / d; }
    }
    const alen = Math.hypot(ax, ay);
    if (alen === 0) humOff();
    if (alen > 0) {
      ax /= alen; ay /= alen;
      state.ship.vx += ax * THRUST * dt;
      state.ship.vy += ay * THRUST * dt;
      state.ship.angle = Math.atan2(ay, ax);
      humOn();
      // thruster particles
      if (Math.random() < 0.7) {
        state.particles.push({
          x: state.ship.x - ax * SHIP_R, y: state.ship.y - ay * SHIP_R,
          vx: -ax * rand(40, 90) + rand(-20, 20), vy: -ay * rand(40, 90) + rand(-20, 20),
          life: 0.3, maxLife: 0.3, color: '#7dd3fc',
        });
      }
    }

    // --- gravity wells ---
    for (const w of state.wells) {
      w.life -= dt;
      const dx = wrapDx(state.ship.x, w.x);
      const dy = wrapDy(state.ship.y, w.y);
      const d = Math.hypot(dx, dy);
      if (d < INFL_R && d > 1) {
        let f;
        if (w.kind === 'pull') {
          f = Math.min(WELL_MAX, WELL_PULL / (d * d));
          f = Math.max(WELL_MIN, f);
          state.ship.vx += (dx / d) * f * dt;
          state.ship.vy += (dy / d) * f * dt;
        } else {
          f = Math.min(REP_MAX, REP_PUSH / (d * d));
          f = Math.max(WELL_MIN, f);
          state.ship.vx -= (dx / d) * f * dt;
          state.ship.vy -= (dy / d) * f * dt;
        }
      }
    }
    const expiring = state.wells.some((w) => w.life <= 0);
    if (expiring) sfxWellExpire();
    state.wells = state.wells.filter((w) => w.life > 0);

    // --- soft speed cap ---
    const sp = Math.hypot(state.ship.vx, state.ship.vy);
    if (sp > MAX_SPEED) {
      const k = 1 - Math.min(1, (sp - MAX_SPEED) / sp) * 3 * dt;
      state.ship.vx *= k;
      state.ship.vy *= k;
    }

    // --- move ship ---
    state.ship.x += state.ship.vx * dt;
    state.ship.y += state.ship.vy * dt;
    wrapBody(state.ship);

    // --- graze feedback timers ---
    state.grazeFlash = Math.max(0, state.grazeFlash - dt);
    if (state.grazeComboT > 0) {
      state.grazeComboT -= dt;
      if (state.grazeComboT <= 0) state.grazeCombo = 0;
    }
    for (const f of state.floaters) { f.life -= dt; f.y -= 34 * dt; }
    state.floaters = state.floaters.filter((f) => f.life > 0);

    // --- asteroids ---
    state.astroTimer -= dt;
    if (state.astroTimer <= 0) { spawnAstro(); state.astroTimer = ASTRO_EVERY; }
    state.wellTimer -= dt;
    if (state.wellTimer <= 0) { spawnWell(); state.wellTimer = WELL_EVERY; }

    for (const a of state.astros) {
      // asteroids are gently bent by wells too (flavor + chaos)
      for (const w of state.wells) {
        const dx = wrapDx(a.x, w.x);
        const dy = wrapDy(a.y, w.y);
        const d = Math.hypot(dx, dy);
        if (d < INFL_R && d > 1) {
          const f = Math.min(200, 90000 / (d * d));
          const sign = w.kind === 'pull' ? 1 : -0.6;
          a.vx += sign * (dx / d) * f * dt;
          a.vy += sign * (dy / d) * f * dt;
        }
      }
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      wrapBody(a);

      // collision + graze
      const dx = wrapDx(state.ship.x, a.x);
      const dy = wrapDy(state.ship.y, a.y);
      const d = Math.hypot(dx, dy);
      if (d < a.r + SHIP_R) {
        if (state.shield <= 0) { gameOver(); return; }
      } else if (d < a.r + GRAZE_DIST) {
        if (!a.grazed && (a.grazeCd || 0) <= 0) {
          a.grazed = true;
          a.grazeCd = GRAZE_CD;
          state.score += GRAZE_BONUS;
          state.grazeCombo++;
          state.grazeComboT = GRAZE_COMBO_WINDOW;
          state.grazeFlash = GRAZE_FLASH;
          state.floaters.push({ x: state.ship.x, y: state.ship.y - SHIP_R - 8, life: 0.8, maxLife: 0.8, text: `+${GRAZE_BONUS}` });
          burst(state.ship.x, state.ship.y, '#ffd86b', 5);
          sfxGraze(state.grazeCombo);
        }
      } else if (d > a.r + GRAZE_DIST + 14) {
        a.grazed = false;
      }
      if (a.grazeCd > 0) a.grazeCd -= dt;
    }

    syncHud();
  }

  function stepParticles(dt) {
    for (const p of state.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
    }
    state.particles = state.particles.filter((p) => p.life > 0);
  }

  // ---- render -----------------------------------------------------------

  let bgSeed = null;
  function drawBackdrop() {
    if (!bgSeed) {
      bgSeed = [];
      for (let i = 0; i < 70; i++) {
        bgSeed.push({ x: Math.random() * W, y: Math.random() * H, r: Math.random() * 1.4 + 0.3, a: Math.random() * 0.5 + 0.15 });
      }
    }
    ctx.fillStyle = '#0b0d18';
    ctx.fillRect(0, 0, W, H);
    for (const s of bgSeed) {
      ctx.globalAlpha = s.a;
      ctx.fillStyle = '#cdd6ff';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawWell(w) {
    const fade = Math.min(1, w.life / 2);
    const color = w.kind === 'pull' ? '77, 227, 255' : '255, 107, 143';
    // influence ring
    ctx.globalAlpha = 0.14 * fade;
    ctx.strokeStyle = `rgb(${color})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(w.x, w.y, INFL_R, 0, Math.PI * 2);
    ctx.stroke();
    // pulsing core glow
    const pulse = 1 + Math.sin(state.time * 4 + w.x) * 0.12;
    const g = ctx.createRadialGradient(w.x, w.y, 2, w.x, w.y, w.r * 2.4 * pulse);
    g.addColorStop(0, `rgba(${color}, ${0.85 * fade})`);
    g.addColorStop(1, `rgba(${color}, 0)`);
    ctx.globalAlpha = 1;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(w.x, w.y, w.r * 2.4 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(${color}, ${fade})`;
    ctx.beginPath();
    ctx.arc(w.x, w.y, w.r * 0.55, 0, Math.PI * 2);
    ctx.fill();
    // orbit hint ring
    ctx.globalAlpha = 0.5 * fade;
    ctx.strokeStyle = `rgba(${color}, 0.6)`;
    ctx.beginPath();
    ctx.arc(w.x, w.y, w.r * 1.6 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawAstro(a) {
    ctx.fillStyle = '#3a4266';
    ctx.strokeStyle = '#59639b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    // slightly lumpy circle
    const bumps = 9;
    for (let i = 0; i <= bumps; i++) {
      const ang = (i / bumps) * Math.PI * 2;
      const rr = a.r * (0.86 + 0.14 * Math.sin(ang * 3 + a.r));
      const x = a.x + Math.cos(ang) * rr;
      const y = a.y + Math.sin(ang) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  function drawShip() {
    const s = state.ship;
    const blink = state.shield > 0 && Math.floor(state.shield * 10) % 2 === 0;
    if (blink) return;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.angle + Math.PI / 2);
    ctx.fillStyle = '#b9a8ff';
    ctx.strokeStyle = '#e4ddff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -SHIP_R - 3);
    ctx.lineTo(SHIP_R * 0.85, SHIP_R);
    ctx.lineTo(0, SHIP_R * 0.5);
    ctx.lineTo(-SHIP_R * 0.85, SHIP_R);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    if (state.shield > 0) {
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = '#b9a8ff';
      ctx.beginPath();
      ctx.arc(s.x, s.y, SHIP_R + 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  function drawParticles() {
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = (state.grazeFlash > 0 && p.color === '#7dd3fc') ? '#ffd86b' : p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawGrazeFeedback() {
    if (state.grazeFlash > 0) {
      const k = state.grazeFlash / GRAZE_FLASH;
      ctx.globalAlpha = 0.55 * k;
      ctx.strokeStyle = '#ffd86b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(state.ship.x, state.ship.y, SHIP_R + 8 + (1 - k) * 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const f of state.floaters) {
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.fillStyle = '#ffd86b';
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
    if (state.grazeCombo > 1) {
      ctx.fillStyle = '#ffd86b';
      ctx.fillText(`graze x${state.grazeCombo}`, state.ship.x, state.ship.y + SHIP_R + 16);
    }
  }

  function render() {
    drawBackdrop();
    for (const w of state.wells) drawWell(w);
    for (const a of state.astros) drawAstro(a);
    drawParticles();
    if (state.phase === 'playing') drawShip();
    drawGrazeFeedback();
    if (state.paused && state.phase === 'playing') {
      ctx.fillStyle = 'rgba(11, 13, 24, 0.45)';
      ctx.fillRect(0, 0, W, H);
    }
  }

  // ---- main loop --------------------------------------------------------

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!state.paused) stepOnce(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ---- input ------------------------------------------------------------

  const KEYMAP = {
    ArrowUp: 'up', KeyW: 'up',
    ArrowDown: 'down', KeyS: 'down',
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
  };
  window.addEventListener('keydown', (e) => {
    const k = KEYMAP[e.code];
    if (k) e.preventDefault(); // prevent scroll even on OS auto-repeat (BUG-ORBIT-2)
    if (e.repeat) return; // BUG-ORBIT-1: ignore OS key-repeat (pause/mute spam)
    if (k) { state.input[k] = true; }
    if (e.code === 'Space' && state.phase !== 'playing' && !state.paused) { start(); e.preventDefault(); }
    if (e.code === 'KeyP' && state.phase === 'playing') { setPaused(); e.preventDefault(); }
    if (e.code === 'KeyM') { toggleMute(); e.preventDefault(); }
  });
  window.addEventListener('blur', () => { if (state.phase === 'playing' && !state.paused) setPaused(true); });
  window.addEventListener('keyup', (e) => {
    const k = KEYMAP[e.code];
    if (k) state.input[k] = false;
  });

  function pointerPos(e) {
    const rect = canvas.getBoundingClientRect();
    state.input.px = ((e.clientX - rect.left) / rect.width) * W;
    state.input.py = ((e.clientY - rect.top) / rect.height) * H;
  }
  canvas.addEventListener('pointerdown', (e) => {
    state.input.pointer = true;
    pointerPos(e);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state.input.pointer) pointerPos(e);
  });
  canvas.addEventListener('pointerup', () => { state.input.pointer = false; });
  canvas.addEventListener('pointercancel', () => { state.input.pointer = false; });

  overlayBtn.addEventListener('click', () => { if (state.paused) setPaused(false); else start(); });
  const muteBtn = document.getElementById('mute-btn');
  function syncMuteBtn() { if (muteBtn) muteBtn.textContent = muted ? '🔇' : '🔊'; }
  muteBtn.addEventListener('click', () => toggleMute());
  syncMuteBtn();

  // ---- boot -------------------------------------------------------------

  reset();
  overlayTitle.textContent = 'Orbit Dodge';
  overlayText.textContent =
    `Gravity wells bend your flight, asteroids end it. Survive as long as you can — ` +
    `grazing an asteroid up close pays +${GRAZE_BONUS}. Best: ${state.best}`;
  syncHud();
  requestAnimationFrame(frame);

  // ---- test hook --------------------------------------------------------

  window.__orbitDodge = {
    state,
    SAVE_KEY,
    start,
    reset,
    stepOnce,
    spawnWell,
    spawnAstro,
    setShip(x, y, vx = 0, vy = 0) {
      state.ship.x = x; state.ship.y = y; state.ship.vx = vx; state.ship.vy = vy;
    },
    setWell(x, y, kind = 'pull') {
      state.wells.push({ x, y, kind, r: kind === 'pull' ? 24 : 20, life: WELL_LIFE, maxLife: WELL_LIFE });
    },
    setAstro(x, y, r = 16, vx = 0, vy = 0) {
      state.astros.push({ x, y, vx, vy, r, grazed: false, grazeCd: 0 });
    },
    clearWells() { state.wells.length = 0; },
    clearAstros() { state.astros.length = 0; },
    clearParticles() { state.particles.length = 0; },
    setShield(t) { state.shield = t; },
    setTime(t) { state.time = t; },
    setInput(o) { Object.assign(state.input, o); },
    score() { return Math.floor(state.score); },
    loadBest,
    setPaused,
    toggleMute,
    isMuted() { return muted; },
    sfxCount() { return sfxCount; },
    humActive() { return !!hum && !muted; },
  };
})();