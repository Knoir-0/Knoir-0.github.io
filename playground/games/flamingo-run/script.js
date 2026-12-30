/* ============================================================
   Flamingo Beach — a Chrome-dino style endless runner.
   One flamingo. One shoreline. Palm trees, seagulls, no brakes.
   ============================================================ */
(() => {
  'use strict';

  // ---------- Constants ----------
  const W = 800, H = 300;
  const GROUND_Y = 250;            // top of the sand
  const PLAYER_X = 84;             // fixed horizontal position
  const GRAVITY = 2300;
  const JUMP_VY = -830;
  const JUMP_CUT = 0.45;           // velocity kept when jump released early
  const FAST_FALL = 2600;          // extra gravity while ducking in the air
  const SPEED_START = 285;
  const SPEED_MAX = 700;
  const SPEED_RAMP = 8.5;          // px/s gained per second
  const MILESTONE = 100;           // score per "ding"
  const NIGHT_EVERY = 900;         // score per day/night cycle
  const SAVE_KEY = 'flamingoRunBest_v1';
  const MUTE_KEY = 'flamingoRunMuted_v1';

  // 🦩 SECRET EGG: type the word "SUNSCREEN" (anywhere, any time) to unlock
  // SUNSCREEN MODE — the flamingo sports neon sunglasses and an SPF glow, and
  // for the rest of the session every seagull is politely on strike (no gull
  // obstacles spawn). Persists via localStorage; re-type to toggle off.
  const SUNSCREEN_WORD = 'sunscreens';
  const SUNSCREEN_KEY = 'flamingoRunSunscreens_v1';
  let sunscreenTyped = '';
  let sunscreen = false;
  try { sunscreen = window.localStorage.getItem(SUNSCREEN_KEY) === '1'; } catch { /* ignore */ }

  // Returns true when the letter was consumed by an in-progress secret-word
  // sequence (a mid-word match). Those keys must NOT fall through to the game
  // controls — 's' is both the duck key and the egg's 1st/4th letter, and an
  // unintended duck under a gullLow is lethal (BUG-FLAM-2). A fresh letter
  // starting a new sequence is NOT consumed, so a leading 's' still ducks.
  function handleSunscreenLetter(ch) {
    if (!ch || ch.length !== 1 || !/[a-z]/i.test(ch)) return false;
    const inSequence = sunscreenTyped.length > 0;
    const matched = ch.toLowerCase() === SUNSCREEN_WORD[sunscreenTyped.length];
    sunscreenTyped = matched ? sunscreenTyped + ch.toLowerCase() : '';
    if (sunscreenTyped.length === SUNSCREEN_WORD.length) {
      sunscreenTyped = '';
      sunscreen = !sunscreen;
      try { window.localStorage.setItem(SUNSCREEN_KEY, sunscreen ? '1' : '0'); } catch { /* ignore */ }
      if (!sunscreen) state.obstacles = state.obstacles.filter((o) => o.kind !== 'gull');
      ensureAudio();
      sfx.ding();
    }
    return inSequence && matched;
  }

  // Obstacle catalog. w/h are hitbox sizes; y is offset above ground.
  const OBSTACLES = {
    palmSmall:  { w: 26, h: 48, y: 0, kind: 'palm' },
    palmBig:    { w: 34, h: 70, y: 0, kind: 'palm' },
    palmCluster:{ w: 62, h: 56, y: 0, kind: 'palm' },
    crab:      { w: 28, h: 22, y: 0, kind: 'palm' },    // low beach hazard
    gullLow:    { w: 38, h: 24, y: 12, kind: 'gull' },   // jump over
    gullHigh:   { w: 38, h: 24, y: 38, kind: 'gull' },   // duck under
  };

  // ---------- DOM ----------
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');
  const scoreValue = document.getElementById('score-value');
  const bestValue = document.getElementById('best-value');
  const pauseBtn = document.getElementById('pause-btn');
  const muteBtn = document.getElementById('mute-btn');

  // ---------- Deterministic RNG (for testable spawns) ----------
  let rngState = 1234567;
  function seedRng(s) { rngState = (s >>> 0) || 1234567; }
  function rand() {
    // xorshift32
    rngState ^= rngState << 13; rngState >>>= 0;
    rngState ^= rngState >> 17;
    rngState ^= rngState << 5; rngState >>>= 0;
    return rngState / 4294967296;
  }
  const randRange = (a, b) => a + rand() * (b - a);

  // ---------- Safe storage (survives file://, sandboxed iframes, private mode) ----------
  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }
  function storageSet(key, val) {
    try { window.localStorage.setItem(key, val); } catch { /* ignore */ }
  }

  // ---------- State ----------
  const state = {
    phase: 'ready',          // ready | playing | paused | over
    time: 0,                 // seconds since run start (paused-safe)
    speed: SPEED_START,
    dist: 0,                 // px scrolled
    score: 0,
    best: Number(storageGet(SAVE_KEY)) || 0,
    milestone: 0,            // last milestone hit
    flashT: 0,               // milestone flash timer
    obstacles: [],
    nextGap: 420,            // px until next spawn
    gullsUnlocked: false,
    bigsUnlocked: false,
    deathReason: '',
  };

  const player = {
    y: GROUND_Y,             // feet
    vy: 0,
    onGround: true,
    ducking: false,
    legPhase: 0,             // run cycle
    jumpHeld: false,
  };

  // Decorative layers (positions scroll with parallax factors)
  const clouds = [];
  const gullsBg = [];        // distant background seagulls
  for (let i = 0; i < 5; i++) {
    clouds.push({ x: randRange(0, W), y: randRange(20, 110), s: randRange(0.7, 1.4), f: randRange(0.12, 0.25) });
  }
  for (let i = 0; i < 3; i++) {
    gullsBg.push({ x: randRange(0, W), y: randRange(40, 100), f: randRange(0.3, 0.45), ph: randRange(0, 6) });
  }
  const sandSpeckles = [];
  for (let i = 0; i < 60; i++) {
    sandSpeckles.push({ x: randRange(0, W), y: randRange(GROUND_Y + 8, H - 6), r: randRange(1, 2.4) });
  }

  // ---------- Audio ----------
  let audioCtx = null;
  let muted = storageGet(MUTE_KEY) === '1';
  function ensureAudio() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch { audioCtx = null; }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      try {
        const res = audioCtx.resume();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch { /* ignore */ }
    }
  }
  function beep(freq, dur, type = 'square', gain = 0.05, slide = 0) {
    if (muted || !audioCtx) return;
    try {
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g);
      g.connect(audioCtx.destination);
      osc.start(t); osc.stop(t + dur + 0.02);
    } catch { /* ignore */ }
  }
  const sfx = {
    jump: () => beep(300, 0.14, 'square', 0.045, 240),
    duck: () => beep(220, 0.06, 'triangle', 0.03, -60),
    ding: () => { beep(880, 0.09, 'square', 0.05); setTimeout(() => beep(1174, 0.12, 'square', 0.05), 90); },
    hit: () => beep(160, 0.3, 'sawtooth', 0.07, -110),
    ui: () => beep(520, 0.07, 'triangle', 0.04, 120),
  };

  // ---------- Mute / pause UI ----------
  function refreshMuteBtn() { muteBtn.textContent = muted ? '🔇' : '🔊'; }
  function toggleMute() {
    muted = !muted;
    storageSet(MUTE_KEY, muted ? '1' : '0');
    refreshMuteBtn();
    if (!muted) { ensureAudio(); sfx.ui(); }
  }
  refreshMuteBtn();

  function showOverlay(title, text, btnLabel) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayButton.textContent = btnLabel;
    overlay.classList.remove('hidden');
  }
  function hideOverlay() { overlay.classList.add('hidden'); }

  function togglePause() {
    if (state.phase === 'playing') {
      state.phase = 'paused';
      pauseBtn.textContent = 'Resume';
      showOverlay('Paused', 'The tide can wait. Catch your breath.', 'Resume');
    } else if (state.phase === 'paused') {
      state.phase = 'playing';
      pauseBtn.textContent = 'Pause';
      hideOverlay();
    }
  }

  // ---------- Run control ----------
  let runStartBest = 0; // best at the start of the current run
  function reset(seed = Date.now()) {
    seedRng(seed);
    state.phase = 'ready';
    state.time = 0;
    state.speed = SPEED_START;
    state.dist = 0;
    state.score = 0;
    runStartBest = state.best; // snapshot before the run for record checks (a tie is NOT a record)
    state.milestone = 0;
    state.flashT = 0;
    state.obstacles.length = 0;
    state.nextGap = 420;
    state.gullsUnlocked = false;
    state.bigsUnlocked = false;
    state.deathReason = '';
    player.y = GROUND_Y;
    player.vy = 0;
    player.onGround = true;
    player.ducking = false;
    player.legPhase = 0;
    player.jumpHeld = false;
    scoreValue.textContent = '0';
    bestValue.textContent = String(state.best);
  }

  function start() {
    ensureAudio();
    reset(Date.now());
    state.phase = 'playing';
    pauseBtn.textContent = 'Pause';
    hideOverlay();
    sfx.ui();
  }

  function gameOver(reason) {
    state.phase = 'over';
    state.deathReason = reason;
    sfx.hit();
    if (state.score > state.best) {
      state.best = state.score;
      storageSet(SAVE_KEY, String(state.best));
    }
    bestValue.textContent = String(state.best);
    // Sync the HUD pill to the final score: the collision frame calls gameOver
    // before stepOnce's HUD update, leaving the pill behind (BUG-FLAM-3).
    scoreValue.textContent = String(state.score);
    const isRecord = state.score > runStartBest && state.score > 0;
    showOverlay(
      'Wipeout!',
      `${reason === 'gull' ? 'A seagull body-slammed you' : 'You ate the sand'} — ` +
      `score ${state.score}${isRecord ? ' · new beach record!' : ` · best ${state.best}`}`,
      'Play Again'
    );
  }

  // ---------- Obstacles ----------
  function addObstacle(type, extraY = 0) {
    const def = OBSTACLES[type];
    state.obstacles.push({
      type,
      kind: def.kind,
      x: W + 40,
      w: def.w,
      h: def.h,
      yOff: def.y + extraY,     // height of hitbox bottom above ground
      ph: randRange(0, Math.PI * 2), // wing flap / frond sway phase
    });
  }

  function pickObstacleType() {
    const pool = ['palmSmall'];
    if (state.bigsUnlocked) pool.push('palmBig', 'palmCluster', 'palmSmall');
    if (state.gullsUnlocked) pool.push('gullLow', 'gullHigh');
    if (sunscreen) {
      // Seagulls are on strike — palms only.
      const palms = pool.filter((t) => t.indexOf('palm') === 0);
      return palms[Math.floor(rand() * palms.length)];
    }
    return pool[Math.floor(rand() * pool.length)];
  }

  function spawnWave() {
    let type = pickObstacleType();
    addObstacle(type);
    // Occasional paired palm for variety at higher speeds.
    if (state.score > 350 && type === 'palmSmall' && rand() < 0.25) {
      const last = state.obstacles[state.obstacles.length - 1];
      addObstacle('palmSmall');
      last.x += 56; // push first one left a touch so they read as a pair
    }
  }

  // ---------- Player actions ----------
  function pressJump() {
    player.jumpHeld = true;
    if (state.phase !== 'playing') return;
    if (player.onGround) {
      player.vy = JUMP_VY;
      player.onGround = false;
      player.ducking = false;
      sfx.jump();
    }
  }
  function releaseJump() {
    player.jumpHeld = false;
    if (player.vy < 0) player.vy *= JUMP_CUT; // variable jump height
  }
  function setDuck(on) {
    if (on && state.phase === 'playing' && !player.ducking) sfx.duck();
    player.ducking = on;
  }

  // ---------- Collision ----------
  function playerBox() {
    const w = player.ducking && player.onGround ? 44 : 30;
    const h = player.ducking && player.onGround ? 30 : 56;
    return { x: PLAYER_X - w / 2 + 3, y: player.y - h + 4, w: w - 6, h: h - 6 };
  }
  function obstacleBox(o) {
    // Slightly forgiving: shrink each box by a few px.
    return { x: o.x + 4, y: GROUND_Y - o.yOff - o.h + 4, w: o.w - 8, h: o.h - 8 };
  }
  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  // ---------- Core step (also used headlessly by the smoke test) ----------
  function stepOnce(dt) {
    if (state.phase !== 'playing') return;
    state.time += dt;

    // Speed & distance
    state.speed = Math.min(SPEED_MAX, state.speed + SPEED_RAMP * dt);
    state.dist += state.speed * dt;
    state.score = Math.floor(state.dist / 10);

    // Milestone ding + flash
    const mile = Math.floor(state.score / MILESTONE);
    if (mile > state.milestone) {
      state.milestone = mile;
      state.flashT = 0.5;
      sfx.ding();
    }
    if (state.flashT > 0) state.flashT -= dt;

    // Unlocks
    if (!state.gullsUnlocked && state.score >= 150) state.gullsUnlocked = true;
    if (!state.bigsUnlocked && state.score >= 60) state.bigsUnlocked = true;

    // Player physics
    if (!player.onGround) {
      let g = GRAVITY;
      if (player.ducking) g += FAST_FALL;
      player.vy += g * dt;
      player.y += player.vy * dt;
      if (player.y >= GROUND_Y) {
        player.y = GROUND_Y;
        player.vy = 0;
        player.onGround = true;
      }
    }
    player.legPhase += dt * (state.speed / 34);

    // Spawn obstacles
    state.nextGap -= state.speed * dt;
    if (state.nextGap <= 0) {
      spawnWave();
      // Gap scales with speed so reaction time stays roughly constant.
      const base = state.speed * 0.62;
      state.nextGap = base + randRange(60, state.speed * 0.75);
    }

    // Move obstacles & collide
    const pb = playerBox();
    for (let i = state.obstacles.length - 1; i >= 0; i--) {
      const o = state.obstacles[i];
      o.x -= state.speed * dt;
      if (o.x + o.w < -60) { state.obstacles.splice(i, 1); continue; }
      if (overlaps(pb, obstacleBox(o))) {
        gameOver(o.kind === 'gull' ? 'gull' : 'palm');
        return;
      }
    }

    // HUD
    scoreValue.textContent = String(state.score);
  }

  // ---------- Drawing helpers ----------
  function lerp(a, b, t) { return a + (b - a) * t; }
  function lerpColor(c1, c2, t) {
    return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`;
  }

  // Night factor: 0 = day, 1 = night, smooth transitions.
  function nightFactor() {
    const cyc = (state.score % NIGHT_EVERY) / NIGHT_EVERY;
    // Night in the second half of each cycle, ramping at the edges.
    if (cyc < 0.55) return 0;
    if (cyc < 0.65) return (cyc - 0.55) / 0.1;
    if (cyc < 0.9) return 1;
    return 1 - (cyc - 0.9) / 0.1;
  }

  function drawSky(nf) {
    const topDay = [143, 216, 242], topNight = [27, 36, 80];
    const botDay = [253, 238, 203], botNight = [60, 74, 126];
    const grad = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    grad.addColorStop(0, lerpColor(topDay, topNight, nf));
    grad.addColorStop(1, lerpColor(botDay, botNight, nf));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, GROUND_Y);

    // Sun / moon
    ctx.beginPath();
    ctx.arc(W - 110, 62, 26, 0, Math.PI * 2);
    ctx.fillStyle = nf < 0.5 ? '#ffd75e' : '#e8ecff';
    ctx.globalAlpha = 0.95;
    ctx.fill();
    if (nf >= 0.5) {
      // crater hint on the moon
      ctx.fillStyle = 'rgba(160,170,210,0.6)';
      ctx.beginPath(); ctx.arc(W - 118, 56, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(W - 103, 70, 3.4, 0, Math.PI * 2); ctx.fill();
      // stars
      ctx.fillStyle = `rgba(255,255,255,${0.7 * nf})`;
      for (let i = 0; i < 24; i++) {
        const sx = (i * 137 + 61) % W;
        const sy = (i * 71 + 23) % 130 + 8;
        ctx.fillRect(sx, sy, 2, 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawCloud(x, y, s, alpha) {
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 26 * s, 11 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 18 * s, y - 6 * s, 16 * s, 9 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 18 * s, y - 3 * s, 14 * s, 8 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawOcean(nf) {
    // Ocean band above the sand
    const oy = GROUND_Y - 34;
    const grad = ctx.createLinearGradient(0, oy, 0, GROUND_Y);
    if (nf < 0.5) { grad.addColorStop(0, '#39b6d9'); grad.addColorStop(1, '#1d7fa5'); }
    else { grad.addColorStop(0, '#27467e'); grad.addColorStop(1, '#152a52'); }
    ctx.fillStyle = grad;
    ctx.fillRect(0, oy, W, 34);

    // Animated wave crests
    ctx.strokeStyle = nf < 0.5 ? 'rgba(255,255,255,0.55)' : 'rgba(180,200,255,0.35)';
    ctx.lineWidth = 2;
    for (let row = 0; row < 2; row++) {
      const wy = oy + 10 + row * 12;
      const off = (state.dist * (0.5 + row * 0.2)) % 40;
      ctx.beginPath();
      for (let x = -40; x <= W + 40; x += 40) {
        const px = x - off;
        ctx.moveTo(px, wy);
        ctx.quadraticCurveTo(px + 10, wy - 4, px + 20, wy);
      }
      ctx.stroke();
    }
  }

  function drawSand(nf) {
    const grad = ctx.createLinearGradient(0, GROUND_Y, 0, H);
    if (nf < 0.5) { grad.addColorStop(0, '#f6d8a8'); grad.addColorStop(1, '#e2b877'); }
    else { grad.addColorStop(0, '#a08a68'); grad.addColorStop(1, '#7d6a4e'); }
    ctx.fillStyle = grad;
    ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);

    // Foam line at the water's edge
    ctx.fillStyle = nf < 0.5 ? 'rgba(255,255,255,0.8)' : 'rgba(200,215,255,0.5)';
    const foamOff = (state.dist * 0.9) % 60;
    for (let x = -60; x < W + 60; x += 60) {
      ctx.beginPath();
      ctx.ellipse(x - foamOff, GROUND_Y + 3, 20, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Speckles
    ctx.fillStyle = nf < 0.5 ? 'rgba(140,100,60,0.35)' : 'rgba(60,45,30,0.4)';
    for (const s of sandSpeckles) {
      const sx = (s.x - state.dist * 0.98) % W;
      ctx.beginPath();
      ctx.arc(sx < 0 ? sx + W : sx, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPalm(o, nf) {
    const bx = o.x + o.w / 2;
    const topY = GROUND_Y - o.h;
    const sway = Math.sin(state.time * 2 + o.ph) * 2.5;

    // Trunk (slightly curved)
    ctx.strokeStyle = nf < 0.5 ? '#9a6a3f' : '#6b4a2e';
    ctx.lineWidth = Math.max(5, o.w * 0.22);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, GROUND_Y);
    ctx.quadraticCurveTo(bx + sway * 1.5, GROUND_Y - o.h * 0.55, bx + sway * 2, topY + 12);
    ctx.stroke();
    // Trunk rings
    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 3; i++) {
      const ry = GROUND_Y - (o.h - 12) * (i / 4);
      ctx.beginPath();
      ctx.moveTo(bx - o.w * 0.12 + sway * i * 0.4, ry);
      ctx.lineTo(bx + o.w * 0.12 + sway * i * 0.4, ry);
      ctx.stroke();
    }

    // Fronds
    const fx = bx + sway * 2, fy = topY + 12;
    ctx.strokeStyle = nf < 0.5 ? '#2f9e57' : '#1f6b3c';
    ctx.fillStyle = nf < 0.5 ? '#3cb96a' : '#27824b';
    ctx.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI / 2 + (i - 2.5) * 0.55 + Math.sin(state.time * 1.6 + o.ph) * 0.05;
      const len = o.w * 0.95;
      const ex = fx + Math.cos(ang) * len;
      const ey = fy + Math.sin(ang) * len * 0.85 + 8;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.quadraticCurveTo(fx + Math.cos(ang) * len * 0.6, fy + Math.sin(ang) * len * 0.5 - 4, ex, ey);
      ctx.stroke();
    }
    // Coconuts
    ctx.fillStyle = nf < 0.5 ? '#6d4c2f' : '#4a331f';
    ctx.beginPath(); ctx.arc(fx - 4, fy + 4, 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(fx + 4, fy + 6, 3.4, 0, Math.PI * 2); ctx.fill();
  }

  function drawCluster(o, nf) {
    // Three small palms sharing one hitbox
    const base = { w: 26, h: 52, yOff: 0, ph: o.ph, x: o.x };
    drawPalm({ ...base, x: o.x }, nf);
    drawPalm({ ...base, x: o.x + 20, h: 44, ph: o.ph + 1 }, nf);
    drawPalm({ ...base, x: o.x + 38, ph: o.ph + 2 }, nf);
  }

  function drawGull(o, nf, isBg = false) {
    const cx = o.x + (isBg ? 0 : o.w / 2);
    const cy = isBg ? o.y : GROUND_Y - o.yOff - o.h / 2;
    const flap = Math.sin(state.time * 9 + o.ph) * 7;
    const body = isBg ? 'rgba(255,255,255,0.5)' : (nf < 0.5 ? '#ffffff' : '#c9d2ec');
    const tip = isBg ? 'rgba(200,205,220,0.5)' : (nf < 0.5 ? '#8b93a8' : '#6d7693');

    ctx.strokeStyle = body;
    ctx.lineWidth = isBg ? 2 : 3.5;
    ctx.lineCap = 'round';
    // Wings
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy - flap);
    ctx.quadraticCurveTo(cx - 6, cy + 3, cx, cy);
    ctx.quadraticCurveTo(cx + 6, cy + 3, cx + 16, cy - flap);
    ctx.stroke();
    if (isBg) return;
    // Body + head + beak
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, 11, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 11, cy - 2, 4.5, 0, Math.PI * 2);
    ctx.fill();
    // Wing tips (grey)
    ctx.strokeStyle = tip;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy - flap);
    ctx.lineTo(cx - 11, cy - flap + 2);
    ctx.moveTo(cx + 16, cy - flap);
    ctx.lineTo(cx + 11, cy - flap + 2);
    ctx.stroke();
    // Beak
    ctx.fillStyle = '#f5a623';
    ctx.beginPath();
    ctx.moveTo(cx + 15, cy - 2);
    ctx.lineTo(cx + 21, cy - 0.5);
    ctx.lineTo(cx + 15, cy + 1);
    ctx.closePath();
    ctx.fill();
    // Eye
    ctx.fillStyle = '#222';
    ctx.beginPath(); ctx.arc(cx + 12, cy - 3, 1.2, 0, Math.PI * 2); ctx.fill();
  }

  function drawFlamingo(nf) {
    const px = PLAYER_X;
    const feet = player.y;
    const ducking = player.ducking && player.onGround;
    const air = !player.onGround;
    const bob = player.onGround ? Math.sin(player.legPhase * 2) * 1.5 : 0;
    const bodyY = feet - (ducking ? 16 : 34) + bob;

    const pink = '#ff7fa8';
    const pinkDark = '#e8537f';

    if (sunscreen) {
      ctx.save();
      ctx.shadowColor = '#ffd75e';
      ctx.shadowBlur = 18;
    }

    ctx.lineCap = 'round';

    // Legs
    ctx.strokeStyle = pinkDark;
    ctx.lineWidth = 3;
    if (ducking) {
      // tucked legs
      ctx.beginPath();
      ctx.moveTo(px - 4, feet - 8); ctx.lineTo(px - 10, feet);
      ctx.moveTo(px + 4, feet - 8); ctx.lineTo(px + 12, feet);
      ctx.stroke();
    } else if (air) {
      // trailing legs in a streamlined pose
      ctx.beginPath();
      ctx.moveTo(px - 2, bodyY + 10); ctx.lineTo(px - 16, feet - 6);
      ctx.moveTo(px + 2, bodyY + 10); ctx.lineTo(px - 8, feet - 2);
      ctx.stroke();
    } else {
      // running cycle
      const p = player.legPhase;
      const l1 = Math.sin(p), l2 = Math.sin(p + Math.PI);
      ctx.beginPath();
      ctx.moveTo(px - 2, bodyY + 12);
      ctx.lineTo(px - 2 + l1 * 9, feet - Math.max(0, l1) * 6);
      ctx.moveTo(px + 2, bodyY + 12);
      ctx.lineTo(px + 2 + l2 * 9, feet - Math.max(0, l2) * 6);
      ctx.stroke();
    }

    // Body
    ctx.fillStyle = pink;
    ctx.beginPath();
    if (ducking) ctx.ellipse(px, bodyY + 2, 22, 10, -0.08, 0, Math.PI * 2);
    else ctx.ellipse(px - 2, bodyY + 4, 17, 12, -0.15, 0, Math.PI * 2);
    ctx.fill();
    // Tail feathers
    ctx.fillStyle = pinkDark;
    ctx.beginPath();
    ctx.moveTo(px - 17, bodyY + (ducking ? 0 : 2));
    ctx.lineTo(px - 27, bodyY - 6);
    ctx.lineTo(px - 18, bodyY + 8);
    ctx.closePath();
    ctx.fill();
    // Wing detail
    ctx.strokeStyle = pinkDark;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(px - 3, bodyY + 4, ducking ? 13 : 10, ducking ? 5 : 7, -0.15, Math.PI * 0.9, Math.PI * 1.9);
    ctx.stroke();

    // Neck + head
    ctx.strokeStyle = pink;
    ctx.lineWidth = 5;
    ctx.beginPath();
    if (ducking) {
      ctx.moveTo(px + 12, bodyY);
      ctx.quadraticCurveTo(px + 26, bodyY - 2, px + 30, bodyY + 2);
      ctx.stroke();
      // head
      ctx.fillStyle = pink;
      ctx.beginPath(); ctx.arc(px + 31, bodyY + 2, 5.5, 0, Math.PI * 2); ctx.fill();
    } else if (air) {
      ctx.moveTo(px + 8, bodyY);
      ctx.quadraticCurveTo(px + 20, bodyY - 16, px + 24, bodyY - 22);
      ctx.stroke();
      ctx.fillStyle = pink;
      ctx.beginPath(); ctx.arc(px + 25, bodyY - 24, 6, 0, Math.PI * 2); ctx.fill();
    } else {
      // S-curve neck, gentle bob
      ctx.moveTo(px + 8, bodyY + 2);
      ctx.quadraticCurveTo(px + 22, bodyY - 8, px + 16, bodyY - 20);
      ctx.quadraticCurveTo(px + 13, bodyY - 27, px + 20, bodyY - 29);
      ctx.stroke();
      ctx.fillStyle = pink;
      ctx.beginPath(); ctx.arc(px + 21, bodyY - 30, 6, 0, Math.PI * 2); ctx.fill();
    }

    // Beak (black tip)
    const hx = ducking ? px + 31 : (air ? px + 25 : px + 21);
    const hy = ducking ? bodyY + 2 : (air ? bodyY - 24 : bodyY - 30);
    ctx.fillStyle = '#f5a623';
    ctx.beginPath();
    ctx.moveTo(hx + 4, hy - 1);
    ctx.lineTo(hx + 13, hy + 2);
    ctx.lineTo(hx + 4, hy + 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2b2b2b';
    ctx.beginPath();
    ctx.moveTo(hx + 10, hy + 1.2);
    ctx.lineTo(hx + 13, hy + 2);
    ctx.lineTo(hx + 10, hy + 3.2);
    ctx.closePath();
    ctx.fill();

    // Eye
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(hx + 2.5, hy - 2.5, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#222';
    ctx.beginPath(); ctx.arc(hx + 3, hy - 2.5, 1.2, 0, Math.PI * 2); ctx.fill();

    // 😎 Secret: sunscreen mode gives the flamingo neon sunglasses
    if (sunscreen) {
      ctx.fillStyle = '#141428';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(hx - 2, hy - 5.5, 11, 6, 2);
      else ctx.rect(hx - 2, hy - 5.5, 11, 6);
      ctx.fill();
      ctx.strokeStyle = '#141428';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(hx - 2, hy - 4.5); ctx.lineTo(hx - 6, hy - 6); // arm back
      ctx.stroke();
      // lens glint
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx + 0.5, hy - 1.5); ctx.lineTo(hx + 3, hy - 4.5);
      ctx.stroke();
    }
    if (sunscreen) ctx.restore();
  }

  function draw(nf) {
    drawSky(nf);

    // Parallax clouds
    for (const c of clouds) {
      const cx = ((c.x - state.dist * c.f) % (W + 120) + W + 120) % (W + 120) - 60;
      drawCloud(cx, c.y, c.s, nf < 0.5 ? 0.85 : 0.35);
    }
    // Background seagulls
    for (const g of gullsBg) {
      const gx = ((g.x - state.dist * g.f) % (W + 80) + W + 80) % (W + 80) - 40;
      drawGull({ x: gx, y: g.y + Math.sin(state.time * 1.5 + g.ph) * 4, ph: g.ph }, nf, true);
    }

    drawOcean(nf);
    drawSand(nf);

    // Obstacles
    for (const o of state.obstacles) {
      if (o.type === 'palmCluster') drawCluster(o, nf);
      else if (o.kind === 'palm') drawPalm(o, nf);
      else drawGull(o, nf);
    }

    drawFlamingo(nf);

    // Milestone flash border
    if (state.flashT > 0) {
      ctx.strokeStyle = `rgba(255,255,255,${state.flashT})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, W - 4, H - 4);
    }
  }

  // ---------- Main loop ----------
  let lastT = 0;
  function frame(now) {
    const dt = lastT ? Math.max(0, Math.min(0.033, (now - lastT) / 1000)) : 0;
    lastT = now;
    stepOnce(dt);
    draw(nightFactor());
    requestAnimationFrame(frame);
  }

  // ---------- Input ----------
  function isJumpKey(e) {
    return e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW'
      || e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W';
  }
  function isDuckKey(e) {
    return e.code === 'ArrowDown' || e.code === 'KeyS'
      || e.key === 'ArrowDown' || e.key === 's' || e.key === 'S';
  }

  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key && e.key.length === 1 && /[a-z]/i.test(e.key) && handleSunscreenLetter(e.key)) return;
    if (isJumpKey(e)) {
      e.preventDefault();
      ensureAudio();
      if (state.phase === 'playing') pressJump();
      else if (state.phase === 'ready' || state.phase === 'over') start();
      else if (state.phase === 'paused') togglePause();
      return;
    }
    if ((e.code === 'Enter' || e.key === 'Enter') && state.phase !== 'playing') {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag !== 'A' && document.activeElement !== pauseBtn && document.activeElement !== muteBtn) {
        e.preventDefault();
        ensureAudio();
        if (state.phase === 'paused') togglePause();
        else start();
      }
      return;
    }
    if (isDuckKey(e)) {
      e.preventDefault();
      setDuck(true);
      return;
    }
    if (e.code === 'KeyP' || e.code === 'Escape' || e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
      togglePause();
    } else if (e.code === 'KeyM' || e.key === 'm' || e.key === 'M') {
      toggleMute();
    }
  });
  document.addEventListener('keyup', (e) => {
    if (isJumpKey(e)) releaseJump();
    if (isDuckKey(e)) setDuck(false);
  });

  // Touch / pointer: tap to jump, swipe down to duck.
  let touchY = null;
  let pointerActive = false;
  canvas.addEventListener('pointerdown', (e) => {
    ensureAudio();
    pointerActive = true;
    touchY = e.clientY;
    if (state.phase === 'ready' || state.phase === 'over') { start(); return; }
    if (state.phase === 'paused') { togglePause(); return; }
    pressJump();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (touchY !== null && e.clientY - touchY > 28) {
      setDuck(true);
      touchY = null;
    }
  });
  const endPointer = () => {
    if (!pointerActive) return;
    pointerActive = false;
    touchY = null;
    setDuck(false);
    releaseJump();
  };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  window.addEventListener('blur', () => {
    pointerActive = false;
    touchY = null;
    setDuck(false);
    releaseJump();
    if (state.phase === 'playing') togglePause(); // auto-pause on window blur (BUG-FLAM-1)
  });

  overlayButton.addEventListener('click', () => {
    overlayButton.blur();
    ensureAudio();
    if (state.phase === 'paused') togglePause();
    else start();
  });
  overlay.addEventListener('click', (e) => {
    if (e.target !== overlay) return;
    ensureAudio();
    if (state.phase === 'paused') togglePause();
    else start();
  });
  pauseBtn.addEventListener('click', () => { pauseBtn.blur(); togglePause(); });
  muteBtn.addEventListener('click', () => { muteBtn.blur(); toggleMute(); });

  // ---------- Boot ----------
  reset(20240614);
  bestValue.textContent = String(state.best);
  showOverlay(
    'Flamingo Beach',
    'Jump the palm trees, duck under the seagulls, and out-run the tide. ' +
    'Space to hop, ↓ to duck. Night falls every 900 points.',
    'Start Running'
  );
  requestAnimationFrame(frame);

  // ---------- Test hook ----------
  window.__flamingoRun = {
    state,
    player,
    SAVE_KEY,
    GROUND_Y,
    stepOnce,
    reset,
    start,
    pressJump,
    releaseJump,
    setDuck,
    togglePause,
    isMuted: () => muted,
    toggleMute,
    isSunscreen: () => sunscreen,
    setSunscreen: (on) => {
      sunscreen = !!on;
      try { window.localStorage.setItem(SUNSCREEN_KEY, sunscreen ? '1' : '0'); } catch { /* ignore */ }
      if (!sunscreen) state.obstacles = state.obstacles.filter((o) => o.kind !== 'gull');
    },
    addObstacle,
    clearObstacles: () => { state.obstacles.length = 0; },
    obstacleCount: () => state.obstacles.length,
    score: () => state.score,
    playerBox,
  };
})();