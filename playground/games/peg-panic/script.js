(() => {
  'use strict';

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');

  const W = canvas.width;
  const H = canvas.height;

  const SAVE_KEY = 'pegPanicBest_v1';
  const GOLDEN_KEY = 'pegPanicGolden_v1';
  const GOLDEN_WORD = 'golden'; // easter egg: type G-O-L-D to enable golden mode

  // ---------- physics tuning ----------
  const GRAVITY = 700;          // px/s^2
  const BALL_R = 7;
  const PEG_R = 9;
  const FREE_BALL_R = 10;
  const LAUNCH_X = W / 2;
  const LAUNCH_Y = 26;
  const LAUNCH_SPEED = 560;
  const RESTITUTION = 0.72;     // energy kept on bounce
  const FREE_RESTITUTION = 0.86;
  const MIN_SHOT_SPEED = 120;   // below this while rolling around, ball is considered dead
  const MAX_BALL_AGE = 12;      // seconds before a shot auto-drops
  const START_BALLS = 10;
  const BLAST_R = 70;           // bomb peg detonation radius (px)
  const SWAY_AMP = 26;          // bonus peg horizontal drift amplitude (px)
  const SWAY_SPEED = 1.3;       // bonus peg drift angular speed (rad/s)

  // ---------- state ----------
  const state = {
    score: 0,
    best: loadBest(),
    ballsLeft: START_BALLS,
    pegs: [],
    ball: null,
    phase: 'idle',              // idle | aiming | flying | roundover
    aimAngle: Math.PI / 2,      // straight down
    precision: false,           // P key: fine-grained aiming (0.015 rad steps)
    blastGuide: false,          // B key: show bomb blast radius rings
    time: 0,                    // game clock (frozen while paused) — drives bonus-peg sway
    combo: 0,
    comboShown: 0,
    particles: [],
    floats: [],
    shakeTimer: 0,
    ballAge: 0,
    lastFreeHit: 0,
    roundReason: '',
    paused: false,               // FR9: blur auto-pause during flight
    golden: loadGolden(),        // easter egg: golden pegs, double points
    goldenSeq: 0,                // easter egg: progress through GOLDEN_WORD
  };

  // ---------- dom ----------
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
  const ballsEl = document.getElementById('balls-value');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');
  const comboBadge = document.getElementById('combo-badge');
  const boardWrap = document.getElementById('board-wrap');

  let overlayAction = 'start';
  // Round-generation token: incremented on every reset() so stale timeouts
  // from a previous round can never act on a fresh one (see awardHit).
  let roundId = 0;

  // ---------- persistence ----------
  function loadBest() {
    try {
      const v = parseInt(localStorage.getItem(SAVE_KEY), 10);
      return Number.isFinite(v) ? v : 0;
    } catch (_) {
      return 0;
    }
  }

  function saveBest() {
    try {
      localStorage.setItem(SAVE_KEY, String(state.best));
    } catch (_) { /* ignore */ }
  }

  // ---------- easter egg: golden mode ----------
  function loadGolden() {
    try {
      return localStorage.getItem(GOLDEN_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function saveGolden() {
    try {
      localStorage.setItem(GOLDEN_KEY, state.golden ? '1' : '0');
    } catch (_) { /* ignore */ }
  }

  function setGolden(on, announce) {
    state.golden = !!on;
    state.goldenSeq = 0;
    for (const peg of state.pegs) {
      peg.hue = state.golden ? 48 : peg.hue0;
    }
    saveGolden();
    if (announce) {
      state.floats.push({
        x: W / 2, y: 90,
        text: state.golden ? '✨ GOLDEN MODE! 2x points' : 'golden off',
        life: 1.6,
        color: state.golden ? '#ffd45e' : '#8fa0e8',
      });
      spawnParticles(W / 2, 80, '#ffd45e', state.golden ? 24 : 8);
      beep(state.golden ? 880 : 440, 0.15, 'triangle', 0.05);
      if (state.golden) beep(1175, 0.2, 'triangle', 0.04);
    }
  }

  // Advance the egg sequence with a single letter. Wrong letters reset progress
  // (a 'g' restarts the sequence instead of clearing it entirely).
  function feedEggLetter(ch) {
    const c = ch.toLowerCase();
    if (c === GOLDEN_WORD[state.goldenSeq]) {
      state.goldenSeq++;
      if (state.goldenSeq >= GOLDEN_WORD.length) setGolden(!state.golden, true);
      return true; // consumed
    }
    state.goldenSeq = c === GOLDEN_WORD[0] ? 1 : 0;
    return false;
  }

  // ---------- audio ----------
  let audioCtx = null;
  function beep(freq, dur = 0.06, type = 'square', gain = 0.04) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.value = gain;
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      o.connect(g).connect(audioCtx.destination);
      o.start();
      o.stop(audioCtx.currentTime + dur);
    } catch (_) { /* ignore */ }
  }

  // ---------- peg layout ----------
  function buildPegs() {
    const pegs = [];
    // three staggered rows of regular pegs
    const rows = [
      { y: 170, count: 9, spread: 380 },
      { y: 250, count: 8, spread: 340 },
      { y: 330, count: 9, spread: 380 },
    ];
    rows.forEach((row, ri) => {
      for (let i = 0; i < row.count; i++) {
        const x = W / 2 - row.spread / 2 + (row.spread / (row.count - 1)) * i;
        const y = row.y + (ri % 2 === 1 ? 12 : 0);
        pegs.push({ x, y, r: PEG_R, kind: 'normal', hue: state.golden ? 48 : 300 + ri * 25, hue0: 300 + ri * 25, hit: false, glow: 0 });
      }
    });
    // bonus pegs (gold, worth more) — they sway slowly side to side, so timing matters
    const bonus = [
      { x: W / 2 - 120, y: 290, phase: 0 },
      { x: W / 2, y: 210, phase: 2.1 },
      { x: W / 2 + 120, y: 290, phase: 4.2 },
    ];
    bonus.forEach(b => pegs.push({
      x: b.x, baseX: b.x, y: b.y, r: PEG_R + 1, kind: 'bonus',
      hue: 48, hue0: 48, hit: false, glow: 0,
      amp: SWAY_AMP, speed: SWAY_SPEED, phase: b.phase,
    }));
    // bomb pegs (red) — hitting one detonates and clears nearby pegs (chains!)
    [{ x: W / 2 - 90, y: 210 }, { x: W / 2 + 90, y: 210 }].forEach(b =>
      pegs.push({ x: b.x, y: b.y, r: PEG_R + 1, kind: 'bomb', hue: 12, hue0: 12, hit: false, glow: 0 }));
    // free ball peg (blue) — hitting it grants an extra ball mid-flight
    pegs.push({ x: W / 2, y: 380, r: PEG_R + 2, kind: 'free', hue: 190, hue0: 190, hit: false, glow: 0 });
    return pegs;
  }

  function targetsLeft() {
    return state.pegs.filter(p => p.kind !== 'free' && !p.hit).length;
  }

  // ---------- game flow ----------
  function reset() {
    roundId++;
    state.score = 0;
    state.ballsLeft = START_BALLS;
    state.pegs = buildPegs();
    state.ball = null;
    state.phase = 'idle';
    state.aimAngle = Math.PI / 2;
    state.combo = 0;
    state.particles = [];
    state.floats = [];
    state.ballAge = 0;
    state.roundReason = '';
    state.paused = false; // FR9: reset clears pause
    hideOverlay();
    syncHud();
  }

  function start() {
    reset();
    state.phase = 'aiming';
    syncHud();
  }

  function endRound(reason) {
    state.phase = 'roundover';
    state.roundReason = reason;
    state.ball = null;
    if (state.score > state.best) {
      state.best = state.score;
      saveBest();
    }
    syncHud();
    const cleared = targetsLeft() === 0;
    showOverlay(
      cleared ? 'Board cleared!' : 'Round over',
      (cleared ? 'You cleared every peg. Amazing. ' : '') +
      'Score ' + state.score + ' · Best ' + state.best + (cleared ? '' : ' · ' + state.ballsLeft + ' balls to spare'),
      'Play again',
      'restart'
    );
    beep(cleared ? 880 : 220, 0.25, 'triangle', 0.05);
  }

  function fire() {
    if (state.paused) return; // FR9: no firing while paused
    if (state.phase !== 'aiming' || state.ballsLeft <= 0) return;
    state.ballsLeft--;
    state.combo = 0;
    state.ballAge = 0;
    state.ball = {
      x: LAUNCH_X,
      y: LAUNCH_Y,
      vx: Math.cos(state.aimAngle) * LAUNCH_SPEED,
      vy: Math.sin(state.aimAngle) * LAUNCH_SPEED,
      free: false,
    };
    state.phase = 'flying';
    syncHud();
    beep(520, 0.08, 'square', 0.05);
  }

  function loseBall() {
    state.ball = null;
    state.combo = 0;
    if (targetsLeft() === 0) {
      endRound('cleared');
    } else if (state.ballsLeft <= 0) {
      endRound('out');
    } else {
      state.phase = 'aiming';
    }
    syncHud();
  }

  function awardHit(peg) {
    peg.hit = true;
    peg.glow = 1;
    state.combo++;
    const base = (peg.kind === 'bonus' || peg.kind === 'bomb' ? 25 : 10) * (state.golden ? 2 : 1);
    const mult = 1 + Math.floor((state.combo - 1) / 3);
    const gained = base * mult;
    state.score += gained;
    state.floats.push({
      x: peg.x, y: peg.y - 12,
      text: '+' + gained + (mult > 1 ? ' x' + mult : ''),
      life: 1,
      color: peg.kind === 'bonus' ? '#ffd45e' : peg.kind === 'bomb' ? '#ff8a4d' : '#ff9de2',
    });
    spawnParticles(peg.x, peg.y, peg.kind === 'normal' ? '#ff6bcb' : peg.kind === 'bomb' ? '#ff7a3d' : '#ffd45e', 10);
    beep(400 + Math.min(state.combo, 12) * 45, 0.05, 'square', 0.04);

    if (peg.kind === 'bomb') explodeBlast(peg);

    if (peg.kind === 'free' && state.ball && !state.ball.free) {
      // free-ball peg: next drop is a free extra ball
      if (state.ball) state.ball.free = true;
      state.floats.push({ x: peg.x, y: peg.y - 30, text: 'FREE BALL!', life: 1.4, color: '#4de3ff' });
      beep(760, 0.18, 'triangle', 0.06);
    }

    if (state.combo >= 3) {
      comboBadge.textContent = 'COMBO x' + state.combo;
      comboBadge.classList.add('active');
    }
    syncHud();

    if (targetsLeft() === 0 && state.phase === 'flying') {
      // clearing mid-flight: let the ball finish visually, end shortly.
      // Capture the round id so a stale timer from an old round (ball already
      // dropped, player restarted and fired again within the window) can't
      // end the fresh round.
      const round = roundId;
      setTimeout(() => {
        if (round === roundId && state.phase === 'flying' && !state.paused) endRound('cleared');
      }, 700);
    }
  }

  // Bomb peg: detonate and clear every nearby non-free peg within BLAST_R.
  // Other bombs caught in the blast chain-detonate. Scored with the current
  // combo multiplier but does NOT itself build the combo.
  function explodeBlast(bomb) {
    const mult = 1 + Math.floor(Math.max(0, state.combo - 1) / 3);
    const gold = state.golden ? 2 : 1;
    const visited = new Set([bomb]);
    const queue = [bomb];
    let cleared = 0;
    let chained = 0;
    let gained = 0;
    while (queue.length) {
      const src = queue.shift();
      for (const peg of state.pegs) {
        if (peg.hit || peg.kind === 'free' || visited.has(peg)) continue;
        const dx = peg.x - src.x;
        const dy = peg.y - src.y;
        if (dx * dx + dy * dy > BLAST_R * BLAST_R) continue;
        visited.add(peg);
        peg.hit = true;
        peg.glow = 1;
        if (peg.kind === 'bomb') {
          // chain detonation: score it and expand the blast from here
          chained++;
          gained += 25 * gold * mult;
          spawnParticles(peg.x, peg.y, '#ff7a3d', 16);
          queue.push(peg);
        } else {
          cleared++;
          gained += (peg.kind === 'bonus' ? 25 : 10) * gold * mult;
          spawnParticles(peg.x, peg.y, '#ff7a3d', 6);
        }
      }
    }
    state.score += gained;
    shake();
    beep(120, 0.25, 'sawtooth', 0.06);
    if (cleared > 0 || chained > 0) {
      state.floats.push({
        x: Math.min(Math.max(bomb.x, 50), W - 50), y: bomb.y - 26,
        text: 'BLAST! +' + gained, life: 1.3, color: '#ff8a4d',
      });
    }
    syncHud();
  }

  // ---------- effects ----------
  function spawnParticles(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 60 + Math.random() * 160;
      state.particles.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: 0.5 + Math.random() * 0.3,
        color,
      });
    }
  }

  // Clear the class when the animation finishes so every bonus hit re-triggers it.
  boardWrap.addEventListener('animationend', () => {
    boardWrap.classList.remove('shake');
  });

  function shake() {
    boardWrap.classList.remove('shake');
    // eslint-disable-next-line no-unused-expressions
    void boardWrap.offsetWidth;
    boardWrap.classList.add('shake');
  }

  // ---------- physics step ----------
  function stepBall(dt) {
    const b = state.ball;
    if (!b) return;

    b.vy += GRAVITY * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    state.ballAge += dt;

    // walls
    const rest = b.free ? FREE_RESTITUTION : RESTITUTION;
    if (b.x < BALL_R) { b.x = BALL_R; b.vx = Math.abs(b.vx) * rest; beep(300, 0.03, 'sine', 0.02); }
    if (b.x > W - BALL_R) { b.x = W - BALL_R; b.vx = -Math.abs(b.vx) * rest; beep(300, 0.03, 'sine', 0.02); }
    if (b.y < BALL_R) { b.y = BALL_R; b.vy = Math.abs(b.vy) * rest; }

    // pegs
    for (const peg of state.pegs) {
      if (peg.hit) continue;
      const dx = b.x - peg.x;
      const dy = b.y - peg.y;
      const rr = BALL_R + peg.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr || d2 === 0) continue;

      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      // push out
      b.x = peg.x + nx * (rr + 0.5);
      b.y = peg.y + ny * (rr + 0.5);
      // reflect
      const dot = b.vx * nx + b.vy * ny;
      b.vx = (b.vx - 2 * dot * nx) * rest;
      b.vy = (b.vy - 2 * dot * ny) * rest;
      // tiny random jitter so balls never loop forever between two pegs
      b.vx += (Math.random() - 0.5) * 24;

      awardHit(peg);
      if (peg.kind === 'bonus') shake();
      break; // one peg per frame is enough at this speed
    }

    // out the bottom
    if (b.y > H + BALL_R * 2) {
      if (b.free) {
        // free ball: bounce back up and keep going
        b.free = false;
        b.y = H - BALL_R;
        b.vy = -Math.abs(b.vy) * 1.05 - 220;
        state.ballsLeft++;
        state.floats.push({ x: b.x, y: H - 40, text: '+1 BALL', life: 1.2, color: '#4de3ff' });
        syncHud();
        beep(700, 0.12, 'triangle', 0.05);
      } else {
        loseBall();
      }
      // PEG-2 fix: bail before the safety check when the ball is already gone.
      if (!state.ball) return;
    }

    // safety: stuck / too old
    const speed = Math.hypot(b.vx, b.vy);
    if (state.ballAge > MAX_BALL_AGE || (speed < MIN_SHOT_SPEED && b.y > H - 80)) {
      if (b.free) {
        b.free = false;
        b.vy = -420;
        b.vx += (Math.random() - 0.5) * 120;
        state.ballAge = 0;
        state.ballsLeft++;
        state.floats.push({ x: Math.min(Math.max(b.x, 40), W - 40), y: H - 40, text: '+1 BALL', life: 1.2, color: '#4de3ff' });
        syncHud();
        beep(700, 0.12, 'triangle', 0.05);
      } else {
        loseBall();
      }
    }
  }

  function updateEffects(dt) {
    for (const p of state.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 300 * dt;
      p.life -= dt;
    }
    state.particles = state.particles.filter(p => p.life > 0);

    for (const f of state.floats) {
      f.y -= 34 * dt;
      f.life -= dt;
    }
    state.floats = state.floats.filter(f => f.life > 0);

    for (const peg of state.pegs) {
      if (peg.kind === 'bonus' && peg.baseX !== undefined) {
        // gameplay spice: bonus pegs drift side to side on a sine wave
        peg.x = peg.baseX + Math.sin(state.time * peg.speed + peg.phase) * peg.amp;
      }
      if (peg.glow > 0) peg.glow = Math.max(0, peg.glow - dt * 2);
    }

    if (state.shakeTimer > 0) state.shakeTimer -= dt;
    state.time += dt;
    if (state.combo === 0) comboBadge.classList.remove('active');
  }

  // ---------- FR9: pause (blur auto-pause during flight) ----------
  function isPaused() {
    return state.paused;
  }

  function pauseFlight() {
    if (state.paused || state.phase !== 'flying') return;
    state.paused = true;
    showOverlay('Paused', 'The ball is frozen mid-flight. Resume when you are ready.', 'Resume', 'resume');
  }

  function resumeFlight() {
    if (!state.paused) return;
    state.paused = false;
    hideOverlay();
  }

  function togglePause() {
    if (state.paused) resumeFlight();
    else pauseFlight();
  }

  window.addEventListener('blur', () => {
    // FR9: freeze an in-flight ball when the page is windowed over but visible.
    pauseFlight();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pauseFlight();
  });

  // ---------- input ----------
  function canvasPoint(evt) {
    const rect = canvas.getBoundingClientRect();
    const cx = (evt.clientX - rect.left) * (W / rect.width);
    const cy = (evt.clientY - rect.top) * (H / rect.height);
    return { cx, cy };
  }

  function updateAim(cx, cy) {
    if (state.phase !== 'aiming') return;
    const dx = cx - LAUNCH_X;
    const dy = cy - LAUNCH_Y;
    let a = Math.atan2(dy, dx);
    // clamp to downward-ish arc: between 20deg and 160deg (pointing down)
    const min = Math.PI * 0.12;
    const max = Math.PI * 0.88;
    if (a < 0) a = a < -Math.PI / 2 ? max : min;
    state.aimAngle = Math.min(max, Math.max(min, a));
  }

  canvas.addEventListener('pointermove', (e) => {
    const { cx, cy } = canvasPoint(e);
    updateAim(cx, cy);
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; // BUG-PEG-3: only left/primary button launches
    if (state.paused) return; // FR9: canvas taps inert while paused
    const { cx, cy } = canvasPoint(e);
    updateAim(cx, cy);
    fire();
  });

  window.addEventListener('keydown', (e) => {
    // FR9: while paused, Space/Enter resumes; other keys are inert and egg
    // letters are ignored (not consumed).
    if (state.paused) {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        resumeFlight();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      togglePause(); // no-op unless a ball is in flight
      return;
    }
    // Canvas y-axis points down: a smaller angle aims rightward, so
    // ArrowLeft must increase the angle and ArrowRight decrease it.
    // P/B keys toggle aiming precision (bonus pegs sway, so timing pays off).
    if (e.key === 'p' || e.key === 'P') {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // let Ctrl/Cmd+P print etc. pass through
      e.preventDefault();
      state.precision = !state.precision;
      beep(state.precision ? 660 : 440, 0.05, 'triangle', 0.04);
      return;
    }
    if (e.key === 'b' || e.key === 'B') {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // let Ctrl/Cmd+B etc. pass through
      e.preventDefault();
      state.blastGuide = !state.blastGuide;
      beep(state.blastGuide ? 660 : 440, 0.05, 'triangle', 0.04);
      return;
    }
    const aimStep = state.precision ? 0.015 : 0.06;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      state.aimAngle = Math.min(Math.PI * 0.88, state.aimAngle + aimStep);
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      state.aimAngle = Math.max(Math.PI * 0.12, state.aimAngle - aimStep);
    }
    if (e.key === ' ' || e.key === 'Enter') {
      // BUG-PEG-1: if the overlay button is focused, let native activation
      // handle the press (click handler runs the action).
      if (e.target === overlayButton) return;
      e.preventDefault();
      if (state.phase === 'aiming') {
        fire();
      } else if (!overlay.classList.contains('hidden')) {
        // BUG-PEG-1: keyboard path to start/restart/resume when the overlay
        // is visible (e.g. title `idle` or `roundover` phases).
        overlayButton.click();
      }
    }
    // Easter egg: typing G-O-L-D (any time) toggles golden mode.
    if (/^[a-z]$/i.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (feedEggLetter(e.key)) e.preventDefault();
    }
  });

  overlayButton.addEventListener('click', () => {
    if (overlayAction === 'resume') resumeFlight();
    else if (overlayAction === 'start' || overlayAction === 'restart') start();
  });

  // ---------- hud / overlay ----------
  function syncHud() {
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(state.best);
    ballsEl.textContent = String(state.ballsLeft);
  }

  function showOverlay(title, text, buttonLabel, action) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayButton.textContent = buttonLabel;
    overlayAction = action;
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  // ---------- render ----------
  function draw() {
    ctx.clearRect(0, 0, W, H);

    // subtle backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#10142a');
    grad.addColorStop(1, '#0b0e1c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // launcher
    ctx.save();
    ctx.translate(LAUNCH_X, LAUNCH_Y);
    ctx.rotate(state.aimAngle - Math.PI / 2);
    ctx.fillStyle = '#3a4470';
    ctx.fillRect(-6, -2, 12, 26);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(LAUNCH_X, LAUNCH_Y, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#232a4d';
    ctx.fill();
    ctx.strokeStyle = '#4a5588';
    ctx.lineWidth = 2;
    ctx.stroke();

    // aim guide dots
    if (state.phase === 'aiming') {
      ctx.save();
      ctx.globalAlpha = 0.5;
      let gx = LAUNCH_X;
      let gy = LAUNCH_Y;
      let gvx = Math.cos(state.aimAngle) * LAUNCH_SPEED;
      let gvy = Math.sin(state.aimAngle) * LAUNCH_SPEED;
      for (let i = 0; i < 14; i++) {
        gvy += GRAVITY * 0.03;
        gx += gvx * 0.03;
        gy += gvy * 0.03;
        if (gx < 0 || gx > W || gy > H) break;
        ctx.beginPath();
        ctx.arc(gx, gy, 2.4 - i * 0.1, 0, Math.PI * 2);
        ctx.fillStyle = '#8fa0e8';
        ctx.fill();
      }
      ctx.restore();
    }

    // pegs
    for (const peg of state.pegs) {
      if (peg.hit) continue;
      const base = peg.kind === 'bonus' ? '#ffd45e' : peg.kind === 'bomb' ? '#ff5a4d' : peg.kind === 'free' ? '#4de3ff' : 'hsl(' + peg.hue + ' 85% 70%)';
      ctx.beginPath();
      ctx.arc(peg.x, peg.y, peg.r + peg.glow * 4, 0, Math.PI * 2);
      ctx.fillStyle = base;
      ctx.globalAlpha = 0.25 + peg.glow * 0.5;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(peg.x, peg.y, peg.r, 0, Math.PI * 2);
      ctx.fillStyle = base;
      ctx.fill();
      if (peg.kind !== 'normal') {
        ctx.fillStyle = '#0b0d18';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(peg.kind === 'bonus' ? '$' : peg.kind === 'bomb' ? '!' : '+', peg.x, peg.y + 0.5);
      }
    }

    // optional bomb blast-radius guide (B key)
    if (state.blastGuide) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = '#ff5a4d';
      for (const peg of state.pegs) {
        if (peg.kind !== 'bomb' || peg.hit) continue;
        ctx.beginPath();
        ctx.arc(peg.x, peg.y, BLAST_R, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // ball
    if (state.ball) {
      ctx.beginPath();
      ctx.arc(state.ball.x, state.ball.y, BALL_R, 0, Math.PI * 2);
      ctx.fillStyle = state.ball.free ? '#4de3ff' : '#ffffff';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(state.ball.x - 2, state.ball.y - 2, BALL_R * 0.4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fill();
    }

    // particles
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;

    // floating texts
    for (const f of state.floats) {
      ctx.globalAlpha = Math.min(1, f.life);
      ctx.fillStyle = f.color;
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }

  // ---------- main loop ----------
  let lastTs = 0;
  function frame(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0);
    lastTs = ts;

    if (state.phase === 'flying' && !state.paused) stepBall(dt);
    updateEffects(state.paused ? 0 : dt);
    draw();

    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  function init() {
    state.pegs = buildPegs();
    syncHud();
    showOverlay(
      'Peg Panic',
      'Aim with the mouse (or arrow keys), click or press Space to launch. Clear every peg with ' +
      START_BALLS + ' balls. Gold pegs sway and are worth 25 — the blue peg grants a free ball. Red "!" bombs ' +
      'detonate and clear everything nearby (they chain!). P toggles fine aim, B shows blast rings. Combos multiply every 3 hits!',
      'Start round',
      'start'
    );
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'complete') init();
  else window.addEventListener('DOMContentLoaded', init);

  // ---------- test hooks ----------
  window.__pegPanic = {
    state,
    start,
    reset,
    fire,
    setAim(a) { state.aimAngle = a; },
    setBalls(n) { state.ballsLeft = n; syncHud(); },
    clearPegs() { state.pegs.forEach(p => { if (p.kind !== 'free') p.hit = true; }); syncHud(); },
    markPegHit(i) { const p = state.pegs[i]; if (p && !p.hit) awardHit(p); syncHud(); },
    stepOnce(dt) {
      if (state.phase === 'flying' && !state.paused) stepBall(dt);
      updateEffects(state.paused ? 0 : dt);
      draw();
    },
    dropBall(x, y, vx, vy, free) {
      state.ball = { x, y, vx: vx || 0, vy: vy || 0, free: !!free };
      state.phase = 'flying';
      state.ballAge = 0;
    },
    targetsLeft,
    loadBest,
    SAVE_KEY,
    GOLDEN_KEY,
    golden() { return state.golden; },
    setGolden(on) { setGolden(!!on, true); },
    resetEggSeq() { state.goldenSeq = 0; },
    // gameplay spice hooks
    explode: explodeBlast,
    setPrecision(on) { state.precision = !!on; },
    setBlastGuide(on) { state.blastGuide = !!on; },
    setTime(t) { state.time = t; },
    // FR9 test hooks
    isPaused,
    pause: pauseFlight,
    resume: resumeFlight,
    togglePause,
  };
})();