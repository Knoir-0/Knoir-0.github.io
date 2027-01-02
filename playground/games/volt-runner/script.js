// Volt Runner — a neon auto-runner platformer.
// Auto-run right, jump + wall-slide + wall-jump, collect sparks to charge a dash,
// dodge spikes/saws, and ride crumbling blocks and lifters. Score decays if you get slow.
(function () {
  'use strict';

  // ----- Tunables -----
  const W = 480, H = 540;
  const SAVE_KEY = 'voltRunnerBest_v1';
  const ACC = 1600;            // horizontal accel toward target speed
  const FRICTION = 1200;       // decel when above target (e.g. after dash)
  const MIN_SPEED = 120;       // never slower than this
  const BASE_SPEED = 215;      // target speed at t=0
  const MAX_SPEED = 335;       // target speed ceiling
  const SPEED_RAMP = 1.6;      // px/s gained per second survived
  const COMBO_WINDOW = 3;      // seconds to chain sparks for a score multiplier
  const MUTE_KEY = 'voltRunnerMuted_v1';
  const GRAVITY = 1500;
  const MAX_FALL = 720;
  const JUMP_V = -545;
  const DJUMP_V = -500;        // dash-jump (air jump while dash armed)
  const WALL_JUMP_X = 330;     // away from wall
  const WALL_JUMP_Y = -500;
  const WALL_SLIDE_MAX = 140;  // capped fall speed while wall-sliding
  const COYOTE = 0.09;
  const BUFFER = 0.12;
  const DOUBLE_TAP_WINDOW = 0.3;   // max gap between two jump presses for a double-tap dash
  const PW = 22, PH = 26;
  const DASH_SPEED = 560, DASH_TIME = 0.2;
  const SPARKS_PER_DASH = 5;
  const SPAWN_AHEAD = 900;     // generate terrain this far right of camera
  const CAM_LINE = 190;        // player screen-x anchor
  const DEATH_Y = H + 80;      // fall death (world y, camera-space world)
  const GRACE = 1.0;           // spawn shield / invulnerability after start

  // ----- DOM -----
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
  const distEl = document.getElementById('dist-value');
  const pauseBtn = document.getElementById('pause-btn');
  const muteBtn = document.getElementById('mute-btn');

  // ----- Audio (lazy WebAudio, created on first user gesture) -----
  let audioCtx = null;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* ignore */ }
  function ensureAudio() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { audioCtx = null; }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }
  function beep(freq, dur, type, vol, slide) {
    if (muted || !audioCtx) return;
    try {
      const t0 = audioCtx.currentTime;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(freq, t0);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
      g.gain.setValueAtTime(vol || 0.06, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t0); o.stop(t0 + dur);
    } catch { /* ignore */ }
  }
  const sfx = {
    jump() { beep(320, 0.12, 'square', 0.05, 220); },
    wallJump() { beep(420, 0.1, 'square', 0.05, 180); },
    dash() { beep(180, 0.22, 'sawtooth', 0.06, 480); },
    spark() { beep(760, 0.09, 'triangle', 0.06, 240); },
    arm() { beep(520, 0.18, 'square', 0.06, 520); },
    nearMiss() { beep(980, 0.08, 'sine', 0.05, 200); },
    death() { beep(220, 0.4, 'sawtooth', 0.08, -160); },
    ui() { beep(440, 0.06, 'sine', 0.04, 60); },
  };
  function refreshMuteBtn() {
    muteBtn.textContent = muted ? '\ud83d\udd07' : '\ud83d\udd0a';
  }
  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
    refreshMuteBtn();
    if (!muted) { ensureAudio(); sfx.ui(); }
  }

  // ----- Easter egg: NEON OVERDRIVE -----
  // Type "NEON" mid-run for 6s of rainbow trail, a magnet aura that pulls in
  // sparks, and 2x spark score. Letters n/e/o collide with no gameplay key
  // (W/A/S/D, arrows, Space, Shift/X, P, M), so the sequence can't be advanced
  // by accident and needs no key-consumption special-casing.
  const NEON_WORD = 'neon';
  const OVERDRIVE_DURATION = 6;
  const OVERDRIVE_MAGNET_R = 150;

  function overdriveActive() {
    return S.overdriveT > 0;
  }

  function activateOverdrive() {
    S.overdriveT = OVERDRIVE_DURATION;
    popup(P.x + P.w / 2, P.y - 10, '\u26A1 NEON OVERDRIVE!', '#a855f7');
    burst(P.x + P.w / 2, P.y + P.h / 2, '#a855f7', 22);
    beep(660, 0.09, 'triangle', 0.05);
    setTimeout(function () { beep(880, 0.09, 'triangle', 0.05); }, 90);
    setTimeout(function () { beep(1320, 0.14, 'triangle', 0.05); }, 180);
  }

  function handleNeonLetter(e) {
    if (S.phase === 'paused') return; // egg letters ignored while paused
    const k = (e.key || '').toLowerCase();
    if (k.length !== 1 || k < 'a' || k > 'z') return;
    if (k === NEON_WORD[S.neonSeq]) {
      S.neonSeq += 1;
      if (S.neonSeq >= NEON_WORD.length) {
        S.neonSeq = 0;
        if (S.phase === 'playing' && !overdriveActive()) activateOverdrive();
      }
    } else {
      // wrong letter resets; a fresh 'n' restarts the sequence
      S.neonSeq = k === 'n' ? 1 : 0;
    }
  }

  // ----- State -----
  const S = {
    phase: 'boot',        // boot | ready | playing | over
    time: 0,
    camX: 0,
    startX: 90,
    score: 0,
    best: 0,
    combo: 0,
    comboT: 0,
    sparks: 0,            // 0..SPARKS_PER_DASH
    dashArmed: false,
    shake: 0,
    deathReason: '',
    // Easter egg: NEON OVERDRIVE (type NEON mid-run)
    neonSeq: 0,
    overdriveT: 0,
  };

  const P = {
    x: 90, y: 0, vx: 0, vy: 0, w: PW, h: PH,
    onGround: false, grounded: false,
    wallDir: 0,           // -1 wall on left, +1 wall on right, 0 none
    sliding: false,
    coyote: 0, buffer: 0,
    dashT: 0,             // >0 while dashing
    airJumps: 1,
    invuln: 0,
    deadT: 0,
  };

  let platforms = [];     // {x,y,w,h,type, ...}  type: 'ground'|'block'|'crumble'|'lifter'
  let hazards = [];       // {x,y,r,type:'spike'|'saw'}
  let sparksList = [];    // {x,y,t}
  let popups = [];        // floating score text {x,y,life,text,color}
  let parts = [];         // particles {x,y,vx,vy,life,max,color,r}
  let genX = 0;           // world x generated up to
  let lastY = 0;          // top-y of last generated platform (for reachability)
  let rng = Math.random;

  const input = { left: false, right: false, jumpHeld: false };
  let lastJumpT = -1e9;      // S.time of the previous jump press (double-tap detection)

  // ----- Helpers -----
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function loadBest() {
    try { return Math.max(0, Math.floor(Number(localStorage.getItem(SAVE_KEY)) || 0)); }
    catch { return 0; }
  }
  function saveBest(v) {
    try { localStorage.setItem(SAVE_KEY, String(Math.floor(v))); } catch { /* ignore */ }
  }

  function score() {
    return Math.max(0, Math.floor((P.x - S.startX) / 10) + S.score);
  }

  function currentTargetSpeed() {
    return Math.min(MAX_SPEED, BASE_SPEED + S.time * SPEED_RAMP);
  }

  // ----- Terrain generation -----
  function addPlatform(x, y, w, type) {
    const p = { x, y, w, h: type === 'ground' ? 40 : 16, type, t: 0, gone: false };
    if (type === 'lifter') { p.baseY = y; p.range = 46; p.spd = 1.6 + rng() * 0.9; p.ph = rng() * Math.PI * 2; }
    platforms.push(p);
    return p;
  }

  function addSpikeRow(x, y, n) {
    for (let i = 0; i < n; i++) hazards.push({ x: x + i * 22, y: y - 14, r: 11, type: 'spike' });
  }

  function addSaw(x, y) {
    hazards.push({ x, y, r: 16, type: 'saw', ph: rng() * Math.PI * 2, baseX: x, range: 40 });
  }

  function addSparkArc(x, y, n) {
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      sparksList.push({ x: x + t * 110, y: y - 46 - Math.sin(t * Math.PI) * 42, t: rng() * 6 });
    }
  }

  function genSegment() {
    const diff = clamp(S.time / 75, 0, 1);       // 0 -> 1 over ~75s
    const r = rng();
    const prev = platforms.length ? platforms[platforms.length - 1] : null;
    const prevY = prev ? prev.y : lastY;
    let x = genX;

    if (r < 0.2) {
      // --- gap with a floating crumble stepping stone ---
      const gap = 90 + rng() * 70 + diff * 40;
      const y = clamp(prevY + (rng() * 120 - 60), 250, 460);
      addPlatform(x + gap * 0.45, y - 30, 64, 'crumble');
      x += gap;
      lastY = y;
      addPlatform(x, y, 150 + rng() * 90, 'ground');
      genX = x + platforms[platforms.length - 1].w;
    } else if (r < 0.38) {
      // --- tall wall pair to wall-jump over ---
      const wallH = 120 + rng() * 50;
      addPlatform(x, prevY, 130, 'ground');
      genX = x + 130;
      const topY = clamp(prevY - wallH, 180, 420);
      addPlatform(genX, topY, 40, 'block');   // tower (thin, wall-slidable)
      addPlatform(genX + 40, topY, 120, 'block'); // ledge on top
      // sometimes put a spark trail over the top
      if (rng() < 0.6) sparksList.push({ x: genX + 70, y: topY - 40, t: rng() * 6 });
      genX += 160;
      lastY = topY;
      const gap = 80 + rng() * 50;
      const y2 = clamp(topY + (rng() * 140 - 40), 250, 470);
      addPlatform(genX + gap, y2, 150 + rng() * 80, 'ground');
      genX += gap + platforms[platforms.length - 1].w;
      lastY = y2;
    } else if (r < 0.54) {
      // --- spike gauntlet ---
      const w = 240 + rng() * 80;
      const y = clamp(prevY + (rng() * 80 - 40), 300, 460);
      addPlatform(x, y, w, 'ground');
      const n = 2 + Math.floor(rng() * 3 + diff * 2);
      addSpikeRow(x + 60 + rng() * 40, y, Math.min(n, 5));
      addSparkArc(x + 40, y - 10, 3);
      genX = x + w;
      lastY = y;
    } else if (r < 0.68) {
      // --- lifter section: two platforms with a moving lift between ---
      const y = clamp(prevY + (rng() * 100 - 50), 280, 460);
      addPlatform(x, y, 120, 'ground');
      genX = x + 120;
      const gap = 150 + rng() * 60;
      addPlatform(genX + 30, y - 60, 70, 'lifter');
      genX += gap;
      const y2 = clamp(y - 30 + (rng() * 100 - 50), 240, 460);
      addPlatform(genX, y2, 150 + rng() * 70, 'ground');
      genX += platforms[platforms.length - 1].w;
      lastY = y2;
    } else if (r < 0.82) {
      // --- saw corridor ---
      const w = 260 + rng() * 60;
      const y = clamp(prevY + (rng() * 80 - 40), 300, 470);
      addPlatform(x, y, w, 'ground');
      addSaw(x + w * 0.35, y - 60 - rng() * 30);
      if (rng() < 0.5 + diff * 0.3) addSaw(x + w * 0.75, y - 40 - rng() * 40);
      addSparkArc(x + 30, y - 20, 2);
      genX = x + w;
      lastY = y;
    } else {
      // --- staircase up ---
      addPlatform(x, prevY, 120, 'ground');
      genX = x + 120;
      let cy = prevY;
      const steps = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < steps; i++) {
        cy = clamp(cy - (50 + rng() * 30), 180, 470);
        const gap = 60 + rng() * 50;
        addPlatform(genX + gap, cy, 100 + rng() * 60, rng() < 0.3 ? 'crumble' : 'ground');
        genX += gap + platforms[platforms.length - 1].w;
        lastY = cy;
      }
    }

    // sprinkle bonus sparks occasionally
    if (rng() < 0.35) {
      sparksList.push({ x: genX - 40 - rng() * 80, y: lastY - 60 - rng() * 40, t: rng() * 6 });
    }
  }

  function generate() {
    while (genX < S.camX + SPAWN_AHEAD) genSegment();
    // prune behind camera
    const cut = S.camX - 200;
    platforms = platforms.filter((p) => p.x + p.w > cut && !p.gone);
    hazards = hazards.filter((h) => h.x + h.r > cut);
    sparksList = sparksList.filter((s) => s.x > cut);
  }

  // ----- Reset / start -----
  function reset(seed) {
    rng = mulberry32(seed >>> 0);
    S.time = 0; S.camX = 0; S.score = 0; S.sparks = 0; S.combo = 0; S.comboT = 0; popups = [];
    S.dashArmed = false; S.shake = 0; S.deathReason = '';
    S.neonSeq = 0; S.overdriveT = 0;
    platforms = []; hazards = []; sparksList = []; parts = [];
    genX = 0; lastY = 430;
    // safe starting runway
    addPlatform(0, 430, 420, 'ground');
    genX = 420; lastY = 430;
    // a welcome spark or two
    sparksList.push({ x: 300, y: 380, t: 0 });
    S.startX = 90;
    P.x = S.startX; P.y = 430 - PH; P.vx = 0; P.vy = 0;
    P.onGround = true; P.wallDir = 0; P.sliding = false;
    P.coyote = 0; P.buffer = 0; P.dashT = 0; P.airJumps = 1;
    P.invuln = GRACE; P.deadT = 0;
    lastJumpT = -1e9;
    input.left = input.right = input.jumpHeld = false;
    generate();
  }

  function start() {
    ensureAudio();
    if (S.phase === 'playing') return;
    if (S.phase === 'paused') { togglePause(); return; }
    reset((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);
    S.phase = 'playing';
    overlay.classList.add('hidden');
    syncHud();
    sfx.ui();
  }

  function togglePause() {
    if (S.phase === 'playing') {
      S.phase = 'paused';
      overlayTitle.textContent = 'Paused';
      overlayText.textContent = 'The grid is holding its breath. Chained sparks and near-misses build your multiplier — spend it wisely.';
      overlayButton.textContent = 'Resume';
      overlay.classList.remove('hidden');
      if (pauseBtn) pauseBtn.textContent = 'Resume';
      sfx.ui();
      syncHud();
    } else if (S.phase === 'paused') {
      S.phase = 'playing';
      overlay.classList.add('hidden');
      if (pauseBtn) pauseBtn.textContent = 'Pause';
      sfx.ui();
      syncHud();
    }
  }

  function gameOver(reason) {
    if (S.phase !== 'playing') return;
    S.phase = 'over';
    S.deathReason = reason;
    S.shake = 0.5;
    burst(P.x + P.w / 2, P.y + P.h / 2, '#6ef7cf', 26);
    const s = score();
    if (s > S.best) { S.best = s; saveBest(s); }
    sfx.death();
    overlayTitle.textContent = reason === 'fall' ? 'Lost the signal' : 'Flatlined';
    overlayText.textContent = (reason === 'fall'
      ? 'You fell into the neon void. '
      : 'The grid caught up with you. ') +
      'Score ' + s + ' · ' + Math.floor((P.x - S.startX) / 10) + 'm · best ' + S.best + '.';
    overlayButton.textContent = 'Run it back';
    overlay.classList.remove('hidden');
    if (pauseBtn) pauseBtn.textContent = 'Pause';
    syncHud();
  }

  // ----- Particles -----
  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 240;
      parts.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60,
        life: 0.5 + Math.random() * 0.4, max: 0.9, color, r: 1.5 + Math.random() * 2.5,
      });
    }
  }

  // ----- Popups -----
  function popup(x, y, text, color) {
    popups.push({ x, y, life: 0.9, text, color: color || '#ffe9a3' });
  }

  // ----- Input -----
  function pressJump() {
    // Double-tap jump in mid-air with a dash armed = spend the dash for a burst,
    // as advertised by the intro text (also fires on a held jump that buffered
    // while airborne — e.g. pressing just before landing).
    if (S.phase === 'playing' && !P.onGround && P.coyote <= 0 && P.wallDir === 0 &&
        S.dashArmed && S.time - lastJumpT <= DOUBLE_TAP_WINDOW) {
      tryDash();
    }
    lastJumpT = S.time;
    input.jumpHeld = true;
    P.buffer = BUFFER;
  }

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return; // ignore OS key repeat (BUG-VOLT-1)
    const k = e.key;
    if (k === 'p' || k === 'P' || k === 'Escape') { togglePause(); e.preventDefault(); return; }
    if (k === 'm' || k === 'M') { toggleMute(); e.preventDefault(); return; }
    handleNeonLetter(e);
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') { input.left = true; e.preventDefault(); }
    if (k === 'ArrowRight' || k === 'd' || k === 'D') { input.right = true; e.preventDefault(); }
    if (k === ' ' || k === 'ArrowUp' || k === 'w' || k === 'W') {
      pressJump();
      e.preventDefault();
    }
    if (k === 'Shift' || k === 'x' || k === 'X') { tryDash(); if (k !== 'Shift') e.preventDefault(); }
    if ((k === 'Enter' || k === ' ') && S.phase !== 'playing' && !overlay.classList.contains('hidden')) {
      start(); e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => {
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') input.left = false;
    if (k === 'ArrowRight' || k === 'd' || k === 'D') input.right = false;
    if (k === ' ' || k === 'ArrowUp' || k === 'w' || k === 'W') input.jumpHeld = false;
  });
  // Auto-pause on window blur so a windowed-over run doesn't keep going, and
  // clear held keys so nothing latches when no keyup arrives (BUG-VOLT-1).
  window.addEventListener('blur', () => {
    input.left = false;
    input.right = false;
    input.jumpHeld = false;
    if (S.phase === 'playing') togglePause();
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (S.phase !== 'playing') return;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width * W;
    const py = (e.clientY - rect.top) / rect.height * H;
    if (py > H * 0.6) tryDash(); else pressJump();
    e.preventDefault();
  });
  canvas.addEventListener('pointerup', () => { input.jumpHeld = false; });

  function tryDash() {
    if (S.phase !== 'playing' || !S.dashArmed || P.dashT > 0) return;
    S.dashArmed = false;
    S.sparks = 0;
    P.dashT = DASH_TIME;
    P.vy = 0;
    burst(P.x + P.w / 2, P.y + P.h / 2, '#ffd166', 14);
    sfx.dash();
  }

  // ----- Physics -----
  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function stepPhysics(dt) {
    // timers
    P.coyote = Math.max(0, P.coyote - dt);
    P.buffer = Math.max(0, P.buffer - dt);
    P.invuln = Math.max(0, P.invuln - dt);
    if (P.dashT > 0) P.dashT = Math.max(0, P.dashT - dt);

    // --- horizontal: steer toward target speed ---
    const target = currentTargetSpeed();
    let goal = target;
    if (input.left) goal = Math.min(target, 60);       // brake / slow down
    if (input.right) goal = Math.min(MAX_SPEED + 60, target + 120); // lean forward
    if (P.dashT > 0) {
      P.vx = DASH_SPEED;
    } else if (P.vx < goal) {
      P.vx = Math.min(goal, P.vx + ACC * dt);
    } else {
      P.vx = Math.max(goal, P.vx - FRICTION * dt);
    }
    P.vx = Math.max(MIN_SPEED * 0.4, P.vx);

    // --- gravity ---
    if (P.dashT <= 0) P.vy = Math.min(MAX_FALL, P.vy + GRAVITY * dt);

    // --- wall slide ---
    P.sliding = false;
    if (!P.onGround && P.wallDir !== 0 && P.vy > 0 && P.dashT <= 0) {
      P.vy = Math.min(P.vy, WALL_SLIDE_MAX);
      P.sliding = true;
      if (Math.random() < 0.3) {
        parts.push({
          x: P.wallDir > 0 ? P.x + P.w : P.x, y: P.y + Math.random() * P.h,
          vx: -P.wallDir * 30, vy: 40 + Math.random() * 60,
          life: 0.3, max: 0.3, color: '#7ef3ff', r: 1.5,
        });
      }
    }

    // --- jumping ---
    if (P.buffer > 0) {
      if (P.onGround || P.coyote > 0) {
        P.vy = JUMP_V; P.buffer = 0; P.coyote = 0; P.onGround = false;
        burst(P.x + P.w / 2, P.y + P.h, '#9fffe0', 6);
        sfx.jump();
      } else if (P.wallDir !== 0) {
        P.vy = WALL_JUMP_Y;
        P.vx = -P.wallDir * WALL_JUMP_X;
        P.buffer = 0; P.wallDir = 0;
        P.airJumps = 0;   // VR2: wall-jump also spends the one air jump
        burst(P.x + (P.wallDir > 0 ? P.w : 0), P.y + P.h / 2, '#7ef3ff', 8);
        sfx.wallJump();
      } else if (S.dashArmed && P.airJumps > 0) {
        // dash-jump: spend the dash for a strong air jump
        S.dashArmed = false; S.sparks = 0; P.airJumps--;
        P.vy = DJUMP_V; P.buffer = 0;
        burst(P.x + P.w / 2, P.y + P.h, '#ffd166', 10);
        sfx.dash();
      }
    }

    // --- integrate + collide X ---
    P.x += P.vx * dt;
    P.wallDir = 0;
    for (const p of platforms) {
      if (p.gone) continue;
      if (rectsOverlap(P.x, P.y, P.w, P.h, p.x, p.y, p.w, p.h)) {
        // resolve horizontally
        const penL = (P.x + P.w) - p.x;       // push left
        const penR = (p.x + p.w) - P.x;       // push right
        if (penL < penR) {
          P.x = p.x - P.w;
          if (P.vx > 0) P.vx = 0;
          if (!P.onGround && P.vy > -50) P.wallDir = 1;  // wall on the right
        } else {
          P.x = p.x + p.w;
          if (P.vx < 0) P.vx = 0;
          if (!P.onGround && P.vy > -50) P.wallDir = -1;
        }
      }
    }

    // --- integrate + collide Y ---
    const prevBottom = P.y + P.h;
    P.y += P.vy * dt;
    P.onGround = false;
    let landedOn = null;
    for (const p of platforms) {
      if (p.gone) continue;
      if (rectsOverlap(P.x, P.y, P.w, P.h, p.x, p.y, p.w, p.h)) {
        if (P.vy >= 0 && prevBottom <= p.y + Math.max(10, P.vy * dt + 2)) {
          // land on top
          P.y = p.y - P.h;
          P.vy = 0;
          P.onGround = true;
          P.airJumps = 1;
          landedOn = p;
          if (p.type === 'crumble') { p.t += dt; if (p.t > 0.35) { p.gone = true; burst(p.x + p.w / 2, p.y, '#ff8f6b', 10); } }
        } else if (P.vy < 0 && p.h > 20) {
          // bonk head only on thick platforms
          P.y = p.y + p.h;
          P.vy = 0;
        }
      }
    }
    if (landedOn) {
      P.coyote = COYOTE;
      // ride lifter
      if (landedOn.type === 'lifter') P.y = landedOn.y - P.h;
    }
    P.grounded = P.onGround;

    // --- camera ---
    const camGoal = P.x - CAM_LINE;
    if (camGoal > S.camX) S.camX = lerp(S.camX, camGoal, 1 - Math.pow(0.001, dt));

    // --- score decay when slow (forces you to keep moving) ---
    if (P.vx < 60 && P.onGround) S.score = Math.max(0, S.score - 8 * dt);

    // --- death: fall ---
    if (P.y > DEATH_Y) { gameOver('fall'); return; }

    // --- hazards ---
    if (P.invuln <= 0) {
      for (const h of hazards) {
        const cx = clamp(h.x, P.x, P.x + P.w);
        const cy = clamp(h.y, P.y, P.y + P.h);
        const dx = h.x - cx, dy = h.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < h.r * h.r) { gameOver('hit'); return; }
        // near-miss: hazard just passed behind the runner within a hair's breadth
        if (!h.nearDone && h.x < P.x - 4) {
          if (d2 < (h.r + 34) * (h.r + 34)) {
            h.nearDone = true;
            S.score += 25;
            popup(h.x, h.y - 26, 'NEAR MISS +25', '#7ef3ff');
            sfx.nearMiss();
          } else {
            h.nearDone = true;
          }
        }
      }
    }

    // --- sparks pickup ---
    const odMagnet = overdriveActive();
    for (let i = sparksList.length - 1; i >= 0; i--) {
      const sp = sparksList[i];
      const dx = (P.x + P.w / 2) - sp.x, dy = (P.y + P.h / 2) - sp.y;
      // NEON OVERDRIVE: magnet aura yanks nearby sparks toward the runner
      if (odMagnet && dx * dx + dy * dy < OVERDRIVE_MAGNET_R * OVERDRIVE_MAGNET_R) {
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        sp.x += (dx / d) * 340 * dt;
        sp.y += (dy / d) * 340 * dt;
      }
      if (dx * dx + dy * dy < 26 * 26) {
        sparksList.splice(i, 1);
        S.combo++; S.comboT = COMBO_WINDOW;
        const mult = Math.min(S.combo, 5);
        const pts = 15 * mult * (odMagnet ? 2 : 1);
        S.score += pts;
        popup(sp.x, sp.y - 24, '+' + pts + (mult > 1 ? '  x' + mult : ''), '#ffe9a3');
        if (!S.dashArmed) {
          S.sparks++;
          if (S.sparks >= SPARKS_PER_DASH) { S.dashArmed = true; burst(sp.x, sp.y, '#ffd166', 12); popup(sp.x, sp.y - 46, 'DASH ARMED!', '#ffd166'); sfx.arm(); }
          else sfx.spark();
        } else {
          sfx.spark();
        }
        burst(sp.x, sp.y, '#ffe9a3', 5);
      }
    }
  }

  // ----- World animation -----
  function stepWorld(dt) {
    for (const p of platforms) {
      if (p.type === 'lifter') {
        p.t += dt;
        p.y = p.baseY + Math.sin(p.t * p.spd + p.ph) * p.range;
      }
    }
    for (const h of hazards) {
      if (h.type === 'saw') {
        h.ph += dt * 2.2;
        h.x = h.baseX + Math.sin(h.ph) * h.range;
      }
    }
    for (const s of sparksList) s.t += dt;
    // BUG-VOLT-2: combo/overdrive are gameplay timers — only tick them while playing
    // so pausing can't burn overdrive time or expire a combo chain (cosmetic animation
    // above keeps ticking so the world stays lively while paused).
    if (S.phase === 'playing') {
      if (S.comboT > 0) {
        S.comboT -= dt;
        if (S.comboT <= 0) { S.comboT = 0; S.combo = 0; }
      }
      if (S.overdriveT > 0) S.overdriveT = Math.max(0, S.overdriveT - dt);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const q = popups[i];
      q.life -= dt;
      q.y -= 34 * dt;
      if (q.life <= 0) popups.splice(i, 1);
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      q.life -= dt;
      if (q.life <= 0) { parts.splice(i, 1); continue; }
      q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 500 * dt;
    }
    S.shake = Math.max(0, S.shake - dt);
  }

  function stepOnce(dt) {
    if (S.phase !== 'playing') { stepWorld(dt); return; }
    S.time += dt;
    stepPhysics(dt);
    stepWorld(dt);
    generate();
    syncHud();
  }

  // ----- HUD -----
  function syncHud() {
    scoreEl.textContent = String(score());
    bestEl.textContent = String(S.best);
    distEl.textContent = Math.max(0, Math.floor((P.x - S.startX) / 10)) + 'm';
  }

  // ----- Rendering -----
  function draw() {
    ctx.save();
    ctx.clearRect(0, 0, W, H);

    // backdrop
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a0e1e');
    g.addColorStop(1, '#101632');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // parallax grid
    ctx.strokeStyle = 'rgba(110,247,207,0.06)';
    ctx.lineWidth = 1;
    const off = (S.camX * 0.4) % 48;
    for (let x = -off; x < W; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y < H; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // screen shake
    const sh = S.shake > 0 ? S.shake * 14 : 0;
    const sx = sh ? (Math.random() - 0.5) * sh : 0;
    const sy = sh ? (Math.random() - 0.5) * sh : 0;
    ctx.translate(-Math.floor(S.camX) + sx, sy);

    const viewL = S.camX - 60, viewR = S.camX + W + 60;

    // platforms
    for (const p of platforms) {
      if (p.x + p.w < viewL || p.x > viewR) continue;
      if (p.type === 'ground') {
        ctx.fillStyle = '#173042';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#2ee6a8';
        ctx.fillRect(p.x, p.y, p.w, 3);
      } else if (p.type === 'block') {
        ctx.fillStyle = '#1b2a52';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#4d6bff';
        ctx.fillRect(p.x, p.y, p.w, 3);
      } else if (p.type === 'crumble') {
        const wob = p.t > 0 ? Math.sin(p.t * 40) * 2 : 0;
        ctx.fillStyle = p.t > 0.15 ? '#5a2c22' : '#3a2438';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#ff8f6b';
        // wobble only the top accent stripe — body must match collision geometry
        ctx.fillRect(p.x + wob, p.y, p.w, 3);
      } else if (p.type === 'lifter') {
        ctx.fillStyle = '#123c34';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#7ef3ff';
        ctx.fillRect(p.x, p.y, p.w, 3);
      }
    }

    // hazards
    for (const h of hazards) {
      if (h.x + h.r < viewL || h.x - h.r > viewR) continue;
      if (h.type === 'spike') {
        ctx.fillStyle = '#ff4d6d';
        ctx.beginPath();
        ctx.moveTo(h.x - 10, h.y + 14);
        ctx.lineTo(h.x, h.y - 12);
        ctx.lineTo(h.x + 10, h.y + 14);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(h.x, h.y);
        ctx.rotate(h.ph * 3);
        ctx.fillStyle = '#ff4d6d';
        for (let i = 0; i < 8; i++) {
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-3, -h.r - 4, 6, 10);
        }
        ctx.beginPath(); ctx.arc(0, 0, h.r - 4, 0, Math.PI * 2);
        ctx.fillStyle = '#802033'; ctx.fill();
        ctx.restore();
      }
    }

    // sparks
    for (const s of sparksList) {
      if (s.x < viewL || s.x > viewR) continue;
      const bob = Math.sin(s.t * 4) * 4;
      ctx.save();
      ctx.translate(s.x, s.y + bob);
      ctx.rotate(s.t * 2);
      ctx.fillStyle = S.dashArmed ? '#ffd166' : '#ffe9a3';
      ctx.shadowColor = '#ffd166';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.moveTo(0, -7); ctx.lineTo(2.5, -2.5); ctx.lineTo(0, 0); ctx.lineTo(-2.5, -2.5);
      }
      ctx.fill();
      ctx.restore();
    }

    // particles
    for (const q of parts) {
      ctx.globalAlpha = Math.max(0, q.life / q.max);
      ctx.fillStyle = q.color;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // player
    if (S.phase === 'playing' || S.phase === 'ready') {
      const blink = P.invuln > 0 && Math.floor(P.invuln * 12) % 2 === 0;
      if (!blink) {
        ctx.save();
        const od = overdriveActive();
        const odHue = od ? (S.time * 320) % 360 : 0;
        // NEON OVERDRIVE: rainbow trail streaming behind the runner
        if (od) {
          ctx.globalAlpha = 0.45;
          ctx.fillStyle = 'hsl(' + odHue + ',100%,62%)';
          ctx.fillRect(P.x - 26, P.y + 4, P.w, P.h - 8);
          ctx.globalAlpha = 0.25;
          ctx.fillStyle = 'hsl(' + ((odHue + 60) % 360) + ',100%,62%)';
          ctx.fillRect(P.x - 40, P.y + 6, P.w, P.h - 12);
          ctx.globalAlpha = 1;
        }
        // dash trail
        if (P.dashT > 0) {
          ctx.globalAlpha = 0.4;
          ctx.fillStyle = '#6ef7cf';
          ctx.fillRect(P.x - 18, P.y + 4, P.w, P.h - 8);
          ctx.globalAlpha = 1;
        }
        // body
        ctx.fillStyle = od ? 'hsl(' + odHue + ',100%,66%)' : (S.dashArmed ? '#ffd166' : '#6ef7cf');
        ctx.shadowColor = od ? 'hsl(' + odHue + ',100%,66%)' : (S.dashArmed ? '#ffd166' : '#6ef7cf');
        ctx.shadowBlur = od ? 18 : 12;
        const squash = P.onGround ? 1 : (P.vy < 0 ? 1.08 : 0.94);
        const hh = P.h * squash, ww = P.w * (2 - squash);
        ctx.fillRect(P.x + (P.w - ww) / 2, P.y + (P.h - hh), ww, hh);
        ctx.shadowBlur = 0;
        // visor
        ctx.fillStyle = '#06251c';
        ctx.fillRect(P.x + (P.w - ww) / 2 + ww * 0.55, P.y + (P.h - hh) + 5, ww * 0.3, 4);
        ctx.restore();
      }
    }

    ctx.restore();

    // HUD extras (screen-space): dash meter
    if (S.phase === 'playing' || S.phase === 'paused') {
      ctx.save();
      ctx.fillStyle = 'rgba(10,14,30,0.7)';
      ctx.fillRect(12, 12, 120, 14);
      ctx.strokeStyle = '#2c3454';
      ctx.strokeRect(12.5, 12.5, 119, 13);
      if (S.dashArmed) {
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(14, 14, 116, 10);
        ctx.fillStyle = '#06251c';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText('DASH READY', 30, 22.5);
      } else {
        ctx.fillStyle = '#ffe9a3';
        ctx.fillRect(14, 14, 116 * (S.sparks / SPARKS_PER_DASH), 10);
      }
      ctx.restore();
      if (S.overdriveT > 0) {
        ctx.save();
        const hue = (S.time * 320) % 360;
        ctx.fillStyle = 'hsl(' + hue + ',100%,70%)';
        ctx.font = 'bold 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('\u26A1 NEON OVERDRIVE ' + S.overdriveT.toFixed(1) + 's', W / 2, 30);
        ctx.restore();
      }
      if (S.combo > 1 && S.comboT > 0) {
        ctx.save();
        ctx.globalAlpha = S.comboT < 1 ? Math.max(0.3, S.comboT) : 1;
        ctx.fillStyle = '#ffd166';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText('COMBO x' + Math.min(S.combo, 5), 12, 46);
        ctx.fillStyle = 'rgba(255,209,102,0.4)';
        ctx.fillRect(12, 51, 80 * (S.comboT / COMBO_WINDOW), 4);
        ctx.restore();
      }
      const spd = Math.min(MAX_SPEED, BASE_SPEED + SPEED_RAMP * S.time);
      if (spd > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(126,243,255,0.5)';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(Math.round(spd) + ' px/s', W - 12, 22);
        ctx.restore();
      }
    }
  }

  // ----- Main loop -----
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    stepOnce(dt);
    draw();
    requestAnimationFrame(frame);
  }

  // ----- Boot -----
  S.best = loadBest();
  refreshMuteBtn();
  if (pauseBtn) pauseBtn.addEventListener('click', togglePause);
  muteBtn.addEventListener('click', toggleMute);
  reset(1234);
  S.phase = 'ready';
  overlayTitle.textContent = 'Volt Runner';
  overlayText.textContent =
    'Auto-run through the neon grid. Jump with Space/↑/W or tap the top half. ' +
    'Slide on walls and jump off them. Collect 5 sparks to arm a dash — press Shift/X ' +
    'or double-tap jump for a mid-air burst. Don\'t touch the red. Don\'t fall.';
  overlayButton.textContent = 'Run';
  syncHud();
  requestAnimationFrame(frame);

  overlayButton.addEventListener('click', start);

  // ----- Test hook -----
  window.__voltRunner = {
    state: S,
    player: P,
    SAVE_KEY,
    SPARKS_PER_DASH,
    start,
    reset,
    stepOnce,
    score,
    loadBest,
    setPlayer(x, y, vx, vy) { P.x = x; P.y = y; P.vx = vx || 0; P.vy = vy || 0; },
    setInput(opts) {
      if ('left' in opts) input.left = !!opts.left;
      if ('right' in opts) input.right = !!opts.right;
      if ('jump' in opts) { if (opts.jump) pressJump(); else input.jumpHeld = false; }
    },
    pressJump,
    tryDash,
    armDash() { S.dashArmed = true; S.sparks = SPARKS_PER_DASH; },
    addSparks(n) {
      for (let i = 0; i < n && !S.dashArmed; i++) {
        S.sparks++;
        if (S.sparks >= SPARKS_PER_DASH) S.dashArmed = true;
      }
    },
    setInvuln(t) { P.invuln = t; },
    input() { return { left: input.left, right: input.right, jumpHeld: input.jumpHeld }; },
    setTime(t) { S.time = t; },
    clearHazards() { hazards = []; },
    clearSparks() { sparksList = []; },
    clearPlatforms(keep) {
      // keep: optional predicate; removes everything else
      platforms = keep ? platforms.filter(keep) : [];
    },
    addPlatform,
    addSpike(x, y) { hazards.push({ x, y, r: 11, type: 'spike' }); },
    addSaw,
    addSpark(x, y) { sparksList.push({ x, y, t: 0 }); },
    platformCount() { return platforms.length; },
    platforms() { return platforms; },
    sparks() { return sparksList; },
    hazardCount() { return hazards.length; },
    sparkCount() { return sparksList.length; },
    distance() { return Math.floor((P.x - S.startX) / 10); },
    togglePause,
    toggleMute,
    isMuted() { return muted; },
    // NEON OVERDRIVE easter-egg hooks
    NEON_WORD,
    OVERDRIVE_DURATION,
    OVERDRIVE_MAGNET_R,
    overdriveActive,
    activateOverdrive,
    neonSeq() { return S.neonSeq; },
    typeNeon() { for (const c of NEON_WORD) handleNeonLetter({ key: c }); },
  };
})();