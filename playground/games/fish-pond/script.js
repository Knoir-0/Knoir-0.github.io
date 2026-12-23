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

  // ---------- full view ----------
  const arcadeEl = document.querySelector('.arcade');
  const fsBtn = document.getElementById('fs-btn');

  function syncFsBtn() {
    const on = !!document.fullscreenElement || document.body.classList.contains('fs');
    fsBtn.textContent = on ? '\u2716' : '\u26F6';
  }

  function exitFullView() {
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    document.body.classList.remove('fs');
    syncFsBtn();
  }

  function enterFullView() {
    if (arcadeEl.requestFullscreen) {
      arcadeEl.requestFullscreen().then(syncFsBtn).catch(() => {
        document.body.classList.add('fs');
        syncFsBtn();
      });
    } else {
      document.body.classList.add('fs');
      syncFsBtn();
    }
  }

  fsBtn.addEventListener('click', () => {
    if (document.fullscreenElement || document.body.classList.contains('fs')) exitFullView();
    else enterFullView();
  });
  document.addEventListener('fullscreenchange', syncFsBtn);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('fs')) exitFullView();
  });
  syncFsBtn();

  const HIGH_SCORE_KEY = 'fish-pond-high-score';
  const ROUND_SECONDS = 45;
  const COMBO_WINDOW = 2.5;      // seconds between catches to keep the combo
  const MAX_COMBO = 8;
  const WAVE_SPEED = 420;        // px/s shockwave expansion
  const WAVE_MAX = 52;           // ring radius when it fades out
  const HIT_R = 18;              // catch radius: fish/toad center must be within this of the tap
  const TOAD_TIME_PENALTY = 3;   // seconds lost for splashing a toad
  const BUBBLE_TIME_BONUS = 5;   // seconds gained for popping a bonus bubble
  const BUBBLE_R = 11;           // bubble radius (tap/catch distance uses this)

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
    bubbles: [],       // bonus time bubbles {x,y,r,vy,drift,phase,popped}
    waves: [],         // {x,y,r,caught:Set}
    droplets: [],      // splash particles {x,y,vx,vy,life,color}
    ripples: [],       // ambient lily ripples {x,y,r,max,life}
    floats: [],        // rising score popups {x,y,text,color,life}
    shark: null,       // easter egg: {x,y,vx,size,wiggle,wakeTimer} or null
    tapCount: 0,       // rapid-tap counter for the shark secret
    lastTap: -9,
    fishTimer: 0,
    toadTimer: 4,
    bubbleTimer: 2,
    rippleTimer: 0,
    shake: 0,
    time: 0,           // total elapsed (drives ambient animation)
    // ambient decor (built at boot so it never shifts between frames)
    decor: null,       // {kelp:[], pads:[], pads2:[], motes:[]}
  };

  function buildDecor() {
    const kelp = [];
    for (let i = 0; i < 6; i++) {
      kelp.push({
        x: 18 + i * 88 + Math.random() * 24,
        h: 55 + Math.random() * 70,
        phase: Math.random() * Math.PI * 2,
        speed: 0.5 + Math.random() * 0.5,
        w: 3.5 + Math.random() * 2.5,
      });
    }
    const pads = [];
    for (let i = 0; i < 5; i++) {
      pads.push({
        x: 40 + Math.random() * (W - 80),
        y: 30 + Math.random() * 70,
        r: 13 + Math.random() * 10,
        a: Math.random() * Math.PI * 2,
        drift: 0.6 + Math.random() * 0.8,
      });
    }
    const pads2 = [];
    for (let i = 0; i < 3; i++) {
      pads2.push({
        x: 60 + Math.random() * (W - 120),
        y: H - 55 + Math.random() * 30,
        r: 9 + Math.random() * 8,
        a: Math.random() * Math.PI * 2,
      });
    }
    const motes = [];
    for (let i = 0; i < 16; i++) {
      motes.push({
        x: Math.random() * W,
        y: 30 + Math.random() * (H - 60),
        r: 0.7 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2,
        speed: 0.4 + Math.random() * 0.7,
      });
    }
    return { kelp, pads, pads2, motes };
  }

  state.decor = buildDecor();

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

  // ---------- easter egg: SHARK MODE (type S-H-A-R-K) ----------
  // A big shark cruises across the pond, scattering nearby fish. Purely
  // cosmetic: no score/time effect.
  const SHARK_WORD = 'SHARK';
  let sharkSeq = 0;

  function spawnShark() {
    const fromLeft = Math.random() < 0.5;
    state.shark = {
      x: fromLeft ? -70 : W + 70,
      y: 110 + Math.random() * (H - 190),
      vx: (fromLeft ? 1 : -1) * 85,
      size: 34,
      wiggle: Math.random() * Math.PI * 2,
      wakeTimer: 0,
    };
    state.shake = Math.min(state.shake + 4, 8);
    floatText(W / 2, 60, '\u{1F988} SHARK!', '#9fd8ff');
  }

  function handleSharkLetter(code) {
    if (code.length !== 1 || !/^[A-Z]$/.test(code)) return;
    if (code === SHARK_WORD[sharkSeq]) {
      sharkSeq += 1;
      if (sharkSeq === SHARK_WORD.length) {
        sharkSeq = 0;
        if (!state.shark) spawnShark();
      }
    } else {
      sharkSeq = code === SHARK_WORD[0] ? 1 : 0;
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.key && e.key.length === 1 && /[a-zA-Z]/.test(e.key)) handleSharkLetter(e.key.toUpperCase());
  });

  function drawShark(s) {
    const dir = s.vx >= 0 ? 1 : -1;
    const sc = 1 + Math.sin(state.time * 2 + s.wiggle) * 0.03;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.scale(dir * sc, sc);
    // soft shadow on the pond floor
    ctx.save();
    ctx.translate(0, 16);
    ctx.fillStyle = 'rgba(3, 10, 20, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0, 0, s.size * 1.1, s.size * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // body
    const bg = ctx.createLinearGradient(0, -s.size * 0.5, 0, s.size * 0.5);
    bg.addColorStop(0, '#6b7d8f');
    bg.addColorStop(1, '#39434e');
    ctx.fillStyle = bg;
    ctx.shadowColor = '#9fd8ff';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.ellipse(0, 0, s.size, s.size * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    // dorsal fin
    ctx.beginPath();
    ctx.moveTo(-s.size * 0.15, -s.size * 0.3);
    ctx.lineTo(s.size * 0.05, -s.size * 0.75);
    ctx.lineTo(s.size * 0.25, -s.size * 0.28);
    ctx.closePath();
    ctx.fill();
    // pectoral fin
    ctx.beginPath();
    ctx.moveTo(s.size * 0.15, s.size * 0.15);
    ctx.lineTo(-s.size * 0.05, s.size * 0.55);
    ctx.lineTo(s.size * 0.35, s.size * 0.25);
    ctx.closePath();
    ctx.fill();
    // tail (wiggles)
    const tw = Math.sin(s.wiggle) * s.size * 0.12;
    ctx.beginPath();
    ctx.moveTo(-s.size * 0.85, 0);
    ctx.lineTo(-s.size * 1.35, -s.size * 0.55 + tw);
    ctx.lineTo(-s.size * 1.1, tw * 0.4);
    ctx.lineTo(-s.size * 1.3, s.size * 0.4 + tw);
    ctx.closePath();
    ctx.fill();
    // belly highlight
    ctx.fillStyle = 'rgba(232, 247, 255, 0.22)';
    ctx.beginPath();
    ctx.ellipse(s.size * 0.1, s.size * 0.14, s.size * 0.6, s.size * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    // gill slits
    ctx.strokeStyle = 'rgba(11, 14, 26, 0.5)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(s.size * (0.42 - i * 0.1), -s.size * 0.12);
      ctx.lineTo(s.size * (0.38 - i * 0.1), s.size * 0.1);
      ctx.stroke();
    }
    // eye
    ctx.fillStyle = '#0b0e1a';
    ctx.beginPath();
    ctx.arc(s.size * 0.68, -s.size * 0.1, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function tap(x, y) {
    if (!state.running) return;
    state.waves.push({ x, y, r: 6, caught: [] });
    // a direct tap on a bubble pops it immediately
    for (const b of state.bubbles) {
      if (!b.popped && Math.hypot(b.x - x, b.y - y) <= b.r + 6) popBubble(b);
    }
    // secret: 7 quick taps within 1.5s summons a shark cruise
    if (state.time - state.lastTap < 1.5) state.tapCount += 1;
    else state.tapCount = 1;
    state.lastTap = state.time;
    if (state.tapCount >= 7) {
      state.tapCount = 0;
      spawnShark();
    }
  }

  function spawnBubble() {
    state.bubbles.push({
      x: 30 + Math.random() * (W - 60),
      y: H + BUBBLE_R + 6,
      r: BUBBLE_R * (0.8 + Math.random() * 0.5),
      vy: 26 + Math.random() * 18,
      drift: (Math.random() - 0.5) * 26,
      phase: Math.random() * Math.PI * 2,
      popped: false,
    });
  }

  function popBubble(b) {
    if (b.popped) return;
    b.popped = true;
    state.timeLeft = Math.min(state.timeLeft + BUBBLE_TIME_BONUS, 60);
    burst(b.x, b.y, '#9fd8ff', 8);
    floatText(b.x, b.y - b.r - 8, '+' + BUBBLE_TIME_BONUS + 's', '#9fd8ff');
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
    // bonus bubbles rise from the pond floor (only while playing)
    state.bubbleTimer -= dt;
    if (state.running && state.bubbleTimer <= 0 && state.bubbles.length < 3) {
      spawnBubble();
      state.bubbleTimer = 4 + Math.random() * 3;
    }
    for (const b of state.bubbles) {
      b.phase += dt * 2.2;
      b.y -= b.vy * dt;
      b.x += Math.sin(b.phase) * b.drift * dt;
    }
    state.bubbles = state.bubbles.filter(b => !b.popped && b.y > 16 + b.r);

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

    // shockwaves: a wave catches an entity when its center is within HIT_R
    // of the tap point (the expanding ring is just the visual for the splash)
    for (const wv of state.waves) {
      wv.r += WAVE_SPEED * dt;
      for (const f of state.fish) {
        if (!state.running) break; // a toad splash can end the game mid-wave
        if (f.caught || wv.caught.includes(f)) continue;
        const d = Math.hypot(f.x - wv.x, f.y - wv.y);
        // caught list already guarantees one catch per entity per wave,
        // so any uncaught fish within HIT_R is a genuine hit
        if (d <= HIT_R) {
          wv.caught.push(f);
          catchFish(f);
        }
      }
      for (const t of state.toads) {
        if (!state.running) break; // a toad splash can end the game mid-wave
        if (t.caught || wv.caught.includes(t)) continue;
        const d = Math.hypot(t.x - wv.x, t.y - wv.y);
        if (d <= HIT_R) {
          wv.caught.push(t);
          splashToad(t);
        }
      }
      // shockwaves also pop bonus bubbles (generous radius: HIT_R + bubble r)
      for (const b of state.bubbles) {
        if (!state.running) break; // game may have ended inside this wave
        if (b.popped || wv.caught.includes(b)) continue;
        if (Math.hypot(b.x - wv.x, b.y - wv.y) <= HIT_R + b.r) {
          wv.caught.push(b);
          popBubble(b);
        }
      }
    }
    state.fish = state.fish.filter(f => !f.caught);
    state.toads = state.toads.filter(t => !t.caught);
    state.waves = state.waves.filter(wv => wv.r < WAVE_MAX);

    // shark cruise (easter egg) — drifts across, wakes bubbles, scatters fish
    const sh = state.shark;
    if (sh) {
      sh.x += sh.vx * dt;
      sh.wiggle += dt * 4;
      sh.wakeTimer -= dt;
      if (sh.wakeTimer <= 0) {
        state.droplets.push({
          x: sh.x - Math.sign(sh.vx) * sh.size,
          y: sh.y + (Math.random() - 0.5) * 12,
          vx: -sh.vx * 0.15 + (Math.random() - 0.5) * 20,
          vy: -15 - Math.random() * 25,
          life: 0.5 + Math.random() * 0.3,
          color: 'rgba(159, 216, 255, 0.7)',
        });
        sh.wakeTimer = 0.07;
      }
      for (const f of state.fish) {
        const dx = f.x - sh.x, dy = f.y - sh.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.001 && d < 95) {
          f.vx += (dx / d) * 160 * dt;
          f.vy += (dy / d) * 160 * dt;
          const sp = Math.hypot(f.vx, f.vy);
          if (sp > 95) { f.vx *= 95 / sp; f.vy *= 95 / sp; }
        }
      }
      if (sh.x < -95 || sh.x > W + 95) state.shark = null;
    }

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
    grad.addColorStop(0, '#143a4f');
    grad.addColorStop(0.55, '#0e2b3d');
    grad.addColorStop(1, '#081420');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // sunbeams filtering down through the water
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const bx = 90 + i * 150 + Math.sin(state.time * 0.12 + i * 1.9) * 34;
      const sway = Math.sin(state.time * 0.22 + i) * 20;
      const a = 0.05 + 0.025 * (0.5 + 0.5 * Math.sin(state.time * 0.5 + i * 2.1));
      ctx.fillStyle = `rgba(150, 220, 255, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(bx, -10);
      ctx.lineTo(bx + 64, -10);
      ctx.lineTo(bx + 130 + sway, H + 10);
      ctx.lineTo(bx + 34 + sway, H + 10);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // swaying kelp along the pond floor
    ctx.save();
    ctx.lineCap = 'round';
    for (const k of state.decor.kelp) {
      const sway = Math.sin(state.time * k.speed + k.phase) * 9;
      ctx.strokeStyle = 'rgba(46, 125, 90, 0.42)';
      ctx.lineWidth = k.w;
      ctx.beginPath();
      ctx.moveTo(k.x, H + 4);
      ctx.quadraticCurveTo(k.x + sway * 0.4, H - k.h * 0.55, k.x + sway, H - k.h);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(102, 187, 106, 0.22)';
      ctx.lineWidth = k.w * 0.45;
      ctx.beginPath();
      ctx.moveTo(k.x, H + 4);
      ctx.quadraticCurveTo(k.x + sway * 0.4, H - k.h * 0.55, k.x + sway, H - k.h);
      ctx.stroke();
    }
    ctx.restore();

    // deeper water shadow along the bottom
    const sg = ctx.createLinearGradient(0, H - 46, 0, H);
    sg.addColorStop(0, 'rgba(3, 10, 20, 0)');
    sg.addColorStop(1, 'rgba(3, 10, 20, 0.35)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, H - 46, W, 46);

    // drifting lily pads (large + small), seen from above
    for (const p of state.decor.pads) drawPad(p.x + Math.sin(state.time * 0.18 + p.a) * 4, p.y, p.r, 0.75);
    for (const p of state.decor.pads2) drawPad(p.x + Math.sin(state.time * 0.14 + p.a + 2) * 3, p.y, p.r, 0.5);

    // shimmering light caustics
    ctx.save();
    ctx.strokeStyle = 'rgba(150, 225, 255, 0.07)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) {
      const y0 = 40 + i * 80 + Math.sin(state.time * 0.4 + i) * 8;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 16) {
        const y = y0 + Math.sin(x * 0.03 + state.time * 1.1 + i * 1.7) * 5;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // ambient ripples
    for (const r of state.ripples) {
      ctx.strokeStyle = `rgba(125, 210, 255, ${0.25 * r.life})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawPad(x, y, r, alpha) {
    ctx.save();
    ctx.translate(x, y);
    // pad disc with a notch wedge facing outward
    const pg = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.15, 0, 0, r);
    pg.addColorStop(0, `rgba(102, 187, 106, ${alpha})`);
    pg.addColorStop(1, `rgba(46, 125, 90, ${alpha * 0.75})`);
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0.5, Math.PI * 2 - 0.5);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();
    // rim light
    ctx.strokeStyle = `rgba(165, 214, 167, ${alpha * 0.5})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1, r - 1), 0.6, Math.PI * 2 - 0.6);
    ctx.stroke();
    ctx.restore();
  }

  function drawFish(f) {
    // depth: fish nearer the bottom render slightly larger
    const sc = 0.82 + ((f.y - 30) / (H - 60)) * 0.36;
    // soft shadow on the pond floor
    ctx.save();
    ctx.translate(f.x, f.y + 9 * sc);
    ctx.scale(sc, sc);
    ctx.fillStyle = 'rgba(3, 10, 20, 0.30)';
    ctx.beginPath();
    ctx.ellipse(0, 0, f.size * 0.7, f.size * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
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
    ctx.scale(dir * sc, sc);
    // pulsing golden aura
    if (f.gold) {
      const pulse = 0.5 + 0.5 * Math.sin(state.time * 6 + f.x * 0.1);
      ctx.fillStyle = `rgba(255, 214, 64, ${(0.10 + 0.12 * pulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, f.size * 1.5, f.size * 0.85, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // body with a soft top highlight tinted by the fish color
    const bg = ctx.createLinearGradient(0, -f.size * 0.6, 0, f.size * 0.6);
    bg.addColorStop(0, '#e8f7ff');
    bg.addColorStop(0.4, f.color);
    bg.addColorStop(1, f.color);
    ctx.fillStyle = bg;
    ctx.shadowColor = f.color;
    ctx.shadowBlur = f.gold ? 16 : 8;
    // body
    ctx.beginPath();
    ctx.ellipse(0, 0, f.size, f.size * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    // dorsal ridge highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.beginPath();
    ctx.ellipse(-f.size * 0.1, -f.size * 0.2, f.size * 0.45, f.size * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    // tail
    ctx.fillStyle = f.color;
    const tw = Math.sin(f.wiggle) * 3;
    ctx.beginPath();
    ctx.moveTo(-f.size * 0.8, 0);
    ctx.lineTo(-f.size * 1.5, -f.size * 0.5 + tw);
    ctx.lineTo(-f.size * 1.5, f.size * 0.5 + tw);
    ctx.closePath();
    ctx.fill();
    // eye
    ctx.fillStyle = '#0b0e1a';
    ctx.beginPath();
    ctx.arc(f.size * 0.45, -f.size * 0.12, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (f.gold) {
      ctx.fillStyle = 'rgba(255, 216, 107, 0.9)';
      ctx.font = 'bold 9px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('\u2605', f.x, f.y - f.size * sc - 6);
      ctx.textAlign = 'start';
    }
  }

  function spawnShark() {
    if (state.shark) return;
    const fromLeft = Math.random() < 0.5;
    state.shark = {
      x: fromLeft ? -80 : W + 80,
      y: 90 + Math.random() * (H - 180),
      vx: (fromLeft ? 1 : -1) * (55 + Math.random() * 20),
      size: 42,
      wiggle: 0,
      wakeTimer: 0,
    };
    state.ripples.push({ x: state.shark.x < 0 ? 8 : W - 8, y: state.shark.y, r: 2, max: 40, life: 1 });
    floatText(W / 2, 70, '🦈?!', '#9fd8ff');
  }

  function drawShark(sh) {
    const dir = sh.vx >= 0 ? 1 : -1;
    ctx.save();
    ctx.translate(sh.x, sh.y);
    // shadow on the pond floor
    ctx.fillStyle = 'rgba(3, 10, 20, 0.30)';
    ctx.beginPath();
    ctx.ellipse(0, 14, sh.size * 0.9, sh.size * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.scale(dir, 1);
    const s = sh.size;
    // body
    const bg = ctx.createLinearGradient(0, -s * 0.5, 0, s * 0.4);
    bg.addColorStop(0, '#5b7d99');
    bg.addColorStop(1, '#37536b');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.ellipse(0, 0, s, s * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    // belly
    ctx.fillStyle = 'rgba(220, 235, 245, 0.55)';
    ctx.beginPath();
    ctx.ellipse(s * 0.08, s * 0.12, s * 0.7, s * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    // dorsal fin
    ctx.fillStyle = '#48688a';
    ctx.beginPath();
    ctx.moveTo(-s * 0.15, -s * 0.28);
    ctx.quadraticCurveTo(0, -s * 0.75, s * 0.22, -s * 0.3);
    ctx.closePath();
    ctx.fill();
    // pectoral fin
    ctx.beginPath();
    ctx.moveTo(s * 0.15, s * 0.1);
    ctx.lineTo(-s * 0.05, s * 0.45);
    ctx.lineTo(s * 0.32, s * 0.22);
    ctx.closePath();
    ctx.fill();
    // tail (wiggles)
    const tw = Math.sin(sh.wiggle) * s * 0.14;
    ctx.beginPath();
    ctx.moveTo(-s * 0.85, 0);
    ctx.lineTo(-s * 1.35, -s * 0.5 + tw);
    ctx.lineTo(-s * 1.1, tw * 0.5);
    ctx.lineTo(-s * 1.3, s * 0.35 + tw);
    ctx.closePath();
    ctx.fill();
    // eye + gill slit
    ctx.fillStyle = '#0b0e1a';
    ctx.beginPath();
    ctx.arc(s * 0.62, -s * 0.08, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(11, 14, 26, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(s * 0.42, -s * 0.12);
    ctx.quadraticCurveTo(s * 0.38, 0, s * 0.42, s * 0.1);
    ctx.stroke();
    ctx.restore();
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
    // spots
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(27, 94, 32, 0.55)';
    for (const [sx, sy] of [[-t.size * 0.35, t.size * 0.1], [t.size * 0.3, t.size * 0.2], [0, -t.size * 0.25], [t.size * 0.55, -t.size * 0.05]]) {
      ctx.beginPath();
      ctx.arc(sx, sy, t.size * 0.13, 0, Math.PI * 2);
      ctx.fill();
    }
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

  function drawBubble(b) {
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.strokeStyle = 'rgba(159, 216, 255, 0.85)';
    ctx.fillStyle = 'rgba(159, 216, 255, 0.16)';
    ctx.shadowColor = '#9fd8ff';
    ctx.shadowBlur = 12;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, b.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // highlight glint
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.beginPath();
    ctx.arc(-b.r * 0.35, -b.r * 0.35, b.r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawWaves() {
    for (const wv of state.waves) {
      const alpha = Math.max(0, 1 - wv.r / WAVE_MAX);
      // soft outer glow ring
      ctx.strokeStyle = `rgba(125, 234, 255, ${0.18 * alpha})`;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, Math.max(3, wv.r), 0, Math.PI * 2);
      ctx.stroke();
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
    for (const b of state.bubbles) drawBubble(b);
    for (const f of state.fish) drawFish(f);
    if (state.shark) drawShark(state.shark);
    drawWaves();
    drawDroplets();
    // drifting light motes
    ctx.save();
    for (const m of state.decor.motes) {
      const a = 0.05 + 0.09 * (0.5 + 0.5 * Math.sin(state.time * m.speed + m.phase));
      ctx.fillStyle = `rgba(190, 235, 255, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x + Math.sin(state.time * 0.3 + m.phase) * 6, m.y + Math.cos(state.time * 0.22 + m.phase) * 4, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // vignette to focus the eye on the middle of the pond
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(4, 8, 18, 0)');
    vg.addColorStop(1, 'rgba(4, 8, 18, 0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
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
    state.bubbles = [];
    state.waves = [];
    state.droplets = [];
    state.fishTimer = 0;
    state.toadTimer = 4;
    state.bubbleTimer = 2;
    state.shake = 0;
    state.shark = null;
    state.tapCount = 0;
    state.lastTap = -9;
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
    spawnBubble,
    summonShark: spawnShark,
    popBubble,
    step: (dt) => update(dt),
    setTimeLeft: (v) => { state.timeLeft = v; },
    setScore: (v) => { state.score = v; },
    setBest: (v) => { state.best = v; },
    setTime: (v) => { state.timeLeft = v; },
    setCombo: (v) => { state.combo = v; state.comboTimer = v > 0 ? COMBO_WINDOW : 0; },
    getOverlay: () => ({ title: overlayTitle.textContent, text: overlayText.textContent, hidden: overlay.classList.contains('hidden') }),
    storedHighScore: () => { try { return parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0; } catch { return -1; } },
    clearStorage: () => { try { localStorage.removeItem(HIGH_SCORE_KEY); } catch {} },
  };
})();