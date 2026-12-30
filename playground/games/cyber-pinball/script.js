(function () {
  'use strict';

  // ===== Canvas & DOM =====
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const boardWrap = document.getElementById('board-wrap');
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
  const ballEl = document.getElementById('ball-value');
  const multEl = document.getElementById('mult-value');
  const pauseBtn = document.getElementById('pause-btn');
  const muteBtn = document.getElementById('mute-btn');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayMeta = document.getElementById('overlay-meta');
  const overlayBtn = document.getElementById('overlay-button');
  const bannerToast = document.getElementById('banner-toast');
  const btnLeft = document.getElementById('btn-left');
  const btnRight = document.getElementById('btn-right');
  const btnLaunch = document.getElementById('btn-launch');
  const btnNudge = document.getElementById('btn-nudge');

  // ===== Constants =====
  const W = 460;
  const H = 760;
  const BALL_R = 9.5;
  const GRAVITY = 780;
  const MAX_SPEED = 1750;
  const SUBSTEPS = 8;
  const TOTAL_BALLS = 3;
  const BALL_SAVER_SECS = 8.0;
  const HYPER_SECS = 12.0;
  const BEST_KEY = 'cyberPinballBest_v1';
  const MUTE_KEY = 'cyberPinballMute_v1';
  const HYPER_WORD = 'hyper';
  const EGG_TIMEOUT_MS = 1500;

  const REDUCED_MOTION =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Flipper geometry
  const FLIPPER_LEN = 68;
  const FLIPPER_R_BASE = 10;
  const FLIPPER_R_TIP = 6;
  const FLIPPER_REST_OFFSET = 0.47; // ~27 deg down
  const FLIPPER_UP_OFFSET = -0.52;  // ~30 deg up
  const FLIPPER_SPEED_UP = 22.0;    // rad/s
  const FLIPPER_SPEED_DOWN = 14.5;  // rad/s

  // Plunger lane geometry
  const PLUNGER_WALL_X = 404;
  const PLUNGER_OUTER_X = 442;
  const PLUNGER_CX = 423;
  const PLUNGER_REST_Y = 702;

  // ===== Static Table Geometry =====
  const WALL_SEGMENTS = [];
  const ARCH_PTS = [];
  (function buildTableGeometry() {
    // Top elliptical arch from (18, 150) over (230, 18) to (442, 150)
    const cx = 230;
    const cy = 150;
    const rx = 212;
    const ry = 132;
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const a = Math.PI - (i / steps) * Math.PI;
      ARCH_PTS.push({
        x: cx + Math.cos(a) * rx,
        y: cy - Math.sin(a) * ry,
      });
    }
    for (let i = 0; i < ARCH_PTS.length - 1; i++) {
      WALL_SEGMENTS.push({
        x1: ARCH_PTS[i].x,
        y1: ARCH_PTS[i].y,
        x2: ARCH_PTS[i + 1].x,
        y2: ARCH_PTS[i + 1].y,
        rest: 0.55,
        kind: 'arch',
      });
    }

    // Outer walls & lower drain aprons
    WALL_SEGMENTS.push(
      // Left outer wall
      { x1: 18, y1: 150, x2: 18, y2: 636, rest: 0.5, kind: 'wall' },
      // Left drain apron
      { x1: 18, y1: 636, x2: 132, y2: 742, rest: 0.45, kind: 'apron' },
      // Right outer wall (outside plunger lane)
      { x1: PLUNGER_OUTER_X, y1: 150, x2: PLUNGER_OUTER_X, y2: 746, rest: 0.45, kind: 'wall' },
      // Plunger bottom floor
      { x1: PLUNGER_WALL_X, y1: 746, x2: PLUNGER_OUTER_X, y2: 746, rest: 0.2, kind: 'wall' },
      // Plunger divider wall
      { x1: PLUNGER_WALL_X, y1: 155, x2: PLUNGER_WALL_X, y2: 746, rest: 0.5, kind: 'wall' },
      // Right drain apron (inside playfield)
      { x1: PLUNGER_WALL_X, y1: 636, x2: 290, y2: 742, rest: 0.45, kind: 'apron' },

      // Left inlane/outlane divider & flipper funnel
      { x1: 50, y1: 520, x2: 50, y2: 616, rest: 0.45, kind: 'rail' },
      { x1: 50, y1: 616, x2: 124, y2: 662, rest: 0.35, kind: 'rail' },

      // Right inlane/outlane divider & flipper funnel
      { x1: 372, y1: 520, x2: 372, y2: 616, rest: 0.45, kind: 'rail' },
      { x1: 372, y1: 616, x2: 298, y2: 662, rest: 0.35, kind: 'rail' },

      // Upper N-E-O rollover lane dividers
      { x1: 166, y1: 82, x2: 166, y2: 134, rest: 0.5, kind: 'divider' },
      { x1: 256, y1: 82, x2: 256, y2: 134, rest: 0.5, kind: 'divider' },

      // Upper-left orbit guide rail (guides spinner shot)
      { x1: 84, y1: 162, x2: 76, y2: 244, rest: 0.5, kind: 'rail' },

      // Upper-right subtle deflector guide
      { x1: 338, y1: 162, x2: 346, y2: 236, rest: 0.5, kind: 'rail' }
    );
  })();

  // Slingshots (triangles with active hypotenuse kickers)
  const SLINGSHOTS = [
    {
      id: 'left',
      pts: [
        { x: 82, y: 512 },
        { x: 82, y: 586 },
        { x: 128, y: 612 },
      ],
      // Active kicker segment: pts[0] -> pts[2]
      kickX: 0.72,
      kickY: -0.7,
      flash: 0,
    },
    {
      id: 'right',
      pts: [
        { x: 340, y: 512 },
        { x: 340, y: 586 },
        { x: 294, y: 612 },
      ],
      kickX: -0.72,
      kickY: -0.7,
      flash: 0,
    },
  ];

  // Pop Bumpers
  const BUMPERS = [
    { id: 0, x: 154, y: 218, r: 24, color: '#ff4fd8', glow: 'rgba(255,79,216,0.7)', flash: 0, pts: 150 },
    { id: 1, x: 268, y: 218, r: 24, color: '#38f6ff', glow: 'rgba(56,246,255,0.7)', flash: 0, pts: 150 },
    { id: 2, x: 211, y: 292, r: 24, color: '#ffd45e', glow: 'rgba(255,212,94,0.75)', flash: 0, pts: 200 },
  ];

  // Upper Rollover Lanes (N-E-O)
  const LANES = [
    { id: 0, label: 'N', x: 122, y: 108, r: 16, lit: false, flash: 0 },
    { id: 1, label: 'E', x: 211, y: 108, r: 16, lit: false, flash: 0 },
    { id: 2, label: 'O', x: 300, y: 108, r: 16, lit: false, flash: 0 },
  ];

  // Cyber Core Lock Sensor (center-top sensor pad)
  const CORE_SENSOR = { x: 211, y: 164, r: 15, flash: 0, cooldown: 0 };

  // Left Orbit Spinner
  const SPINNER = { x: 48, y: 206, halfW: 26, angle: 0, spinVel: 0, flash: 0 };

  // Drop Target Banks (left: B-Y-T, right: R-A-M)
  function createDropTargets() {
    return [
      // Left bank
      { id: 'L0', bank: 'left', label: 'B', x1: 28, y1: 318, x2: 33, y2: 348, down: false, flash: 0 },
      { id: 'L1', bank: 'left', label: 'Y', x1: 34, y1: 356, x2: 39, y2: 386, down: false, flash: 0 },
      { id: 'L2', bank: 'left', label: 'T', x1: 40, y1: 394, x2: 45, y2: 424, down: false, flash: 0 },
      // Right bank
      { id: 'R0', bank: 'right', label: 'R', x1: 394, y1: 318, x2: 389, y2: 348, down: false, flash: 0 },
      { id: 'R1', bank: 'right', label: 'A', x1: 388, y1: 356, x2: 383, y2: 386, down: false, flash: 0 },
      { id: 'R2', bank: 'right', label: 'M', x1: 382, y1: 394, x2: 377, y2: 424, down: false, flash: 0 },
    ];
  }

  // Kickback sensor in left outlane
  const KICKBACK_ZONE = { xMin: 18, xMax: 50, yMin: 590, yMax: 632 };

  // Hyperdrive center post between flippers
  const CENTER_POST = { x: 211, y: 704, r: 10.5 };

  // ===== Audio (Procedural Web Audio Synthwave SFX) =====
  let audioCtx = null;
  let muted = loadMute();

  function loadMute() {
    try {
      return localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function saveMute() {
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch { /* ignore */ }
  }

  function ensureAudio() {
    if (muted) return null;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    } catch {
      return null;
    }
  }

  function playTone(freq, dur, type, vol, freqEnd) {
    const ac = ensureAudio();
    if (!ac) return;
    try {
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      if (freqEnd && freqEnd > 0) {
        osc.frequency.exponentialRampToValueAtTime(freqEnd, now + dur);
      }
      gain.gain.setValueAtTime(Math.max(0.0001, vol || 0.08), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } catch { /* ignore */ }
  }

  function sfxFlipper(up) {
    playTone(up ? 190 : 120, 0.055, 'square', 0.045, up ? 95 : 70);
  }

  function sfxBumper(combo) {
    const scale = [330, 392, 440, 523.25, 587.33, 659.25, 783.99, 880];
    const f = scale[Math.min(combo, scale.length - 1)];
    playTone(f, 0.14, 'triangle', 0.11, f * 1.35);
    playTone(f * 0.5, 0.09, 'sine', 0.07, f * 0.4);
  }

  function sfxSlingshot() {
    playTone(260, 0.09, 'sawtooth', 0.07, 420);
  }

  function sfxTarget(cleared) {
    if (cleared) {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        setTimeout(() => playTone(f, 0.15, 'triangle', 0.09), i * 55);
      });
    } else {
      playTone(620, 0.1, 'square', 0.06, 980);
    }
  }

  function sfxLane(allLit) {
    if (allLit) {
      [440, 554.37, 659.25, 880].forEach((f, i) => {
        setTimeout(() => playTone(f, 0.18, 'triangle', 0.1), i * 65);
      });
    } else {
      playTone(740, 0.09, 'sine', 0.07, 920);
    }
  }

  function sfxSpinner() {
    playTone(980 + Math.random() * 240, 0.03, 'triangle', 0.035, 1300);
  }

  function sfxLaunch() {
    playTone(180, 0.18, 'sawtooth', 0.08, 620);
  }

  function sfxKickback() {
    playTone(220, 0.22, 'sawtooth', 0.1, 880);
  }

  function sfxMultiball() {
    [330, 440, 554.37, 659.25, 880, 1108.73].forEach((f, i) => {
      setTimeout(() => playTone(f, 0.2, 'sawtooth', 0.08), i * 65);
    });
  }

  function sfxNudge(tilted) {
    if (tilted) {
      playTone(150, 0.45, 'sawtooth', 0.12, 65);
    } else {
      playTone(115, 0.08, 'triangle', 0.09, 60);
    }
  }

  function sfxDrain() {
    playTone(340, 0.35, 'sawtooth', 0.09, 95);
  }

  function sfxHyper() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      setTimeout(() => playTone(f, 0.22, 'triangle', 0.09), i * 50);
    });
  }

  // ===== Storage =====
  function loadBest() {
    try {
      const n = parseInt(localStorage.getItem(BEST_KEY) || '0', 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  function saveBest(val) {
    try {
      localStorage.setItem(BEST_KEY, String(val));
    } catch { /* ignore */ }
  }

  // ===== Game State =====
  const state = {
    phase: 'idle', // 'idle' | 'playing' | 'paused' | 'gameover'
    roundId: 0,
    score: 0,
    best: loadBest(),
    ballNum: 1,
    ballsLeft: TOTAL_BALLS,
    mult: 1,
    combo: 0,
    comboTimer: 0,
    balls: [],
    flippers: {
      left: {
        px: 126,
        py: 668,
        dir: 1,
        restAngle: FLIPPER_REST_OFFSET,
        upAngle: FLIPPER_UP_OFFSET,
        angle: FLIPPER_REST_OFFSET,
        angVel: 0,
        pressed: false,
      },
      right: {
        px: 296,
        py: 668,
        dir: -1,
        restAngle: Math.PI - FLIPPER_REST_OFFSET,
        upAngle: Math.PI - FLIPPER_UP_OFFSET,
        angle: Math.PI - FLIPPER_REST_OFFSET,
        angVel: 0,
        pressed: false,
      },
    },
    plunger: {
      holding: false,
      charge: 0,
    },
    targets: createDropTargets(),
    bankResetTimers: { left: 0, right: 0 },
    multiballLocks: 0,
    multiballActive: false,
    skillShotLane: 1,
    skillShotTimer: 0,
    ballSaverTimer: 0,
    kickbackLit: true,
    kickbackFlash: 0,
    tiltHeat: 0,
    tilted: false,
    nudgeCooldown: 0,
    hyperTimer: 0,
    shakeTime: 0,
    shakeMag: 0,
    marqueeText: 'CYBER PINBALL',
    marqueeTimer: 0,
    bannerTimer: 0,
    particles: [],
    popups: [],
    rings: [],
    time: 0,
  };

  // Easter egg buffer
  let eggBuffer = '';
  let eggLastTime = 0;

  // Input tracking
  const heldKeys = new Set();

  // ===== Helpers =====
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function showToast(text, duration) {
    state.marqueeText = text;
    state.marqueeTimer = duration || 2.0;
    state.bannerTimer = duration || 1.6;
    bannerToast.textContent = text;
    bannerToast.classList.add('active');
  }

  function addPopup(x, y, text, color) {
    state.popups.push({
      x,
      y,
      text,
      color: color || '#ffd45e',
      life: 0.95,
      maxLife: 0.95,
    });
  }

  function addRing(x, y, rStart, rEnd, color) {
    state.rings.push({
      x,
      y,
      rStart,
      rEnd,
      color,
      life: 0.34,
      maxLife: 0.34,
    });
  }

  function addSparks(x, y, color, count) {
    const n = REDUCED_MOTION ? Math.min(4, count) : count;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 210;
      state.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        color,
        r: 1.6 + Math.random() * 2.2,
        life: 0.25 + Math.random() * 0.28,
        maxLife: 0.53,
      });
    }
  }

  function triggerShake(mag, dur) {
    if (REDUCED_MOTION) return;
    state.shakeMag = Math.max(state.shakeMag, mag);
    state.shakeTime = Math.max(state.shakeTime, dur);
  }

  function addScore(basePts, x, y, label, color) {
    if (state.tilted) return 0;
    const hyperBoost = state.hyperTimer > 0 ? 2 : 1;
    const pts = Math.round(basePts * state.mult * hyperBoost);
    state.score += pts;
    if (state.score > state.best) {
      state.best = state.score;
      saveBest(state.best);
    }
    if (typeof x === 'number' && typeof y === 'number') {
      addPopup(x, y, label || `+${pts}`, color || '#ffd45e');
    }
    updateHud();
    return pts;
  }

  function updateHud() {
    scoreEl.textContent = state.score.toLocaleString();
    bestEl.textContent = state.best.toLocaleString();
    ballEl.textContent = `${Math.min(state.ballNum, TOTAL_BALLS)}/${TOTAL_BALLS}`;
    const totalMult = state.mult * (state.hyperTimer > 0 ? 2 : 1);
    multEl.textContent = `${totalMult}x`;
    pauseBtn.setAttribute('aria-pressed', state.phase === 'paused' ? 'true' : 'false');
    pauseBtn.textContent = state.phase === 'paused' ? '▶' : '⏸';
    muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    muteBtn.textContent = muted ? '🔇' : '🔊';
  }

  function setOverlay(visible, title, htmlText, metaHtml, btnLabel) {
    if (!visible) {
      overlay.classList.add('hidden');
      return;
    }
    overlayTitle.textContent = title;
    overlayText.innerHTML = htmlText;
    if (metaHtml) {
      overlayMeta.innerHTML = metaHtml;
      overlayMeta.style.display = '';
    } else {
      overlayMeta.style.display = 'none';
    }
    overlayBtn.textContent = btnLabel;
    overlay.classList.remove('hidden');
  }

  // ===== Ball Creation =====
  function createBall(x, y, vx, vy, inPlay) {
    return {
      x,
      y,
      vx: vx || 0,
      vy: vy || 0,
      r: BALL_R,
      inPlay: !!inPlay,
      trail: [],
      stuckTime: 0,
      laneCooldown: [0, 0, 0],
      spinnerCooldown: 0,
      kickbackCooldown: 0,
    };
  }

  function spawnPlungerBall() {
    state.balls.push(createBall(PLUNGER_CX, PLUNGER_REST_Y - BALL_R - 1, 0, 0, false));
    state.plunger.charge = 0;
    state.plunger.holding = false;
    state.skillShotLane = Math.floor(Math.random() * 3);
    state.skillShotTimer = 0;
  }

  // ===== Game Lifecycle =====
  function startNewGame() {
    state.roundId += 1;
    state.phase = 'playing';
    state.score = 0;
    state.ballNum = 1;
    state.ballsLeft = TOTAL_BALLS;
    state.mult = 1;
    state.combo = 0;
    state.comboTimer = 0;
    state.balls = [];
    state.targets = createDropTargets();
    state.bankResetTimers.left = 0;
    state.bankResetTimers.right = 0;
    state.multiballLocks = 0;
    state.multiballActive = false;
    state.ballSaverTimer = 0;
    state.kickbackLit = true;
    state.kickbackFlash = 0;
    state.tiltHeat = 0;
    state.tilted = false;
    state.nudgeCooldown = 0;
    state.hyperTimer = 0;
    state.particles = [];
    state.popups = [];
    state.rings = [];
    state.marqueeText = 'PULL PLUNGER!';
    state.marqueeTimer = 2.5;
    state.bannerTimer = 0;
    bannerToast.classList.remove('active');
    LANES.forEach((l) => { l.lit = false; l.flash = 0; });
    BUMPERS.forEach((b) => { b.flash = 0; });
    SLINGSHOTS.forEach((s) => { s.flash = 0; });
    SPINNER.spinVel = 0;
    SPINNER.angle = 0;
    CORE_SENSOR.flash = 0;
    CORE_SENSOR.cooldown = 0;
    clearInputs();
    spawnPlungerBall();
    setOverlay(false);
    updateHud();
  }

  function clearInputs() {
    heldKeys.clear();
    activeCanvasPointers.clear();
    state.flippers.left.pressed = false;
    state.flippers.right.pressed = false;
    state.plunger.holding = false;
    state.plunger.charge = 0;
    btnLeft.classList.remove('is-down');
    btnRight.classList.remove('is-down');
    btnLaunch.classList.remove('is-down');
  }

  function pauseGame() {
    if (state.phase !== 'playing') return;
    state.phase = 'paused';
    clearInputs();
    setOverlay(
      true,
      'Paused',
      'Catch your breath. Press <strong>P</strong>, <strong>Esc</strong>, or click Resume to jump back in.',
      `Score: <strong>${state.score.toLocaleString()}</strong> &middot; Ball <strong>${state.ballNum}/${TOTAL_BALLS}</strong>`,
      'Resume'
    );
    updateHud();
  }

  function resumeGame() {
    if (state.phase !== 'paused') return;
    state.phase = 'playing';
    lastTs = performance.now();
    setOverlay(false);
    updateHud();
  }

  function togglePause() {
    if (state.phase === 'playing') pauseGame();
    else if (state.phase === 'paused') resumeGame();
  }

  function gameOver() {
    state.phase = 'gameover';
    clearInputs();
    const isNewBest = state.score > 0 && state.score >= state.best;
    setOverlay(
      true,
      'Game Over',
      `Final Score: <strong>${state.score.toLocaleString()}</strong>${isNewBest ? ' &mdash; <strong>NEW HIGH SCORE!</strong>' : ''}`,
      `Best Score: <strong>${state.best.toLocaleString()}</strong> &middot; Press <strong>R</strong> or click to play again.`,
      'Play Again'
    );
    updateHud();
  }

  // ===== Flipper & Lane Change =====
  function setLeftFlipper(down) {
    if (state.phase !== 'playing') return;
    const prev = state.flippers.left.pressed;
    state.flippers.left.pressed = !!down;
    btnLeft.classList.toggle('is-down', !!down);
    if (down && !prev && !state.tilted) {
      sfxFlipper(true);
      rotateLanes(-1);
    } else if (!down && prev && !state.tilted) {
      sfxFlipper(false);
    }
  }

  function setRightFlipper(down) {
    if (state.phase !== 'playing') return;
    const prev = state.flippers.right.pressed;
    state.flippers.right.pressed = !!down;
    btnRight.classList.toggle('is-down', !!down);
    if (down && !prev && !state.tilted) {
      sfxFlipper(true);
      rotateLanes(1);
    } else if (!down && prev && !state.tilted) {
      sfxFlipper(false);
    }
  }

  function rotateLanes(dir) {
    const prev = LANES.map((l) => l.lit);
    if (dir > 0) {
      LANES[0].lit = prev[2];
      LANES[1].lit = prev[0];
      LANES[2].lit = prev[1];
    } else {
      LANES[0].lit = prev[1];
      LANES[1].lit = prev[2];
      LANES[2].lit = prev[0];
    }
  }

  // ===== Plunger Launch =====
  function hasPlungerBall() {
    return state.balls.some((b) => !b.inPlay && b.x > PLUNGER_WALL_X && b.y > 600 && b.vy > -120);
  }

  function releasePlunger(overrideCharge) {
    const power = typeof overrideCharge === 'number' ? clamp(overrideCharge, 0.05, 1) : state.plunger.charge;
    state.plunger.holding = false;
    state.plunger.charge = 0;
    btnLaunch.classList.remove('is-down');

    if (state.phase !== 'playing') return;
    let launched = false;
    for (const b of state.balls) {
      if (!b.inPlay && b.x > PLUNGER_WALL_X && b.y > 600 && b.vy > -120) {
        if (power >= 0.08) {
          b.vy = -(960 + power * 620);
          b.vx = (Math.random() - 0.5) * 10;
          launched = true;
        }
      }
    }
    if (launched) {
      sfxLaunch();
      state.skillShotTimer = 4.5;
      if (state.ballSaverTimer <= 0 && !state.multiballActive) {
        state.ballSaverTimer = BALL_SAVER_SECS;
      }
      showToast('LAUNCH!', 1.0);
    }
  }

  // ===== Nudge & Tilt =====
  function nudgeTable() {
    if (state.phase !== 'playing' || state.tilted || state.nudgeCooldown > 0) return;
    const active = state.balls.filter((b) => b.inPlay);
    if (!active.length) return;

    state.nudgeCooldown = 0.28;
    state.tiltHeat += 1.0;
    triggerShake(6, 0.22);

    if (state.tiltHeat >= 2.5) {
      state.tilted = true;
      state.flippers.left.pressed = false;
      state.flippers.right.pressed = false;
      sfxNudge(true);
      showToast('TILT!', 2.6);
      return;
    }

    sfxNudge(false);
    for (const b of active) {
      b.vy -= 145;
      b.vx += (Math.random() - 0.5) * 160;
    }
    if (state.tiltHeat >= 1.5) {
      showToast('DANGER! TILT WARNING', 1.4);
    } else {
      showToast('NUDGE!', 0.8);
    }
  }

  // ===== Multiball =====
  function triggerMultiball() {
    state.multiballActive = true;
    state.multiballLocks = 0;
    state.ballSaverTimer = Math.max(state.ballSaverTimer, 9.0);
    sfxMultiball();
    showToast('CYBER MULTIBALL!', 2.8);
    triggerShake(7, 0.35);

    // Spawn up to 3 total active balls from the upper core / orbit
    const spawnCoords = [
      { x: 120, y: 160, vx: 150, vy: -120 },
      { x: 300, y: 160, vx: -150, vy: -120 },
      { x: 211, y: 155, vx: 90, vy: -180 },
    ];
    let idx = 0;
    while (state.balls.length < 3 && idx < spawnCoords.length) {
      const sp = spawnCoords[idx++];
      state.balls.push(createBall(sp.x, sp.y, sp.vx, sp.vy, true));
      addRing(sp.x, sp.y, 10, 44, '#38f6ff');
      addSparks(sp.x, sp.y, '#ff4fd8', 12);
    }
  }

  function advanceMultiballLock(x, y) {
    if (state.multiballActive) {
      addScore(750, x, y, 'JACKPOT!', '#38f6ff');
      return;
    }
    state.multiballLocks += 1;
    if (state.multiballLocks >= 3) {
      addScore(2000, x, y, 'MULTIBALL!', '#ff4fd8');
      triggerMultiball();
    } else {
      showToast(`LOCK ${state.multiballLocks}/3`, 1.4);
      addPopup(x, y, `LOCK ${state.multiballLocks}/3`, '#38f6ff');
    }
  }

  // ===== Easter Egg: HYPER =====
  function activateHyperdrive() {
    state.hyperTimer = HYPER_SECS;
    sfxHyper();
    showToast('HYPERDRIVE 2X + SHIELD!', 2.8);
    addRing(CENTER_POST.x, CENTER_POST.y, 6, 48, '#ffd45e');
    addSparks(CENTER_POST.x, CENTER_POST.y, '#38f6ff', 18);
    triggerShake(5, 0.25);
    updateHud();
  }

  function handleEggKey(key) {
    if (state.phase !== 'playing') return false;
    if (!/^[a-zA-Z]$/.test(key)) return false;
    const ch = key.toLowerCase();
    const now = performance.now();
    if (now - eggLastTime > EGG_TIMEOUT_MS) {
      eggBuffer = '';
    }
    const expected = HYPER_WORD[eggBuffer.length];
    if (ch === expected) {
      eggBuffer += ch;
      eggLastTime = now;
      const consumed = eggBuffer.length > 1; // protect mid-sequence 'p' from pausing
      if (eggBuffer === HYPER_WORD) {
        eggBuffer = '';
        activateHyperdrive();
        return true;
      }
      return consumed;
    } else {
      eggBuffer = ch === HYPER_WORD[0] ? ch : '';
      eggLastTime = eggBuffer ? now : 0;
      return false;
    }
  }

  // ===== Physics Primitives =====
  function closestPointOnSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-8) return { x: x1, y: y1, t: 0 };
    const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
    return { x: x1 + t * dx, y: y1 + t * dy, t };
  }

  function collideBallSegment(ball, x1, y1, x2, y2, rest, segRadius) {
    const sr = segRadius || 0;
    const cp = closestPointOnSegment(ball.x, ball.y, x1, y1, x2, y2);
    const dx = ball.x - cp.x;
    const dy = ball.y - cp.y;
    const distSq = dx * dx + dy * dy;
    const minDist = ball.r + sr;
    if (distSq >= minDist * minDist || distSq < 1e-10) return null;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const pen = minDist - dist;

    ball.x += nx * pen;
    ball.y += ny * pen;

    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      const imp = -(1 + rest) * vn;
      ball.vx += imp * nx;
      ball.vy += imp * ny;
    }
    return { nx, ny, cx: cp.x, cy: cp.y, impact: -vn };
  }

  function collideBallCircle(ball, cx, cy, r, rest, minOutSpeed) {
    const dx = ball.x - cx;
    const dy = ball.y - cy;
    const distSq = dx * dx + dy * dy;
    const minDist = ball.r + r;
    if (distSq >= minDist * minDist || distSq < 1e-10) return null;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const pen = minDist - dist;

    ball.x += nx * pen;
    ball.y += ny * pen;

    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      const imp = -(1 + rest) * vn;
      ball.vx += imp * nx;
      ball.vy += imp * ny;
    }

    if (minOutSpeed && minOutSpeed > 0) {
      const outVn = ball.vx * nx + ball.vy * ny;
      if (outVn < minOutSpeed) {
        ball.vx += (minOutSpeed - outVn) * nx;
        ball.vy += (minOutSpeed - outVn) * ny;
      }
    }
    return { nx, ny, cx: cx + nx * r, cy: cy + ny * r };
  }

  function collideBallFlipper(ball, fl) {
    const tipX = fl.px + Math.cos(fl.angle) * FLIPPER_LEN;
    const tipY = fl.py + Math.sin(fl.angle) * FLIPPER_LEN;
    const cp = closestPointOnSegment(ball.x, ball.y, fl.px, fl.py, tipX, tipY);
    const capR = FLIPPER_R_BASE + (FLIPPER_R_TIP - FLIPPER_R_BASE) * cp.t;
    const dx = ball.x - cp.x;
    const dy = ball.y - cp.y;
    const distSq = dx * dx + dy * dy;
    const minDist = ball.r + capR;
    if (distSq >= minDist * minDist || distSq < 1e-10) return false;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const pen = minDist - dist;

    ball.x += nx * pen;
    ball.y += ny * pen;

    // Velocity of contact point on rotating flipper: v = omega x r
    const armX = cp.x - fl.px;
    const armY = cp.y - fl.py;
    const surfVx = -fl.angVel * armY;
    const surfVy = fl.angVel * armX;

    const relVx = ball.vx - surfVx;
    const relVy = ball.vy - surfVy;
    const relVn = relVx * nx + relVy * ny;

    if (relVn < 0) {
      const swingingUp =
        (fl.dir === 1 && fl.angVel < -0.5) ||
        (fl.dir === -1 && fl.angVel > 0.5);
      // Lower restitution when resting so player can cradle/catch the ball cleanly
      const rest = swingingUp ? 0.62 : 0.34;
      const imp = -(1 + rest) * relVn;
      ball.vx += imp * nx;
      ball.vy += imp * ny;

      if (swingingUp) {
        // Extra crisp transfer proportional to lever arm (tip hits rocket harder)
        const lever = 0.4 + 0.6 * cp.t;
        ball.vx += surfVx * 0.32 * lever;
        ball.vy += surfVy * 0.32 * lever;
        addSparks(cp.x, cp.y, '#38f6ff', 5);
      }
    }
    return true;
  }

  function collideBallBall(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distSq = dx * dx + dy * dy;
    const minDist = a.r + b.r;
    if (distSq >= minDist * minDist || distSq < 1e-10) return;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = (minDist - dist) * 0.5;
    a.x -= nx * overlap;
    a.y -= ny * overlap;
    b.x += nx * overlap;
    b.y += ny * overlap;

    const rvx = b.vx - a.vx;
    const rvy = b.vy - a.vy;
    const vn = rvx * nx + rvy * ny;
    if (vn < 0) {
      const imp = -0.92 * vn;
      a.vx -= imp * nx;
      a.vy -= imp * ny;
      b.vx += imp * nx;
      b.vy += imp * ny;
    }
  }

  // ===== Simulation Step =====
  function stepFlippers(subDt) {
    for (const key of ['left', 'right']) {
      const fl = state.flippers[key];
      const active = fl.pressed && !state.tilted;
      const target = active ? fl.upAngle : fl.restAngle;
      const diff = target - fl.angle;
      const maxDelta = (active ? FLIPPER_SPEED_UP : FLIPPER_SPEED_DOWN) * subDt;
      const prevAngle = fl.angle;
      if (Math.abs(diff) <= maxDelta) {
        fl.angle = target;
      } else {
        fl.angle += Math.sign(diff) * maxDelta;
      }
      fl.angVel = (fl.angle - prevAngle) / subDt;
    }
  }

  function checkDropBank(bank) {
    const bankTargets = state.targets.filter((t) => t.bank === bank);
    if (bankTargets.every((t) => t.down) && state.bankResetTimers[bank] <= 0) {
      state.bankResetTimers[bank] = 1.1;
      const cx = bank === 'left' ? 75 : 345;
      addScore(1500, cx, 368, 'BANK CLEAR!', '#38f6ff');
      sfxTarget(true);
      state.kickbackLit = true;
      advanceMultiballLock(cx, 340);
    }
  }

  function handleBallDrain(ballIndex) {
    state.balls.splice(ballIndex, 1);

    // If other balls are still in play (Multiball), keep going!
    if (state.balls.length > 0) {
      if (state.balls.length === 1) {
        state.multiballActive = false;
      }
      return;
    }

    state.multiballActive = false;

    // Ball Saver rescue! Auto-plunge cleanly up the launcher lane into playfield.
    if (state.ballSaverTimer > 0 && !state.tilted) {
      state.ballSaverTimer = 0;
      state.plunger.holding = false;
      state.plunger.charge = 0;
      const saved = createBall(
        PLUNGER_CX,
        PLUNGER_REST_Y - BALL_R - 1,
        (Math.random() - 0.5) * 6,
        -1480,
        false
      );
      state.balls.push(saved);
      state.skillShotTimer = 4.5;
      sfxKickback();
      showToast('BALL SAVED!', 1.8);
      addRing(211, 690, 10, 56, '#38f6ff');
      updateHud();
      return;
    }

    sfxDrain();
    state.ballsLeft -= 1;
    state.combo = 0;
    state.comboTimer = 0;
    state.tiltHeat = 0;
    state.tilted = false;

    if (state.ballsLeft <= 0) {
      gameOver();
      return;
    }

    state.ballNum += 1;
    state.mult = 1;
    state.kickbackLit = true;
    LANES.forEach((l) => { l.lit = false; });
    spawnPlungerBall();
    showToast(`BALL ${state.ballNum}`, 1.6);
    updateHud();
  }

  function stepSimulation(dt) {
    if (state.phase !== 'playing') return;
    const clampedDt = clamp(dt, 0, 1 / 25);
    state.time += clampedDt;

    // Plunger charge while held
    if (state.plunger.holding && hasPlungerBall()) {
      state.plunger.charge = clamp(state.plunger.charge + clampedDt * 1.15, 0, 1);
    }

    // Decay timers
    if (state.comboTimer > 0) {
      state.comboTimer -= clampedDt;
      if (state.comboTimer <= 0) state.combo = 0;
    }
    if (state.ballSaverTimer > 0 && state.balls.some((b) => b.inPlay)) {
      state.ballSaverTimer = Math.max(0, state.ballSaverTimer - clampedDt);
    }
    if (state.skillShotTimer > 0) {
      state.skillShotTimer = Math.max(0, state.skillShotTimer - clampedDt);
    }
    if (state.tiltHeat > 0 && !state.tilted) {
      state.tiltHeat = Math.max(0, state.tiltHeat - clampedDt * 0.42);
    }
    if (state.nudgeCooldown > 0) {
      state.nudgeCooldown = Math.max(0, state.nudgeCooldown - clampedDt);
    }
    if (state.hyperTimer > 0) {
      state.hyperTimer = Math.max(0, state.hyperTimer - clampedDt);
      if (state.hyperTimer === 0) updateHud();
    }
    if (state.shakeTime > 0) {
      state.shakeTime = Math.max(0, state.shakeTime - clampedDt);
      if (state.shakeTime === 0) state.shakeMag = 0;
    }
    if (state.marqueeTimer > 0) {
      state.marqueeTimer -= clampedDt;
      if (state.marqueeTimer <= 0) {
        state.marqueeText = state.hyperTimer > 0 ? 'HYPERDRIVE 2X' : 'CYBER PINBALL';
      }
    }
    if (state.bannerTimer > 0) {
      state.bannerTimer -= clampedDt;
      if (state.bannerTimer <= 0) {
        bannerToast.classList.remove('active');
      }
    }

    // Flash decay
    BUMPERS.forEach((b) => { if (b.flash > 0) b.flash = Math.max(0, b.flash - clampedDt * 4.5); });
    SLINGSHOTS.forEach((s) => { if (s.flash > 0) s.flash = Math.max(0, s.flash - clampedDt * 5.0); });
    LANES.forEach((l) => { if (l.flash > 0) l.flash = Math.max(0, l.flash - clampedDt * 3.5); });
    state.targets.forEach((t) => { if (t.flash > 0) t.flash = Math.max(0, t.flash - clampedDt * 4.5); });
    if (CORE_SENSOR.flash > 0) CORE_SENSOR.flash = Math.max(0, CORE_SENSOR.flash - clampedDt * 3.5);
    if (CORE_SENSOR.cooldown > 0) CORE_SENSOR.cooldown = Math.max(0, CORE_SENSOR.cooldown - clampedDt);
    if (state.kickbackFlash > 0) state.kickbackFlash = Math.max(0, state.kickbackFlash - clampedDt * 3.0);

    // Spinner spin decay & tick scoring
    if (Math.abs(SPINNER.spinVel) > 0.2) {
      const prevHalf = Math.floor(SPINNER.angle / Math.PI);
      SPINNER.angle += SPINNER.spinVel * clampedDt;
      SPINNER.spinVel *= Math.exp(-2.4 * clampedDt);
      const nextHalf = Math.floor(SPINNER.angle / Math.PI);
      if (nextHalf !== prevHalf && !state.tilted) {
        SPINNER.flash = 1;
        addScore(50, SPINNER.x + 18, SPINNER.y - 10, null, '#38f6ff');
        sfxSpinner();
      }
    } else {
      SPINNER.spinVel = 0;
    }
    if (SPINNER.flash > 0) SPINNER.flash = Math.max(0, SPINNER.flash - clampedDt * 5);

    // Drop target bank reset timers (defer reset while a ball overlaps the bank)
    for (const bank of ['left', 'right']) {
      if (state.bankResetTimers[bank] > 0) {
        state.bankResetTimers[bank] -= clampedDt;
        if (state.bankResetTimers[bank] <= 0) {
          const bankTargets = state.targets.filter((t) => t.bank === bank);
          const blocked = state.balls.some((b) =>
            bankTargets.some((t) => {
              const cp = closestPointOnSegment(b.x, b.y, t.x1, t.y1, t.x2, t.y2);
              return Math.hypot(b.x - cp.x, b.y - cp.y) < b.r + 6;
            })
          );
          if (blocked) {
            state.bankResetTimers[bank] = 0.08;
          } else {
            bankTargets.forEach((t) => {
              t.down = false;
              t.flash = 1;
            });
          }
        }
      }
    }

    // Physics substeps
    const subDt = clampedDt / SUBSTEPS;
    const damp = Math.exp(-0.16 * subDt);

    for (let step = 0; step < SUBSTEPS; step++) {
      stepFlippers(subDt);

      const plungerTopY = PLUNGER_REST_Y + state.plunger.charge * 36;
      const prevXs = state.balls.map((b) => b.x);

      for (let i = 0; i < state.balls.length; i++) {
        const b = state.balls[i];

        // Integrate velocity & position
        b.vy += GRAVITY * subDt;
        b.vx *= damp;
        b.vy *= damp;

        // Clamp max velocity
        const spd = Math.hypot(b.vx, b.vy);
        if (spd > MAX_SPEED) {
          const s = MAX_SPEED / spd;
          b.vx *= s;
          b.vy *= s;
        }

        b.x += b.vx * subDt;
        b.y += b.vy * subDt;

        // Track when ball enters main playfield
        if (!b.inPlay && b.x < PLUNGER_WALL_X - BALL_R - 2) {
          b.inPlay = true;
        }

        // Plunger head floor inside plunger lane (always supports any ball in the chute)
        if (b.x > PLUNGER_WALL_X) {
          const restBallY = plungerTopY - b.r;
          if (b.y > restBallY) {
            b.y = restBallY;
            if (b.vy > 0) b.vy = 0;
            b.vx *= 0.85;
          }
          // Never allow a ball inside the plunger chute to stay trapped behind the one-way gate
          if (b.inPlay) {
            b.inPlay = false;
          }
        }

        // One-way plunger gate: blocks in-play balls from re-entering plunger chute
        if (b.inPlay) {
          collideBallSegment(b, PLUNGER_WALL_X, 60, PLUNGER_WALL_X, 155, 0.55, 2);
        }

        // Static walls & rails
        for (let w = 0; w < WALL_SEGMENTS.length; w++) {
          const seg = WALL_SEGMENTS[w];
          collideBallSegment(b, seg.x1, seg.y1, seg.x2, seg.y2, seg.rest, seg.kind === 'divider' ? 3.5 : 2);
        }

        // Slingshots
        for (let s = 0; s < SLINGSHOTS.length; s++) {
          const sl = SLINGSHOTS[s];
          const [p0, p1, p2] = sl.pts;
          // Active hypotenuse p0 -> p2
          const hit = collideBallSegment(b, p0.x, p0.y, p2.x, p2.y, 0.65, 3);
          if (hit && !state.tilted && hit.impact > 30) {
            b.vx = sl.kickX * 480 + hit.nx * 140;
            b.vy = sl.kickY * 480 + hit.ny * 140;
            sl.flash = 1;
            addScore(100, hit.cx, hit.cy - 10, null, '#ff4fd8');
            addSparks(hit.cx, hit.cy, '#ff4fd8', 7);
            sfxSlingshot();
            triggerShake(2.5, 0.1);
          }
          // Non-kicker sides
          collideBallSegment(b, p0.x, p0.y, p1.x, p1.y, 0.45, 2);
          collideBallSegment(b, p1.x, p1.y, p2.x, p2.y, 0.45, 2);
        }

        // Pop Bumpers
        for (let k = 0; k < BUMPERS.length; k++) {
          const bmp = BUMPERS[k];
          const hit = collideBallCircle(
            b,
            bmp.x,
            bmp.y,
            bmp.r,
            state.tilted ? 0.35 : 0.85,
            state.tilted ? 0 : 470
          );
          if (hit && !state.tilted) {
            bmp.flash = 1;
            state.combo = Math.min(state.combo + 1, 20);
            state.comboTimer = 2.6;
            const bonus = bmp.pts + Math.min(state.combo * 25, 250);
            addScore(bonus, bmp.x, bmp.y - bmp.r - 4, null, bmp.color);
            addRing(bmp.x, bmp.y, bmp.r, bmp.r + 24, bmp.color);
            addSparks(hit.cx, hit.cy, bmp.color, 10);
            sfxBumper(state.combo);
            triggerShake(3.2, 0.12);
          }
        }

        // Drop Targets
        for (let t = 0; t < state.targets.length; t++) {
          const tgt = state.targets[t];
          if (tgt.down) continue;
          const hit = collideBallSegment(b, tgt.x1, tgt.y1, tgt.x2, tgt.y2, 0.72, 4);
          if (hit && !state.tilted) {
            tgt.down = true;
            tgt.flash = 1;
            addScore(300, (tgt.x1 + tgt.x2) * 0.5, (tgt.y1 + tgt.y2) * 0.5, null, '#38f6ff');
            addSparks(hit.cx, hit.cy, '#38f6ff', 9);
            sfxTarget(false);
            checkDropBank(tgt.bank);
          }
        }

        // Hyperdrive center post
        if (state.hyperTimer > 0) {
          const hit = collideBallCircle(b, CENTER_POST.x, CENTER_POST.y, CENTER_POST.r, 0.85, 360);
          if (hit) {
            addRing(CENTER_POST.x, CENTER_POST.y, CENTER_POST.r, CENTER_POST.r + 18, '#ffd45e');
            addSparks(hit.cx, hit.cy, '#ffd45e', 6);
            playTone(660, 0.08, 'sine', 0.06, 990);
          }
        }

        // Flippers
        collideBallFlipper(b, state.flippers.left);
        collideBallFlipper(b, state.flippers.right);

        // Cooldowns on sensors
        for (let li = 0; li < 3; li++) {
          if (b.laneCooldown[li] > 0) b.laneCooldown[li] = Math.max(0, b.laneCooldown[li] - subDt);
        }
        if (b.spinnerCooldown > 0) b.spinnerCooldown = Math.max(0, b.spinnerCooldown - subDt);
        if (b.kickbackCooldown > 0) b.kickbackCooldown = Math.max(0, b.kickbackCooldown - subDt);

        // Rollover Lanes (N-E-O)
        for (let li = 0; li < LANES.length; li++) {
          const lane = LANES[li];
          if (b.laneCooldown[li] <= 0 && Math.hypot(b.x - lane.x, b.y - lane.y) < lane.r + b.r * 0.4) {
            b.laneCooldown[li] = 0.45;
            lane.flash = 1;
            if (!state.tilted) {
              if (state.skillShotTimer > 0 && li === state.skillShotLane) {
                state.skillShotTimer = 0;
                addScore(2500, lane.x, lane.y - 12, 'SKILL SHOT!', '#ffd45e');
                addRing(lane.x, lane.y, 10, 42, '#ffd45e');
                showToast('SKILL SHOT! +2500', 2.0);
                sfxLane(true);
              } else {
                addScore(200, lane.x, lane.y - 10, null, '#38f6ff');
              }
              lane.lit = true;
              if (LANES.every((l) => l.lit)) {
                state.mult = Math.min(8, state.mult + 1);
                addScore(1000, 211, 100, `${state.mult}x MULT!`, '#ffd45e');
                showToast(`MULTIPLIER ${state.mult}X!`, 2.0);
                sfxLane(true);
                LANES.forEach((l) => { l.lit = false; l.flash = 1; });
                updateHud();
              } else {
                sfxLane(false);
              }
            }
          }
        }

        // Cyber Core Sensor (center-top)
        if (
          CORE_SENSOR.cooldown <= 0 &&
          b.inPlay &&
          Math.hypot(b.x - CORE_SENSOR.x, b.y - CORE_SENSOR.y) < CORE_SENSOR.r + b.r * 0.4
        ) {
          CORE_SENSOR.cooldown = 1.2;
          CORE_SENSOR.flash = 1;
          if (!state.tilted) {
            addScore(400, CORE_SENSOR.x, CORE_SENSOR.y - 12, 'CORE HIT!', '#ff4fd8');
            addRing(CORE_SENSOR.x, CORE_SENSOR.y, 10, 34, '#ff4fd8');
            playTone(540, 0.12, 'triangle', 0.08, 860);
          }
        }

        // Left Orbit Spinner
        if (
          b.spinnerCooldown <= 0 &&
          Math.abs(b.x - SPINNER.x) < SPINNER.halfW &&
          Math.abs(b.y - SPINNER.y) < 12
        ) {
          b.spinnerCooldown = 0.25;
          const speedMag = Math.abs(b.vy);
          if (speedMag > 120) {
            SPINNER.spinVel += Math.sign(-b.vy || 1) * clamp(speedMag * 0.055, 8, 42);
            SPINNER.flash = 1;
          }
        }

        // Left Outlane Kickback
        if (
          state.kickbackLit &&
          !state.tilted &&
          b.kickbackCooldown <= 0 &&
          b.x >= KICKBACK_ZONE.xMin &&
          b.x <= KICKBACK_ZONE.xMax &&
          b.y >= KICKBACK_ZONE.yMin &&
          b.y <= KICKBACK_ZONE.yMax &&
          b.vy > 0
        ) {
          b.kickbackCooldown = 0.6;
          b.vy = -880;
          b.vx = 95;
          state.kickbackLit = false;
          state.kickbackFlash = 1;
          sfxKickback();
          addScore(500, 44, 595, 'KICKBACK!', '#38f6ff');
          addSparks(34, 620, '#38f6ff', 14);
          showToast('KICKBACK SAVE!', 1.5);
          triggerShake(4, 0.18);
        }
      }

      // Ball-vs-Ball collisions (Multiball)
      for (let i = 0; i < state.balls.length; i++) {
        for (let j = i + 1; j < state.balls.length; j++) {
          collideBallBall(state.balls[i], state.balls[j]);
        }
      }

      // Enforce playfield side/divider boundaries after targets & multiball collisions
      for (let i = 0; i < state.balls.length; i++) {
        const b = state.balls[i];
        if (!b.inPlay) continue;
        const leftMin = 18 + b.r + 2;
        const rightMax = PLUNGER_WALL_X - b.r - 2;
        if (prevXs[i] <= PLUNGER_WALL_X && b.x > rightMax) {
          b.x = rightMax;
          if (b.vx > 0) b.vx = -b.vx * 0.5;
        }
        if (prevXs[i] >= 18 && b.x < leftMin) {
          b.x = leftMin;
          if (b.vx < 0) b.vx = -b.vx * 0.5;
        }
      }
    }

    // Per-frame ball bookkeeping (trails, anti-stuck, drain check)
    for (let i = state.balls.length - 1; i >= 0; i--) {
      const b = state.balls[i];

      // Motion trail
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 10) b.trail.shift();

      // Anti-stuck safeguard (only when in play and flippers not cradling)
      const cradling = (state.flippers.left.pressed || state.flippers.right.pressed) && b.y > 610;
      if (b.inPlay && !cradling && Math.hypot(b.vx, b.vy) < 16) {
        b.stuckTime += clampedDt;
        if (b.stuckTime > 1.8) {
          b.vx += (b.x < 211 ? 140 : -140);
          b.vy -= 180;
          b.stuckTime = 0;
        }
      } else {
        b.stuckTime = 0;
      }

      // Drain check
      if (b.y > H + b.r + 12) {
        handleBallDrain(i);
      }
    }

    // Particles, popups, rings
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
      p.vy += 260 * clampedDt;
      p.life -= clampedDt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }
    for (let i = state.popups.length - 1; i >= 0; i--) {
      const p = state.popups[i];
      p.y -= 36 * clampedDt;
      p.life -= clampedDt;
      if (p.life <= 0) state.popups.splice(i, 1);
    }
    for (let i = state.rings.length - 1; i >= 0; i--) {
      const r = state.rings[i];
      r.life -= clampedDt;
      if (r.life <= 0) state.rings.splice(i, 1);
    }
  }

  // ===== Rendering =====
  function drawBackground() {
    const hyper = state.hyperTimer > 0;
    const hueShift = hyper ? (state.time * 160) % 360 : 0;

    // Deep synthwave table surface
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    if (hyper) {
      bgGrad.addColorStop(0, `hsl(${(275 + hueShift) % 360}, 58%, 12%)`);
      bgGrad.addColorStop(0.55, `hsl(${(245 + hueShift) % 360}, 55%, 8%)`);
      bgGrad.addColorStop(1, '#09071a');
    } else {
      bgGrad.addColorStop(0, '#130d30');
      bgGrad.addColorStop(0.45, '#0b0920');
      bgGrad.addColorStop(1, '#060512');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle synthwave perspective grid in playfield
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(18, H);
    ctx.lineTo(18, 150);
    for (let i = 0; i < ARCH_PTS.length; i++) {
      ctx.lineTo(ARCH_PTS[i].x, ARCH_PTS[i].y);
    }
    ctx.lineTo(442, H);
    ctx.closePath();
    ctx.clip();

    ctx.strokeStyle = hyper ? 'rgba(255, 212, 94, 0.12)' : 'rgba(56, 246, 255, 0.065)';
    ctx.lineWidth = 1;
    for (let y = 160; y < H; y += 36) {
      ctx.beginPath();
      ctx.moveTo(18, y);
      ctx.lineTo(PLUNGER_WALL_X, y);
      ctx.stroke();
    }
    for (let x = 50; x < PLUNGER_WALL_X; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 120);
      ctx.lineTo(x, H);
      ctx.stroke();
    }

    // Center table synth sun emblem (faint decorative backdrop)
    const sunGrad = ctx.createRadialGradient(211, 445, 8, 211, 445, 76);
    sunGrad.addColorStop(0, hyper ? 'rgba(255, 212, 94, 0.24)' : 'rgba(255, 79, 216, 0.14)');
    sunGrad.addColorStop(0.65, 'rgba(155, 109, 255, 0.06)');
    sunGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(211, 445, 76, 0, Math.PI * 2);
    ctx.fill();

    // Horizontal scanline stripes across synth sun
    ctx.fillStyle = '#09071a';
    for (let sy = 452; sy < 515; sy += 10) {
      ctx.fillRect(140, sy, 142, 3);
    }

    // Center status text / LED marquee on table
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 13px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = state.tilted
      ? '#ff4757'
      : hyper
        ? '#ffd45e'
        : 'rgba(56, 246, 255, 0.72)';
    ctx.fillText(state.tilted ? 'TILT — FLIPPERS DISABLED' : state.marqueeText, 211, 434);

    // Multiball lock LEDs
    const lockY = 468;
    for (let i = 0; i < 3; i++) {
      const lx = 179 + i * 32;
      const lit = state.multiballActive || i < state.multiballLocks;
      ctx.beginPath();
      ctx.arc(lx, lockY, 8, 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#ff4fd8' : 'rgba(255, 79, 216, 0.14)';
      ctx.fill();
      ctx.strokeStyle = lit ? '#ffd45e' : 'rgba(255, 79, 216, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.font = '700 9.5px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(237, 242, 255, 0.6)';
    ctx.fillText(state.multiballActive ? 'MULTIBALL ACTIVE' : 'MULTIBALL LOCK', 211, 488);

    // Ball Saver LED indicator above center drain
    const saverOn = state.ballSaverTimer > 0 && !state.tilted;
    const saverPulse = saverOn && (state.ballSaverTimer > 2.2 || Math.floor(state.time * 8) % 2 === 0);
    ctx.beginPath();
    ctx.roundRect(166, 616, 90, 20, 10);
    ctx.fillStyle = saverPulse ? 'rgba(56, 246, 255, 0.22)' : 'rgba(56, 246, 255, 0.05)';
    ctx.fill();
    ctx.strokeStyle = saverPulse ? '#38f6ff' : 'rgba(56, 246, 255, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.font = '800 9.5px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = saverPulse ? '#38f6ff' : 'rgba(152, 162, 214, 0.4)';
    ctx.fillText(saverOn ? 'BALL SAVER' : 'SHIELD OFF', 211, 626);

    ctx.restore();
  }

  function drawWallsAndRails() {
    const hyper = state.hyperTimer > 0;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer neon arch + cabinet rails
    for (const seg of WALL_SEGMENTS) {
      let color = '#6959d6';
      let width = 4;
      let glow = 'rgba(155, 109, 255, 0.45)';
      if (seg.kind === 'arch') {
        color = hyper ? '#ffd45e' : '#38f6ff';
        glow = hyper ? 'rgba(255, 212, 94, 0.55)' : 'rgba(56, 246, 255, 0.5)';
        width = 4.5;
      } else if (seg.kind === 'rail') {
        color = '#ff4fd8';
        glow = 'rgba(255, 79, 216, 0.45)';
        width = 4;
      } else if (seg.kind === 'divider') {
        color = '#38f6ff';
        glow = 'rgba(56, 246, 255, 0.6)';
        width = 6;
      } else if (seg.kind === 'apron') {
        color = '#9b6dff';
        width = 5;
      }

      ctx.shadowColor = glow;
      ctx.shadowBlur = 10;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();
    }

    // One-way gate visual flap at top of plunger chute
    ctx.shadowBlur = 6;
    ctx.shadowColor = 'rgba(255, 212, 94, 0.6)';
    ctx.strokeStyle = 'rgba(255, 212, 94, 0.65)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(PLUNGER_WALL_X, 76);
    ctx.lineTo(PLUNGER_WALL_X, 154);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();
  }

  function drawLanesAndCore() {
    ctx.save();
    for (let i = 0; i < LANES.length; i++) {
      const l = LANES[i];
      const isSkill = state.skillShotTimer > 0 && i === state.skillShotLane;
      const pulse = isSkill && Math.floor(state.time * 10) % 2 === 0;
      const active = l.lit || l.flash > 0.1 || pulse;

      ctx.beginPath();
      ctx.arc(l.x, l.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = isSkill
        ? (pulse ? 'rgba(255, 212, 94, 0.42)' : 'rgba(255, 212, 94, 0.15)')
        : l.lit
          ? 'rgba(56, 246, 255, 0.35)'
          : 'rgba(255, 255, 255, 0.05)';
      ctx.fill();

      ctx.shadowColor = isSkill ? '#ffd45e' : '#38f6ff';
      ctx.shadowBlur = active ? 14 : 0;
      ctx.strokeStyle = isSkill ? '#ffd45e' : (l.lit ? '#38f6ff' : 'rgba(152, 162, 214, 0.38)');
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.font = '800 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = active ? '#ffffff' : 'rgba(152, 162, 214, 0.65)';
      ctx.fillText(l.label, l.x, l.y + 0.5);
    }

    // Cyber Core sensor ring
    const cf = CORE_SENSOR.flash;
    ctx.beginPath();
    ctx.arc(CORE_SENSOR.x, CORE_SENSOR.y, CORE_SENSOR.r, 0, Math.PI * 2);
    ctx.fillStyle = cf > 0 ? `rgba(255, 79, 216, ${0.22 + cf * 0.45})` : 'rgba(255, 79, 216, 0.1)';
    ctx.fill();
    ctx.strokeStyle = cf > 0 ? '#ffd45e' : 'rgba(255, 79, 216, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(CORE_SENSOR.x, CORE_SENSOR.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#ff4fd8';
    ctx.fill();

    // Left Orbit Spinner
    const tiltCos = Math.cos(SPINNER.angle);
    const barH = Math.max(2, Math.abs(tiltCos) * 8);
    ctx.fillStyle = SPINNER.flash > 0 ? '#ffd45e' : '#38f6ff';
    ctx.shadowColor = '#38f6ff';
    ctx.shadowBlur = SPINNER.flash > 0 ? 14 : 6;
    ctx.fillRect(SPINNER.x - SPINNER.halfW + 4, SPINNER.y - barH * 0.5, (SPINNER.halfW - 4) * 2, barH);
    ctx.shadowBlur = 0;

    // Kickback indicator in left outlane
    const kbLit = state.kickbackLit || state.kickbackFlash > 0;
    ctx.beginPath();
    ctx.roundRect(22, 608, 24, 18, 5);
    ctx.fillStyle = state.kickbackFlash > 0
      ? 'rgba(255, 212, 94, 0.7)'
      : kbLit
        ? 'rgba(56, 246, 255, 0.25)'
        : 'rgba(255, 255, 255, 0.04)';
    ctx.fill();
    ctx.strokeStyle = kbLit ? '#38f6ff' : 'rgba(152, 162, 214, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = '900 10px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = kbLit ? '#38f6ff' : 'rgba(152, 162, 214, 0.35)';
    ctx.fillText('▲', 34, 617);

    ctx.restore();
  }

  function drawDropTargets() {
    ctx.save();
    for (const t of state.targets) {
      const mx = (t.x1 + t.x2) * 0.5;
      const my = (t.y1 + t.y2) * 0.5;
      if (t.down) {
        // Recessed slot
        ctx.strokeStyle = 'rgba(56, 246, 255, 0.2)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(t.x1, t.y1);
        ctx.lineTo(t.x2, t.y2);
        ctx.stroke();
        continue;
      }
      ctx.shadowColor = t.flash > 0 ? '#ffd45e' : '#38f6ff';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = t.flash > 0 ? '#ffd45e' : '#38f6ff';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(t.x1, t.y1);
      ctx.lineTo(t.x2, t.y2);
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.font = '800 9px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#070614';
      ctx.fillText(t.label, mx, my);
    }
    ctx.restore();
  }

  function drawBumpers() {
    ctx.save();
    for (const bmp of BUMPERS) {
      const f = bmp.flash;
      const r = bmp.r + f * 3.5;

      // Outer neon ring
      ctx.shadowColor = bmp.color;
      ctx.shadowBlur = state.tilted ? 0 : (14 + f * 18);
      ctx.beginPath();
      ctx.arc(bmp.x, bmp.y, r, 0, Math.PI * 2);
      const grad = ctx.createRadialGradient(bmp.x - 5, bmp.y - 5, 2, bmp.x, bmp.y, r);
      grad.addColorStop(0, f > 0.2 ? '#ffffff' : bmp.color);
      grad.addColorStop(0.55, state.tilted ? '#2a2645' : bmp.color);
      grad.addColorStop(1, '#1a1135');
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.lineWidth = 3;
      ctx.strokeStyle = f > 0.2 ? '#ffffff' : '#edf2ff';
      ctx.stroke();

      // Inner chrome cap
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(bmp.x, bmp.y, r * 0.46, 0, Math.PI * 2);
      ctx.fillStyle = '#120e28';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = bmp.color;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSlingshots() {
    ctx.save();
    for (const sl of SLINGSHOTS) {
      const [p0, p1, p2] = sl.pts;
      const f = sl.flash;

      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.closePath();
      ctx.fillStyle = f > 0 ? `rgba(255, 79, 216, ${0.28 + f * 0.45})` : 'rgba(155, 109, 255, 0.16)';
      ctx.fill();

      ctx.strokeStyle = '#6959d6';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Active neon kicker band on hypotenuse
      ctx.shadowColor = '#ff4fd8';
      ctx.shadowBlur = 10 + f * 16;
      ctx.strokeStyle = f > 0.15 ? '#ffd45e' : '#ff4fd8';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  function drawFlippers() {
    ctx.save();
    for (const key of ['left', 'right']) {
      const fl = state.flippers[key];
      const cos = Math.cos(fl.angle);
      const sin = Math.sin(fl.angle);
      const tipX = fl.px + cos * FLIPPER_LEN;
      const tipY = fl.py + sin * FLIPPER_LEN;
      const perpX = -sin;
      const perpY = cos;

      // Tapered capsule shape
      ctx.beginPath();
      ctx.moveTo(fl.px + perpX * FLIPPER_R_BASE, fl.py + perpY * FLIPPER_R_BASE);
      ctx.lineTo(tipX + perpX * FLIPPER_R_TIP, tipY + perpY * FLIPPER_R_TIP);
      ctx.arc(tipX, tipY, FLIPPER_R_TIP, fl.angle + Math.PI * 0.5, fl.angle - Math.PI * 0.5, true);
      ctx.lineTo(fl.px - perpX * FLIPPER_R_BASE, fl.py - perpY * FLIPPER_R_BASE);
      ctx.arc(fl.px, fl.py, FLIPPER_R_BASE, fl.angle - Math.PI * 0.5, fl.angle + Math.PI * 0.5, true);
      ctx.closePath();

      const activeColor = state.tilted ? '#4c466b' : (fl.pressed ? '#ffd45e' : '#38f6ff');
      ctx.shadowColor = activeColor;
      ctx.shadowBlur = state.tilted ? 0 : 14;
      ctx.fillStyle = state.tilted ? '#282442' : '#181438';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = activeColor;
      ctx.stroke();

      // Pivot rivet
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(fl.px, fl.py, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ff4fd8';
      ctx.fill();
    }

    // Hyperdrive center shield post
    if (state.hyperTimer > 0) {
      ctx.shadowColor = '#ffd45e';
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(CENTER_POST.x, CENTER_POST.y, CENTER_POST.r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd45e';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  function drawPlunger() {
    ctx.save();
    const topY = PLUNGER_REST_Y + state.plunger.charge * 36;
    const bottomY = 744;

    // Spring coils
    ctx.strokeStyle = state.plunger.charge > 0.65 ? '#ff4fd8' : '#38f6ff';
    ctx.lineWidth = 2.2;
    const coils = 7;
    ctx.beginPath();
    for (let i = 0; i <= coils; i++) {
      const y = topY + 6 + (i / coils) * Math.max(4, bottomY - topY - 6);
      const x = PLUNGER_CX + (i % 2 === 0 ? -7 : 7);
      if (i === 0) ctx.moveTo(PLUNGER_CX, topY + 6);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Plunger head plate
    ctx.shadowColor = '#ff4fd8';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#ff4fd8';
    ctx.beginPath();
    ctx.roundRect(PLUNGER_WALL_X + 4, topY, PLUNGER_OUTER_X - PLUNGER_WALL_X - 8, 8, 3);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Charge gauge glow on right chute wall when holding
    if (state.plunger.charge > 0.01) {
      const barH = state.plunger.charge * 110;
      const g = ctx.createLinearGradient(0, 690, 0, 580);
      g.addColorStop(0, '#38f6ff');
      g.addColorStop(0.6, '#ff4fd8');
      g.addColorStop(1, '#ffd45e');
      ctx.fillStyle = g;
      ctx.fillRect(PLUNGER_OUTER_X - 4, 690 - barH, 3, barH);
    }
    ctx.restore();
  }

  function drawBalls() {
    ctx.save();
    for (const b of state.balls) {
      // Comet motion trail
      for (let i = 0; i < b.trail.length - 1; i++) {
        const pt = b.trail[i];
        const frac = (i + 1) / b.trail.length;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, b.r * frac * 0.72, 0, Math.PI * 2);
        ctx.fillStyle = state.hyperTimer > 0
          ? `rgba(255, 212, 94, ${frac * 0.28})`
          : `rgba(56, 246, 255, ${frac * 0.25})`;
        ctx.fill();
      }

      // Metallic chrome pinball
      ctx.shadowColor = state.hyperTimer > 0 ? '#ffd45e' : '#38f6ff';
      ctx.shadowBlur = 12;
      const grad = ctx.createRadialGradient(b.x - 3, b.y - 3, 1.2, b.x, b.y, b.r);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.38, '#d9f7ff');
      grad.addColorStop(0.75, '#7f98d8');
      grad.addColorStop(1, '#2d285c');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawEffects() {
    ctx.save();
    // Expanding neon shockwave rings
    for (const r of state.rings) {
      const p = 1 - r.life / r.maxLife;
      const rad = r.rStart + (r.rEnd - r.rStart) * p;
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = Math.max(0, 1 - p);
      ctx.lineWidth = 2.5 * (1 - p * 0.5);
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Sparks
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Score popups
    ctx.font = '800 13px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pop of state.popups) {
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.fillStyle = '#070614';
      ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.restore();
  }

  function render() {
    ctx.save();
    if (state.shakeTime > 0 && !REDUCED_MOTION) {
      const sx = (Math.random() - 0.5) * 2 * state.shakeMag;
      const sy = (Math.random() - 0.5) * 2 * state.shakeMag;
      ctx.translate(sx, sy);
    }

    drawBackground();
    drawLanesAndCore();
    drawWallsAndRails();
    drawDropTargets();
    drawSlingshots();
    drawBumpers();
    drawPlunger();
    drawFlippers();
    drawBalls();
    drawEffects();

    ctx.restore();
  }

  // ===== Main Loop =====
  let lastTs = performance.now();
  function loop(ts) {
    const dt = (ts - lastTs) / 1000;
    lastTs = ts;
    stepSimulation(dt);
    render();
    requestAnimationFrame(loop);
  }

  // ===== Keyboard & Pointer Controls =====
  function isTypingTarget(el) {
    return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  }

  function isLeftFlipKey(code) {
    return code === 'ArrowLeft' || code === 'KeyA' || code === 'KeyZ' || code === 'ShiftLeft';
  }

  function isRightFlipKey(code) {
    return code === 'ArrowRight' || code === 'KeyD' || code === 'Slash' || code === 'ShiftRight';
  }

  function isPlungerKey(code) {
    return code === 'Space' || code === 'ArrowDown' || code === 'KeyS';
  }

  window.addEventListener('keydown', (e) => {
    if (isTypingTarget(e.target)) return;

    // Prevent browser scrolling on game keys
    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (e.repeat) return;

    // Easter egg check (only during playing; protects 'P' mid-HYPER)
    if (!e.ctrlKey && !e.metaKey && !e.altKey && handleEggKey(e.key)) {
      return;
    }

    // Mute toggle
    if (e.code === 'KeyM') {
      toggleMute();
      return;
    }

    // Pause toggle
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (state.phase === 'playing' || state.phase === 'paused') {
        togglePause();
      }
      return;
    }

    // Start / Restart from overlay
    if (state.phase === 'idle' || state.phase === 'gameover') {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyR') {
        startNewGame();
      }
      return;
    }

    if (state.phase !== 'playing') return;

    if (e.code === 'KeyR') {
      startNewGame();
      return;
    }

    heldKeys.add(e.code);

    if (isLeftFlipKey(e.code)) {
      setLeftFlipper(true);
    } else if (isRightFlipKey(e.code)) {
      setRightFlipper(true);
    } else if (isPlungerKey(e.code)) {
      if (hasPlungerBall()) {
        state.plunger.holding = true;
        btnLaunch.classList.add('is-down');
      }
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      nudgeTable();
    }
  });

  window.addEventListener('keyup', (e) => {
    heldKeys.delete(e.code);
    if (isLeftFlipKey(e.code)) {
      const stillHeld = ['ArrowLeft', 'KeyA', 'KeyZ', 'ShiftLeft'].some((k) => heldKeys.has(k));
      if (!stillHeld) setLeftFlipper(false);
    } else if (isRightFlipKey(e.code)) {
      const stillHeld = ['ArrowRight', 'KeyD', 'Slash', 'ShiftRight'].some((k) => heldKeys.has(k));
      if (!stillHeld) setRightFlipper(false);
    } else if (isPlungerKey(e.code)) {
      const stillHeld = ['Space', 'ArrowDown', 'KeyS'].some((k) => heldKeys.has(k));
      if (!stillHeld && state.plunger.holding) {
        releasePlunger();
      }
    }
  });

  // Auto-pause & clear stuck keys on blur / visibilitychange
  window.addEventListener('blur', () => {
    clearInputs();
    if (state.phase === 'playing') pauseGame();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInputs();
      if (state.phase === 'playing') pauseGame();
    }
  });

  // Overlay & HUD buttons
  function toggleMute() {
    muted = !muted;
    saveMute();
    if (!muted) ensureAudio();
    updateHud();
  }

  overlayBtn.addEventListener('click', () => {
    ensureAudio();
    if (state.phase === 'paused') resumeGame();
    else startNewGame();
  });

  pauseBtn.addEventListener('click', () => {
    if (state.phase === 'playing' || state.phase === 'paused') togglePause();
  });

  muteBtn.addEventListener('click', () => {
    toggleMute();
  });

  // On-screen controls bar (pointer events for both touch & mouse)
  function bindHoldBtn(el, onDown, onUp) {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudio();
      el.setPointerCapture(e.pointerId);
      onDown();
    });
    el.addEventListener('pointerup', (e) => {
      e.preventDefault();
      onUp();
    });
    el.addEventListener('pointercancel', () => onUp());
  }

  bindHoldBtn(btnLeft, () => setLeftFlipper(true), () => setLeftFlipper(false));
  bindHoldBtn(btnRight, () => setRightFlipper(true), () => setRightFlipper(false));
  bindHoldBtn(
    btnLaunch,
    () => {
      if (state.phase === 'playing' && hasPlungerBall()) {
        state.plunger.holding = true;
        btnLaunch.classList.add('is-down');
      }
    },
    () => {
      if (state.plunger.holding) releasePlunger();
    }
  );
  btnNudge.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    nudgeTable();
  });

  // Direct canvas pointer control: tap left/right halves to flip, right chute to pull plunger
  const activeCanvasPointers = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    if (state.phase !== 'playing') return;
    e.preventDefault();
    ensureAudio();
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    if (x >= PLUNGER_WALL_X - 8) {
      // Chute zone: only grab the plunger when a plunger ball is waiting there.
      // Mid-play taps in this zone are ignored (BUG-PIN-2) instead of falling
      // through to the right flipper.
      if (hasPlungerBall()) {
        activeCanvasPointers.set(e.pointerId, 'plunger');
        state.plunger.holding = true;
        btnLaunch.classList.add('is-down');
      }
    } else if (x < 211) {
      activeCanvasPointers.set(e.pointerId, 'left');
      setLeftFlipper(true);
    } else {
      activeCanvasPointers.set(e.pointerId, 'right');
      setRightFlipper(true);
    }
  });

  function releaseCanvasPointer(e) {
    const role = activeCanvasPointers.get(e.pointerId);
    if (!role) return;
    activeCanvasPointers.delete(e.pointerId);
    if (role === 'left') setLeftFlipper(false);
    else if (role === 'right') setRightFlipper(false);
    else if (role === 'plunger' && state.plunger.holding) releasePlunger();
  }

  canvas.addEventListener('pointerup', releaseCanvasPointer);
  canvas.addEventListener('pointercancel', releaseCanvasPointer);

  // ===== Smoke / Test Hooks =====
  window.__cyberPinball = {
    state: () => ({
      phase: state.phase,
      score: state.score,
      best: state.best,
      ballNum: state.ballNum,
      ballsLeft: state.ballsLeft,
      activeBalls: state.balls.length,
      inPlayBalls: state.balls.filter((b) => b.inPlay).length,
      mult: state.mult,
      combo: state.combo,
      multiballLocks: state.multiballLocks,
      multiballActive: state.multiballActive,
      ballSaverTimer: state.ballSaverTimer,
      skillShotTimer: state.skillShotTimer,
      skillShotLane: state.skillShotLane,
      kickbackLit: state.kickbackLit,
      tiltHeat: state.tiltHeat,
      tilted: state.tilted,
      hyperTimer: state.hyperTimer,
      muted,
      lanesLit: LANES.map((l) => l.lit),
      targetsDown: state.targets.filter((t) => t.down).map((t) => t.id),
      leftFlipperAngle: state.flippers.left.angle,
      rightFlipperAngle: state.flippers.right.angle,
      overlayHidden: overlay.classList.contains('hidden'),
      overlayTitle: overlayTitle.textContent,
    }),
    start: () => startNewGame(),
    pause: () => pauseGame(),
    resume: () => resumeGame(),
    launch: (power) => releasePlunger(typeof power === 'number' ? power : 0.85),
    setFlippers: (left, right) => {
      setLeftFlipper(!!left);
      setRightFlipper(!!right);
    },
    nudge: () => nudgeTable(),
    triggerMultiball: () => triggerMultiball(),
    clearBalls: () => { state.balls = []; },
    spawnBall: (x, y, vx, vy, inPlay = true) => {
      const b = createBall(x, y, vx, vy, inPlay);
      state.balls.push(b);
      return b;
    },
    ballPositions: () => state.balls.map((b) => ({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, inPlay: b.inPlay })),
    bumpers: () => BUMPERS.map((b) => ({ id: b.id, x: b.x, y: b.y, r: b.r })),
    dropTargets: () => state.targets.map((t) => ({ id: t.id, bank: t.bank, x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2, down: t.down })),
    setBallSaver: (secs) => { state.ballSaverTimer = secs; },
    step: (dt) => {
      stepSimulation(dt);
      render();
    },
  };

  // ===== Boot =====
  updateHud();
  render();
  requestAnimationFrame(loop);
})();
