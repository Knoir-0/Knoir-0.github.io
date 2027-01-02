/* Gravity Well — unified neon gravity-slingshot & orbit-dodge arcade game (vanilla JS) */
(function () {
  'use strict';

  // Logical world is fixed at 900x600 with toroidal wrap-around; rendering scales to canvas.
  var W = 900;
  var H = 600;
  var RUSH_TIME = 60;
  var SHIP_R = 8;
  var THRUST = 490;            // px/s^2 from keyboard or pointer
  var MAX_SPEED = 450;         // speed cap
  var DUST_TARGET = 22;
  var HOOVER_R = 95;           // stardust inside this radius gets vacuumed toward the ship
  var DUST_POINTS = 10;
  var SURVIVAL_PTS_PER_SEC = 5;

  var WELL_INFL_R = 235;       // influence radius drawn / felt for wells
  var PULL_G = 2200;           // pull planet gravitational strength (scaled by r^2)
  var REP_PUSH = 1800000;      // repulsive strength on 900x600 arena
  var REP_BOUNCE_SPEED = 270;  // minimum outward kick when hitting a repulsor core
  var WELL_LIFE = 18;          // seconds for timed repulsor anomalies
  var MAX_PULL_WELLS = 4;
  var MAX_PUSH_WELLS = 2;
  var PUSH_EVERY = 9.0;        // seconds between timed repulsor spawns
  var SPAWN_SAFE = 175;        // min distance from ship on spawns

  var ASTRO_R_MIN = 11;
  var ASTRO_R_MAX = 21;
  var ASTRO_MAX_SPEED = 240;
  var GRAZE_DIST = SHIP_R + 30;
  var GRAZE_BONUS = 15;
  var GRAZE_CD = 1.0;
  var GRAZE_COMBO_WINDOW = 3.5;
  var GRAZE_FLASH = 0.4;
  var SPAWN_SHIELD = 2.0;      // seconds of invulnerability at run start

  var BEST_KEYS = {
    endless: 'gravityWellBest_endless',
    rush: 'gravityWellBest_rush'
  };
  var LEGACY_KEYS = {
    endless: 'orbitDodgeBest_v1',
    rush: 'gravityWellBest'
  };
  var SFX_KEY = 'gravityWellMuted_v1';

  var MODE_DESCS = {
    endless:
      'Survive the void as long as you can. Ride cyan gravity planets (deadly cores), ' +
      'bounce off coral repulsors, hoover stardust, and graze asteroids for combo bonuses.',
    rush:
      '60 seconds on the clock. Slingshot past cyan planets and asteroids, vacuum golden ' +
      'stardust, and chain close asteroid grazes for a massive score.'
  };

  var canvas = document.getElementById('gw-canvas');
  var ctx = canvas.getContext('2d');
  var scoreEl = document.getElementById('gw-score');
  var timerEl = document.getElementById('gw-timer');
  var bestEl = document.getElementById('gw-best');
  var muteBtn = document.getElementById('gw-mute-btn');
  var startOverlay = document.getElementById('gw-start-overlay');
  var overOverlay = document.getElementById('gw-over-overlay');
  var overTitle = document.getElementById('gw-over-title');
  var finalScoreEl = document.getElementById('gw-final-score');
  var finalBestEl = document.getElementById('gw-final-best');
  var finalMetaEl = document.getElementById('gw-final-meta');
  var newBestEl = document.getElementById('gw-new-best');
  var modeDescEl = document.getElementById('gw-mode-desc');
  var modeButtons = Array.prototype.slice.call(document.querySelectorAll('.gw-mode-btn'));

  // ----- state -----
  var mode = 'endless'; // 'endless' | 'rush'
  var state = 'start';  // 'start' | 'playing' | 'dying' | 'over'
  var paused = false;
  var pausedBy = null;  // 'blur' | 'hidden' | 'key'
  var deathReason = 'Game Over';

  var ship, wells, astros, dust, particles, floaters, stars, trail;
  var score, dustCollected, grazeCount, bestCombo;
  var elapsed, timeLeft, shield, gravMult, dustMilestone;
  var astroTimer, pushTimer;
  var grazeFlash, grazeCombo, grazeComboT;
  var dyingT = 0;
  var shakeT = 0;
  var repulseSfxCd = 0;
  var lastTime = 0;

  var input = {
    up: false,
    down: false,
    left: false,
    right: false,
    pointer: false,
    px: W / 2,
    py: H / 2 - 100
  };
  var pointerHeld = false; // true while a pointer/touch is physically down (BUG-GW-3)

  var bests = {
    endless: loadBest('endless'),
    rush: loadBest('rush')
  };

  // ----- persistence -----
  function loadBest(m) {
    try {
      var cur = parseInt(localStorage.getItem(BEST_KEYS[m]), 10) || 0;
      var legacy = parseInt(localStorage.getItem(LEGACY_KEYS[m]), 10) || 0;
      return Math.max(cur, legacy);
    } catch (e) {
      return 0;
    }
  }

  function saveBest(m, v) {
    try {
      localStorage.setItem(BEST_KEYS[m], String(v));
    } catch (e) { /* ignore */ }
  }

  function loadMuted() {
    try {
      var v = localStorage.getItem(SFX_KEY);
      if (v !== null) return v === '1';
      return localStorage.getItem('orbitDodgeMuted_v1') === '1';
    } catch (e) {
      return false;
    }
  }

  // ----- audio (WebAudio synth, lazily initialized, mute-persisted) -----
  var audioCtx = null;
  var muted = loadMuted();
  var sfxCount = 0;
  var hum = null;
  var humRunning = false;

  function ensureAudio() {
    if (muted) return;
    try {
      if (!audioCtx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtx = new AC();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {
      audioCtx = null;
    }
  }

  function tone(freq, dur, type, vol, slideTo) {
    if (muted || !audioCtx) return;
    dur = dur || 0.12;
    type = type || 'sine';
    vol = vol || 0.06;
    try {
      var t0 = audioCtx.currentTime;
      var o = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g);
      g.connect(audioCtx.destination);
      o.start(t0);
      o.stop(t0 + dur + 0.02);
      sfxCount++;
    } catch (e) { /* ignore */ }
  }

  function humOn() {
    if (muted || !audioCtx) return;
    try {
      if (!hum) {
        var osc = audioCtx.createOscillator();
        var filt = audioCtx.createBiquadFilter();
        var g = audioCtx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = 56;
        filt.type = 'lowpass';
        filt.frequency.value = 230;
        g.gain.value = 0;
        osc.connect(filt);
        filt.connect(g);
        g.connect(audioCtx.destination);
        osc.start();
        hum = { osc: osc, gain: g };
      }
      hum.gain.gain.setTargetAtTime(0.045, audioCtx.currentTime, 0.05);
      humRunning = true;
    } catch (e) { /* ignore */ }
  }

  function humOff() {
    humRunning = false;
    if (hum && audioCtx) {
      try { hum.gain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.04); } catch (e) { /* ignore */ }
    }
  }

  function sfxDust() {
    var notes = [523.25, 587.33, 659.25, 783.99, 880];
    var f = notes[dustCollected % notes.length];
    tone(f, 0.09, 'sine', 0.045, f * 1.15);
  }

  function sfxGraze(combo) {
    var semis = Math.min(Math.max(combo - 1, 0), 12);
    tone(440 * Math.pow(2, semis / 12), 0.14, 'triangle', 0.085);
  }

  function sfxRepulse() {
    if (repulseSfxCd > 0) return;
    repulseSfxCd = 0.18;
    tone(220, 0.16, 'triangle', 0.075, 520);
  }

  function sfxWellSpawn(kind) {
    tone(kind === 'pull' ? 280 : 520, 0.18, 'sine', 0.045, kind === 'pull' ? 500 : 280);
  }

  function sfxWellExpire() {
    tone(410, 0.18, 'sine', 0.035, 200);
  }

  function sfxCrash() {
    tone(190, 0.48, 'sawtooth', 0.095, 42);
  }

  function syncMuteBtn() {
    if (muteBtn) muteBtn.textContent = muted ? '🔇' : '🔊';
  }

  function toggleMute(force) {
    muted = force !== undefined ? !!force : !muted;
    try { localStorage.setItem(SFX_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (muted) {
      humOff();
    } else {
      ensureAudio();
      if (state === 'playing' && !paused && isThrusting()) humOn();
    }
    syncMuteBtn();
    return muted;
  }

  // ----- math & toroidal wrap helpers -----
  function rand(a, b) { return a + Math.random() * (b - a); }

  function wrapDx(ax, bx) {
    var d = bx - ax;
    if (d > W / 2) d -= W;
    if (d < -W / 2) d += W;
    return d;
  }

  function wrapDy(ay, by) {
    var d = by - ay;
    if (d > H / 2) d -= H;
    if (d < -H / 2) d += H;
    return d;
  }

  function wrapBody(b) {
    if (b.x < 0) b.x += W; else if (b.x >= W) b.x -= W;
    if (b.y < 0) b.y += H; else if (b.y >= H) b.y -= H;
  }

  function forWrapped(x, y, margin, fn) {
    var xs = [x];
    var ys = [y];
    if (x < margin) xs.push(x + W);
    if (x > W - margin) xs.push(x - W);
    if (y < margin) ys.push(y + H);
    if (y > H - margin) ys.push(y - H);
    for (var i = 0; i < xs.length; i++) {
      for (var j = 0; j < ys.length; j++) {
        fn(xs[i], ys[j]);
      }
    }
  }

  function clearAllInputs() {
    input.up = false;
    input.down = false;
    input.left = false;
    input.right = false;
    input.pointer = false;
  }

  function isThrusting() {
    return !!(input.up || input.down || input.left || input.right || input.pointer);
  }

  // ----- mode switching -----
  function setMode(nextMode) {
    if (nextMode !== 'endless' && nextMode !== 'rush') return mode;
    mode = nextMode;
    for (var i = 0; i < modeButtons.length; i++) {
      var btn = modeButtons[i];
      var active = btn.getAttribute('data-mode') === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (modeDescEl) modeDescEl.textContent = MODE_DESCS[mode];
    bestEl.textContent = String(bests[mode]);
    if (state === 'start') {
      timerEl.textContent = mode === 'rush' ? String(RUSH_TIME) : '0.0s';
      timerEl.classList.remove('gw-timer-low');
    }
    return mode;
  }

  // ----- setup & spawning -----
  function makeStars() {
    var arr = [];
    for (var i = 0; i < 95; i++) {
      arr.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: rand(0.4, 1.6),
        depth: rand(0.25, 1),
        tw: Math.random() * Math.PI * 2
      });
    }
    return arr;
  }

  function tooCloseToWell(x, y, pad) {
    for (var i = 0; i < wells.length; i++) {
      var w = wells[i];
      var dx = wrapDx(w.x, x);
      var dy = wrapDy(w.y, y);
      if (Math.hypot(dx, dy) < w.r + pad) return true;
    }
    return false;
  }

  function safePointFromShip(minDist, edgePad) {
    edgePad = edgePad || 24;
    for (var tries = 0; tries < 50; tries++) {
      var x = rand(edgePad, W - edgePad);
      var y = rand(edgePad, H - edgePad);
      var dx = wrapDx(ship.x, x);
      var dy = wrapDy(ship.y, y);
      if (Math.hypot(dx, dy) >= minDist) return { x: x, y: y };
    }
    return {
      x: (ship.x + W / 2) % W,
      y: (ship.y + H / 2) % H
    };
  }

  function makeDust() {
    var d = { x: 0, y: 0, tw: Math.random() * Math.PI * 2 };
    var tries = 0;
    do {
      d.x = rand(24, W - 24);
      d.y = rand(24, H - 24);
      tries++;
    } while (tries < 40 && tooCloseToWell(d.x, d.y, 40));
    return d;
  }

  function spawnWell(kind, opts) {
    opts = opts || {};
    var isPush = kind === 'push';
    var r = opts.r !== undefined ? opts.r : (isPush ? rand(18, 24) : rand(20, 36));
    var x = opts.x;
    var y = opts.y;
    if (x === undefined || y === undefined) {
      var found = null;
      for (var tries = 0; tries < 60; tries++) {
        var cx = rand(r + 48, W - r - 48);
        var cy = rand(r + 48, H - r - 48);
        var distShip = Math.hypot(wrapDx(ship.x, cx), wrapDy(ship.y, cy));
        if (distShip >= SPAWN_SAFE && !tooCloseToWell(cx, cy, r + 95)) {
          found = { x: cx, y: cy };
          break;
        }
      }
      if (!found) found = safePointFromShip(SPAWN_SAFE, r + 48);
      x = found.x;
      y = found.y;
    }
    var well = {
      x: x,
      y: y,
      kind: isPush ? 'push' : 'pull',
      r: r,
      hue: isPush ? 345 : (Math.random() < 0.7 ? 190 : 210),
      spin: rand(0, Math.PI * 2),
      age: 0,
      life: opts.life !== undefined ? opts.life : (isPush ? WELL_LIFE : Infinity),
      maxLife: isPush ? WELL_LIFE : Infinity
    };
    wells.push(well);
    if (state === 'playing') sfxWellSpawn(well.kind);
    return well;
  }

  function spawnAstro(opts) {
    opts = opts || {};
    var maxAstros = mode === 'endless' ? 12 : 9;
    if (!opts.force && astros.length >= maxAstros) return null;
    var p = (opts.x !== undefined && opts.y !== undefined)
      ? { x: opts.x, y: opts.y }
      : safePointFromShip(160, 20);
    var r = opts.r !== undefined ? opts.r : rand(ASTRO_R_MIN, ASTRO_R_MAX);
    var speed = rand(38, 92) + Math.min(65, elapsed * 1.1);
    var ang = Math.random() * Math.PI * 2;
    var astro = {
      x: p.x,
      y: p.y,
      vx: opts.vx !== undefined ? opts.vx : Math.cos(ang) * speed,
      vy: opts.vy !== undefined ? opts.vy : Math.sin(ang) * speed,
      r: r,
      rot: rand(0, Math.PI * 2),
      rotSpeed: rand(-1.4, 1.4),
      seed: rand(0, Math.PI * 2),
      grazed: false,
      grazeCd: 0
    };
    astros.push(astro);
    return astro;
  }

  function burst(x, y, rgb, n) {
    n = n || 10;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = rand(28, 170);
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: rand(0.25, 0.65),
        maxLife: 0.65,
        color: rgb,
        r: rand(1.0, 2.4)
      });
    }
  }

  function countWells(kind) {
    var n = 0;
    for (var i = 0; i < wells.length; i++) {
      if (wells[i].kind === kind) n++;
    }
    return n;
  }

  function reset() {
    ship = { x: W / 2, y: H / 2, vx: 0, vy: 0, angle: -Math.PI / 2 };
    wells = [];
    astros = [];
    dust = [];
    particles = [];
    floaters = [];
    trail = [];
    stars = makeStars();

    score = 0;
    dustCollected = 0;
    grazeCount = 0;
    bestCombo = 0;
    elapsed = 0;
    timeLeft = RUSH_TIME;
    shield = SPAWN_SHIELD;
    gravMult = 1;
    dustMilestone = 0;
    astroTimer = mode === 'endless' ? 2.6 : 3.2;
    pushTimer = PUSH_EVERY;
    grazeFlash = 0;
    grazeCombo = 0;
    grazeComboT = 0;
    dyingT = 0;
    shakeT = 0;
    repulseSfxCd = 0;
    deathReason = 'Game Over';
    clearAllInputs();
    humOff();

    // Starter field: 2 cyan pull planets + 1 coral push repulsor + 3 asteroids + stardust
    spawnWell('pull');
    spawnWell('pull');
    spawnWell('push');
    for (var a = 0; a < 3; a++) spawnAstro({ force: true });
    for (var i = 0; i < DUST_TARGET; i++) dust.push(makeDust());

    syncHud();
    timerEl.classList.remove('gw-timer-low');
  }

  function syncHud() {
    scoreEl.textContent = String(Math.floor(score));
    bestEl.textContent = String(bests[mode]);
    if (mode === 'rush') {
      timerEl.textContent = String(Math.ceil(Math.max(0, timeLeft)));
      timerEl.classList.toggle('gw-timer-low', state === 'playing' && timeLeft <= 10);
    } else {
      timerEl.textContent = elapsed.toFixed(1) + 's';
      timerEl.classList.remove('gw-timer-low');
    }
  }

  // ----- game flow -----
  function startGame() {
    ensureAudio();
    reset();
    state = 'playing';
    paused = false;
    pausedBy = null;
    startOverlay.classList.add('gw-hidden');
    overOverlay.classList.add('gw-hidden');
    newBestEl.classList.add('gw-hidden');
    syncHud();
    lastTime = performance.now();
  }

  function gameOver(title) {
    humOff();
    var finalScore = Math.floor(score);
    overTitle.textContent = title;
    finalScoreEl.textContent = String(finalScore);
    var isNewBest = finalScore > bests[mode];
    if (isNewBest) {
      bests[mode] = finalScore;
      saveBest(mode, finalScore);
      bestEl.textContent = String(finalScore);
      newBestEl.classList.remove('gw-hidden');
    } else {
      newBestEl.classList.add('gw-hidden');
    }
    finalBestEl.textContent = String(bests[mode]);
    finalMetaEl.textContent =
      'Stardust: ' + dustCollected +
      ' · Grazes: ' + grazeCount +
      (bestCombo > 1 ? ' (max x' + bestCombo + ')' : '') +
      ' · Time: ' + elapsed.toFixed(1) + 's';
    overOverlay.classList.remove('gw-hidden');
    state = 'over';
  }

  function crash(reason) {
    deathReason = reason === 'planet' ? 'Pulled Into a Planet' : 'Clipped an Asteroid';
    state = 'dying';
    dyingT = 0.75;
    shakeT = 0.5;
    humOff();
    sfxCrash();
    for (var i = 0; i < 60; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = rand(40, 320);
      particles.push({
        x: ship.x,
        y: ship.y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: rand(0.4, 0.95),
        maxLife: 0.95,
        color: Math.random() < 0.5 ? '0,229,255' : '255,93,143',
        r: rand(1.1, 3.0)
      });
    }
  }

  function pause(reason) {
    if (!paused && (state === 'playing' || state === 'dying')) {
      paused = true;
      pausedBy = reason;
      clearAllInputs();
      humOff();
    }
  }

  function resume() {
    if (paused && pausedBy !== 'key') {
      paused = false;
      pausedBy = null;
      lastTime = performance.now();
      // Re-latch a pointer that is still physically held (BUG-GW-3): pause()
      // cleared input.pointer, but no touchstart/mousedown will re-fire.
      if (pointerHeld && state === 'playing') input.pointer = true;
    }
  }

  function toggleKeyPause() {
    if (state !== 'playing' && state !== 'dying') return;
    if (paused && pausedBy === 'key') {
      paused = false;
      pausedBy = null;
      lastTime = performance.now();
      if (pointerHeld && state === 'playing') input.pointer = true; // BUG-GW-3
    } else {
      pause('key');
    }
  }

  // ----- input -----
  function canvasPos(e) {
    var rect = canvas.getBoundingClientRect();
    var src = (e.touches && e.touches[0]) ? e.touches[0] : e;
    return {
      x: ((src.clientX - rect.left) / rect.width) * W,
      y: ((src.clientY - rect.top) / rect.height) * H
    };
  }

  function onPointerDown(e) {
    if (state !== 'playing') return;
    ensureAudio();
    pointerHeld = true; // physical press state survives pause input clears (BUG-GW-3)
    input.pointer = true;
    var p = canvasPos(e);
    input.px = p.x;
    input.py = p.y;
    e.preventDefault();
  }

  function onPointerMove(e) {
    var p = canvasPos(e);
    input.px = p.x;
    input.py = p.y;
    if (input.pointer) e.preventDefault();
  }

  function onPointerUp() {
    pointerHeld = false;
    input.pointer = false;
  }

  canvas.addEventListener('mousedown', onPointerDown);
  canvas.addEventListener('mousemove', onPointerMove);
  window.addEventListener('mouseup', onPointerUp);
  canvas.addEventListener('touchstart', onPointerDown, { passive: false });
  canvas.addEventListener('touchmove', onPointerMove, { passive: false });
  window.addEventListener('touchend', onPointerUp);
  window.addEventListener('touchcancel', onPointerUp);

  var KEYMAP = {
    ArrowUp: 'up', KeyW: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', KeyS: 'down', s: 'down', S: 'down',
    ArrowLeft: 'left', KeyA: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', KeyD: 'right', d: 'right', D: 'right'
  };

  window.addEventListener('keydown', function (e) {
    var dir = KEYMAP[e.code] || KEYMAP[e.key];
    // Prevent page scroll on arrow keys and Space even during OS key-repeat (BUG-ORBIT-2 / BUG-GW-2)
    if (dir || e.code === 'Space' || e.key === ' ') e.preventDefault();

    if (dir) {
      // Latch held movement BEFORE the repeat guard (BUG-GW-3): pause()/blur
      // clear inputs, and OS key-repeat is the only signal that a direction
      // key is still held after resume — discarding repeats lost thrust
      // permanently until the key was released and re-pressed. Setting the
      // flag is idempotent, so repeats are harmless.
      input[dir] = true;
      if (state === 'playing') ensureAudio();
      return;
    }
    if (e.repeat) return; // Ignore OS key repeat for pause/mute/restart (BUG-GW-1 / BUG-ORBIT-1)

    if (e.key === 'm' || e.key === 'M' || e.code === 'KeyM') {
      toggleMute();
      e.preventDefault();
      return;
    }

    if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
      toggleKeyPause();
      e.preventDefault();
      return;
    }

    if ((e.key === 'r' || e.key === 'R') && state !== 'start') {
      startGame();
      e.preventDefault();
      return;
    }

    if (e.code === 'Space' || e.key === ' ') {
      // Space only starts a run; scroll is already prevented above (BUG-GW-2)
      if (state === 'start' || state === 'over') startGame();
    }
  });

  window.addEventListener('keyup', function (e) {
    var dir = KEYMAP[e.code] || KEYMAP[e.key];
    if (dir) input[dir] = false;
  });

  window.addEventListener('blur', function () { pause('blur'); });
  window.addEventListener('focus', resume);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pause('hidden');
    else resume();
  });

  document.getElementById('gw-start-btn').addEventListener('click', startGame);
  document.getElementById('gw-restart-btn').addEventListener('click', startGame);
  muteBtn.addEventListener('click', function () { toggleMute(); });

  for (var mb = 0; mb < modeButtons.length; mb++) {
    modeButtons[mb].addEventListener('click', function () {
      setMode(this.getAttribute('data-mode'));
    });
  }

  // ----- simulation step -----
  function stepOnce(dt) {
    if (repulseSfxCd > 0) repulseSfxCd = Math.max(0, repulseSfxCd - dt);

    if (state === 'playing') {
      elapsed += dt;
      if (shield > 0) shield = Math.max(0, shield - dt);

      if (mode === 'rush') {
        timeLeft -= dt;
        if (timeLeft <= 0) {
          timeLeft = 0;
          syncHud();
          gameOver("Time's Up!");
          return;
        }
      } else {
        score += SURVIVAL_PTS_PER_SEC * dt;
      }

      // --- gravity & repulsor wells ---
      var ax = 0;
      var ay = 0;
      var wellExpired = false;
      for (var i = wells.length - 1; i >= 0; i--) {
        var w = wells[i];
        w.age += dt;
        w.spin += dt * (w.kind === 'pull' ? 0.45 : -0.9);
        if (w.life !== Infinity) {
          w.life -= dt;
          if (w.life <= 0) {
            wells.splice(i, 1);
            wellExpired = true;
            continue;
          }
        }

        var dx = wrapDx(ship.x, w.x);
        var dy = wrapDy(ship.y, w.y);
        var d2 = dx * dx + dy * dy;
        var d = Math.sqrt(d2) || 1;
        var fadeIn = Math.min(1, w.age / 0.25);

        if (w.kind === 'pull') {
          if (d < WELL_INFL_R + w.r) {
            var pullForce = Math.min(520, (w.r * w.r * PULL_G * gravMult) / Math.max(d2, w.r * w.r));
            ax += (dx / d) * pullForce * fadeIn;
            ay += (dy / d) * pullForce * fadeIn;
          }
          if (d < w.r + SHIP_R) {
            if (shield <= 0) {
              crash('planet');
              return;
            }
            // Shielded: gently eject outside core so ship never gets trapped
            var nx = -dx / d;
            var ny = -dy / d;
            ship.x = w.x + nx * (w.r + SHIP_R + 2);
            ship.y = w.y + ny * (w.r + SHIP_R + 2);
            wrapBody(ship);
            ship.vx = nx * 180;
            ship.vy = ny * 180;
          }
        } else {
          // Coral push repulsor: shoves ship away and bounces safely on core touch
          if (d < WELL_INFL_R + w.r) {
            var pushForce = Math.min(520, (REP_PUSH * gravMult) / Math.max(d2, w.r * w.r));
            ax -= (dx / d) * pushForce * fadeIn;
            ay -= (dy / d) * pushForce * fadeIn;
          }
          if (d < w.r + SHIP_R) {
            var bx = d > 0.001 ? -dx / d : 1;
            var by = d > 0.001 ? -dy / d : 0;
            ship.x = w.x + bx * (w.r + SHIP_R + 2);
            ship.y = w.y + by * (w.r + SHIP_R + 2);
            wrapBody(ship);
            var outSpeed = Math.max(REP_BOUNCE_SPEED, Math.hypot(ship.vx, ship.vy) * 1.15);
            ship.vx = bx * Math.min(outSpeed, MAX_SPEED);
            ship.vy = by * Math.min(outSpeed, MAX_SPEED);
            burst(ship.x, ship.y, '255,93,143', 12);
            sfxRepulse();
          }
        }
      }
      if (wellExpired) sfxWellExpire();

      // --- thrust from keyboard and/or pointer ---
      var tx = 0;
      var ty = 0;
      if (input.up) ty -= 1;
      if (input.down) ty += 1;
      if (input.left) tx -= 1;
      if (input.right) tx += 1;
      if (input.pointer) {
        var pdx = input.px - ship.x;
        var pdy = input.py - ship.y;
        var pd = Math.hypot(pdx, pdy);
        if (pd > 4) {
          tx += pdx / pd;
          ty += pdy / pd;
        }
      }
      var tlen = Math.hypot(tx, ty);
      if (tlen > 0) {
        tx /= tlen;
        ty /= tlen;
        ax += tx * THRUST;
        ay += ty * THRUST;
        ship.angle = Math.atan2(ty, tx);
        humOn();
        if (Math.random() < 0.65) {
          particles.push({
            x: ship.x - tx * SHIP_R,
            y: ship.y - ty * SHIP_R,
            vx: -tx * rand(40, 100) + rand(-22, 22),
            vy: -ty * rand(40, 100) + rand(-22, 22),
            life: 0.28,
            maxLife: 0.28,
            color: grazeFlash > 0 ? '255,216,107' : '125,211,252',
            r: rand(1.1, 2.2)
          });
        }
      } else {
        humOff();
      }

      // --- integrate ship ---
      ship.vx += ax * dt;
      ship.vy += ay * dt;
      var drag = Math.pow(0.88, dt);
      ship.vx *= drag;
      ship.vy *= drag;
      var speed = Math.hypot(ship.vx, ship.vy);
      if (speed > MAX_SPEED) {
        ship.vx = (ship.vx / speed) * MAX_SPEED;
        ship.vy = (ship.vy / speed) * MAX_SPEED;
      }
      ship.x += ship.vx * dt;
      ship.y += ship.vy * dt;
      wrapBody(ship);

      if (tlen === 0 && speed > 20) {
        ship.angle = Math.atan2(ship.vy, ship.vx);
      }

      // trail
      trail.push({ x: ship.x, y: ship.y });
      if (trail.length > 42) trail.shift();

      // --- graze timers & floaters ---
      grazeFlash = Math.max(0, grazeFlash - dt);
      if (grazeComboT > 0) {
        grazeComboT -= dt;
        if (grazeComboT <= 0) grazeCombo = 0;
      }
      for (var fi = floaters.length - 1; fi >= 0; fi--) {
        floaters[fi].life -= dt;
        floaters[fi].y -= 36 * dt;
        if (floaters[fi].life <= 0) floaters.splice(fi, 1);
      }

      // --- stardust collection & HOOVER_R magnetic vacuum ---
      for (var j = 0; j < dust.length; j++) {
        var mo = dust[j];
        mo.tw += dt * 4;
        var mx = wrapDx(ship.x, mo.x);
        var my = wrapDy(ship.y, mo.y);
        var md = Math.hypot(mx, my);
        if (md < HOOVER_R && md > SHIP_R + 7) {
          var k = Math.min(4.2 * (1 - md / HOOVER_R) * dt, 1);
          mo.x -= mx * k;
          mo.y -= my * k;
          wrapBody(mo);
          mx = wrapDx(ship.x, mo.x);
          my = wrapDy(ship.y, mo.y);
        }
        if (mx * mx + my * my < (SHIP_R + 7) * (SHIP_R + 7)) {
          dustCollected++;
          score += DUST_POINTS;
          burst(mo.x, mo.y, '255,216,107', 8);
          sfxDust();
          dust[j] = makeDust();

          if (dustCollected - dustMilestone >= 10) {
            dustMilestone = dustCollected;
            if (countWells('pull') < MAX_PULL_WELLS) {
              spawnWell('pull');
            } else if (countWells('push') < MAX_PUSH_WELLS) {
              spawnWell('push');
            }
            gravMult = Math.min(1.65, gravMult + 0.06);
          }
        }
      }

      // --- periodic asteroid & repulsor spawns ---
      astroTimer -= dt;
      if (astroTimer <= 0) {
        spawnAstro();
        astroTimer = mode === 'endless' ? Math.max(1.8, 3.0 - elapsed * 0.015) : 3.2;
      }

      pushTimer -= dt;
      if (pushTimer <= 0) {
        if (countWells('push') < MAX_PUSH_WELLS) spawnWell('push');
        pushTimer = PUSH_EVERY;
      }

      // --- asteroids (bent by wells, collide & graze) ---
      for (var ai = 0; ai < astros.length; ai++) {
        var a = astros[ai];
        a.rot += a.rotSpeed * dt;
        for (var wi = 0; wi < wells.length; wi++) {
          var ww = wells[wi];
          var adx = wrapDx(a.x, ww.x);
          var ady = wrapDy(a.y, ww.y);
          var ad = Math.hypot(adx, ady);
          if (ad < WELL_INFL_R && ad > 2) {
            var af = Math.min(190, 90000 / (ad * ad));
            var sign = ww.kind === 'pull' ? 1 : -0.8;
            a.vx += sign * (adx / ad) * af * dt;
            a.vy += sign * (ady / ad) * af * dt;
          }
        }
        var asp = Math.hypot(a.vx, a.vy);
        if (asp > ASTRO_MAX_SPEED) {
          a.vx = (a.vx / asp) * ASTRO_MAX_SPEED;
          a.vy = (a.vy / asp) * ASTRO_MAX_SPEED;
        }
        a.x += a.vx * dt;
        a.y += a.vy * dt;
        wrapBody(a);

        var sdx = wrapDx(ship.x, a.x);
        var sdy = wrapDy(ship.y, a.y);
        var sd = Math.hypot(sdx, sdy);
        if (sd < a.r + SHIP_R) {
          if (shield <= 0) {
            crash('asteroid');
            return;
          }
        } else if (sd < a.r + GRAZE_DIST) {
          if (!a.grazed && a.grazeCd <= 0) {
            a.grazed = true;
            a.grazeCd = GRAZE_CD;
            grazeCount++;
            grazeCombo++;
            if (grazeCombo > bestCombo) bestCombo = grazeCombo;
            grazeComboT = GRAZE_COMBO_WINDOW;
            grazeFlash = GRAZE_FLASH;
            var pts = GRAZE_BONUS * Math.min(grazeCombo, 5);
            score += pts;
            floaters.push({
              x: ship.x,
              y: ship.y - SHIP_R - 10,
              life: 0.85,
              maxLife: 0.85,
              text: grazeCombo > 1 ? '+' + pts + ' x' + grazeCombo : '+' + pts
            });
            burst(ship.x, ship.y, '255,216,107', 7);
            sfxGraze(grazeCombo);
          }
        } else if (sd > a.r + GRAZE_DIST + 16) {
          a.grazed = false;
        }
        if (a.grazeCd > 0) a.grazeCd -= dt;
      }

      syncHud();
    } else if (state === 'dying') {
      dyingT -= dt;
      if (dyingT <= 0) gameOver(deathReason);
    }

    // particles + shake always update
    for (var pk = particles.length - 1; pk >= 0; pk--) {
      var pt = particles[pk];
      pt.life -= dt;
      if (pt.life <= 0) {
        particles.splice(pk, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      var pDrag = Math.pow(0.6, dt);
      pt.vx *= pDrag;
      pt.vy *= pDrag;
    }
    if (shakeT > 0) shakeT = Math.max(0, shakeT - dt);
  }

  // ----- render -----
  function drawWell(w, now) {
    var fade = Math.min(1, w.age / 0.5);
    if (w.life !== Infinity) fade *= Math.min(1, w.life / 2.2);
    var gc = w.kind === 'pull' ? '0,229,255' : '255,93,143';
    var pulse = 1 + Math.sin(now / 260 + w.x) * (w.kind === 'push' ? 0.14 : 0.06);

    ctx.save();
    ctx.globalAlpha = fade;

    // influence ring
    ctx.strokeStyle = 'rgba(' + gc + ',' + (w.kind === 'pull' ? '0.13' : '0.18') + ')';
    ctx.lineWidth = 1.4;
    if (w.kind === 'push') ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(w.x, w.y, WELL_INFL_R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // outer glow
    var glowR = w.r * 2.3 * pulse;
    var glow = ctx.createRadialGradient(w.x, w.y, w.r * 0.3, w.x, w.y, glowR);
    glow.addColorStop(0, 'rgba(' + gc + ',0.42)');
    glow.addColorStop(1, 'rgba(' + gc + ',0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(w.x, w.y, glowR, 0, Math.PI * 2);
    ctx.fill();

    // planet / repulsor core body
    var body = ctx.createRadialGradient(
      w.x - w.r * 0.35, w.y - w.r * 0.35, w.r * 0.18,
      w.x, w.y, w.r
    );
    if (w.kind === 'pull') {
      body.addColorStop(0, '#9bf7ff');
      body.addColorStop(0.55, '#1393be');
      body.addColorStop(1, '#052538');
    } else {
      body.addColorStop(0, '#ffc4d6');
      body.addColorStop(0.5, '#e83b74');
      body.addColorStop(1, '#4a0823');
    }
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
    ctx.fill();

    // ring accent (tilted orbit ring for pull planet; outward chevron pulse ring for repulsor)
    ctx.strokeStyle = 'rgba(' + gc + ',0.48)';
    ctx.lineWidth = 1.5;
    if (w.kind === 'pull') {
      ctx.beginPath();
      ctx.ellipse(w.x, w.y, w.r * 1.55, w.r * 0.48, w.spin, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      var ringPhase = ((now / 900) % 1);
      ctx.strokeStyle = 'rgba(' + gc + ',' + ((1 - ringPhase) * 0.65).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(w.x, w.y, w.r + ringPhase * w.r * 1.35, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawAstroAt(a, cx, cy) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a.rot);
    ctx.fillStyle = '#333b5e';
    ctx.strokeStyle = '#6874ad';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    var bumps = 9;
    for (var i = 0; i <= bumps; i++) {
      var ang = (i / bumps) * Math.PI * 2;
      var rr = a.r * (0.85 + 0.15 * Math.sin(ang * 3 + a.seed));
      var px = Math.cos(ang) * rr;
      var py = Math.sin(ang) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawShipAt(cx, cy) {
    var blink = shield > 0 && Math.floor(shield * 10) % 2 === 0;
    if (blink) return;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ship.angle);

    if (isThrusting()) {
      var fl = rand(8, 17);
      var flame = ctx.createLinearGradient(-SHIP_R, 0, -SHIP_R - fl, 0);
      flame.addColorStop(0, grazeFlash > 0 ? 'rgba(255,216,107,0.98)' : 'rgba(255,179,71,0.95)');
      flame.addColorStop(1, 'rgba(255,60,90,0)');
      ctx.fillStyle = flame;
      ctx.beginPath();
      ctx.moveTo(-SHIP_R + 1, -3.6);
      ctx.lineTo(-SHIP_R - fl, 0);
      ctx.lineTo(-SHIP_R + 1, 3.6);
      ctx.closePath();
      ctx.fill();
    }

    ctx.shadowColor = grazeFlash > 0 ? 'rgba(255,216,107,0.95)' : 'rgba(0,229,255,0.9)';
    ctx.shadowBlur = 11;
    ctx.fillStyle = '#eafcff';
    ctx.beginPath();
    ctx.moveTo(SHIP_R + 4, 0);
    ctx.lineTo(-SHIP_R, -SHIP_R * 0.74);
    ctx.lineTo(-SHIP_R * 0.42, 0);
    ctx.lineTo(-SHIP_R, SHIP_R * 0.74);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.shadowBlur = 0;

    if (shield > 0) {
      ctx.save();
      ctx.globalAlpha = 0.42;
      ctx.strokeStyle = '#7de8ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, SHIP_R + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function render(now) {
    var scale = canvas.width / W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    // deep-space backdrop
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, W, H);

    // subtle wrap border glow
    ctx.strokeStyle = 'rgba(0,229,255,0.08)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);

    // screen shake
    if (shakeT > 0) {
      var m = shakeT * 14;
      ctx.translate(rand(-m, m), rand(-m, m));
    }

    // parallax starfield
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var px = s.x - (ship ? (ship.x - W / 2) * s.depth * 0.03 : 0);
      var py = s.y - (ship ? (ship.y - H / 2) * s.depth * 0.03 : 0);
      var alpha = 0.28 + 0.52 * s.depth * (0.6 + 0.4 * Math.sin(now / 900 + s.tw));
      ctx.fillStyle = 'rgba(220,235,255,' + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(px, py, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!ship) return;

    // stardust
    for (var j = 0; j < dust.length; j++) {
      var mo = dust[j];
      var g = 0.55 + 0.45 * Math.sin(mo.tw);
      ctx.fillStyle = 'rgba(255,216,107,' + (0.5 + 0.5 * g).toFixed(3) + ')';
      ctx.shadowColor = 'rgba(255,216,107,0.9)';
      ctx.shadowBlur = 8 * g;
      ctx.beginPath();
      ctx.arc(mo.x, mo.y, 2.5 + g, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // gravity & repulsor wells
    for (var wi = 0; wi < wells.length; wi++) {
      drawWell(wells[wi], now);
    }

    // asteroids (wrapped near edges for seamless crossing)
    for (var ai = 0; ai < astros.length; ai++) {
      var a = astros[ai];
      forWrapped(a.x, a.y, a.r + 4, function (cx, cy) {
        drawAstroAt(a, cx, cy);
      });
    }

    // ship trail (skip wrap-seam jumps)
    if (state === 'playing' && trail.length > 1) {
      var trailRgb = grazeFlash > 0 ? '255,216,107' : '0,229,255';
      for (var t = 1; t < trail.length; t++) {
        var tdx = trail[t].x - trail[t - 1].x;
        var tdy = trail[t].y - trail[t - 1].y;
        if (Math.abs(tdx) > 120 || Math.abs(tdy) > 120) continue;
        var ta = t / trail.length;
        ctx.strokeStyle = 'rgba(' + trailRgb + ',' + (ta * 0.52).toFixed(3) + ')';
        ctx.lineWidth = ta * 2.5;
        ctx.beginPath();
        ctx.moveTo(trail[t - 1].x, trail[t - 1].y);
        ctx.lineTo(trail[t].x, trail[t].y);
        ctx.stroke();
      }
    }

    // ship (wrapped near edges)
    if (state === 'playing') {
      forWrapped(ship.x, ship.y, SHIP_R + 14, drawShipAt);
    }

    // particles
    for (var pk = 0; pk < particles.length; pk++) {
      var pt = particles[pk];
      var pa = Math.max(pt.life / pt.maxLife, 0);
      ctx.fillStyle = 'rgba(' + pt.color + ',' + pa.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // graze ring flash, floaters & active combo badge
    if (grazeFlash > 0 && state === 'playing') {
      var gk = grazeFlash / GRAZE_FLASH;
      ctx.save();
      ctx.globalAlpha = 0.6 * gk;
      ctx.strokeStyle = '#ffd86b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ship.x, ship.y, SHIP_R + 10 + (1 - gk) * 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (var fi = 0; fi < floaters.length; fi++) {
      var flt = floaters[fi];
      ctx.fillStyle = 'rgba(255,216,107,' + Math.max(0, flt.life / flt.maxLife).toFixed(3) + ')';
      ctx.fillText(flt.text, flt.x, flt.y);
    }
    if (state === 'playing' && grazeCombo > 1) {
      ctx.fillStyle = '#ffd86b';
      ctx.fillText('graze x' + grazeCombo, ship.x, ship.y + SHIP_R + 18);
    }

    // paused veil
    if (paused) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = 'rgba(6,6,20,0.62)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#eafcff';
      ctx.font = '700 28px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('PAUSED', W / 2, H / 2);
      ctx.font = '400 14px system-ui, sans-serif';
      ctx.fillStyle = '#9296c4';
      ctx.fillText(
        pausedBy === 'key'
          ? 'press P or Esc to resume'
          : 'click back into the window to resume',
        W / 2, H / 2 + 28
      );
    }
  }

  // ----- resize -----
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }
  window.addEventListener('resize', resize);

  // ----- main loop -----
  function frame(now) {
    var dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    if (!paused) stepOnce(dt);
    render(now);
    requestAnimationFrame(frame);
  }

  syncMuteBtn();
  resize();
  setMode('endless');
  reset();
  state = 'start';
  syncHud();
  lastTime = performance.now();
  requestAnimationFrame(frame);

  // ----- test hooks (used by smoke-gravity-well.js) -----
  window.__gravityWell = {
    BEST_KEYS: BEST_KEYS,
    state: function () { return state; },
    mode: function () { return mode; },
    setMode: setMode,
    paused: function () { return paused; },
    pausedBy: function () { return pausedBy; },
    pointerDown: function () { return input.pointer; },
    input: function () { return Object.assign({}, input); },
    setInput: function (o) { Object.assign(input, o); },
    score: function () { return Math.floor(score); },
    dustCount: function () { return dustCollected; },
    grazeCount: function () { return grazeCount; },
    grazeCombo: function () { return grazeCombo; },
    time: function () { return mode === 'rush' ? timeLeft : elapsed; },
    best: function () { return bests[mode]; },
    start: startGame,
    reset: reset,
    stepOnce: stepOnce,
    pressKey: function (key, opts) {
      window.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: key }, opts || {})));
    },
    setShip: function (x, y, vx, vy) {
      ship.x = x;
      ship.y = y;
      ship.vx = vx || 0;
      ship.vy = vy || 0;
    },
    getShip: function () { return ship; },
    setDust: function (arr) { dust = arr; },
    getDust: function () { return dust; },
    setWell: function (x, y, kind, r) {
      return spawnWell(kind || 'pull', { x: x, y: y, r: r !== undefined ? r : (kind === 'push' ? 22 : 28) });
    },
    clearWells: function () { wells.length = 0; },
    getWells: function () { return wells; },
    setAstro: function (x, y, r, vx, vy) {
      return spawnAstro({ force: true, x: x, y: y, r: r || 16, vx: vx || 0, vy: vy || 0 });
    },
    clearAstros: function () { astros.length = 0; },
    getAstros: function () { return astros; },
    setShield: function (t) { shield = t; },
    setTimeLeft: function (t) { timeLeft = t; },
    toggleMute: toggleMute,
    isMuted: function () { return muted; },
    sfxCount: function () { return sfxCount; },
    humActive: function () { return humRunning && !muted; }
  };
})();
