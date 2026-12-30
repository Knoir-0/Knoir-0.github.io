// Neon Slice — a juicy fruit-slicer.
// Drag your cursor/finger to slice fruit mid-flight. Chain slices for combo
// bonuses, grab golden stars for time, and never touch a bomb. Missed fruit
// and bombs cost lives. 60-second rounds with frenzy waves for extra chaos.
'use strict';

(function () {
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  const scoreEl = document.getElementById('score');
  const streakEl = document.getElementById('streak');
  const timeEl = document.getElementById('time');
  const livesEl = document.getElementById('lives');
  const bestEl = document.getElementById('best');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');

  const SAVE_KEY = 'neonSliceBest_v1';
  const KATANA_KEY = 'neonSliceKatana_v1';
  const KATANA_WORD = 'katana';
  const ROUND_SECONDS = 60;
  const GRAVITY = 620;
  const BLADE_MIN_STEP = 6; // px the pointer must move before a segment can cut

  const FRUIT_TYPES = [
    { name: 'watermelon', r: 26, color: '#2dd36f', flesh: '#fb5f7a', score: 2 },
    { name: 'orange', r: 20, color: '#fb923c', flesh: '#fdba74', score: 1 },
    { name: 'apple', r: 18, color: '#ef4444', flesh: '#fde68a', score: 1 },
    { name: 'grape', r: 15, color: '#a78bfa', flesh: '#c4b5fd', score: 1 },
    { name: 'lemon', r: 17, color: '#fde047', flesh: '#fef9c3', score: 1 },
  ];

  const state = {
    running: false,
    paused: false,
    score: 0,
    best: loadBest(),
    timeLeft: ROUND_SECONDS,
    lives: 3,
    combo: 0, // slices within the current window
    comboTimer: 0,
    elapsed: 0,
    fruits: [],
    halves: [],
    particles: [],
    floats: [],
    blade: [], // recent pointer positions for the trail
    spawning: false,
    spawnTimer: 0.6,
    frenzyTimer: 20,
    frenzy: 0, // remaining seconds of frenzy wave
    slices: 0,
    drops: 0,
    bombsHit: 0,
    stars: 0,
    newBest: false,
  };

  let lastTs = 0;
  let overlayAction = 'start';
  let pointerDown = false;
  let audioCtx = null;
  let katana = loadKatana();
  let eggSeq = 0;

  function loadKatana() {
    try {
      return localStorage.getItem(KATANA_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function saveKatana(on) {
    try {
      localStorage.setItem(KATANA_KEY, on ? '1' : '0');
    } catch (e) { /* private mode, ignore */ }
  }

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

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  // ---- audio (tiny blips, no assets) ----
  function beep(freq, dur, type, vol) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(vol || 0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur);
    } catch (e) { /* no audio, fine */ }
  }

  function playKatanaJingle(on) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const notes = on ? [587.33, 783.99, 1046.5] : [659.25, 493.88, 392.0];
      notes.forEach(function (freq, idx) {
        const t = audioCtx.currentTime + idx * 0.065;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.07, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(t);
        osc.stop(t + 0.14);
      });
    } catch (e) { /* no audio, fine */ }
  }

  // ---- easter egg: KATANA MODE (type K-A-T-A-N-A mid-play) ----
  function handleKatanaLetter(ch) {
    if (ch < 'a' || ch > 'z') return;
    if (ch === KATANA_WORD[eggSeq]) {
      eggSeq++;
      if (eggSeq === KATANA_WORD.length) {
        eggSeq = 0;
        katana = !katana;
        saveKatana(katana);
        playKatanaJingle(katana);
        addFloat(W / 2, H / 2 - 20, katana ? '\u2694 KATANA MODE!' : 'katana off', katana ? '#fbbf24' : '#8b93ad');
        if (katana) {
          burst(W / 2, H / 2, '#fb7185', 16);
          burst(W / 2, H / 2, '#fbbf24', 12);
        }
      }
    } else {
      eggSeq = ch === KATANA_WORD[0] ? 1 : 0;
    }
  }

  // ---- spawning ----
  function fruitType() {
    return pick(FRUIT_TYPES);
  }

  function spawnFruit(opts) {
    opts = opts || {};
    const type = opts.type || fruitType();
    const r = type.r;
    const x = opts.x !== undefined ? opts.x : r + 16 + Math.random() * (W - 2 * (r + 16));
    // Toss from below so every fruit arcs through the sliceable middle band.
    const peak = 70 + Math.random() * 160; // desired apex height from top
    const vy = -Math.sqrt(2 * GRAVITY * Math.max(120, H - peak));
    const vx = (opts.vx !== undefined) ? opts.vx : (Math.random() - 0.5) * 160;
    state.fruits.push({
      kind: 'fruit',
      type: type,
      x: x,
      y: H + r + 8,
      vx: vx,
      vy: vy,
      r: r,
      spin: (Math.random() - 0.5) * 4,
      rot: Math.random() * Math.PI * 2,
      golden: !!opts.golden,
    });
  }

  function spawnBomb() {
    const r = 19;
    const x = r + 20 + Math.random() * (W - 2 * (r + 20));
    const vy = -Math.sqrt(2 * GRAVITY * Math.max(120, H - (80 + Math.random() * 140)));
    state.fruits.push({
      kind: 'bomb',
      x: x,
      y: H + r + 8,
      vx: (Math.random() - 0.5) * 120,
      vy: vy,
      r: r,
      spin: (Math.random() - 0.5) * 3,
      rot: 0,
    });
  }

  function spawnWave(count) {
    const n = count || (2 + Math.floor(Math.random() * 3) + Math.min(3, Math.floor(state.elapsed / 18)));
    for (let i = 0; i < n; i++) {
      spawnFruit();
      if (Math.random() < 0.14) spawnFruit({ type: fruitType(), golden: true });
    }
    if (state.elapsed > 6 && Math.random() < Math.min(0.55, 0.2 + state.elapsed / 120)) {
      spawnBomb();
    }
  }

  // ---- slicing ----
  function comboMult() {
    return 1 + Math.floor(state.combo / 5);
  }

  function addFloat(x, y, text, color) {
    state.floats.push({ x: x, y: y, text: text, color: color, life: 1.0 });
  }

  function burst(x, y, color, n) {
    for (let i = 0; i < (n || 10); i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 220;
      state.particles.push({
        x: x, y: y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        r: 1.5 + Math.random() * 2.5,
        color: color,
        life: 0.5 + Math.random() * 0.4,
      });
    }
  }

  function sliceFruit(f, ang) {
    // Two halves fly apart perpendicular to the blade direction.
    const perp = ang + Math.PI / 2;
    for (const side of [-1, 1]) {
      state.halves.push({
        type: f.type,
        golden: f.golden,
        x: f.x,
        y: f.y,
        vx: f.vx + Math.cos(perp) * side * 120,
        vy: f.vy * 0.4 + Math.sin(perp) * side * 120 - 40,
        r: f.r,
        rot: f.rot,
        spin: (Math.random() - 0.5) * 8,
        side: side,
        life: 1.6,
      });
    }
    burst(f.x, f.y, f.golden ? '#fbbf24' : f.type.flesh, f.golden ? 16 : 10);
  }

  function explodeBomb(b) {
    burst(b.x, b.y, '#fbbf24', 18);
    burst(b.x, b.y, '#fb7185', 12);
    canvas.classList.remove('shake');
    void canvas.offsetWidth;
    canvas.classList.add('shake');
    beep(70, 0.35, 'sawtooth', 0.09);
  }

  function loseLife(reason, x, y) {
    state.lives -= 1;
    state.combo = 0;
    state.comboTimer = 0;
    if (reason === 'drop') {
      addFloat(x !== undefined ? x : W / 2, H - 30, 'missed!', '#fb7185');
      beep(160, 0.18, 'square', 0.05);
    }
    syncHud();
    if (state.lives <= 0) endRound('lives');
  }

  function cutSegment(x1, y1, x2, y2) {
    if (!state.running || state.paused) return;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const ang = Math.atan2(dy, dx);

    for (let i = state.fruits.length - 1; i >= 0; i--) {
      const f = state.fruits[i];
      const reach = f.kind === 'bomb' ? f.r + 6 : f.r + (katana ? 18 : 6);
      if (!segCircle(x1, y1, x2, y2, f.x, f.y, reach)) continue;

      if (f.kind === 'bomb') {
        state.fruits.splice(i, 1);
        state.bombsHit++;
        explodeBomb(f);
        loseLife('bomb', f.x, f.y);
        if (!state.running) return; // round ended on this bomb — don't score remaining fruits
        continue;
      }

      state.fruits.splice(i, 1);
      sliceFruit(f, ang);

      if (f.golden) {
        state.stars++;
        state.timeLeft = Math.min(ROUND_SECONDS, state.timeLeft + 3);
        state.score += 5;
        addFloat(f.x, f.y - 12, '+3s \u2605', '#fbbf24');
        beep(1180, 0.12, 'sine', 0.07);
        syncHud();
        continue;
      }

      state.combo += 1;
      state.comboTimer = 1.2;
      state.slices++;
      const gain = f.type.score * comboMult() * (katana ? 2 : 1);
      state.score += gain;
      if (katana) burst(f.x, f.y, '#fb7185', 5);
      if (state.combo > 0 && state.combo % 5 === 0) {
        addFloat(f.x, f.y - 26, 'COMBO x' + comboMult() + '!', '#4de3ff');
        beep(880, 0.1, 'triangle', 0.06);
      }
      beep(520 + Math.min(400, state.combo * 20), 0.07, 'triangle', 0.05);
      syncHud();
    }
  }

  // Segment vs circle intersection test.
  function segCircle(x1, y1, x2, y2, cx, cy, r) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    let t = 0;
    if (l2 > 0) {
      t = ((cx - x1) * dx + (cy - y1) * dy) / l2;
      t = Math.max(0, Math.min(1, t));
    }
    const px = x1 + t * dx - cx;
    const py = y1 + t * dy - cy;
    return px * px + py * py <= r * r;
  }

  // ---- pointer input ----
  function canvasPos(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (W / rect.width),
      y: (clientY - rect.top) * (H / rect.height),
    };
  }

  function pushBladePoint(p) {
    state.blade.push({ x: p.x, y: p.y, t: performance.now() });
    if (state.blade.length > 24) state.blade.shift();
  }

  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    if (!state.running) return;
    pointerDown = true;
    const p = canvasPos(e.clientX, e.clientY);
    state.blade = [];
    pushBladePoint(p);
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!pointerDown || !state.running) return;
    e.preventDefault();
    const p = canvasPos(e.clientX, e.clientY);
    const last = state.blade[state.blade.length - 1];
    pushBladePoint(p);
    if (last && Math.hypot(p.x - last.x, p.y - last.y) >= BLADE_MIN_STEP) {
      cutSegment(last.x, last.y, p.x, p.y);
    }
  });

  function endStroke() {
    pointerDown = false;
  }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('pointerleave', endStroke);

  // ---- update ----
  function update(dt) {
    if (!state.running) return;

    state.elapsed += dt;
    state.timeLeft -= dt;
    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endRound('time');
      return;
    }

    // Frenzy wave: a burst of extra fruit every ~20s for 3 seconds.
    state.frenzyTimer -= dt;
    if (state.frenzyTimer <= 0 && state.frenzy <= 0) {
      state.frenzy = 3;
      state.frenzyTimer = 20;
      addFloat(W / 2, H / 2 - 60, 'FRENZY!', '#f472b6');
      beep(1320, 0.15, 'sine', 0.07);
    }
    if (state.frenzy > 0) state.frenzy -= dt;

    // Spawner — gentle ramp, doubled during frenzy.
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnWave(state.frenzy > 0 ? 3 + Math.floor(Math.random() * 3) : undefined);
      const base = Math.max(0.55, 1.5 - state.elapsed * 0.012);
      state.spawnTimer = state.frenzy > 0 ? 0.28 : base + Math.random() * 0.5;
    }

    // Combo window decay.
    if (state.comboTimer > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) state.combo = 0;
    }

    // Fruits
    for (let i = state.fruits.length - 1; i >= 0; i--) {
      const f = state.fruits[i];
      f.vy += GRAVITY * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.rot += f.spin * dt;
      if (f.x < f.r) { f.x = f.r; f.vx = Math.abs(f.vx) * 0.9; }
      if (f.x > W - f.r) { f.x = W - f.r; f.vx = -Math.abs(f.vx) * 0.9; }
      // Dropped fruit costs a life (bombs are fine to let fall).
      if (f.y - f.r > H + 10 && f.vy > 0) {
        state.fruits.splice(i, 1);
        if (f.kind === 'fruit') {
          if (!f.golden) { state.drops++; loseLife('drop', f.x, undefined); }
          if (!state.running) return;
        }
      }
    }

    // Halves
    for (let i = state.halves.length - 1; i >= 0; i--) {
      const h = state.halves[i];
      h.vy += GRAVITY * dt;
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.rot += h.spin * dt;
      h.life -= dt;
      if (h.life <= 0 || h.y - h.r > H + 20) state.halves.splice(i, 1);
    }

    // Particles
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.vy += GRAVITY * 0.6 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    // Floats
    for (let i = state.floats.length - 1; i >= 0; i--) {
      const f = state.floats[i];
      f.life -= dt;
      f.y -= 30 * dt;
      if (f.life <= 0) state.floats.splice(i, 1);
    }

    syncHud();
  }

  // ---- draw ----
  function drawFruit(f) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    if (f.golden) {
      ctx.shadowColor = 'rgba(251, 191, 36, 0.9)';
      ctx.shadowBlur = 16;
      // golden star
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 === 0 ? f.r : f.r * 0.45;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const px = Math.cos(a) * rr;
        const py = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = '#fbbf24';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fde68a';
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, f.r, 0, Math.PI * 2);
      ctx.fillStyle = f.type.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.stroke();
      // highlight
      ctx.beginPath();
      ctx.arc(-f.r * 0.3, -f.r * 0.3, f.r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.fill();
    }
    ctx.restore();
  }

  function drawHalf(h) {
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(h.rot);
    ctx.globalAlpha = Math.max(0, Math.min(1, h.life / 0.6));
    // half-disc in the fruit's flesh color with a skin rim
    ctx.beginPath();
    ctx.arc(0, 0, h.r, h.side === 1 ? 0 : Math.PI, h.side === 1 ? Math.PI : Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = h.golden ? '#fbbf24' : h.type.flesh;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = h.golden ? '#fde68a' : h.type.color;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawBomb(b) {
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.rot);
    ctx.beginPath();
    ctx.arc(0, 0, b.r, 0, Math.PI * 2);
    ctx.fillStyle = '#1f2937';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#6b7280';
    ctx.stroke();
    // fuse
    ctx.beginPath();
    ctx.moveTo(0, -b.r);
    ctx.quadraticCurveTo(6, -b.r - 8, 12, -b.r - 6);
    ctx.strokeStyle = '#9ca3af';
    ctx.stroke();
    // sparking tip (pulses)
    const spark = 2.5 + Math.sin(performance.now() / 60) * 1.2;
    ctx.beginPath();
    ctx.arc(12, -b.r - 6, spark, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24';
    ctx.shadowColor = 'rgba(251, 191, 36, 0.9)';
    ctx.shadowBlur = 10;
    ctx.fill();
    // skull-ish glint so it reads as danger
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(-b.r * 0.25, -b.r * 0.2, 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.fill();
    ctx.restore();
  }

  function drawBlade() {
    const now = performance.now();
    const pts = state.blade.filter(function (p) { return now - p.t < 160; });
    state.blade = pts;
    if (pts.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < pts.length; i++) {
      const age = (now - pts[i].t) / 160;
      ctx.beginPath();
      ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
      ctx.lineTo(pts[i].x, pts[i].y);
      if (katana) {
        ctx.lineWidth = 8 * (1 - age) + 2;
        ctx.strokeStyle = 'rgba(251, 113, 133, ' + (0.9 * (1 - age)) + ')';
        ctx.shadowColor = 'rgba(251, 191, 36, 0.95)';
        ctx.shadowBlur = 14;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.lineWidth = 2.4 * (1 - age) + 0.6;
        ctx.strokeStyle = 'rgba(254, 240, 138, ' + (0.95 * (1 - age)) + ')';
        ctx.stroke();
      } else {
        ctx.lineWidth = 5 * (1 - age) + 1;
        ctx.strokeStyle = 'rgba(77, 227, 255, ' + (0.75 * (1 - age)) + ')';
        ctx.shadowColor = 'rgba(77, 227, 255, 0.8)';
        ctx.shadowBlur = 8;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);

    // faint grid backdrop
    ctx.strokeStyle = 'rgba(77, 227, 255, 0.05)';
    ctx.lineWidth = 1;
    for (let x = 40; x < W; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 40; y < H; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    for (const h of state.halves) drawHalf(h);
    for (const f of state.fruits) {
      if (f.kind === 'bomb') drawBomb(f); else drawFruit(f);
    }
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / 0.5));
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    drawBlade();

    ctx.textAlign = 'center';
    ctx.font = 'bold 15px system-ui, sans-serif';
    for (const f of state.floats) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // combo banner
    if (state.combo >= 3 && state.running) {
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.fillStyle = katana ? 'rgba(251, 191, 36, 0.92)' : 'rgba(77, 227, 255, 0.85)';
      ctx.fillText('COMBO x' + comboMult() + ' (' + state.combo + ')', W / 2, 26);
    }

    // katana badge
    if (katana) {
      ctx.save();
      ctx.textAlign = 'left';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.fillStyle = '#fbbf24';
      ctx.shadowColor = 'rgba(251, 113, 133, 0.8)';
      ctx.shadowBlur = 8;
      ctx.fillText('\u2694 KATANA 2x', 12, 24);
      ctx.restore();
    }

    // frenzy flash
    if (state.frenzy > 0) {
      ctx.fillStyle = 'rgba(244, 114, 182, ' + (0.06 + 0.05 * Math.sin(performance.now() / 80)) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    // time bar
    const frac = state.timeLeft / ROUND_SECONDS;
    ctx.fillStyle = katana ? 'rgba(251, 113, 133, 0.2)' : 'rgba(77, 227, 255, 0.2)';
    ctx.fillRect(0, H - 6, W, 6);
    ctx.fillStyle = frac < 0.2 ? '#fbbf24' : (katana ? '#fb7185' : '#4de3ff');
    ctx.fillRect(0, H - 6, W * frac, 6);
  }

  // ---- HUD / round flow ----
  function syncHud() {
    scoreEl.textContent = String(state.score);
    streakEl.textContent = 'x' + comboMult() + (state.combo > 0 ? ' (' + state.combo + ')' : '');
    timeEl.textContent = String(Math.ceil(state.timeLeft));
    livesEl.textContent = '\u2665'.repeat(Math.max(0, state.lives)) +
      '\u2661'.repeat(Math.max(0, 3 - state.lives));
    bestEl.textContent = String(state.best);
  }

  function reset() {
    state.running = false;
    state.paused = false;
    state.score = 0;
    state.timeLeft = ROUND_SECONDS;
    state.lives = 3;
    state.combo = 0;
    state.comboTimer = 0;
    state.elapsed = 0;
    state.fruits = [];
    state.halves = [];
    state.particles = [];
    state.floats = [];
    state.blade = [];
    state.spawnTimer = 0.6;
    state.frenzyTimer = 20;
    state.frenzy = 0;
    state.slices = 0;
    state.drops = 0;
    state.bombsHit = 0;
    state.stars = 0;
    state.newBest = false;
    pointerDown = false;
    eggSeq = 0;
    syncHud();
  }

  function start() {
    reset();
    state.running = true;
    overlay.classList.add('hidden');
    overlayAction = 'restart';
    lastTs = 0;
    requestAnimationFrame(frame);
  }

  function pauseGame() {
    if (!state.running || state.paused) return;
    state.paused = true;
    pointerDown = false;
    state.blade = [];
    overlayTitle.textContent = 'Paused';
    overlayText.textContent = 'Take a breath. The fruit will wait.';
    overlayButton.textContent = 'Resume';
    overlay.classList.remove('hidden');
    overlayAction = 'resume';
  }

  function resumeGame() {
    if (!state.running || !state.paused) return;
    state.paused = false;
    overlay.classList.add('hidden');
    lastTs = 0;
  }

  function togglePause() {
    if (state.paused) resumeGame();
    else pauseGame();
  }

  document.addEventListener('keydown', function (e) {
    if (e.repeat) return; // ignore OS key repeat (BUG-SLICE-2)
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (state.running) {
        e.preventDefault();
        togglePause();
      }
      return;
    }
    if (state.running && !state.paused && !e.ctrlKey && !e.metaKey && !e.altKey &&
        e.key && e.key.length === 1) {
      handleKatanaLetter(e.key.toLowerCase());
    }
  });

  window.addEventListener('blur', function () {
    pauseGame();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pauseGame();
  });

  function endRound(reason) {
    state.running = false;
    state.paused = false;
    overlayAction = 'restart';
    if (state.score > state.best) {
      state.best = state.score;
      state.newBest = true;
      saveBest();
    }
    syncHud();
    overlayTitle.textContent = state.newBest ? 'New Best!' :
      (reason === 'lives' ? 'Out of Lives!' : 'Time!');
    overlayText.textContent =
      'Score ' + state.score + ' \u00b7 best ' + state.best +
      ' \u00b7 ' + state.slices + ' slices, ' + state.stars + ' \u2605' +
      (state.drops > 0 ? ', ' + state.drops + ' dropped' : '') +
      (state.bombsHit > 0 ? ', ' + state.bombsHit + ' bomb' + (state.bombsHit > 1 ? 's' : '') : '') + '.' +
      (state.newBest ? ' Certified slicer.' :
       state.slices === 0 ? ' The fruit remains untouched.' :
       state.score >= 60 ? ' Sharp work.' : ' Keep swinging.');
    overlayButton.textContent = state.newBest ? 'Again! (new record)' : 'Slice Again';
    overlay.classList.remove('hidden');
  }

  overlayButton.addEventListener('click', function () {
    if (overlayAction === 'start' || overlayAction === 'restart') start();
    else if (overlayAction === 'resume') resumeGame();
  });

  function frame(ts) {
    if (!state.running) { draw(); return; }
    if (state.paused) {
      draw();
      requestAnimationFrame(frame);
      return;
    }
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    update(dt);
    draw();
    if (state.running) requestAnimationFrame(frame);
  }

  // boot
  reset();
  draw();

  // ---- test hook (deterministic, used by smoke-neon-slice.js) ----
  window.__neonSlice = {
    state: function () {
      return {
        running: state.running,
        paused: state.paused,
        katana: katana,
        score: state.score,
        best: state.best,
        timeLeft: state.timeLeft,
        lives: state.lives,
        combo: state.combo,
        elapsed: state.elapsed,
        slices: state.slices,
        drops: state.drops,
        bombsHit: state.bombsHit,
        stars: state.stars,
        fruits: state.fruits.map(function (f) {
          return { kind: f.kind, golden: !!f.golden, x: f.x, y: f.y, r: f.r,
                   vx: f.vx, vy: f.vy, type: f.type ? f.type.name : null };
        }),
      };
    },
    start: start,
    reset: reset,
    setTimeLeft: function (t) { state.timeLeft = t; },
    setLives: function (n) { state.lives = n; },
    setSpawnTimer: function (t) { state.spawnTimer = t; },
    setFrenzyTimer: function (t) { state.frenzyTimer = t; state.frenzy = 0; },
    freezeSpawns: function () { state.spawning = true; state.spawnTimer = 1e9; },
    spawnFruitNow: function (x, y, typeIdx, golden) {
      const type = FRUIT_TYPES[(typeIdx || 0) % FRUIT_TYPES.length];
      state.fruits.push({
        kind: 'fruit', type: type, x: x, y: y, vx: 0, vy: 0,
        r: type.r, spin: 0, rot: 0, golden: !!golden,
      });
      return state.fruits[state.fruits.length - 1];
    },
    spawnBombNow: function (x, y) {
      state.fruits.push({
        kind: 'bomb', x: x, y: y, vx: 0, vy: 0, r: 19, spin: 0, rot: 0,
      });
    },
    clearFruits: function () { state.fruits = []; },
    slice: function (x1, y1, x2, y2) { cutSegment(x1, y1, x2, y2); },
    dropAll: function () {
      // push every fruit below the floor so update() registers drops
      for (const f of state.fruits) { f.y = H + f.r + 100; f.vy = 100; }
    },
    updateOnce: function (dt) { update(dt); },
    pause: pauseGame,
    resume: resumeGame,
    togglePause: togglePause,
    katana: function () { return katana; },
    setKatana: function (on) { katana = !!on; saveKatana(katana); },
    eggSeq: function () { return eggSeq; },
    resetEggSeq: function () { eggSeq = 0; },
  };
})();