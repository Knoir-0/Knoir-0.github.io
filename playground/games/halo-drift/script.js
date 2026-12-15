(() => {
  'use strict';

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');

  const W = canvas.width;
  const H = canvas.height;
  const CX = W / 2;
  const CY = H / 2;

  const SAVE_KEY = 'haloDriftBest_v1';

  // ---------- tuning ----------
  const CORE_R = 20;          // deadly singularity core
  const PLAYER_R = 7;
  const RING_THICK = 12;
  const START_RINGS = 4;
  const MAX_RINGS = 6;
  const MIN_R = CORE_R + 34;  // inner orbit clamp
  const MAX_R = 250;          // outer orbit clamp
  const SPIN = 1.5;           // rad/s player orbit (always clockwise)
  const IN_SPEED = 175;       // px/s inward while holding
  const OUT_SPEED = 125;      // px/s outward while released
  const START_GAP = 1.8;      // radians of opening in a ring
  const MIN_GAP = 1.05;
  const SPAWN_EVERY = 5;      // seconds between ring spawns
  const RING_SPEED_MIN = 14;
  const RING_SPEED_MAX = 52;
  const SHIELD_TIME = 2.0;    // invulnerability after a hit
  const START_LIVES = 3;
  const TAU = Math.PI * 2;

  // ---------- state ----------
  const state = {
    score: 0,
    best: loadBest(),
    lives: START_LIVES,
    rings: [],
    player: { theta: -Math.PI / 2, r: 190, x: 0, y: 0 },
    holding: false,
    elapsed: 0,
    spawnTimer: SPAWN_EVERY,
    invuln: 0,
    phase: 'idle',            // idle | running | over
    overReason: '',
    particles: [],
    floats: [],
    shakeTimer: 0,
  };
  syncPlayerPos();

  // ---------- dom ----------
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
  const livesEl = document.getElementById('lives-value');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');
  const comboBadge = document.getElementById('combo-badge');
  const boardWrap = document.getElementById('board-wrap');

  let overlayAction = 'start';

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

  // ---------- rings ----------
  function gapAt(ring, theta) {
    let d = (theta - ring.gapCenter) % TAU;
    if (d < 0) d += TAU;
    return d <= ring.gap / 2;
  }

  function buildRings() {
    const rings = [];
    for (let i = 0; i < START_RINGS; i++) {
      rings.push(makeRing(75 + i * 36));
    }
    return rings;
  }

  function makeRing(r) {
    return {
      r,
      gap: START_GAP,
      gapCenter: Math.random() * TAU,
      dir: Math.random() < 0.5 ? -1 : 1,
      speed: RING_SPEED_MIN + Math.random() * (RING_SPEED_MAX - RING_SPEED_MIN),
      passed: false,
      hue: 150 + Math.random() * 60,
    };
  }

  function spawnRing() {
    const r = MAX_R + 30;
    state.rings.push(makeRing(r));
    // difficulty: later rings have tighter gaps
    const tightest = state.rings[state.rings.length - 1];
    tightest.gap = Math.max(MIN_GAP, START_GAP - Math.floor(state.elapsed / 20) * 0.1);
  }

  // ---------- player ----------
  function syncPlayerPos() {
    state.player.x = CX + Math.cos(state.player.theta) * state.player.r;
    state.player.y = CY + Math.sin(state.player.theta) * state.player.r;
  }

  // ---------- game flow ----------
  function reset() {
    state.score = 0;
    state.lives = START_LIVES;
    state.rings = buildRings();
    state.player.theta = -Math.PI / 2;
    state.player.r = 190;
    syncPlayerPos();
    state.holding = false;
    state.elapsed = 0;
    state.spawnTimer = SPAWN_EVERY;
    state.invuln = 1.0; // brief spawn shield — never die on frame 1
    state.particles = [];
    state.floats = [];
    state.overReason = '';
    hideOverlay();
    comboBadge.classList.remove('active');
    syncHud();
  }

  function start() {
    reset();
    state.phase = 'running';
    syncHud();
  }

  function gameOver(reason) {
    state.phase = 'over';
    state.overReason = reason;
    if (state.score > state.best) {
      state.best = state.score;
      saveBest();
    }
    syncHud();
    showOverlay(
      'Run over',
      (reason === 'core' ? 'You flew into the core. ' : 'The rings closed in. ') +
      'Score ' + state.score + ' · Survived ' + state.elapsed.toFixed(1) + 's · Best ' + state.best,
      'Run it back',
      'restart'
    );
    beep(180, 0.3, 'sawtooth', 0.05);
  }

  function hitPlayer(ring, opts = {}) {
    state.lives--;
    state.invuln = SHIELD_TIME;
    spawnParticles(state.player.x, state.player.y, '#ff5f7a', 16);
    shake();
    beep(140, 0.2, 'sawtooth', 0.06);
    if (ring && !opts.noShove) {
      // shove the ring outward so the player is not immediately re-hit
      ring.r = Math.min(MAX_R + 80, ring.r + 70);
    }
    if (state.lives <= 0) {
      gameOver(opts.reason || 'rings');
    }
    syncHud();
  }

  // ---------- effects ----------
  function spawnParticles(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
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

  function shake() {
    boardWrap.classList.remove('shake');
    // eslint-disable-next-line no-unused-expressions
    void boardWrap.offsetWidth;
    boardWrap.classList.add('shake');
  }

  // ---------- update ----------
  function update(dt) {
    if (state.phase !== 'running') {
      updateEffects(dt);
      return;
    }

    state.elapsed += dt;

    // radial movement: hold = inward, release = outward
    const p = state.player;
    if (state.holding) p.r -= IN_SPEED * dt;
    else p.r += OUT_SPEED * dt;

    // core
    if (p.r <= CORE_R + PLAYER_R) {
      p.r = CORE_R + PLAYER_R;
      spawnParticles(p.x, p.y, '#ff5f7a', 20);
      hitPlayer(null, { noShove: true, reason: 'core' });
      if (state.phase !== 'running') return;
      p.r = 120; // respawn orbit
    }
    if (p.r >= MAX_R) p.r = MAX_R;

    // orbit
    p.theta = (p.theta + SPIN * dt) % TAU;
    syncPlayerPos();

    // rings
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0 && state.rings.length < MAX_RINGS) {
      spawnRing();
      state.spawnTimer = SPAWN_EVERY;
      beep(320, 0.08, 'sine', 0.03);
    }

    for (const ring of state.rings) {
      ring.gapCenter = (ring.gapCenter + ring.dir * ring.speed * dt + TAU) % TAU;

      const band = Math.abs(p.r - ring.r);
      if (band < RING_THICK / 2 + PLAYER_R) {
        if (!gapAt(ring, p.theta) && state.invuln <= 0) {
          hitPlayer(ring);
          if (state.phase !== 'running') return;
        } else if (gapAt(ring, p.theta) && !ring.passed) {
          ring.passed = true;
          state.score += 10;
          state.floats.push({
            x: p.x, y: p.y - 16,
            text: '+10',
            life: 0.9,
            color: '#7dffb2',
          });
          beep(560 + Math.min(state.score, 400), 0.04, 'square', 0.035);
          syncHud();
        }
      } else if (p.r > ring.r + RING_THICK / 2 + PLAYER_R + 2) {
        ring.passed = false; // drifted back outside — can score again next pass
      }
    }

    // ring drift: slow inward creep + mutual separation
    for (let i = 0; i < state.rings.length; i++) {
      const ring = state.rings[i];
      ring.r -= (4 + state.elapsed * 0.06) * dt;
      for (let j = i + 1; j < state.rings.length; j++) {
        const other = state.rings[j];
        const minSep = 52;
        if (Math.abs(ring.r - other.r) < minSep) {
          const push = (minSep - Math.abs(ring.r - other.r)) * 0.5 * dt * 4;
          if (ring.r < other.r) { ring.r -= push; other.r += push; }
          else { ring.r += push; other.r -= push; }
        }
      }
    }
    // recycle rings that fell into the core
    state.rings = state.rings.filter(ring => ring.r > CORE_R + 16);

    if (state.invuln > 0) state.invuln -= dt;

    updateEffects(dt);
  }

  function updateEffects(dt) {
    for (const pt of state.particles) {
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 200 * dt;
      pt.life -= dt;
    }
    state.particles = state.particles.filter(pt => pt.life > 0);

    for (const f of state.floats) {
      f.y -= 34 * dt;
      f.life -= dt;
    }
    state.floats = state.floats.filter(f => f.life > 0);

    if (state.shakeTimer > 0) state.shakeTimer -= dt;
  }

  // ---------- input ----------
  function setHolding(v) {
    state.holding = v;
  }

  boardWrap.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    setHolding(true);
  });
  window.addEventListener('pointerup', () => setHolding(false));
  window.addEventListener('blur', () => setHolding(false));

  window.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w') {
      e.preventDefault();
      if (state.phase === 'idle' || state.phase === 'over') start();
      else setHolding(true);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w') setHolding(false);
  });

  overlayButton.addEventListener('click', () => {
    if (overlayAction === 'start' || overlayAction === 'restart') start();
  });

  // ---------- hud / overlay ----------
  function syncHud() {
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(state.best);
    livesEl.textContent = String(state.lives);
    if (state.score >= 100) {
      comboBadge.textContent = 'ON FIRE';
      comboBadge.classList.add('active');
    } else {
      comboBadge.classList.remove('active');
    }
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

    const grad = ctx.createRadialGradient(CX, CY, 40, CX, CY, 320);
    grad.addColorStop(0, '#131a30');
    grad.addColorStop(1, '#0b0e1c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // faint orbit guides
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.strokeStyle = '#8fa0e8';
    ctx.lineWidth = 1;
    for (const gr of [100, 160, 220]) {
      ctx.beginPath();
      ctx.arc(CX, CY, gr, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();

    // core
    const pulse = 1 + Math.sin(state.elapsed * 4) * 0.08;
    ctx.beginPath();
    ctx.arc(CX, CY, CORE_R * pulse + 8, 0, TAU);
    ctx.fillStyle = 'rgba(255, 95, 122, 0.18)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(CX, CY, CORE_R * pulse, 0, TAU);
    ctx.fillStyle = '#1a0f16';
    ctx.fill();
    ctx.strokeStyle = '#ff5f7a';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // rings
    for (const ring of state.rings) {
      const start = ring.gapCenter + ring.gap / 2;
      const end = ring.gapCenter - ring.gap / 2 + TAU;
      const hue = ring.r > MAX_R - 10 ? 48 : ring.hue; // incoming rings glow gold
      ctx.beginPath();
      ctx.arc(CX, CY, ring.r, start, end);
      ctx.strokeStyle = 'hsl(' + hue + ' 85% 66%)';
      ctx.lineWidth = RING_THICK;
      ctx.lineCap = 'round';
      ctx.stroke();
      // glow edge
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.arc(CX, CY, ring.r, start, end);
      ctx.strokeStyle = 'hsl(' + hue + ' 95% 78%)';
      ctx.lineWidth = RING_THICK + 8;
      ctx.stroke();
      ctx.restore();
    }

    // player
    const p = state.player;
    const blink = state.invuln > 0 && Math.floor(state.invuln * 10) % 2 === 0;
    if (!blink) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, PLAYER_R + 5, 0, TAU);
      ctx.fillStyle = 'rgba(125, 255, 178, 0.25)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, PLAYER_R, 0, TAU);
      ctx.fillStyle = '#eafff3';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x - 2, p.y - 2, PLAYER_R * 0.4, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fill();
    }

    // particles
    for (const pt of state.particles) {
      ctx.globalAlpha = Math.max(0, pt.life * 2);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - 1.5, pt.y - 1.5, 3, 3);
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

    update(dt);
    draw();

    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  function init() {
    state.rings = buildRings(); // rings idling behind the start overlay
    syncHud();
    showOverlay(
      'Halo Drift',
      'You orbit a dying star. HOLD (mouse / Space) to spiral inward, RELEASE to drift out. ' +
      'Slip through the gaps in the rotating rings for +10 each. Touch a ring or the core and you lose a life — ' +
      'the core also flings you back to a safer orbit. Survive as long as you can.',
      'Start run',
      'start'
    );
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'complete') init();
  else window.addEventListener('DOMContentLoaded', init);

  // ---------- test hooks ----------
  window.__haloDrift = {
    state,
    start,
    reset,
    setHold(v) { setHolding(!!v); },
    setLives(n) { state.lives = n; syncHud(); },
    setR(r) { state.player.r = r; syncPlayerPos(); },
    setTheta(t) { state.player.theta = t; syncPlayerPos(); },
    spawnRingNow() { spawnRing(); },
    setGapCenter(ringIndex, theta) {
      const ring = state.rings[ringIndex];
      if (ring) { ring.gapCenter = theta; ring.speed = 0; ring.dir = 0; }
    },
    stepOnce(dt) { update(dt); draw(); },
    ringsInBand() {
      const p = state.player;
      return state.rings.filter(ring => Math.abs(p.r - ring.r) < RING_THICK / 2 + PLAYER_R).length;
    },
    playerXY() { return { x: state.player.x, y: state.player.y, r: state.player.r, theta: state.player.theta }; },
    loadBest,
    SAVE_KEY,
  };
})();