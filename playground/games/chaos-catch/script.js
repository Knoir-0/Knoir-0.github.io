// Chaos Catch — a neon catcher where the rules mutate.
// Catch stars, dodge bombs. Every 8 seconds a chaos rule flips something:
// gravity speed, paddle size, controls, gravity direction, the works.
'use strict';

(function () {
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  const scoreEl = document.getElementById('score');
  const comboEl = document.getElementById('combo');
  const ruleEl = document.getElementById('rule');
  const timeEl = document.getElementById('time');
  const bestEl = document.getElementById('best');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');

  const SAVE_KEY = 'chaosCatchBest_v1';
  const ROUND_SECONDS = 60;
  const RULE_PERIOD = 8; // seconds between chaos mutations

  const PADDLE_W = 90;
  const PADDLE_H = 14;
  const PADDLE_Y = H - 28;
  const PADDLE_SPEED = 420;

  // ---- Chaos rules: one is always active; mutated every RULE_PERIOD ----
  const RULES = [
    { id: 'standard',  label: 'Standard',   fall: 1.0, paddle: 1.0, inverted: false, keyboard: true },
    { id: 'turbo',     label: 'Turbo Fall', fall: 1.9, paddle: 1.0, inverted: false, keyboard: true },
    { id: 'feather',   label: 'Feather',    fall: 0.55, paddle: 1.0, inverted: false, keyboard: true },
    { id: 'tiny',      label: 'Tiny Paddle', fall: 1.0, paddle: 0.55, inverted: false, keyboard: true },
    { id: 'wide',      label: 'Wide Catch', fall: 1.0, paddle: 1.8, inverted: false, keyboard: true },
    { id: 'confusion', label: 'Confusion',  fall: 1.0, paddle: 1.0, inverted: false, keyboard: false },
    { id: 'upside',    label: 'Upside Down', fall: 1.0, paddle: 1.0, inverted: true, keyboard: true },
  ];

  const state = {
    running: false,
    score: 0,
    combo: 0,
    best: loadBest(),
    timeLeft: ROUND_SECONDS,
    rule: RULES[0],
    ruleTimer: RULE_PERIOD,
    paddleX: W / 2,
    pointerX: null,
    keys: { left: false, right: false },
    items: [],
    particles: [],
    toasts: [],
    spawnTimer: 0.6,
    elapsed: 0,
    shake: 0,
    newBest: false,
  };

  let lastTs = 0;
  let overlayAction = 'start';

  function loadBest() {
    try {
      const v = parseInt(localStorage.getItem(SAVE_KEY), 10);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch (e) {
      return 0;
    }
  }

  function saveBest() {
    try {
      localStorage.setItem(SAVE_KEY, String(state.best));
    } catch (e) { /* private mode, ignore */ }
  }

  // ---- spawning ----
  function spawnItem() {
    const r = Math.random();
    let type = 'star';
    if (r < 0.16) type = 'bomb';
    else if (r < 0.26) type = 'gold';
    state.items.push({
      type,
      x: 24 + Math.random() * (W - 48),
      y: -14,
      vy: 0,
      r: type === 'bomb' ? 12 : 10,
      spin: Math.random() * Math.PI * 2,
      dead: false,
    });
  }

  function comboMultiplier() {
    if (state.combo >= 15) return 5;
    if (state.combo >= 10) return 4;
    if (state.combo >= 6) return 3;
    if (state.combo >= 3) return 2;
    return 1;
  }

  function addToast(text, color) {
    state.toasts.push({ text, color, life: 1.4, y: H / 2 - 40 });
  }

  function burst(x, y, color, n) {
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

  // ---- catching ----
  function paddleRect() {
    const w = PADDLE_W * state.rule.paddle;
    return { x: state.paddleX - w / 2, y: PADDLE_Y, w, h: PADDLE_H };
  }

  function catchItem(it) {
    it.dead = true;
    const mult = comboMultiplier();
    if (it.type === 'bomb') {
      state.score = Math.max(0, state.score - 5);
      state.combo = 0;
      state.shake = 0.35;
      burst(it.x, it.y, '#f87171', 18);
      addToast('BOMB! -5', '#f87171');
    } else {
      state.combo += 1;
      const base = it.type === 'gold' ? 5 : 1;
      state.score += base * mult;
      burst(it.x, it.y, it.type === 'gold' ? '#fbbf24' : '#4de3ff', it.type === 'gold' ? 22 : 10);
      if (it.type === 'gold') addToast('GOLD +' + base * mult, '#fbbf24');
      else if (mult > 1) addToast('x' + mult + ' combo', '#a78bfa');
    }
    syncHud();
  }

  // ---- chaos mutation ----
  function mutateRule() {
    let next = state.rule;
    while (next.id === state.rule.id) {
      next = RULES[Math.floor(Math.random() * RULES.length)];
    }
    state.rule = next;
    state.ruleTimer = RULE_PERIOD;
    if (next.inverted) state.paddleX = W - state.paddleX; // jolt on flip
    addToast('CHAOS: ' + next.label.toUpperCase(), '#e879f9');
    syncHud();
  }

  // ---- game flow ----
  function reset() {
    state.running = false;
    state.score = 0;
    state.combo = 0;
    state.timeLeft = ROUND_SECONDS;
    state.rule = RULES[0];
    state.ruleTimer = RULE_PERIOD;
    state.paddleX = W / 2;
    state.pointerX = null;
    state.keys.left = false;
    state.keys.right = false;
    state.items = [];
    state.particles = [];
    state.toasts = [];
    state.spawnTimer = 0.6;
    state.elapsed = 0;
    state.shake = 0;
    state.newBest = false;
    syncHud();
  }

  function start() {
    reset();
    state.running = true;
    overlay.classList.add('hidden');
    lastTs = 0;
    requestAnimationFrame(frame);
  }

  function endRound() {
    state.running = false;
    if (state.score > state.best) {
      state.best = state.score;
      state.newBest = true;
      saveBest();
    }
    syncHud();
    overlayTitle.textContent = state.newBest ? 'New Best!' : 'Round Over';
    overlayText.textContent = 'You scored ' + state.score +
      ' points' + (state.newBest ? ' — a new arcade record.' : '. Best: ' + state.best + '.');
    overlayButton.textContent = 'Play Again';
    overlayAction = 'restart';
    overlay.classList.remove('hidden');
  }

  overlayButton.addEventListener('click', function () {
    if (overlayAction === 'restart') reset();
    start();
  });

  // ---- input ----
  document.addEventListener('keydown', function (e) {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') state.keys.left = true;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') state.keys.right = true;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.preventDefault();
  });

  document.addEventListener('keyup', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') state.keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') state.keys.right = false;
  });

  function pointerToGameX(clientX) {
    const rect = canvas.getBoundingClientRect();
    return (clientX - rect.left) * (W / rect.width);
  }

  canvas.addEventListener('pointermove', function (e) {
    state.pointerX = pointerToGameX(e.clientX);
  });
  canvas.addEventListener('pointerdown', function (e) {
    state.pointerX = pointerToGameX(e.clientX);
  });

  // ---- HUD ----
  function syncHud() {
    scoreEl.textContent = String(state.score);
    comboEl.textContent = 'x' + comboMultiplier();
    ruleEl.textContent = state.rule.label;
    timeEl.textContent = String(Math.max(0, Math.ceil(state.timeLeft)));
    bestEl.textContent = String(state.best);
  }

  // ---- update ----
  function update(dt) {
    state.elapsed += dt;
    state.timeLeft -= dt;
    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      syncHud();
      endRound();
      return;
    }

    // chaos mutation
    state.ruleTimer -= dt;
    if (state.ruleTimer <= 0) mutateRule();

    // paddle movement (Confusion inverts keyboard steering)
    const dir = (state.keys.right ? 1 : 0) - (state.keys.left ? 1 : 0);
    const steer = state.rule.keyboard ? dir : -dir;
    if (steer !== 0) {
      state.paddleX += steer * PADDLE_SPEED * dt;
      state.pointerX = null;
    } else if (state.pointerX !== null) {
      // pointer steering follows directly (still flipped visually by upside rule via mirror)
      state.paddleX += (state.pointerX - state.paddleX) * Math.min(1, dt * 18);
    }
    const w = PADDLE_W * state.rule.paddle;
    state.paddleX = Math.max(w / 2, Math.min(W - w / 2, state.paddleX));

    // spawning ramps up slightly over the round
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnItem();
      const ramp = Math.max(0.42, 0.85 - state.elapsed * 0.006);
      state.spawnTimer = ramp * (0.7 + Math.random() * 0.6);
    }

    // items
    const fallBase = 150 * state.rule.fall;
    const pad = paddleRect();
    for (const it of state.items) {
      if (it.dead) continue;
      it.spin += dt * 3;
      it.vy = Math.min(it.vy + 260 * dt, 340);
      it.y += it.vy * fallBase / 150 * dt;

      // catch test vs paddle band (inversion is purely visual; catching is logical)
      if (it.y + it.r >= pad.y && it.y - it.r <= pad.y + pad.h &&
          it.x >= pad.x - it.r * 0.5 && it.x <= pad.x + pad.w + it.r * 0.5) {
        catchItem(it);
        continue;
      }
      // missed: fell past the floor
      if (it.y - it.r > H) {
        it.dead = true;
        if (it.type !== 'bomb') {
          if (state.combo >= 3) addToast('combo lost', '#8b93b8');
          state.combo = 0;
          syncHud();
        }
      }
    }
    state.items = state.items.filter(function (it) { return !it.dead; });

    // particles & toasts
    for (const p of state.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 300 * dt;
    }
    state.particles = state.particles.filter(function (p) { return p.life > 0; });
    for (const t of state.toasts) {
      t.life -= dt;
      t.y -= 24 * dt;
    }
    state.toasts = state.toasts.filter(function (t) { return t.life > 0; });

    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt);
    syncHud();
  }

  // ---- draw ----
  function drawItem(it) {
    ctx.save();
    ctx.translate(it.x, it.y);
    if (it.type === 'bomb') {
      ctx.rotate(it.spin);
      ctx.shadowColor = '#f87171';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.arc(0, 0, it.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 12px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('✕', 0, 1);
    } else {
      const gold = it.type === 'gold';
      ctx.rotate(it.spin);
      ctx.shadowColor = gold ? '#fbbf24' : '#4de3ff';
      ctx.shadowBlur = 14;
      ctx.fillStyle = gold ? '#fbbf24' : '#4de3ff';
      // 4-point star
      ctx.beginPath();
      const R = it.r + (gold ? 3 : 0);
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 === 0 ? R : R * 0.42;
        const a = (Math.PI / 4) * i - Math.PI / 2;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function draw() {
    ctx.save();
    if (state.shake > 0) {
      ctx.translate((Math.random() - 0.5) * 8 * state.shake, (Math.random() - 0.5) * 8 * state.shake);
    }
    ctx.clearRect(-10, -10, W + 20, H + 20);

    // upside-down rule: mirror the whole playfield vertically
    if (state.rule.inverted) {
      ctx.translate(0, H);
      ctx.scale(1, -1);
    }

    // paddle
    const pad = paddleRect();
    const grad = ctx.createLinearGradient(pad.x, 0, pad.x + pad.w, 0);
    grad.addColorStop(0, '#a855f7');
    grad.addColorStop(1, '#e879f9');
    ctx.shadowColor = '#e879f9';
    ctx.shadowBlur = 16;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(pad.x, pad.y, pad.w, pad.h, 7);
    ctx.fill();
    ctx.shadowBlur = 0;

    for (const it of state.items) drawItem(it);

    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;

    // toasts drawn unmirrored
    ctx.restore();
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of state.toasts) {
      ctx.globalAlpha = Math.min(1, t.life);
      ctx.fillStyle = t.color;
      ctx.shadowColor = t.color;
      ctx.shadowBlur = 10;
      ctx.font = 'bold 18px system-ui';
      ctx.fillText(t.text, W / 2, t.y);
    }
    ctx.restore();
  }

  function frame(ts) {
    if (!state.running) return;
    if (!lastTs) lastTs = ts;
    let dt = (ts - lastTs) / 1000;
    lastTs = ts;
    if (dt > 0.05) dt = 0.05; // tab-switch guard
    update(dt);
    if (state.running) {
      draw();
      requestAnimationFrame(frame);
    }
  }

  // boot
  reset();
  draw();

  // ---- test hook (deterministic, used by smoke-chaos-catch.js) ----
  window.__chaosCatch = {
    state: function () {
      return {
        running: state.running,
        score: state.score,
        combo: state.combo,
        best: state.best,
        timeLeft: state.timeLeft,
        ruleId: state.rule.id,
        paddleX: state.paddleX,
        items: state.items.map(function (it) { return { type: it.type, x: it.x, y: it.y }; }),
      };
    },
    start: start,
    reset: reset,
    setTimeLeft: function (t) { state.timeLeft = t; },
    setRule: function (id) {
      const r = RULES.find(function (x) { return x.id === id; });
      if (r) { state.rule = r; state.ruleTimer = RULE_PERIOD; syncHud(); }
    },
    setPaddleX: function (x) { state.paddleX = x; state.pointerX = null; },
    setSpawnTimer: function (t) { state.spawnTimer = t; },
    setRuleTimer: function (t) { state.ruleTimer = t; },
    clearItems: function () { state.items = []; },
    spawnNow: function (type, x) {
      spawnItem();
      const it = state.items[state.items.length - 1];
      it.type = type;
      it.x = x;
      it.y = PADDLE_Y - 30; // just above the paddle so the next frame catches/misses it
      it.vy = 120;
      return { type: it.type, x: it.x };
    },
  };
})();