(() => {
  'use strict';

  // ===== Constants =====
  const COLS = 60;
  const ROWS = 45;
  const CELL = 12;
  const WIDTH = COLS * CELL;   // 720
  const HEIGHT = ROWS * CELL;  // 540
  const BEST_KEY = 'neonCyclesBest_v1';
  const MUTE_KEY = 'neonCyclesMuted_v1';
  const MAX_ROUND_KEY = 'neonCyclesMaxRound_v1';
  const LEGACY_WORD = 'tron';
  const LEGACY_TIMEOUT_MS = 2000;
  const LEGACY_DURATION = 15.0;

  // Directions: 0=Up, 1=Right, 2=Down, 3=Left
  const DX = [0, 1, 0, -1];
  const DY = [-1, 0, 1, 0];

  const RIVAL_DEFS = [
    { name: 'VIPER',   color: '#ff4fd8', glow: 'rgba(255, 79, 216, 0.72)',  ai: 'hunter' },
    { name: 'SOLARIS', color: '#ffb84d', glow: 'rgba(255, 184, 77, 0.72)',  ai: 'territorial' },
    { name: 'MANTIS',  color: '#6dff8f', glow: 'rgba(109, 255, 143, 0.72)', ai: 'opportunist' },
    { name: 'PHANTOM', color: '#b967ff', glow: 'rgba(185, 103, 255, 0.75)', ai: 'interceptor' },
  ];

  const PICKUP_TYPES = [
    { type: 'boost',  label: '⚡', color: '#ffd45e', title: 'OVERCHARGE +BOOST' },
    { type: 'emp',    label: '✦', color: '#ff4fd8', title: 'EMP NOVA!' },
    { type: 'shield', label: '◈', color: '#38f6ff', title: 'AEGIS SHIELD' },
  ];

  // ===== DOM Elements =====
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const boardWrap = document.getElementById('board-wrap');
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
  const roundEl = document.getElementById('round-value');
  const livesEl = document.getElementById('lives-value');
  const boostFillEl = document.getElementById('boost-fill');
  const jumpStatusEl = document.getElementById('jump-status');
  const pauseBtn = document.getElementById('pause-btn');
  const muteBtn = document.getElementById('mute-btn');
  const overlayEl = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayMeta = document.getElementById('overlay-meta');
  const roundPickerEl = document.getElementById('round-picker');
  const roundPrevBtn = document.getElementById('round-prev');
  const roundPickerLabel = document.getElementById('round-picker-label');
  const roundNextBtn = document.getElementById('round-next');
  const overlayRetryButton = document.getElementById('overlay-retry-button');
  const overlayButton = document.getElementById('overlay-button');
  const bannerToast = document.getElementById('banner-toast');

  const btnUp = document.getElementById('btn-up');
  const btnDown = document.getElementById('btn-down');
  const btnLeft = document.getElementById('btn-left');
  const btnRight = document.getElementById('btn-right');
  const btnBoost = document.getElementById('btn-boost');
  const btnJump = document.getElementById('btn-jump');

  // ===== Storage =====
  function loadBest() {
    try {
      const v = parseInt(localStorage.getItem(BEST_KEY), 10);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch {
      return 0;
    }
  }

  function saveBest(val) {
    try {
      localStorage.setItem(BEST_KEY, String(Math.floor(val)));
    } catch {
      // Ignore storage quota/privacy failures
    }
  }

  function loadMuted() {
    try {
      return localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function saveMuted(val) {
    try {
      localStorage.setItem(MUTE_KEY, val ? '1' : '0');
    } catch {
      // Ignore storage quota/privacy failures
    }
  }

  function loadMaxRound() {
    try {
      const v = parseInt(localStorage.getItem(MAX_ROUND_KEY), 10);
      return Number.isFinite(v) && v > 1 ? v : 1;
    } catch {
      return 1;
    }
  }

  function saveMaxRound(val) {
    try {
      localStorage.setItem(MAX_ROUND_KEY, String(Math.max(1, Math.floor(val))));
    } catch {
      // Ignore storage quota/privacy failures
    }
  }

  // ===== Audio Engine (Procedural Web Audio) =====
  let audioCtx = null;
  let muted = loadMuted();
  let lastGrazeSfxAt = 0;
  muteBtn.textContent = muted ? '🔇' : '🔊';

  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { audioCtx = new AC(); } catch { return null; }
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, freqEnd, duration, type = 'sawtooth', gainPeak = 0.08, delay = 0) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function sfxTurn() {
    playTone(340, 520, 0.045, 'triangle', 0.055);
  }

  function sfxJump() {
    playTone(260, 780, 0.14, 'sine', 0.09);
    playTone(520, 1040, 0.12, 'triangle', 0.06, 0.04);
  }

  function sfxLand() {
    playTone(190, 95, 0.08, 'triangle', 0.07);
  }

  function sfxGraze() {
    const now = performance.now();
    if (now - lastGrazeSfxAt < 85) return;
    lastGrazeSfxAt = now;
    playTone(880 + Math.random() * 240, 1320, 0.04, 'square', 0.03);
  }

  function sfxPickup(type) {
    if (type === 'emp') {
      playTone(140, 42, 0.36, 'sawtooth', 0.12);
      playTone(620, 180, 0.28, 'triangle', 0.08, 0.02);
    } else if (type === 'shield') {
      playTone(440, 660, 0.12, 'sine', 0.08);
      playTone(660, 880, 0.16, 'triangle', 0.07, 0.07);
    } else {
      playTone(520, 980, 0.14, 'triangle', 0.08);
    }
  }

  function sfxPortal() {
    playTone(320, 960, 0.15, 'sine', 0.08);
    playTone(640, 280, 0.16, 'sine', 0.06, 0.05);
  }

  function sfxShieldBreak() {
    playTone(680, 180, 0.22, 'sawtooth', 0.11);
    playTone(340, 120, 0.25, 'square', 0.07, 0.03);
  }

  function sfxDerez(isPlayer) {
    if (isPlayer) {
      playTone(220, 48, 0.42, 'sawtooth', 0.14);
      playTone(150, 38, 0.48, 'square', 0.09, 0.04);
    } else {
      playTone(420, 90, 0.26, 'sawtooth', 0.11);
      playTone(640, 220, 0.18, 'triangle', 0.07, 0.03);
    }
  }

  function sfxRoundClear() {
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((n, i) => playTone(n, n * 1.02, 0.18, 'triangle', 0.08, i * 0.075));
  }

  function sfxLegacy() {
    const notes = [261.63, 329.63, 392.0, 523.25, 659.25, 783.99];
    notes.forEach((n, i) => playTone(n, n, 0.22, 'sawtooth', 0.07, i * 0.055));
  }

  // ===== Reusable BFS Buffer for AI =====
  const bfsVisited = new Int32Array(COLS * ROWS);
  const bfsQueue = new Int32Array(COLS * ROWS);
  let bfsStamp = 1;

  // ===== Game State =====
  const state = {
    phase: 'title', // 'title' | 'playing' | 'paused' | 'round_clear' | 'respawn' | 'gameover'
    score: 0,
    best: loadBest(),
    bestBeforeRun: 0,
    round: 1,
    maxRound: loadMaxRound(),
    selectedStartRound: loadMaxRound(),
    pendingRivalIndices: null,
    lives: 3,
    rivalsDerezzed: 0,
    cutOffs: 0,
    phaseJumps: 0,
    maxGrazeStreak: 0,
    grazeStreak: 0,
    attractResetTimer: 0,
    grid: new Uint8Array(COLS * ROWS),
    monoliths: [],
    portals: [], // pair: [{x,y,color,pairIdx}, {x,y,color,pairIdx}]
    cycles: [],
    pickups: [],
    particles: [],
    rings: [],
    floats: [],
    pickupTimer: 2.5,
    roundIntroTimer: 0,
    transitionTimer: 0,
    shakeTimer: 0,
    shakeMag: 0,
    elapsed: 0,
    boostHeld: false,
    legacyTimer: 0,
    eggProgress: 0,
    eggLastAt: 0,
    bannerTimer: 0,
    lastTs: 0,
  };

  function cellIdx(x, y) {
    return y * COLS + x;
  }

  function inBounds(x, y) {
    return x >= 0 && x < COLS && y >= 0 && y < ROWS;
  }

  function showBanner(msg, duration = 2.0) {
    bannerToast.textContent = msg;
    bannerToast.classList.add('is-visible');
    state.bannerTimer = duration;
  }

  function hideBanner() {
    bannerToast.classList.remove('is-visible');
    state.bannerTimer = 0;
  }

  function addScore(pts) {
    const mult = state.legacyTimer > 0 ? 2 : 1;
    state.score += Math.round(pts * mult);
    if (state.score > state.best) {
      state.best = state.score;
      saveBest(state.best);
    }
  }

  function addFloat(x, y, text, color = '#38f6ff') {
    state.floats.push({
      x,
      y,
      text,
      color,
      life: 0.95,
      maxLife: 0.95,
    });
  }

  function spawnRing(x, y, maxR, color) {
    state.rings.push({
      x,
      y,
      r: 6,
      maxR,
      color,
      life: 0.42,
      maxLife: 0.42,
    });
  }

  function spawnParticles(px, py, color, count = 18, speed = 150) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.85);
      state.particles.push({
        x: px,
        y: py,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2 + Math.random() * 3.5,
        color,
        life: 0.35 + Math.random() * 0.45,
        maxLife: 0.8,
      });
    }
  }

  function triggerShake(mag = 6, dur = 0.22) {
    state.shakeMag = Math.max(state.shakeMag, mag);
    state.shakeTimer = Math.max(state.shakeTimer, dur);
  }

  // ===== Arena Layout & Round Setup =====
  function addMonolith(cx, cy, w, h) {
    for (let y = cy; y < cy + h; y++) {
      for (let x = cx; x < cx + w; x++) {
        if (inBounds(x, y)) {
          state.grid[cellIdx(x, y)] = 1;
        }
      }
    }
    state.monoliths.push({ x: cx, y: cy, w, h });
  }

  function createCycle(id, name, x, y, dir, color, glow, isPlayer, aiType = null) {
    const cycle = {
      id,
      name,
      x,
      y,
      prevX: x,
      prevY: y,
      dir,
      queue: [],
      pendingCorner: null,
      color,
      glow,
      isPlayer,
      ai: aiType,
      alive: true,
      boost: 100,
      boosting: false,
      aiBoostTimer: 0,
      jumpTicks: 0,
      jumpCooldown: 0,
      shield: false,
      stepAccum: 0,
      segments: [[{ x, y }]],
      portalCooldown: 0,
      aiTurnLock: 0,
      impactGraceTimer: 0,
      impactGraceCooldown: 0,
      impactGraceTargetCode: 0,
    };
    state.grid[cellIdx(x, y)] = 10 + id;
    return cycle;
  }

  function setupRound(roundNum, rivalIndices = null) {
    state.round = roundNum;
    if (state.phase === 'playing' && roundNum > state.maxRound) {
      state.maxRound = roundNum;
      saveMaxRound(state.maxRound);
    }
    state.grid.fill(0);
    state.monoliths = [];
    state.portals = [];
    state.pickups = [];
    state.particles = [];
    state.rings = [];
    state.floats = [];
    state.grazeStreak = 0;
    state.pickupTimer = 2.0;
    state.roundIntroTimer = 0.65;
    state.transitionTimer = 0;
    state.boostHeld = false;

    const layout = roundNum === 1 ? 0 : ((roundNum - 1) % 4);
    // Layout 0: Open Grid (Round 1, 5, ...)
    // Layout 1: Four Corner Monoliths (Round 2, 6, ...)
    // Layout 2: Crossfire Pillars + Warp Portals (Round 3, 7, ...)
    // Layout 3: Twin Gates + Warp Portals (Round 4, 8, ...)
    if (layout === 1) {
      addMonolith(15, 11, 3, 3);
      addMonolith(COLS - 18, 11, 3, 3);
      addMonolith(15, ROWS - 14, 3, 3);
      addMonolith(COLS - 18, ROWS - 14, 3, 3);
    } else if (layout === 2) {
      addMonolith(28, 19, 4, 2);
      addMonolith(28, 24, 4, 2);
      addMonolith(20, 21, 2, 3);
      addMonolith(38, 21, 2, 3);
      state.portals = [
        { x: 14, y: 12, color: '#38f6ff', pairIdx: 1 },
        { x: COLS - 15, y: ROWS - 13, color: '#ff9a38', pairIdx: 0 },
      ];
    } else if (layout === 3) {
      addMonolith(21, 12, 2, 8);
      addMonolith(37, 25, 2, 8);
      addMonolith(21, 29, 2, 5);
      addMonolith(37, 11, 2, 5);
      state.portals = [
        { x: 12, y: Math.floor(ROWS / 2), color: '#38f6ff', pairIdx: 1 },
        { x: COLS - 13, y: Math.floor(ROWS / 2), color: '#ff9a38', pairIdx: 0 },
      ];
    }

    const player = createCycle(
      0,
      'PLAYER',
      10,
      Math.floor(ROWS / 2),
      1, // Right
      '#38f6ff',
      'rgba(56, 246, 255, 0.78)',
      true
    );

    const cycles = [player];
    const maxRivals = Math.min(4, roundNum);
    const rivalSpawns = [
      { x: COLS - 11, y: Math.floor(ROWS / 2), dir: 3 },      // Facing Left
      { x: Math.floor(COLS / 2), y: 8, dir: 2 },              // Facing Down
      { x: Math.floor(COLS / 2), y: ROWS - 9, dir: 0 },       // Facing Up
      { x: COLS - 11, y: 8, dir: 3 },                         // Facing Left (Upper Right)
    ];

    const activeIndices = Array.isArray(rivalIndices) && rivalIndices.length > 0
      ? rivalIndices.filter((idx) => idx >= 0 && idx < maxRivals)
      : Array.from({ length: maxRivals }, (_, idx) => idx);

    for (const i of activeIndices) {
      const def = RIVAL_DEFS[i];
      const sp = rivalSpawns[i];
      cycles.push(createCycle(i + 1, def.name, sp.x, sp.y, sp.dir, def.color, def.glow, false, def.ai));
    }

    state.cycles = cycles;
    spawnPickup();
    if (state.phase === 'playing') {
      const count = cycles.length - 1;
      const suffix = Array.isArray(rivalIndices) ? ' REMAIN' : '';
      showBanner(`ROUND ${roundNum} — ${count} RIVAL${count > 1 ? 'S' : ''}${suffix}`, 1.6);
    }
    updateHud();
  }

  function setupAttractRound() {
    state.attractResetTimer = 0;
    const layoutRound = 1 + Math.floor(Math.random() * 4);
    setupRound(layoutRound);
    state.round = 1;
    state.roundIntroTimer = 0;
    // Give attract-mode player cycle an AI personality so all cycles duel smoothly
    if (state.cycles[0]) state.cycles[0].ai = 'opportunist';
    hideBanner();
    updateHud();
  }

  function startNewGame(startRound = 1) {
    ensureAudio();
    const targetRound = Math.max(1, Math.floor(startRound));
    state.score = 0;
    state.bestBeforeRun = state.best;
    state.lives = 3;
    state.rivalsDerezzed = 0;
    state.cutOffs = 0;
    state.phaseJumps = 0;
    state.maxGrazeStreak = 0;
    state.legacyTimer = 0;
    state.eggProgress = 0;
    state.attractResetTimer = 0;
    state.pendingRivalIndices = null;
    boardWrap.classList.remove('is-legacy');
    state.phase = 'playing';
    setupRound(targetRound);
    hideOverlay();
    state.lastTs = 0;
    updateHud();
  }

  function syncOverlayControls() {
    // Round selector on title screen when maxRound > 1
    if (state.phase === 'title' && state.maxRound > 1) {
      state.selectedStartRound = Math.max(1, Math.min(state.maxRound, state.selectedStartRound));
      roundPickerEl.classList.remove('is-hidden');
      roundPickerLabel.textContent = `Start: Round ${state.selectedStartRound}`;
      roundPrevBtn.disabled = state.selectedStartRound <= 1;
      roundNextBtn.disabled = state.selectedStartRound >= state.maxRound;
    } else {
      roundPickerEl.classList.add('is-hidden');
    }

    // Retry Round N button on Game Over when round > 1
    if (state.phase === 'gameover' && state.round > 1) {
      overlayRetryButton.textContent = `Retry Round ${state.round}`;
      overlayRetryButton.classList.remove('is-hidden');
      overlayButton.classList.add('is-secondary');
    } else {
      overlayRetryButton.classList.add('is-hidden');
      overlayButton.classList.remove('is-secondary');
    }
  }

  function showOverlay(title, textHtml, metaHtml, buttonText) {
    overlayTitle.textContent = title;
    overlayText.innerHTML = textHtml;
    overlayMeta.innerHTML = metaHtml;
    overlayButton.textContent = buttonText;
    syncOverlayControls();
    overlayEl.classList.remove('is-hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('is-hidden');
  }

  function togglePause(forcePause = null) {
    if (state.phase !== 'playing' && state.phase !== 'paused') return;
    const shouldPause = forcePause !== null ? forcePause : state.phase === 'playing';
    if (shouldPause && state.phase === 'playing') {
      state.phase = 'paused';
      state.boostHeld = false;
      btnBoost.classList.remove('is-pressed');
      pauseBtn.textContent = '▶';
      showOverlay(
        'Grid Paused',
        'Press <strong>P</strong>, <strong>Esc</strong>, or <strong>Space</strong> to resume.',
        `Round <strong>${state.round}</strong> &middot; Score <strong>${state.score}</strong> &middot; Lives <strong>${state.lives}</strong>`,
        'Resume'
      );
    } else if (!shouldPause && state.phase === 'paused') {
      state.phase = 'playing';
      state.lastTs = 0;
      pauseBtn.textContent = '⏸';
      hideOverlay();
    }
  }

  function toggleMute() {
    muted = !muted;
    saveMuted(muted);
    muteBtn.textContent = muted ? '🔇' : '🔊';
    if (!muted) ensureAudio();
  }

  // ===== Pickups =====
  function spawnPickup(forcedType = null, fx = null, fy = null) {
    if (state.pickups.length >= 3 && !forcedType) return null;
    const def = forcedType
      ? (PICKUP_TYPES.find((p) => p.type === forcedType) || PICKUP_TYPES[0])
      : PICKUP_TYPES[Math.floor(Math.random() * PICKUP_TYPES.length)];

    let px = fx;
    let py = fy;
    if (px === null || py === null) {
      for (let tries = 0; tries < 80; tries++) {
        const cx = 4 + Math.floor(Math.random() * (COLS - 8));
        const cy = 4 + Math.floor(Math.random() * (ROWS - 8));
        if (state.grid[cellIdx(cx, cy)] !== 0) continue;
        if (state.portals.some((p) => Math.abs(p.x - cx) <= 2 && Math.abs(p.y - cy) <= 2)) continue;
        if (state.pickups.some((p) => p.x === cx && p.y === cy)) continue;
        px = cx;
        py = cy;
        break;
      }
    }
    if (px === null || py === null) return null;
    const item = {
      type: def.type,
      label: def.label,
      color: def.color,
      title: def.title,
      x: px,
      y: py,
      pulse: Math.random() * Math.PI * 2,
    };
    state.pickups.push(item);
    return item;
  }

  function rebuildSegmentsFromGrid(cycle) {
    const ownerCode = 10 + cycle.id;
    const nextSegs = [];
    for (const seg of cycle.segments) {
      let current = [];
      for (const pt of seg) {
        if (state.grid[cellIdx(pt.x, pt.y)] === ownerCode) {
          current.push(pt);
        } else if (current.length > 0) {
          nextSegs.push(current);
          current = [];
        }
      }
      if (current.length > 0) nextSegs.push(current);
    }
    if (nextSegs.length === 0 && cycle.alive) {
      nextSegs.push([{ x: cycle.x, y: cycle.y }]);
    }
    cycle.segments = nextSegs;
  }

  function triggerEmpBlast(cx, cy, radiusCells = 10, clearOwn = false) {
    let shattered = 0;
    const r2 = radiusCells * radiusCells;
    for (let y = Math.max(0, cy - radiusCells); y <= Math.min(ROWS - 1, cy + radiusCells); y++) {
      for (let x = Math.max(0, cx - radiusCells); x <= Math.min(COLS - 1, cx + radiusCells); x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        const code = state.grid[cellIdx(x, y)];
        if (code >= 11 || (clearOwn && code === 10)) {
          // Don't erase an alive cycle's current head cell
          const isHead = state.cycles.some((c) => c.alive && c.x === x && c.y === y);
          if (isHead) continue;
          state.grid[cellIdx(x, y)] = 0;
          shattered++;
          if (shattered <= 60 && Math.random() < 0.55) {
            const owner = state.cycles.find((c) => c.id === code - 10);
            spawnParticles((x + 0.5) * CELL, (y + 0.5) * CELL, owner ? owner.color : '#ff4fd8', 2, 120);
          }
        }
      }
    }
    for (const c of state.cycles) {
      if (c.alive) rebuildSegmentsFromGrid(c);
    }
    spawnRing((cx + 0.5) * CELL, (cy + 0.5) * CELL, radiusCells * CELL, '#ff4fd8');
    triggerShake(7, 0.24);
    return shattered;
  }

  function collectPickup(cycle, idx) {
    const p = state.pickups[idx];
    state.pickups.splice(idx, 1);
    const px = (p.x + 0.5) * CELL;
    const py = (p.y + 0.5) * CELL;
    spawnParticles(px, py, p.color, 18, 140);
    spawnRing(px, py, 44, p.color);

    if (cycle.isPlayer && state.phase === 'playing') {
      sfxPickup(p.type);
      if (p.type === 'boost') {
        cycle.boost = Math.min(100, cycle.boost + 55);
        addScore(60);
        addFloat(px, py - 8, '+BOOST +60', p.color);
      } else if (p.type === 'emp') {
        const count = triggerEmpBlast(p.x, p.y, 10, false);
        const pts = 80 + count * 12;
        addScore(pts);
        addFloat(px, py - 8, `EMP! +${pts}`, p.color);
        showBanner(`EMP NOVA — ${count} TRAILS SHATTERED!`, 1.4);
      } else if (p.type === 'shield') {
        cycle.shield = true;
        addScore(50);
        addFloat(px, py - 8, 'AEGIS SHIELD', p.color);
      }
    } else {
      // Rival (or attract-mode cycle) grabbed a pickup
      if (p.type === 'boost') {
        cycle.boost = Math.min(100, cycle.boost + 45);
        cycle.aiBoostTimer = 0.9;
      } else if (p.type === 'emp') {
        triggerEmpBlast(p.x, p.y, 8, true);
        if (state.phase === 'playing') {
          sfxPickup('emp');
          addFloat(px, py - 8, `${cycle.name} EMP!`, p.color);
        }
      } else if (p.type === 'shield') {
        cycle.shield = true;
      }
    }
  }

  // ===== Phase Jump =====
  function triggerPhaseJump() {
    if (state.phase !== 'playing') return false;
    const player = state.cycles[0];
    if (!player || !player.alive) return false;
    if (player.jumpTicks > 0) return false;
    if (player.jumpCooldown > 0) {
      addFloat((player.x + 0.5) * CELL, (player.y + 0.5) * CELL - 10, 'JUMP COOLDOWN', '#93a3d8');
      playTone(180, 140, 0.05, 'sine', 0.03);
      return false;
    }
    const cost = state.legacyTimer > 0 ? 0 : 35;
    if (player.boost < cost) {
      addFloat((player.x + 0.5) * CELL, (player.y + 0.5) * CELL - 10, 'LOW BOOST', '#ff5b73');
      return false;
    }
    player.boost = Math.max(0, player.boost - cost);
    player.jumpTicks = 4;
    player.jumpCooldown = 1.35;
    state.phaseJumps++;
    sfxJump();
    const px = (player.x + 0.5) * CELL;
    const py = (player.y + 0.5) * CELL;
    spawnRing(px, py, 34, '#38f6ff');
    spawnParticles(px, py, '#38f6ff', 12, 110);
    return true;
  }

  // ===== Input Queue =====
  function emitTurnGuardFeedback(cycle, gx, gy) {
    const px = (Math.max(0, Math.min(COLS - 1, gx)) + 0.5) * CELL;
    const py = (Math.max(0, Math.min(ROWS - 1, gy)) + 0.5) * CELL;
    spawnParticles(px, py, '#38f6ff', 4, 65);
    playTone(210, 170, 0.04, 'sine', 0.025);
  }

  function queueDirection(cycle, newDir) {
    if (!cycle || !cycle.alive) return;
    cycle.pendingCorner = null;

    // Allow flipping an accidental queued turn before the tick commits
    if (
      cycle.queue.length === 1 &&
      (newDir + 2) % 4 === cycle.queue[0] &&
      (newDir + 2) % 4 !== cycle.dir
    ) {
      cycle.queue.length = 0;
    }

    const refDir = cycle.queue.length > 0 ? cycle.queue[cycle.queue.length - 1] : cycle.dir;
    if (newDir === refDir) return;
    // Block 180-degree instant self-reversal
    if ((newDir + 2) % 4 === refDir) return;

    // Player corner-clear lookahead & self-trail turn guard (only when grounded & playing)
    if (cycle.isPlayer && cycle.jumpTicks <= 0 && cycle.impactGraceTimer <= 0 && state.phase === 'playing') {
      const ownCode = 10 + cycle.id;
      if (cycle.queue.length === 0) {
        const tx = cycle.x + DX[newDir];
        const ty = cycle.y + DY[newDir];
        const fx = cycle.x + DX[cycle.dir];
        const fy = cycle.y + DY[cycle.dir];
        const straightOpen = inBounds(fx, fy) && state.grid[cellIdx(fx, fy)] === 0;
        const targetCode = inBounds(tx, ty) ? state.grid[cellIdx(tx, ty)] : 1;
        const shieldRivalRam = cycle.shield && targetCode >= 11;

        if (targetCode !== 0 && !shieldRivalRam && straightOpen) {
          // Check 1-2 cells ahead for a clean corner opening in newDir
          let cornerSteps = 0;
          for (let k = 1; k <= 2; k++) {
            const cx = cycle.x + DX[cycle.dir] * k;
            const cy = cycle.y + DY[cycle.dir] * k;
            if (!inBounds(cx, cy) || state.grid[cellIdx(cx, cy)] !== 0) break;
            const kx = cx + DX[newDir];
            const ky = cy + DY[newDir];
            if (inBounds(kx, ky) && state.grid[cellIdx(kx, ky)] === 0) {
              cornerSteps = k;
              break;
            }
          }
          if (cornerSteps > 0) {
            cycle.pendingCorner = { dir: newDir, stepsLeft: cornerSteps };
            return;
          }
          // Block accidental sideways turn directly into your own trail when straight is open
          if (targetCode === ownCode) {
            emitTurnGuardFeedback(cycle, tx, ty);
            return;
          }
        }
      } else if (cycle.queue.length === 1) {
        const q0 = cycle.queue[0];
        const x1 = cycle.x + DX[q0];
        const y1 = cycle.y + DY[q0];
        const x2 = x1 + DX[newDir];
        const y2 = y1 + DY[newDir];
        const f1x = x1 + DX[q0];
        const f1y = y1 + DY[q0];
        const straightAfterQ0Open = inBounds(f1x, f1y) && state.grid[cellIdx(f1x, f1y)] === 0;
        if (inBounds(x2, y2) && state.grid[cellIdx(x2, y2)] === ownCode && straightAfterQ0Open) {
          emitTurnGuardFeedback(cycle, x2, y2);
          return;
        }
      }
    }

    if (cycle.queue.length < 2) {
      cycle.queue.push(newDir);
    } else {
      cycle.queue[1] = newDir;
    }
  }

  // ===== AI Decision Engine =====
  function checkPortalTarget(x, y, dir) {
    for (let i = 0; i < state.portals.length; i++) {
      const p = state.portals[i];
      if (p.x === x && p.y === y) {
        const dest = state.portals[p.pairIdx];
        return { x: dest.x + DX[dir], y: dest.y + DY[dir], warped: true };
      }
    }
    return { x, y, warped: false };
  }

  function isBlocked(x, y) {
    if (!inBounds(x, y)) return true;
    return state.grid[cellIdx(x, y)] !== 0;
  }

  function floodCount(startX, startY, limit = 180) {
    if (isBlocked(startX, startY)) return 0;
    bfsStamp++;
    if (bfsStamp > 1e9) {
      bfsVisited.fill(0);
      bfsStamp = 1;
    }
    const stamp = bfsStamp;
    let head = 0;
    let tail = 0;
    const startIdx = cellIdx(startX, startY);
    bfsVisited[startIdx] = stamp;
    bfsQueue[tail++] = startIdx;

    while (head < tail && tail < limit) {
      const cur = bfsQueue[head++];
      const cx = cur % COLS;
      const cy = (cur / COLS) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        if (!inBounds(nx, ny)) continue;
        const ni = cellIdx(nx, ny);
        if (bfsVisited[ni] === stamp || state.grid[ni] !== 0) continue;
        bfsVisited[ni] = stamp;
        bfsQueue[tail++] = ni;
        if (tail >= limit) break;
      }
    }
    return tail;
  }

  function rayClearance(startX, startY, dir, maxDist = 14) {
    let dist = 0;
    let cx = startX;
    let cy = startY;
    for (let i = 0; i < maxDist; i++) {
      cx += DX[dir];
      cy += DY[dir];
      if (isBlocked(cx, cy)) break;
      dist++;
    }
    return dist;
  }

  function chooseAiDirection(cycle) {
    const candidates = [cycle.dir, (cycle.dir + 3) % 4, (cycle.dir + 1) % 4];
    const player = state.cycles[0];
    const playerActive = state.phase === 'playing' && player && player.alive && player !== cycle;

    // Maintain turn commitment for a few cells so AI moves in clean readable lines
    if (cycle.aiTurnLock > 0) {
      const straightPortal = checkPortalTarget(cycle.x + DX[cycle.dir], cycle.y + DY[cycle.dir], cycle.dir);
      const straightOk = !isBlocked(straightPortal.x, straightPortal.y) && floodCount(straightPortal.x, straightPortal.y, 18) >= 10;
      const rightInPlayerNose =
        playerActive &&
        straightPortal.x === player.x + DX[player.dir] &&
        straightPortal.y === player.y + DY[player.dir];
      if (straightOk && !rightInPlayerNose) {
        cycle.aiTurnLock--;
        return cycle.dir;
      }
      cycle.aiTurnLock = 0;
    }

    let bestDir = cycle.dir;
    let bestScore = -1e9;

    const smartness = Math.min(1, 0.55 + state.round * 0.12);

    // Precompute the player's immediate unreactable forward nose cone (1-3 cells, 4 if boosting)
    const noseCells = [];
    if (playerActive) {
      const noseLen = player.boosting ? 4 : 3;
      for (let k = 1; k <= noseLen; k++) {
        noseCells.push({
          x: player.x + DX[player.dir] * k,
          y: player.y + DY[player.dir] * k,
        });
      }
    }

    const distToPlayer = playerActive
      ? Math.abs(cycle.x - player.x) + Math.abs(cycle.y - player.y)
      : 999;

    for (const d of candidates) {
      let nx = cycle.x + DX[d];
      let ny = cycle.y + DY[d];
      const portal = checkPortalTarget(nx, ny, d);
      nx = portal.x;
      ny = portal.y;

      // Shielded AIs may hunt unshielded enemy cycles to ram them
      let ramBonus = 0;
      if (cycle.shield && inBounds(nx, ny)) {
        const cellCode = state.grid[cellIdx(nx, ny)];
        if (cellCode >= 10) {
          const victim = state.cycles.find(
            (c) => c.alive && c !== cycle && c.id === cellCode - 10 && !c.shield
          );
          if (victim) ramBonus = 170;
        }
      }

      if (isBlocked(nx, ny) && !ramBonus) continue;

      const area = floodCount(nx, ny, 160);
      const ray = rayClearance(nx, ny, d, 14);
      let score = area * 2.2 + ray * 1.4 + ramBonus;

      // Prefer continuing straight slightly so trails form clean geometric lines
      if (d === cycle.dir) score += 3.2;

      // Anti-cutoff fairness buffer: avoid turning straight into the player's immediate nose cone
      if (playerActive && d !== cycle.dir) {
        let inNoseCone = false;
        for (let k = 0; k < noseCells.length; k++) {
          if (noseCells[k].x === nx && noseCells[k].y === ny) {
            inNoseCone = true;
            break;
          }
        }
        if (inNoseCone) {
          score -= 180;
        } else if (
          Math.abs(nx - (player.x + DX[player.dir])) + Math.abs(ny - (player.y + DY[player.dir])) <= 1
        ) {
          score -= 55;
        }
      }

      // Avoid hugging the outer wall unnecessarily
      const wallMargin = Math.min(nx, COLS - 1 - nx, ny, ROWS - 1 - ny);
      if (wallMargin <= 1) score -= 5.0;

      // Personality bias (only when plenty of open space and not already bumper-to-bumper)
      if (area >= 28 && player && player.alive && player !== cycle) {
        if (cycle.ai === 'hunter' && distToPlayer > 4) {
          const tx = player.x + DX[player.dir] * 7;
          const ty = player.y + DY[player.dir] * 7;
          const dist = Math.abs(nx - tx) + Math.abs(ny - ty);
          score -= dist * 0.26 * smartness;
        } else if (cycle.ai === 'interceptor' && distToPlayer > 4) {
          const tx = player.x + DX[player.dir] * 10;
          const ty = player.y + DY[player.dir] * 10;
          const dist = Math.abs(nx - tx) + Math.abs(ny - ty);
          score -= dist * 0.28 * smartness;
        } else if (cycle.ai === 'opportunist' && state.pickups.length > 0) {
          let nearDist = 999;
          for (const p of state.pickups) {
            const pd = Math.abs(nx - p.x) + Math.abs(ny - p.y);
            if (pd < nearDist) nearDist = pd;
          }
          if (nearDist < 18) score -= nearDist * 0.55;
        } else if (cycle.ai === 'territorial') {
          const centerDist = Math.abs(nx - COLS / 2) + Math.abs(ny - ROWS / 2);
          score -= centerDist * 0.14;
        }
      }

      // Controlled imperfection so skilled players can bait & outplay rivals
      score += (Math.random() - 0.5) * (4.5 * (1.15 - smartness * 0.7));

      if (score > bestScore) {
        bestScore = score;
        bestDir = d;
      }
    }

    if (bestDir !== cycle.dir) {
      cycle.aiTurnLock = 2 + Math.floor(Math.random() * 2);
    }

    // AI Phase Jump rescue in Round 3+ when trapped in a tiny pocket (never landing right on player)
    if (
      state.round >= 3 &&
      !cycle.isPlayer &&
      cycle.jumpTicks <= 0 &&
      cycle.jumpCooldown <= 0 &&
      cycle.boost >= 35
    ) {
      const chosenPortal = checkPortalTarget(cycle.x + DX[bestDir], cycle.y + DY[bestDir], bestDir);
      const chosenArea = isBlocked(chosenPortal.x, chosenPortal.y)
        ? 0
        : floodCount(chosenPortal.x, chosenPortal.y, 24);
      if (chosenArea <= 5) {
        // Check jumping straight along current dir (skips 3 cells, lands on +4)
        const lx = cycle.x + DX[cycle.dir] * 4;
        const ly = cycle.y + DY[cycle.dir] * 4;
        const safeFromPlayer =
          !playerActive || Math.abs(lx - player.x) + Math.abs(ly - player.y) > 4;
        let hasObstacleInPath = false;
        for (let k = 1; k <= 3; k++) {
          if (isBlocked(cycle.x + DX[cycle.dir] * k, cycle.y + DY[cycle.dir] * k)) {
            hasObstacleInPath = true;
            break;
          }
        }
        if (safeFromPlayer && hasObstacleInPath && inBounds(lx, ly) && !isBlocked(lx, ly) && floodCount(lx, ly, 24) >= 10) {
          cycle.boost -= 35;
          cycle.jumpTicks = 4;
          cycle.jumpCooldown = 2.8;
          const px = (cycle.x + 0.5) * CELL;
          const py = (cycle.y + 0.5) * CELL;
          spawnRing(px, py, 30, cycle.color);
          spawnParticles(px, py, cycle.color, 10, 100);
          if (state.phase === 'playing') {
            sfxJump();
            addFloat(px, py - 10, `${cycle.name} JUMP!`, cycle.color);
          }
          return cycle.dir;
        }
      }
    }

    // Hunter / Interceptor AI occasionally bursts boost on long straightaways (Round 2+, away from nose)
    if (
      (state.round >= 2 || state.phase === 'title') &&
      (cycle.ai === 'hunter' || cycle.ai === 'interceptor') &&
      cycle.aiBoostTimer <= 0 &&
      cycle.boost > 55 &&
      bestDir === cycle.dir &&
      distToPlayer > 6
    ) {
      const straight = rayClearance(cycle.x, cycle.y, bestDir, 12);
      if (straight >= 9 && Math.random() < 0.03) {
        cycle.aiBoostTimer = 0.5;
      }
    }

    return bestDir;
  }

  // ===== Derezzing & Combat =====
  function shatterCycleTrail(cycle) {
    const code = 10 + cycle.id;
    let count = 0;
    for (let i = 0; i < state.grid.length; i++) {
      if (state.grid[i] === code) {
        state.grid[i] = 0;
        count++;
        if (count % 3 === 0) {
          const x = i % COLS;
          const y = (i / COLS) | 0;
          spawnParticles((x + 0.5) * CELL, (y + 0.5) * CELL, cycle.color, 1, 95);
        }
      }
    }
    cycle.segments = [];
  }

  function derezCycle(cycle, killerCode = 0) {
    if (!cycle.alive) return;
    cycle.alive = false;
    const px = (cycle.x + 0.5) * CELL;
    const py = (cycle.y + 0.5) * CELL;
    spawnParticles(px, py, cycle.color, 34, 210);
    spawnParticles(px, py, '#ffffff', 12, 160);
    spawnRing(px, py, 68, cycle.color);

    // Attract mode on title screen: shatter trail silently and reset after duel ends
    if (state.phase === 'title') {
      shatterCycleTrail(cycle);
      const aliveCount = state.cycles.filter((c) => c.alive).length;
      if (aliveCount <= 1 && state.attractResetTimer <= 0) {
        state.attractResetTimer = 1.35;
      }
      return;
    }

    triggerShake(cycle.isPlayer ? 11 : 7, cycle.isPlayer ? 0.35 : 0.22);
    sfxDerez(cycle.isPlayer);

    if (cycle.isPlayer) {
      state.lives--;
      state.boostHeld = false;
      updateHud();
      if (state.lives <= 0) {
        state.phase = 'gameover';
        state.pendingRivalIndices = null;
        saveBest(state.best);
        const isNewBest = state.score > state.bestBeforeRun && state.score > 0;
        const bestBadge = isNewBest ? ' <span class="new-best-badge">NEW BEST!</span>' : '';
        const continueNote = state.round > 1
          ? ` &middot; Continue at <strong>Round ${state.round}</strong> or restart Round 1`
          : '';
        showOverlay(
          'Derezzed',
          `Final Score: <strong>${state.score}</strong> &middot; Best: <strong>${state.best}</strong>${bestBadge}`,
          `Reached <strong>Round ${state.round}</strong> &middot; Derezzed: <strong>${state.rivalsDerezzed}</strong> (<strong>${state.cutOffs}</strong> Cut-Offs) &middot; Max Graze: <strong>${state.maxGrazeStreak}</strong>${continueNote}`,
          state.round > 1 ? 'Start Round 1' : 'Play Again'
        );
      } else {
        state.pendingRivalIndices = state.cycles
          .slice(1)
          .filter((c) => c.alive)
          .map((c) => c.id - 1);
        state.phase = 'respawn';
        state.transitionTimer = 1.15;
        showBanner(`CYCLE DEREZZED — ${state.lives} ${state.lives === 1 ? 'LIFE' : 'LIVES'} LEFT`, 1.1);
      }
    } else {
      shatterCycleTrail(cycle);
      state.rivalsDerezzed++;
      const basePts = 250 * state.round;
      const cutOffBonus = killerCode === 10 ? 150 : 0;
      if (cutOffBonus) state.cutOffs++;
      const total = basePts + cutOffBonus;
      addScore(total);
      addFloat(px, py - 10, cutOffBonus ? `CUT-OFF ${cycle.name}! +${total}` : `${cycle.name} DEREZ! +${total}`, '#ffd45e');

      // Check if all rivals are defeated
      const aliveRivals = state.cycles.filter((c) => !c.isPlayer && c.alive);
      if (aliveRivals.length === 0 && state.cycles[0].alive) {
        const clearBonus = 500 * state.round;
        addScore(clearBonus);
        let lifeReward = false;
        if (state.round % 3 === 0 && state.lives < 5) {
          state.lives++;
          lifeReward = true;
          addFloat(px, py - 24, '+1 EXTRA LIFE!', '#6dff8f');
        }
        sfxRoundClear();
        state.phase = 'round_clear';
        state.transitionTimer = 1.3;
        showBanner(
          lifeReward
            ? `ROUND ${state.round} CLEARED! +${clearBonus} · +1 LIFE!`
            : `ROUND ${state.round} CLEARED! +${clearBonus}`,
          1.35
        );
        updateHud();
      }
    }
  }

  // ===== Step Logic (Per-Cycle Grid Tick) =====
  function checkSparkGraze(player) {
    if (player.jumpTicks > 0 || state.phase !== 'playing') return;
    const leftDir = (player.dir + 3) % 4;
    const rightDir = (player.dir + 1) % 4;
    let grazedSide = null;
    let bestPriority = -1;
    let grazedCode = 0;

    for (const side of [leftDir, rightDir]) {
      const gx = player.x + DX[side];
      const gy = player.y + DY[side];
      if (!inBounds(gx, gy)) {
        if (bestPriority < 1) {
          bestPriority = 1;
          grazedSide = side;
          grazedCode = 0; // Wall
        }
        continue;
      }
      const code = state.grid[cellIdx(gx, gy)];
      if (code !== 0) {
        // Priority: Rival trail (3) > Monolith (2) > Own trail (1)
        const priority = code >= 11 ? 3 : (code === 1 ? 2 : 1);
        if (priority > bestPriority) {
          bestPriority = priority;
          grazedSide = side;
          grazedCode = code;
        }
      }
    }

    if (grazedSide !== null) {
      state.grazeStreak++;
      if (state.grazeStreak > state.maxGrazeStreak) {
        state.maxGrazeStreak = state.grazeStreak;
      }
      const isRivalTrail = grazedCode >= 11;
      const isMonolith = grazedCode === 1;
      const boostGain = isRivalTrail ? 6.5 : (isMonolith ? 4.0 : 2.2);
      const ptsGain = isRivalTrail ? 10 : (isMonolith ? 5 : 2);
      player.boost = Math.min(100, player.boost + boostGain);
      addScore(ptsGain);
      sfxGraze();
      const sx = (player.x + 0.5 + DX[grazedSide] * 0.45) * CELL;
      const sy = (player.y + 0.5 + DY[grazedSide] * 0.45) * CELL;
      spawnParticles(sx, sy, isRivalTrail ? '#ff4fd8' : '#ffd45e', isRivalTrail ? 4 : 2, 95);
      if (state.grazeStreak % 10 === 0) {
        addFloat(
          sx,
          sy - 10,
          isRivalTrail ? `RIVAL GRAZE ×${state.grazeStreak}` : `SPARK GRAZE ×${state.grazeStreak}`,
          isRivalTrail ? '#ff4fd8' : '#ffd45e'
        );
      }
    } else {
      state.grazeStreak = 0;
    }
  }

  function stepCycle(cycle) {
    if (!cycle.alive) return;
    const isAttract = state.phase === 'title';

    // Choose direction
    if (cycle.isPlayer && !isAttract) {
      if (cycle.queue.length > 0) {
        cycle.pendingCorner = null;
        const nextDir = cycle.queue.shift();
        if (nextDir !== cycle.dir && (nextDir + 2) % 4 !== cycle.dir) {
          cycle.dir = nextDir;
          sfxTurn();
        }
      } else if (cycle.pendingCorner) {
        const pc = cycle.pendingCorner;
        const px = cycle.x + DX[pc.dir];
        const py = cycle.y + DY[pc.dir];
        if (inBounds(px, py) && state.grid[cellIdx(px, py)] === 0) {
          if (pc.dir !== cycle.dir && (pc.dir + 2) % 4 !== cycle.dir) {
            cycle.dir = pc.dir;
            sfxTurn();
          }
          cycle.pendingCorner = null;
        } else if (pc.stepsLeft > 0) {
          pc.stepsLeft--;
        } else {
          cycle.pendingCorner = null;
        }
      }
    } else {
      cycle.dir = chooseAiDirection(cycle);
    }

    cycle.prevX = cycle.x;
    cycle.prevY = cycle.y;

    let nx = cycle.x + DX[cycle.dir];
    let ny = cycle.y + DY[cycle.dir];
    let warped = false;

    // Portal check (only when grounded)
    if (cycle.jumpTicks <= 0 && cycle.portalCooldown <= 0) {
      const pRes = checkPortalTarget(nx, ny, cycle.dir);
      if (pRes.warped) {
        nx = pRes.x;
        ny = pRes.y;
        warped = true;
        cycle.portalCooldown = 3;
        if (cycle.isPlayer && !isAttract) sfxPortal();
        spawnRing((cycle.x + 0.5) * CELL, (cycle.y + 0.5) * CELL, 28, '#38f6ff');
        spawnRing((nx + 0.5) * CELL, (ny + 0.5) * CELL, 32, '#ff9a38');
        // Clear a 2-cell safe runway past the portal exit to prevent blind warp deaths
        for (let step = 0; step <= 1; step++) {
          const ex = nx + DX[cycle.dir] * step;
          const ey = ny + DY[cycle.dir] * step;
          if (inBounds(ex, ey) && state.grid[cellIdx(ex, ey)] >= 10) {
            const occupant = state.cycles.some((c) => c.alive && c.x === ex && c.y === ey);
            if (!occupant) {
              const ownerCode = state.grid[cellIdx(ex, ey)];
              state.grid[cellIdx(ex, ey)] = 0;
              const owner = state.cycles.find((c) => c.id === ownerCode - 10);
              if (owner && owner.alive) rebuildSegmentsFromGrid(owner);
              spawnParticles((ex + 0.5) * CELL, (ey + 0.5) * CELL, '#ff9a38', 6, 100);
            }
          }
        }
      }
    } else if (cycle.portalCooldown > 0) {
      cycle.portalCooldown--;
    }

    // Outer boundary wall is ALWAYS lethal (with brief player clutch reflex grace)
    if (!inBounds(nx, ny)) {
      if (
        cycle.isPlayer &&
        !isAttract &&
        state.phase === 'playing' &&
        cycle.impactGraceCooldown <= 0 &&
        cycle.impactGraceTimer <= 0
      ) {
        cycle.impactGraceTimer = 0.13;
        cycle.impactGraceTargetCode = 1;
        cycle.stepAccum = 0;
        spawnParticles((cycle.x + 0.5 + DX[cycle.dir] * 0.4) * CELL, (cycle.y + 0.5 + DY[cycle.dir] * 0.4) * CELL, '#ff5b73', 8, 120);
        playTone(290, 180, 0.07, 'sawtooth', 0.06);
        return;
      }
      derezCycle(cycle, 1);
      return;
    }

    const wasJumping = cycle.jumpTicks > 0;
    const nextJumpTicks = cycle.jumpTicks > 0 ? cycle.jumpTicks - 1 : 0;
    const stillAirborne = nextJumpTicks > 0;

    // Collision check if grounded (including the exact cell you land on)
    const targetCode = state.grid[cellIdx(nx, ny)];
    if (!stillAirborne && targetCode !== 0) {
      const owner =
        targetCode >= 10
          ? state.cycles.find((c) => c.alive && c !== cycle && c.id === targetCode - 10)
          : null;

      if (owner) {
        // Shield-vs-shield clash: both cycles derezz
        if (cycle.shield && owner.shield) {
          cycle.shield = false;
          owner.shield = false;
          spawnRing((nx + 0.5) * CELL, (ny + 0.5) * CELL, 72, '#ff5b73');
          spawnRing((nx + 0.5) * CELL, (ny + 0.5) * CELL, 46, '#38f6ff');
          if (!isAttract) {
            sfxShieldBreak();
            showBanner('SHIELD CLASH — MUTUAL DEREZZ!', 1.2);
          }
          derezCycle(cycle, 10 + owner.id);
          derezCycle(owner, 10 + cycle.id);
          return;
        }
        // Shielded ram: the shielded cycle eliminates the other and loses its shield
        if (cycle.shield) {
          cycle.shield = false;
          spawnRing((nx + 0.5) * CELL, (ny + 0.5) * CELL, 54, '#38f6ff');
          if (!isAttract) {
            sfxShieldBreak();
            addFloat((nx + 0.5) * CELL, (ny + 0.5) * CELL - 10, 'SHIELD RAM!', '#38f6ff');
          }
          derezCycle(owner, 10 + cycle.id);
          return;
        }
        // Unshielded crash into a shielded cycle: the shield absorbs the hit and shatters
        if (owner.shield) {
          owner.shield = false;
          spawnRing((nx + 0.5) * CELL, (ny + 0.5) * CELL, 52, '#38f6ff');
          if (!isAttract) {
            sfxShieldBreak();
            addFloat((nx + 0.5) * CELL, (ny + 0.5) * CELL - 10, 'SHIELD SAVED!', '#38f6ff');
          }
        }
        // Fall through to normal collision handling for the crashing cycle
        if (
          cycle.isPlayer &&
          !isAttract &&
          state.phase === 'playing' &&
          cycle.impactGraceCooldown <= 0 &&
          cycle.impactGraceTimer <= 0
        ) {
          cycle.impactGraceTimer = 0.13;
          cycle.impactGraceTargetCode = targetCode;
          cycle.stepAccum = 0;
          spawnParticles((cycle.x + 0.5 + DX[cycle.dir] * 0.4) * CELL, (cycle.y + 0.5 + DY[cycle.dir] * 0.4) * CELL, '#ff5b73', 8, 120);
          playTone(290, 180, 0.07, 'sawtooth', 0.06);
          return;
        }
        cycle.jumpTicks = nextJumpTicks;
        derezCycle(cycle, targetCode);
        return;
      }

      if (cycle.shield && targetCode >= 10) {
        // Aegis Shield absorbs trail collisions (not monolith walls)
        cycle.jumpTicks = nextJumpTicks;
        cycle.shield = false;
        if (cycle.isPlayer && !isAttract) {
          sfxShieldBreak();
          addFloat((nx + 0.5) * CELL, (ny + 0.5) * CELL - 10, 'SHIELD SAVED!', '#38f6ff');
        }
        triggerEmpBlast(nx, ny, 4, true);
        spawnRing((nx + 0.5) * CELL, (ny + 0.5) * CELL, 52, '#38f6ff');
      } else {
        if (
          cycle.isPlayer &&
          !isAttract &&
          state.phase === 'playing' &&
          cycle.impactGraceCooldown <= 0 &&
          cycle.impactGraceTimer <= 0
        ) {
          cycle.impactGraceTimer = 0.13;
          cycle.impactGraceTargetCode = targetCode;
          cycle.stepAccum = 0;
          spawnParticles((cycle.x + 0.5 + DX[cycle.dir] * 0.4) * CELL, (cycle.y + 0.5 + DY[cycle.dir] * 0.4) * CELL, '#ff5b73', 8, 120);
          playTone(290, 180, 0.07, 'sawtooth', 0.06);
          return;
        }
        cycle.jumpTicks = nextJumpTicks;
        derezCycle(cycle, targetCode);
        return;
      }
    } else {
      cycle.jumpTicks = nextJumpTicks;
    }

    // Move cycle
    cycle.x = nx;
    cycle.y = ny;

    if (wasJumping && !stillAirborne && cycle.isPlayer && !isAttract) {
      sfxLand();
      spawnRing((nx + 0.5) * CELL, (ny + 0.5) * CELL, 26, '#38f6ff');
    }

    // Stamp trail if grounded
    if (!stillAirborne) {
      state.grid[cellIdx(nx, ny)] = 10 + cycle.id;
      if (warped || wasJumping || cycle.segments.length === 0) {
        cycle.segments.push([{ x: nx, y: ny }]);
      } else {
        cycle.segments[cycle.segments.length - 1].push({ x: nx, y: ny });
      }
    }

    // Pickup check
    for (let i = state.pickups.length - 1; i >= 0; i--) {
      const p = state.pickups[i];
      if (Math.abs(p.x - nx) <= 1 && Math.abs(p.y - ny) <= 1) {
        collectPickup(cycle, i);
      }
    }

    if (cycle.isPlayer && !isAttract) {
      addScore(1);
      checkSparkGraze(cycle);
    }
  }

  // ===== Main Update Loop =====
  function getBaseSpeed() {
    return 11.5 + Math.min(state.round - 1, 8) * 0.7;
  }

  function update(dt) {
    state.elapsed += dt;

    // Banner timer
    if (state.bannerTimer > 0) {
      state.bannerTimer -= dt;
      if (state.bannerTimer <= 0) hideBanner();
    }

    // Screen shake decay
    if (state.shakeTimer > 0) {
      state.shakeTimer = Math.max(0, state.shakeTimer - dt);
      if (state.shakeTimer === 0) state.shakeMag = 0;
    }

    // Animate particles, rings, and floating text in all active/transition phases
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.08, dt);
      p.vy *= Math.pow(0.08, dt);
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    for (let i = state.rings.length - 1; i >= 0; i--) {
      const r = state.rings[i];
      r.life -= dt;
      const t = 1 - Math.max(0, r.life / r.maxLife);
      r.r = 6 + (r.maxR - 6) * (1 - Math.pow(1 - t, 3));
      if (r.life <= 0) state.rings.splice(i, 1);
    }

    for (let i = state.floats.length - 1; i >= 0; i--) {
      const f = state.floats[i];
      f.y -= 28 * dt;
      f.life -= dt;
      if (f.life <= 0) state.floats.splice(i, 1);
    }

    for (const p of state.pickups) {
      p.pulse += dt * 4.2;
    }

    // Transitions (round clear / respawn)
    if (state.phase === 'round_clear') {
      state.transitionTimer -= dt;
      if (state.transitionTimer <= 0) {
        state.phase = 'playing';
        setupRound(state.round + 1);
      }
      return;
    }

    if (state.phase === 'respawn') {
      state.transitionTimer -= dt;
      if (state.transitionTimer <= 0) {
        state.phase = 'playing';
        const remaining = state.pendingRivalIndices;
        state.pendingRivalIndices = null;
        setupRound(state.round, remaining);
      }
      return;
    }

    // Title screen AI attract-mode battle
    if (state.phase === 'title') {
      if (state.attractResetTimer > 0) {
        state.attractResetTimer -= dt;
        if (state.attractResetTimer <= 0) {
          setupAttractRound();
        }
        return;
      }
      state.pickupTimer -= dt;
      if (state.pickupTimer <= 0) {
        spawnPickup();
        state.pickupTimer = 4.5 + Math.random() * 2.5;
      }
      const attractSpeed = 13.5;
      for (const cycle of state.cycles) {
        if (!cycle.alive) continue;
        if (cycle.jumpCooldown > 0) cycle.jumpCooldown = Math.max(0, cycle.jumpCooldown - dt);
        if (cycle.aiBoostTimer > 0 && cycle.boost > 5) {
          cycle.aiBoostTimer = Math.max(0, cycle.aiBoostTimer - dt);
          cycle.boosting = true;
          cycle.boost = Math.max(0, cycle.boost - 32 * dt);
        } else {
          cycle.boosting = false;
          cycle.boost = Math.min(100, cycle.boost + 10 * dt);
        }
        const speed = attractSpeed * (cycle.boosting ? 1.65 : 1.0) * (cycle.jumpTicks > 0 ? 1.25 : 1.0);
        cycle.stepAccum += speed * dt;
        let safety = 0;
        while (cycle.stepAccum >= 1 && cycle.alive && state.phase === 'title' && safety < 4) {
          cycle.stepAccum -= 1;
          stepCycle(cycle);
          safety++;
        }
      }
      return;
    }

    if (state.phase !== 'playing') return;

    // Legacy TRON easter egg timer
    if (state.legacyTimer > 0) {
      state.legacyTimer = Math.max(0, state.legacyTimer - dt);
      if (state.legacyTimer === 0) {
        boardWrap.classList.remove('is-legacy');
      }
    }

    // Brief round launch lock
    if (state.roundIntroTimer > 0) {
      state.roundIntroTimer = Math.max(0, state.roundIntroTimer - dt);
      updateHud();
      return;
    }

    // Periodic pickup spawns
    state.pickupTimer -= dt;
    if (state.pickupTimer <= 0) {
      spawnPickup();
      state.pickupTimer = 4.5 + Math.random() * 2.5;
    }

    const baseSpeed = getBaseSpeed();

    for (const cycle of state.cycles) {
      if (!cycle.alive) continue;

      if (cycle.jumpCooldown > 0) {
        cycle.jumpCooldown = Math.max(0, cycle.jumpCooldown - dt);
      }

      if (cycle.isPlayer) {
        if (cycle.impactGraceCooldown > 0) {
          cycle.impactGraceCooldown = Math.max(0, cycle.impactGraceCooldown - dt);
        }

        const legacy = state.legacyTimer > 0;
        const canBoost = state.boostHeld && (legacy || cycle.boost > 2);
        cycle.boosting = canBoost;
        if (canBoost) {
          if (!legacy) cycle.boost = Math.max(0, cycle.boost - 38 * dt);
        } else {
          cycle.boost = Math.min(100, cycle.boost + (legacy ? 40 : 12) * dt);
        }

        // Clutch reflex grace window (lets player steer or jump out of a last-ms cutoff)
        if (cycle.impactGraceTimer > 0) {
          let escaped = false;
          if (cycle.jumpTicks > 0) {
            escaped = true;
            addFloat((cycle.x + 0.5) * CELL, (cycle.y + 0.5) * CELL - 12, 'CLUTCH JUMP! +25', '#6dff8f');
          } else if (cycle.queue.length > 0) {
            const escDir = cycle.queue[0];
            const escPortal = checkPortalTarget(cycle.x + DX[escDir], cycle.y + DY[escDir], escDir);
            const ex = escPortal.x;
            const ey = escPortal.y;
            const escCode = inBounds(ex, ey) ? state.grid[cellIdx(ex, ey)] : 1;
            if (inBounds(ex, ey) && (escCode === 0 || (cycle.shield && escCode >= 10))) {
              escaped = true;
              addFloat((cycle.x + 0.5) * CELL, (cycle.y + 0.5) * CELL - 12, 'CLUTCH SAVE! +25', '#6dff8f');
            }
          }

          if (escaped) {
            cycle.impactGraceTimer = 0;
            cycle.impactGraceCooldown = 0.42;
            addScore(25);
            spawnParticles((cycle.x + 0.5) * CELL, (cycle.y + 0.5) * CELL, '#6dff8f', 10, 130);
            playTone(580, 920, 0.09, 'triangle', 0.07);
            cycle.stepAccum = 1;
          } else {
            cycle.impactGraceTimer = Math.max(0, cycle.impactGraceTimer - dt);
            if (cycle.impactGraceTimer <= 0) {
              cycle.impactGraceCooldown = 0.42;
              cycle.stepAccum = 0;
              stepCycle(cycle);
            }
            continue;
          }
        }
      } else {
        if (cycle.aiBoostTimer > 0 && cycle.boost > 5) {
          cycle.aiBoostTimer = Math.max(0, cycle.aiBoostTimer - dt);
          cycle.boosting = true;
          cycle.boost = Math.max(0, cycle.boost - 32 * dt);
        } else {
          cycle.boosting = false;
          cycle.boost = Math.min(100, cycle.boost + 10 * dt);
        }
      }

      const boostMult = cycle.boosting ? (cycle.isPlayer ? 1.75 : 1.35) : 1.0;
      const speed = baseSpeed * boostMult * (cycle.jumpTicks > 0 ? 1.25 : 1.0);
      if (cycle.stepAccum < 1) {
        cycle.stepAccum += speed * dt;
      }

      let safety = 0;
      while (cycle.stepAccum >= 1 && cycle.alive && state.phase === 'playing' && safety < 4) {
        cycle.stepAccum -= 1;
        stepCycle(cycle);
        safety++;
      }
    }

    updateHud();
  }

  function updateHud() {
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(state.best);
    roundEl.textContent = String(state.round);
    livesEl.textContent = String(state.lives);
    const player = state.cycles[0];
    const pct = player ? Math.max(0, Math.min(100, player.boost)) : 100;
    boostFillEl.style.width = `${pct.toFixed(1)}%`;
    boostFillEl.classList.toggle('is-legacy', state.legacyTimer > 0);

    if (jumpStatusEl && player) {
      jumpStatusEl.classList.remove('is-ready', 'is-cooldown', 'is-air');
      if (player.jumpTicks > 0) {
        jumpStatusEl.textContent = 'AIR';
        jumpStatusEl.classList.add('is-air');
        btnJump.classList.remove('is-cooldown');
      } else if (player.jumpCooldown > 0) {
        jumpStatusEl.textContent = `${player.jumpCooldown.toFixed(1)}s`;
        jumpStatusEl.classList.add('is-cooldown');
        btnJump.classList.add('is-cooldown');
      } else if (state.legacyTimer <= 0 && player.boost < 35) {
        jumpStatusEl.textContent = 'LOW';
        jumpStatusEl.classList.add('is-cooldown');
        btnJump.classList.add('is-cooldown');
      } else {
        jumpStatusEl.textContent = 'READY';
        jumpStatusEl.classList.add('is-ready');
        btnJump.classList.remove('is-cooldown');
      }
    }
  }

  // ===== Renderer =====
  function drawGridBackground() {
    const legacy = state.legacyTimer > 0;

    // Deep cyber void
    ctx.fillStyle = legacy ? '#030818' : '#050612';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Subtle radial arena glow
    const grad = ctx.createRadialGradient(WIDTH * 0.5, HEIGHT * 0.5, 40, WIDTH * 0.5, HEIGHT * 0.5, WIDTH * 0.65);
    grad.addColorStop(0, legacy ? 'rgba(56, 246, 255, 0.11)' : 'rgba(56, 246, 255, 0.055)');
    grad.addColorStop(1, 'rgba(5, 6, 18, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Fine grid lines every 2 cells, major lines every 6 cells
    ctx.lineWidth = 1;
    for (let x = 0; x <= COLS; x += 2) {
      const major = x % 6 === 0;
      ctx.strokeStyle = legacy
        ? (major ? 'rgba(56, 246, 255, 0.24)' : 'rgba(56, 246, 255, 0.09)')
        : (major ? 'rgba(84, 114, 214, 0.19)' : 'rgba(62, 78, 155, 0.08)');
      ctx.beginPath();
      ctx.moveTo(x * CELL + 0.5, 0);
      ctx.lineTo(x * CELL + 0.5, HEIGHT);
      ctx.stroke();
    }
    for (let y = 0; y <= ROWS; y += 2) {
      const major = y % 6 === 0;
      ctx.strokeStyle = legacy
        ? (major ? 'rgba(56, 246, 255, 0.24)' : 'rgba(56, 246, 255, 0.09)')
        : (major ? 'rgba(84, 114, 214, 0.19)' : 'rgba(62, 78, 155, 0.08)');
      ctx.beginPath();
      ctx.moveTo(0, y * CELL + 0.5);
      ctx.lineTo(WIDTH, y * CELL + 0.5);
      ctx.stroke();
    }

    // Perimeter neon border
    ctx.save();
    ctx.strokeStyle = legacy ? '#ffd45e' : 'rgba(56, 246, 255, 0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, WIDTH - 2, HEIGHT - 2);
    ctx.restore();
  }

  function drawMonoliths() {
    for (const m of state.monoliths) {
      const x = m.x * CELL;
      const y = m.y * CELL;
      const w = m.w * CELL;
      const h = m.h * CELL;

      ctx.save();
      ctx.fillStyle = '#15193a';
      ctx.fillRect(x, y, w, h);

      ctx.strokeStyle = '#6f85ff';
      ctx.lineWidth = 2;
      ctx.shadowColor = 'rgba(111, 133, 255, 0.65)';
      ctx.shadowBlur = 10;
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

      // Inner diagonal cyber hatch
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(111, 133, 255, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 4, y + 4);
      ctx.lineTo(x + w - 4, y + h - 4);
      ctx.moveTo(x + w - 4, y + 4);
      ctx.lineTo(x + 4, y + h - 4);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPortals() {
    if (state.portals.length >= 2) {
      const a = state.portals[0];
      const b = state.portals[1];
      ctx.save();
      ctx.setLineDash([6, 8]);
      ctx.lineDashOffset = -state.elapsed * 24;
      ctx.strokeStyle = 'rgba(140, 210, 255, 0.12)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo((a.x + 0.5) * CELL, (a.y + 0.5) * CELL);
      ctx.lineTo((b.x + 0.5) * CELL, (b.y + 0.5) * CELL);
      ctx.stroke();
      ctx.restore();
    }

    for (const p of state.portals) {
      const cx = (p.x + 0.5) * CELL;
      const cy = (p.y + 0.5) * CELL;
      const spin = state.elapsed * 3.2;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 14;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 10, spin, spin + Math.PI * 1.45);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, -spin * 1.4, -spin * 1.4 + Math.PI * 1.2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPickups() {
    for (const p of state.pickups) {
      const cx = (p.x + 0.5) * CELL;
      const cy = (p.y + 0.5) * CELL;
      const r = 8 + Math.sin(p.pulse) * 1.8;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 14;
      ctx.fillStyle = 'rgba(10, 14, 34, 0.85)';
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = p.color;
      ctx.font = 'bold 11px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label, 0, 0.5);
      ctx.restore();
    }
  }

  function getVisualPos(cycle) {
    const t = Math.max(0, Math.min(1, cycle.stepAccum));
    // Don't interpolate across warp jumps
    if (Math.abs(cycle.x - cycle.prevX) > 2 || Math.abs(cycle.y - cycle.prevY) > 2) {
      return { x: (cycle.x + 0.5) * CELL, y: (cycle.y + 0.5) * CELL };
    }
    return {
      x: (cycle.prevX + (cycle.x - cycle.prevX) * t + 0.5) * CELL,
      y: (cycle.prevY + (cycle.y - cycle.prevY) * t + 0.5) * CELL,
    };
  }

  function drawTrails() {
    const legacy = state.legacyTimer > 0;
    const hueShift = (state.elapsed * 160) % 360;

    for (const cycle of state.cycles) {
      if (!cycle.segments.length) continue;

      const trailColor = (legacy && cycle.isPlayer)
        ? `hsl(${hueShift}, 100%, 62%)`
        : cycle.color;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Outer neon bloom pass
      ctx.strokeStyle = trailColor;
      ctx.shadowColor = trailColor;
      ctx.shadowBlur = cycle.boosting ? 16 : 10;
      ctx.lineWidth = cycle.boosting ? 7.5 : 6;

      for (const seg of cycle.segments) {
        if (seg.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo((seg[0].x + 0.5) * CELL, (seg[0].y + 0.5) * CELL);
        for (let i = 1; i < seg.length; i++) {
          ctx.lineTo((seg[i].x + 0.5) * CELL, (seg[i].y + 0.5) * CELL);
        }
        if (cycle.alive && cycle.jumpTicks <= 0 && seg === cycle.segments[cycle.segments.length - 1]) {
          const vp = getVisualPos(cycle);
          ctx.lineTo(vp.x, vp.y);
        }
        ctx.stroke();
      }

      // Inner white-hot plasma core
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2.2;
      for (const seg of cycle.segments) {
        if (seg.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo((seg[0].x + 0.5) * CELL, (seg[0].y + 0.5) * CELL);
        for (let i = 1; i < seg.length; i++) {
          ctx.lineTo((seg[i].x + 0.5) * CELL, (seg[i].y + 0.5) * CELL);
        }
        if (cycle.alive && cycle.jumpTicks <= 0 && seg === cycle.segments[cycle.segments.length - 1]) {
          const vp = getVisualPos(cycle);
          ctx.lineTo(vp.x, vp.y);
        }
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  function drawCycles() {
    for (const cycle of state.cycles) {
      if (!cycle.alive) continue;
      const vp = getVisualPos(cycle);
      const angle = [ -Math.PI / 2, 0, Math.PI / 2, Math.PI ][cycle.dir];
      const isJumping = cycle.jumpTicks > 0;
      const scale = isJumping ? 1.48 : 1.0;

      // Phase Jump projected landing reticle for player
      if (cycle.isPlayer && isJumping && state.phase === 'playing') {
        const lx = cycle.x + DX[cycle.dir] * cycle.jumpTicks;
        const ly = cycle.y + DY[cycle.dir] * cycle.jumpTicks;
        const lpx = (lx + 0.5) * CELL;
        const lpy = (ly + 0.5) * CELL;
        const lCode = inBounds(lx, ly) ? state.grid[cellIdx(lx, ly)] : 1;
        const lethal = !inBounds(lx, ly) || (lCode !== 0 && !(cycle.shield && lCode >= 10));
        const rColor = lethal ? '#ff5b73' : '#38f6ff';

        ctx.save();
        ctx.strokeStyle = rColor;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.moveTo(vp.x, vp.y);
        ctx.lineTo(lpx, lpy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.85;
        ctx.shadowColor = rColor;
        ctx.shadowBlur = 8;
        ctx.strokeRect(lpx - 6, lpy - 6, 12, 12);
        ctx.restore();
      }

      // Subtle launch pulse around player during round intro
      if (cycle.isPlayer && state.phase === 'playing' && state.roundIntroTimer > 0) {
        const t = state.roundIntroTimer / 0.65;
        ctx.save();
        ctx.strokeStyle = '#38f6ff';
        ctx.globalAlpha = 0.75 * t;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(vp.x, vp.y, 14 + (1 - t) * 18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Clutch reflex grace danger spark arc
      if (cycle.isPlayer && cycle.impactGraceTimer > 0 && state.phase === 'playing') {
        ctx.save();
        ctx.translate(vp.x, vp.y);
        ctx.rotate(angle);
        ctx.strokeStyle = '#ff5b73';
        ctx.shadowColor = '#ff5b73';
        ctx.shadowBlur = 12;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, 15, -0.78, 0.78);
        ctx.stroke();
        ctx.restore();
      }

      // Front collision proximity warning for player (1-2 cells ahead)
      if (cycle.isPlayer && !isJumping && state.phase === 'playing') {
        let danger = 0;
        for (let k = 1; k <= 2; k++) {
          const wx = cycle.x + DX[cycle.dir] * k;
          const wy = cycle.y + DY[cycle.dir] * k;
          const wCode = inBounds(wx, wy) ? state.grid[cellIdx(wx, wy)] : 1;
          if (wCode !== 0 && !(cycle.shield && wCode >= 10)) {
            danger = k === 1 ? 2 : 1;
            break;
          }
        }
        if (danger > 0) {
          ctx.save();
          ctx.translate(vp.x, vp.y);
          ctx.rotate(angle);
          ctx.strokeStyle = danger === 2 ? '#ff5b73' : '#ffd45e';
          ctx.globalAlpha = danger === 2 ? 0.9 : 0.65;
          ctx.lineWidth = danger === 2 ? 2.2 : 1.6;
          ctx.beginPath();
          ctx.arc(0, 0, 13, -0.58, 0.58);
          ctx.stroke();
          ctx.restore();
        }
      }

      ctx.save();
      ctx.translate(vp.x, vp.y);

      // Ground shadow while phase-jumping
      if (isJumping) {
        ctx.fillStyle = 'rgba(56, 246, 255, 0.25)';
        ctx.beginPath();
        ctx.ellipse(0, 7, 11, 5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Aegis shield bubble
      if (cycle.shield) {
        ctx.save();
        ctx.strokeStyle = '#38f6ff';
        ctx.shadowColor = '#38f6ff';
        ctx.shadowBlur = 12;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 12.5 + Math.sin(state.elapsed * 8) * 1.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.rotate(angle);
      ctx.scale(scale, scale);

      // Sleek light-cycle chevron hull
      ctx.shadowColor = cycle.color;
      ctx.shadowBlur = cycle.boosting ? 20 : 12;
      ctx.fillStyle = cycle.color;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-7, -5.5);
      ctx.lineTo(-4.5, 0);
      ctx.lineTo(-7, 5.5);
      ctx.closePath();
      ctx.fill();

      // White canopy core
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(5.5, 0);
      ctx.lineTo(-3, -2.4);
      ctx.lineTo(-3, 2.4);
      ctx.closePath();
      ctx.fill();

      // Turbo thruster flame
      if (cycle.boosting) {
        ctx.fillStyle = '#ffd45e';
        ctx.beginPath();
        ctx.moveTo(-5.5, -2.5);
        ctx.lineTo(-13 - Math.random() * 5, 0);
        ctx.lineTo(-5.5, 2.5);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }
  }

  function drawEffects() {
    // Shockwave rings
    for (const r of state.rings) {
      const alpha = Math.max(0, r.life / r.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = r.color;
      ctx.shadowColor = r.color;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 2.5 * alpha + 1;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Particles
    for (const p of state.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      ctx.restore();
    }

    // Floating score / callout text
    for (const f of state.floats) {
      const alpha = Math.max(0, f.life / f.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '800 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = f.color;
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 4;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // Legacy CRT scanline overlay
    if (state.legacyTimer > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(56, 246, 255, 0.045)';
      for (let y = 0; y < HEIGHT; y += 4) {
        ctx.fillRect(0, y, WIDTH, 1);
      }
      ctx.restore();
    }
  }

  function render() {
    ctx.save();
    if (state.shakeTimer > 0 && state.shakeMag > 0) {
      const sx = (Math.random() - 0.5) * 2 * state.shakeMag;
      const sy = (Math.random() - 0.5) * 2 * state.shakeMag;
      ctx.translate(sx, sy);
    }

    drawGridBackground();
    drawMonoliths();
    drawPortals();
    drawPickups();
    drawTrails();
    drawCycles();
    drawEffects();

    ctx.restore();
  }

  // ===== Easter Egg: TRON (Legacy Grid Mode) =====
  function handleLegacyLetter(rawKey) {
    if (state.phase !== 'playing') return false; // Ignored & NOT consumed when paused/title/gameover
    const ch = rawKey.toLowerCase();
    if (ch.length !== 1 || ch < 'a' || ch > 'z') return false;

    const now = performance.now();
    if (state.eggProgress > 0 && now - state.eggLastAt > LEGACY_TIMEOUT_MS) {
      state.eggProgress = 0;
    }

    if (ch === LEGACY_WORD[state.eggProgress]) {
      state.eggProgress++;
      state.eggLastAt = now;
      if (state.eggProgress === LEGACY_WORD.length) {
        state.eggProgress = 0;
        state.legacyTimer = LEGACY_DURATION;
        boardWrap.classList.add('is-legacy');
        const player = state.cycles[0];
        if (player) player.boost = 100;
        sfxLegacy();
        showBanner('⚡ LEGACY GRID — 2× SCORE & INFINITE BOOST!', 2.6);
        spawnRing(WIDTH * 0.5, HEIGHT * 0.5, WIDTH * 0.55, '#ffd45e');
        updateHud();
      }
      return true;
    }

    state.eggProgress = ch === LEGACY_WORD[0] ? 1 : 0;
    if (state.eggProgress === 1) state.eggLastAt = now;
    return false;
  }

  // ===== Keyboard & Pointer Controls =====
  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
  }

  window.addEventListener('keydown', (e) => {
    if (isTypingTarget(e.target)) return;

    const key = e.key;
    const lower = key.toLowerCase();

    // Prevent viewport scroll on directional keys & Space (before e.repeat check!)
    if (
      key === 'ArrowUp' || key === 'ArrowDown' ||
      key === 'ArrowLeft' || key === 'ArrowRight' ||
      key === ' '
    ) {
      e.preventDefault();
    }

    // Hold-to-boost (allowed across keydown)
    if (key === 'Shift') {
      if (state.phase === 'playing') {
        state.boostHeld = true;
        return;
      }
    }

    // Discrete controls guarded against key-repeat spam
    if (e.repeat) return;

    // Mute toggle
    if (lower === 'm') {
      toggleMute();
      return;
    }

    // Pause toggle
    if (lower === 'p' || key === 'Escape') {
      if (state.phase === 'playing' || state.phase === 'paused') {
        togglePause();
      }
      return;
    }

    // Round picker navigation on title screen
    if (state.phase === 'title' && state.maxRound > 1) {
      if (key === 'ArrowLeft' || lower === 'a') {
        state.selectedStartRound = Math.max(1, state.selectedStartRound - 1);
        syncOverlayControls();
        return;
      }
      if (key === 'ArrowRight' || lower === 'd') {
        state.selectedStartRound = Math.min(state.maxRound, state.selectedStartRound + 1);
        syncOverlayControls();
        return;
      }
    }

    // Start / Resume / Retry / Restart on Space or Enter
    if (key === 'Enter' || key === ' ') {
      if (state.phase === 'title') {
        startNewGame(state.selectedStartRound);
        return;
      }
      if (state.phase === 'gameover') {
        startNewGame(state.round > 1 ? state.round : 1);
        return;
      }
      if (state.phase === 'paused') {
        togglePause(false);
        return;
      }
    }

    // Gameplay inputs only while playing
    if (state.phase !== 'playing') return;

    // Secret TRON easter egg (none of T,R,O,N conflict with WASD/E/J/P/M)
    if (handleLegacyLetter(key)) {
      return;
    }

    const player = state.cycles[0];
    if (key === 'ArrowUp' || lower === 'w') {
      queueDirection(player, 0);
    } else if (key === 'ArrowRight' || lower === 'd') {
      queueDirection(player, 1);
    } else if (key === 'ArrowDown' || lower === 's') {
      queueDirection(player, 2);
    } else if (key === 'ArrowLeft' || lower === 'a') {
      queueDirection(player, 3);
    } else if (key === ' ' || lower === 'j') {
      triggerPhaseJump();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Shift') {
      state.boostHeld = false;
    }
  });

  // Blur & visibilitychange auto-pause + input clear
  function handleFocusLoss() {
    state.boostHeld = false;
    btnBoost.classList.remove('is-pressed');
    if (state.phase === 'playing') {
      togglePause(true);
    }
  }

  window.addEventListener('blur', handleFocusLoss);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) handleFocusLoss();
  });

  // Buttons
  roundPrevBtn.addEventListener('click', () => {
    if (state.phase !== 'title') return;
    state.selectedStartRound = Math.max(1, state.selectedStartRound - 1);
    syncOverlayControls();
  });

  roundNextBtn.addEventListener('click', () => {
    if (state.phase !== 'title') return;
    state.selectedStartRound = Math.min(state.maxRound, state.selectedStartRound + 1);
    syncOverlayControls();
  });

  overlayRetryButton.addEventListener('click', () => {
    if (state.phase === 'gameover' && state.round > 1) {
      startNewGame(state.round);
    }
  });

  overlayButton.addEventListener('click', () => {
    if (state.phase === 'paused') {
      togglePause(false);
    } else if (state.phase === 'title') {
      startNewGame(state.selectedStartRound);
    } else {
      startNewGame(1);
    }
  });

  pauseBtn.addEventListener('click', () => {
    if (state.phase === 'playing' || state.phase === 'paused') {
      togglePause();
    }
  });

  muteBtn.addEventListener('click', toggleMute);

  // Touch / On-screen controls
  function bindDirBtn(btn, dir) {
    const press = (ev) => {
      ev.preventDefault();
      if (state.phase === 'playing') {
        queueDirection(state.cycles[0], dir);
      }
    };
    btn.addEventListener('pointerdown', press);
  }
  bindDirBtn(btnUp, 0);
  bindDirBtn(btnRight, 1);
  bindDirBtn(btnDown, 2);
  bindDirBtn(btnLeft, 3);

  btnBoost.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (state.phase === 'playing') {
      state.boostHeld = true;
      btnBoost.classList.add('is-pressed');
    }
  });
  const releaseBoost = () => {
    state.boostHeld = false;
    btnBoost.classList.remove('is-pressed');
  };
  btnBoost.addEventListener('pointerup', releaseBoost);
  btnBoost.addEventListener('pointercancel', releaseBoost);
  btnBoost.addEventListener('pointerleave', releaseBoost);

  btnJump.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    triggerPhaseJump();
  });

  // Swipe gestures on canvas (triggers immediately on move threshold for low-latency turning)
  let activeSwipeId = null;
  let touchStartX = 0;
  let touchStartY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (state.phase !== 'playing') return;
    activeSwipeId = e.pointerId;
    touchStartX = e.clientX;
    touchStartY = e.clientY;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state.phase !== 'playing' || e.pointerId !== activeSwipeId) return;
    const dx = e.clientX - touchStartX;
    const dy = e.clientY - touchStartY;
    if (Math.hypot(dx, dy) < 22) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      queueDirection(state.cycles[0], dx > 0 ? 1 : 3);
    } else {
      queueDirection(state.cycles[0], dy > 0 ? 2 : 0);
    }
    // Re-anchor so consecutive turns work smoothly in a single swipe
    touchStartX = e.clientX;
    touchStartY = e.clientY;
  });
  const endSwipe = (e) => {
    if (e.pointerId === activeSwipeId) activeSwipeId = null;
  };
  canvas.addEventListener('pointerup', endSwipe);
  canvas.addEventListener('pointercancel', endSwipe);

  // ===== RAF Loop =====
  function frame(ts) {
    if (!state.lastTs) state.lastTs = ts;
    const dt = Math.min(0.05, Math.max(0, (ts - state.lastTs) / 1000));
    state.lastTs = ts;

    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ===== Harmless Test Hooks (for headless smoke verification) =====
  window.__neonCycles = {
    state: () => ({
      phase: state.phase,
      score: state.score,
      best: state.best,
      round: state.round,
      maxRound: state.maxRound,
      selectedStartRound: state.selectedStartRound,
      lives: state.lives,
      rivalsDerezzed: state.rivalsDerezzed,
      grazeStreak: state.grazeStreak,
      boostHeld: state.boostHeld,
      legacyTimer: state.legacyTimer,
      eggProgress: state.eggProgress,
      muted,
      roundIntroTimer: state.roundIntroTimer,
    }),
    player: () => {
      const p = state.cycles[0];
      return p ? {
        x: p.x,
        y: p.y,
        dir: p.dir,
        alive: p.alive,
        boost: p.boost,
        boosting: p.boosting,
        jumpTicks: p.jumpTicks,
        jumpCooldown: p.jumpCooldown,
        impactGraceTimer: p.impactGraceTimer,
        shield: p.shield,
        queue: p.queue.slice(),
      } : null;
    },
    rivals: () => state.cycles.slice(1).map((r) => ({
      id: r.id,
      name: r.name,
      x: r.x,
      y: r.y,
      dir: r.dir,
      alive: r.alive,
    })),
    pickups: () => state.pickups.map((p) => ({ type: p.type, x: p.x, y: p.y })),
    portals: () => state.portals.map((p) => ({ x: p.x, y: p.y, pairIdx: p.pairIdx })),
    start: (round = 1) => startNewGame(round),
    setupRound: (r) => {
      state.phase = 'playing';
      setupRound(r);
      hideOverlay();
      updateHud();
    },
    togglePause,
    toggleMute,
    triggerJump: triggerPhaseJump,
    spawnPickup,
    skipIntro: () => { state.roundIntroTimer = 0; },
    stepPlayer: () => {
      state.roundIntroTimer = 0;
      if (state.cycles[0]) stepCycle(state.cycles[0]);
      updateHud();
    },
    stepRival: (idx = 0) => {
      state.roundIntroTimer = 0;
      const r = state.cycles[idx + 1];
      if (r) stepCycle(r);
      updateHud();
    },
    setGridCell: (x, y, val) => {
      if (inBounds(x, y)) state.grid[cellIdx(x, y)] = val;
    },
    giveShield: (idx = 0) => {
      const c = state.cycles[idx];
      if (c) c.shield = true;
    },
    getGridCell: (x, y) => (inBounds(x, y) ? state.grid[cellIdx(x, y)] : -1),
    derezRival: (idx = 0) => {
      const r = state.cycles.slice(1)[idx];
      if (r && r.alive) derezCycle(r, 10);
      updateHud();
    },
    derezAllRivals: () => {
      for (const r of state.cycles.slice(1)) {
        if (r.alive) derezCycle(r, 10);
      }
      updateHud();
    },
    crashPlayer: () => {
      if (state.cycles[0]) derezCycle(state.cycles[0], 11);
      updateHud();
    },
    isLegacy: () => state.legacyTimer > 0,
    resetBest: () => {
      state.best = 0;
      state.bestBeforeRun = 0;
      try { localStorage.removeItem(BEST_KEY); } catch {}
      updateHud();
    },
  };

  // Initial attract-mode background & HUD sync
  state.phase = 'title';
  setupAttractRound();
  syncOverlayControls();
  requestAnimationFrame(frame);
})();
