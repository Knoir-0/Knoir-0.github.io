// Fish Pond Frenzy — tap the pond to send out a paw-print shockwave.
// Every fish caught in the expanding ring gets splashed. Gold koi are worth
// big points; splashing a toad costs you time. Chain splashes for combo.
// 45 seconds. Best score persisted in localStorage (guarded).
(() => {
  'use strict';

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;   // 480
  const H = canvas.height;  // 360

  const scoreEl = document.getElementById('score');
  const comboEl = document.getElementById('combo');
  const timeEl = document.getElementById('time');
  const bestEl = document.getElementById('best');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');

  const HIGH_SCORE_KEY = 'fish-pond-high-score';
  const ROUND_SECONDS = 45;
  const COMBO_WINDOW = 2.5;      // seconds between catches to keep the combo
  const MAX_COMBO = 8;
  const WAVE_SPEED = 420;        // px/s shockwave expansion
  const WAVE_MAX = 130;          // ring radius when it fades out
  const TOAD_TIME_PENALTY = 3;   // seconds lost for splashing a toad

  const FISH_COLORS = ['#4de3ff', '#7deaff', '#9b6bff', '#ff9aa2', '#7dffb2'];
  const GOLD_COLOR = '#ffd86b';
  const TOAD_COLOR = '#8fdc5a';

  function loadBest() {
    try {
      return parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0;
    } catch { return 0; }
  }

  function saveBest(v) {
    try { localStorage.setItem(HIGH_SCORE_KEY, String(v)); } catch { /* private mode */ }
  }

  const state = {
    running: false,
    timeLeft: ROUND_SECONDS,
    score: 0,
    best: loadBest(),
    combo: 0,          // consecutive catches within the window
    comboTimer: 0,
    fish: [],          // {x,y,vx,vy,size,color,gold,caught,trail}
    toads: [],         // {x,y,vx,vy,size,hop,caught}
    waves: [],         // {x,y,r,caught:Set}
    droplets: [],      // splash particles {x,y,vx,vy,life,color}
    ripples: [],       // ambient lily ripples {x,y,r,max,life}
    floats: [],        // rising score popups {x,y,text,color,life}
    fishTimer: 0,
    toadTimer: 4,
    rippleTimer: 0,
    shake: 0,
    time: 0,           // total elapsed (for idle animation)
  };

  // ---------- spawning ----------

  function spawnFish(gold) {
    const fromLeft = Math.random() < 0.5;
    const speed = 40 + Math.random() * 55 + (gold ? 30 : 0);
    const size = gold ? 13 : 10 + Math.random() * 6;
    state.fish.push({
      x: fromLeft ? -30 : W + 30,
      y: 40 + Math.random() * (H - 90),
      vx: (fromLeft ? 1 : -1) * speed,
      vy: (Math.random() - 0.5) * 12,
      size,
      color: gold ? GOLD_COLOR : FISH_COLORS[(Math.random() * FISH_COLORS.length) | 0],
      gold: !!gold,
      caught: false,
      wiggle: Math.random() * Math.PI * 2,
      trailTimer: 0,
      trail: [],
    });
  }

  function spawnToad() {
    const fromLeft = Math.random() < 0.5;
    state.toads.push({
      x: fromLeft ? -26 : W + 26,
      y: 50 + Math.random() * (H - 100),
      vx: (fromLeft ? 1 : -1) * (26 + Math.random() * 18),
      vy: 0,
      size: 13,
      hop: Math.random() * Math.PI * 2,
      caught: false,
    });
  }

  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 130;
      state.droplets.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        life: 0.5 + Math.random() * 0.4,
        color,
      });
    }
  }

  // ---------- gameplay ----------

  function comboMult() {
    return 1 + Math.min(state.combo, MAX_COMBO);
  }

  function floatText(x, y, text, color) {
    state.floats.push({ x, y, text, color, life: 0.9 });
  }

  function catchFish(f) {
    f.caught = true;
    state.combo += 1;
    state.comboTimer = COMBO_WINDOW;
    const base = f.gold ? 50 : 10;
    const gained = base * comboMult();
    state.score += gained;
    burst(f.x, f.y, f.color, f.gold ? 14 : 8);
    floatText(f.x, f.y - f.size - 6, '+' + gained, f.gold ? GOLD_COLOR : '#cfeaff');
    if (f.gold) state.shake = Math.min(state.shake + 5, 8);
  }

  function splashToad(t) {
    t.caught = true;
    state.timeLeft = Math.max(0, state.timeLeft - TOAD_TIME_PENALTY);
    state.combo = 0;          // toad breaks the chain
    state.comboTimer = 0;
    state.score = Math.max(0, state.score - 20);
    burst(t.x, t.y, TOAD_COLOR, 10);
    floatText(t.x, t.y - t.size - 6, '-20  -3s', '#ff9aa2');
    state.shake = Math.min(state.shake + 6, 8);
    if (state.timeLeft <= 0) endGame();
  }

  function tap(x, y) {
    if (!state.running) return;
    state.waves.push({ x, y, r: 6, caught: [] });
  }

  function update(dt) {
    state.time += dt;
    if (state.running) {
      state.timeLeft -= dt;
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        endGame();
      }
    }

    // combo decay
    if (state.comboTimer > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) state.combo = 0;
    }

    // spawn fish
    state.fishTimer -= dt;
    if (state.fishTimer <= 0 && state.fish.length < 9) {
      spawnFish(Math.random() < 0.12);
      state.fishTimer = state.running ? 0.55 + Math.random() * 0.5 : 1.4;
    }
    // spawn toads (only while playing, never in the first 3 seconds)
    state.toadTimer -= dt;
    if (state.running && state.toadTimer <= 0 && state.toads.length < 3) {
      spawnToad();
      state.toadTimer = 3.5 + Math.random() * 3;
    }

    // fish drift
    for (const f of state.fish) {
      f.wiggle += dt * 6;
      f.x += f.vx * dt;
      f.y += f.vy * dt + Math.sin(f.wiggle) * 6 * dt;
      if (f.y < 30) f.vy = Math.abs(f.vy);
      if (f.y > H - 30) f.vy = -Math.abs(f.vy);
      // gold koi leave a shimmer trail so they read as "special" at a glance
      if (f.gold) {
        f.trailTimer -= dt;
        if (f.trailTimer <= 0) {
          f.trail.push({ x: f.x - Math.sign(f.vx) * f.size * 1.4, y: f.y, life: 0.4 });
          f.trailTimer = 0.05;
        }
        for (const p of f.trail) p.life -= dt;
        f.trail = f.trail.filter(p => p.life > 0);
      }
    }
    state.fish = state.fish.filter(f => !f.caught && f.x > -60 && f.x < W + 60);

    // toad hops
    for (const t of state.toads) {
      t.hop += dt * 3;
      t.x += t.vx * dt;
      t.y += Math.sin(t.hop) * 10 * dt;
      if (t.y < 40) t.y = 40;
      if (t.y > H - 40) t.y = H - 40;
    }
    state.toads = state.toads.filter(t => !t.caught && t.x > -50 && t.x < W + 50);

    // shockwaves: expand and catch anything whose center is inside the ring
    for (const wv of state.waves) {
      wv.r += WAVE_SPEED * dt;
      for (const f of state.fish) {
        if (f.caught || wv.caught.includes(f)) continue;
        const d = Math.hypot(f.x - wv.x, f.y - wv.y);
        // caught list already guarantees one catch per entity per wave,
        // so any uncaught fish inside the ring is a genuine hit
        if (d <= wv.r) {
          wv.caught.push(f);
          catchFish(f);
        }
      }
      for (const t of state.toads) {
        if (t.caught || wv.caught.includes(t)) continue;
        const d = Math.hypot(t.x - wv.x, t.y - wv.y);
        if (d <= wv.r) {
          wv.caught.push(t);
          splashToad(t);
        }
      }
    }
    state.fish = state.fish.filter(f => !f.caught);
    state.toads = state.toads.filter(t => !t.caught);
    state.waves = state.waves.filter(wv => wv.r < WAVE_MAX);

    // droplets
    for (const d of state.droplets) {
      d.life -= dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 260 * dt;
    }
    state.droplets = state.droplets.filter(d => d.life > 0);

    // ambient ripples
    state.rippleTimer -= dt;
    if (state.rippleTimer <= 0) {
      state.ripples.push({ x: Math.random() * W, y: 40 + Math.random() * (H - 80), r: 2, max: 26 + Math.random() * 20, life: 1 });
      state.rippleTimer = 1.2 + Math.random() * 1.6;
    }
    for (const r of state.ripples) {
      r.r += 14 * dt;
      r.life -= dt * 0.5;
    }
    state.ripples = state.ripples.filter(r => r.life > 0 && r.r < r.max);

    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 14);
  }

  // ---------- rendering ----------

  function drawPond() {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#0e2233');
    grad.addColorStop(1, '#0a1626');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // lily pads
    ctx.fillStyle = 'rgba(63, 160, 106, 0.5)';
    for (const [lx, ly, lr] of [[60, 60, 20], [400, 90, 16], [110, 290, 18], [430, 300, 22], [250, 40, 13]]) {
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0.3, Math.PI * 2 - 0.1);
      ctx.lineTo(lx, ly);
      ctx.fill();
    }

    // ambient ripples
    for (const r of state.ripples) {
      ctx.strokeStyle = `rgba(125, 210, 255, ${0.25 * r.life})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawFish(f) {
    // golden shimmer trail (world-space, drawn before the fish body)
    if (f.gold && f.trail.length) {
      ctx.save();
      for (const p of f.trail) {
        const a = Math.max(0, p.life / 0.4);
        ctx.globalAlpha = a * 0.5;
        ctx.fillStyle = '#ffd76a';
        ctx.shadowColor = '#ffd76a';
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2 + a * 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    const dir = f.vx >= 0 ? 1 : -1;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.scale(dir, 1);
    ctx.fillStyle = f.color;
    ctx.shadowColor = f.color;
    ctx.shadowBlur = f.gold ? 16 : 8;
    // body
    ctx.beginPath();
    ctx.ellipse(0, 0, f.size, f.size * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    // tail
    const tw = Math.sin(f.wiggle) * 3;
    ctx.beginPath();
    ctx.moveTo(-f.size * 0.8, 0);
    ctx.lineTo(-f.size * 1.5, -f.size * 0.5 + tw);
    ctx.lineTo(-f.size * 1.5, f.size * 0.5 + tw);
    ctx.closePath();
    ctx.fill();
    // eye
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#0b0e1a';
    ctx.beginPath();
    ctx.arc(f.size * 0.45, -f.size * 0.12, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (f.gold) {
      ctx.fillStyle = 'rgba(255, 216, 107, 0.9)';
      ctx.font = 'bold 9px system-ui';
      ctx.fillText('★', f.x - 3, f.y - f.size - 4);
    }
  }

  function drawToad(t) {
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.fillStyle = TOAD_COLOR;
    ctx.shadowColor = TOAD_COLOR;
    ctx.shadowBlur = 10;
    // body
    ctx.beginPath();
    ctx.ellipse(0, 0, t.size, t.size * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();
    // eyes on top
    ctx.shadowBlur = 0;
    for (const ex of [-t.size * 0.5, t.size * 0.5]) {
      ctx.beginPath();
      ctx.arc(ex, -t.size * 0.65, 4, 0, Math.PI * 2);
      ctx.fillStyle = TOAD_COLOR;
      ctx.fill();
      ctx.fillStyle = '#0b0e1a';
      ctx.beginPath();
      ctx.arc(ex, -t.size * 0.65, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawWaves() {
    for (const wv of state.waves) {
      const alpha = Math.max(0, 1 - wv.r / WAVE_MAX);
      ctx.strokeStyle = `rgba(125, 234, 255, ${0.85 * alpha})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, wv.r, 0, Math.PI * 2);
      ctx.stroke();
      // inner paw-print hint
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.35 * alpha})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, Math.max(2, wv.r * 0.55), 0, Math.PI * 2);
      ctx.stroke();
      // paw toes at the ring top
      ctx.fillStyle = `rgba(255, 255, 255, ${0.5 * alpha})`;
      for (const [ox, oy] of [[-7, -10], [0, -13], [7, -10]]) {
        ctx.beginPath();
        ctx.arc(wv.x + ox, wv.y + oy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawDroplets() {
    for (const d of state.droplets) {
      ctx.globalAlpha = Math.max(0, Math.min(1, d.life * 2));
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    ctx.save();
    if (state.shake > 0.5) {
      ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
    }
    drawPond();
    for (const t of state.toads) drawToad(t);
    for (const f of state.fish) drawFish(f);
    drawWaves();
    drawDroplets();
    ctx.restore();
  }

  // ---------- HUD / overlay ----------

  function updateHud() {
    scoreEl.textContent = state.score;
    comboEl.textContent = 'x' + comboMult();
    timeEl.textContent = Math.ceil(state.timeLeft);
    bestEl.textContent = state.best;
  }

  function startGame() {
    state.running = true;
    state.timeLeft = ROUND_SECONDS;
    state.score = 0;
    state.combo = 0;
    state.comboTimer = 0;
    state.fish = [];
    state.toads = [];
    state.waves = [];
    state.droplets = [];
    state.fishTimer = 0;
    state.toadTimer = 4;
    state.shake = 0;
    overlay.classList.add('hidden');
    updateHud();
  }

  function endGame() {
    if (!state.running) return;
    state.running = false;
    const prevBest = state.best;
    const isNewHigh = state.score > prevBest && state.score > 0;
    if (isNewHigh) {
      state.best = state.score;
      saveBest(state.best);
    }
    overlayTitle.textContent = "Time's Up!";
    let msg = `You splashed for ${state.score} points.`;
    if (isNewHigh) msg += ' 🐾 New high score!';
    else if (state.score === prevBest && prevBest > 0) msg += ` Right at your best (${prevBest}).`;
    else msg += ` Best: ${prevBest}.`;
    overlayText.textContent = msg;
    overlayButton.textContent = 'Splash Again';
    overlay.classList.remove('hidden');
    updateHud();
  }

  // ---------- input ----------

  function canvasPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (W / rect.width),
      y: (clientY - rect.top) * (H / rect.height),
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const p = canvasPoint(e.clientX, e.clientY);
    tap(p.x, p.y);
  });

  overlayButton.addEventListener('click', startGame);

  // ---------- main loop ----------

  let last = performance.now();
  function frame(now) {
    // clamp dt so tab-switch stalls never teleport the sim
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    update(dt);
    draw();
    updateHud();
    requestAnimationFrame(frame);
  }

  updateHud();
  requestAnimationFrame(frame);

  // ---------- Boot hook (smoke tests) ----------
  window.__fishPond = {
    state,
    start: startGame,
    end: endGame,
    tap,
    spawnFish,
    spawnToad,
    step: (dt) => update(dt),
    setScore: (v) => { state.score = v; },
    setBest: (v) => { state.best = v; },
    setTime: (v) => { state.timeLeft = v; },
    setCombo: (v) => { state.combo = v; state.comboTimer = v > 0 ? COMBO_WINDOW : 0; },
    getOverlay: () => ({ title: overlayTitle.textContent, text: overlayText.textContent, hidden: overlay.classList.contains('hidden') }),
    storedHighScore: () => { try { return parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0; } catch { return -1; } },
    clearStorage: () => { try { localStorage.removeItem(HIGH_SCORE_KEY); } catch {} },
  };
})();