// Jelly Jump — an endless vertical bouncer for the Playground Arcade.
// Steer a jelly blob left/right, bounce up procedurally generated platforms,
// and chase the height record. Vanilla canvas, no dependencies.
(() => {
  'use strict';

  const W = 480;
  const H = 540;
  const GRAVITY = 1600;       // px/s^2
  const JUMP_V = -780;        // normal bounce velocity
  const SPRING_V = -1350;     // spring launch
  const JET_V = -950;         // jetpack climb speed
  const JET_TIME = 1.15;      // seconds of jetpack burn
  const MAX_VX = 330;
  const ACCEL = 2600;
  const CAM_LINE = 200;       // camera pushes the world down when player rises above this
  const PLAT_W = 72;
  const PLAT_H = 14;
  const PLAYER_R = 14;
  const SAVE_KEY = 'jellyJumpBest_v1';
  const STAR_KEY = 'jellyJumpStars_v1';
  const GEM_R = 9;

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
    const heightEl = document.getElementById('height-value');
    const starsEl = document.getElementById('stars-value');
    const muteBtn = document.getElementById('mute-btn');
    const muteEl = muteBtn || null;

  // ------------------------------------------------------------------ utils
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let rand = mulberry32(1);

  // ------------------------------------------------------------------ audio
  let audioCtx = null;
  let muted = false;
  try { muted = localStorage.getItem('jellyJumpMuted') === '1'; } catch { /* ignore */ }
  function beep(freq, dur, type = 'sine', gain = 0.05, slideTo = null) {
    if (muted) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch { /* audio is optional */ }
  }

  // ------------------------------------------------------------------ state
  const state = {
    phase: 'ready',        // 'ready' | 'playing' | 'over'
    overReason: null,      // 'fall'
    best: 0,
    stars: 0,              // gems banked this run (persisted on game over)
    bonus: 0,              // flat points from pickups
    scroll: 0,             // total px the world has been pushed down
    platforms: [],
    pickups: [],
    particles: [],
    player: { x: W / 2, y: 400, vx: 0, vy: 0, squash: 0 },
    jetTime: 0,
    steer: 0,              // -1 | 0 | 1 (from keys or pointer)
    time: 0,
  };

  const stars = [];
  {
    const r = mulberry32(42);
    for (let i = 0; i < 70; i++) {
      stars.push({ x: r() * W, y: r() * H, s: 0.6 + r() * 1.6, layer: r() < 0.5 ? 0.15 : 0.35 });
    }
  }

  function loadBest() {
    try { return parseInt(localStorage.getItem(SAVE_KEY) || '0', 10) || 0; } catch { return 0; }
  }

  function loadStars() {
    try { return parseInt(localStorage.getItem(STAR_KEY) || '0', 10) || 0; } catch { return 0; }
  }

  function saveStars() {
    try { localStorage.setItem(STAR_KEY, String(state.starTotal)); } catch { /* ignore */ }
  }

  function heightM() {
    return Math.floor(state.scroll / 10);
  }

  function score() {
    return heightM() * 10 + state.bonus;
  }

  // ------------------------------------------------------------- generation
  function difficulty() {
    return Math.min(1, heightM() / 400);
  }

  function spawnPlatform(x, y, type = 'normal') {
    const d = difficulty();
    if (type === 'auto') {
      const roll = rand();
      const moveP = 0.10 + 0.25 * d;
      const crumbleP = 0.06 + 0.22 * d;
      if (roll < moveP) type = 'move';
      else if (roll < moveP + crumbleP) type = 'crumble';
      else type = 'normal';
    }
    const p = {
      x, y, w: PLAT_W, h: PLAT_H, type,
      dir: rand() < 0.5 ? -1 : 1,
      speed: 60 + 90 * d + rand() * 40,
      broken: false, fallVy: 0,
    };
    state.platforms.push(p);
    // springs only on sturdy platforms
    if (type !== 'crumble' && rand() < 0.07) p.spring = true;
    // jetpack pickup floats above some platforms
    if (rand() < 0.03) {
      state.pickups.push({ x: x + p.w / 2, y: y - 34, r: 11, taken: false, kind: 'jet' });
    }
    // bonus gems hover near some platforms (collect for points + banked stars)
    if (rand() < 0.16) {
      state.pickups.push({
        x: 24 + rand() * (W - 48),
        y: y - 26 - rand() * 30,
        r: GEM_R, taken: false, kind: 'gem',
      });
    }
    return p;
  }

  function genUp() {
    let top = Infinity;
    for (const p of state.platforms) if (p.y < top) top = p.y;
    if (!isFinite(top)) top = H;
    const d = difficulty();
    while (top > -20) {
      const gap = 60 + rand() * (40 + 55 * d); // 60..100 early, up to ~155 late
      const y = top - gap;
      const x = 10 + rand() * (W - PLAT_W - 20);
      spawnPlatform(x, y, 'auto');
      top = y;
    }
  }

  // ------------------------------------------------------------------ reset
  function reset() {
    rand = mulberry32((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);
    state.phase = 'ready';
    state.overReason = null;
    state.bonus = 0;
    state.stars = 0;
    state.scroll = 0;
    state.platforms = [];
    state.pickups = [];
    state.particles = [];
    state.player = { x: W / 2, y: 400, vx: 0, vy: 0, squash: 0 };
    state.jetTime = 0;
    state.steer = 0;
    state.time = 0;
    state.paused = false;
    state.carry = null;
    state.carryT = 0;
    state.camBoost = 0;
    spawnPlatform(W / 2 - PLAT_W / 2, 470, 'normal');
    genUp();
    state.best = loadBest();
    state.starTotal = loadStars();
    updateHud();
    showOverlay('Jelly Jump',
      'Bounce as high as you can. Springs launch, jetpacks burn, crumble pads fail. Don\u2019t fall.',
      'Start bouncing');
  }

  function start() {
    reset();
    state.phase = 'playing';
    hideOverlay();
    beep(440, 0.08, 'triangle', 0.05, 660);
  }

  function pause() {
    if (state.phase !== 'playing') return;
    state.phase = 'ready';
    state.paused = true;
    showOverlay('Paused', 'Catch your breath. The tower is not going anywhere.', 'Resume');
    updateHud();
  }

  function resumeGame() {
    if (state.phase !== 'ready' || !state.paused) return;
    state.paused = false;
    state.phase = 'playing';
    hideOverlay();
    beep(440, 0.06, 'triangle', 0.04, 660);
  }

  function gameOver() {
    if (state.phase !== 'playing') return;
    state.phase = 'over';
    state.overReason = 'fall';
    state.paused = false;
    const s = score();
    const isBest = s > state.best;
    if (isBest) {
      state.best = s;
      try { localStorage.setItem(SAVE_KEY, String(s)); } catch { /* ignore */ }
    }
    state.starTotal += state.stars;
    saveStars();
    const starNote = state.stars > 0 ? ` You banked ${state.stars} gem${state.stars === 1 ? '' : 's'} (${state.starTotal} total).` : '';
    beep(320, 0.5, 'sawtooth', 0.06, 70);
    updateHud();
    showOverlay('Splat.',
      `You fell after climbing ${heightM()}m for ${s} points${isBest ? ' — new best!' : ` (best: ${state.best})`}.${starNote}`,
      'Jump again');
  }

  // ------------------------------------------------------------------ HUD
  function updateHud() {
    scoreEl.textContent = String(score());
    bestEl.textContent = String(state.best);
    heightEl.textContent = `${heightM()}m`;
    if (starsEl) starsEl.textContent = String(state.starTotal + state.stars);
    if (muteEl) muteEl.textContent = muted ? '🔇' : '🔊';
  }

  function showOverlay(title, text, button) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayButton.textContent = button;
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  // ------------------------------------------------------------------ juice
  function puff(x, y, color, n = 8, spread = 120) {
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      const sp = 30 + rand() * spread;
      state.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        life: 0.35 + rand() * 0.3,
        max: 0.65,
        color,
        s: 2 + rand() * 3,
      });
    }
  }

  // ------------------------------------------------------------------ update
  function update(dt) {
    if (state.phase !== 'playing') return;
    state.time += dt;
    const pl = state.player;

    // steering
    let steer = state.steer;
    pl.vx += steer * ACCEL * dt;
    if (steer === 0) {
      // gentle drag toward a stop
      const drag = ACCEL * 0.7 * dt;
      if (Math.abs(pl.vx) <= drag) pl.vx = 0;
      else pl.vx -= Math.sign(pl.vx) * drag;
    }
    pl.vx = Math.max(-MAX_VX, Math.min(MAX_VX, pl.vx));

    // jetpack overrides gravity
    const jetting = state.jetTime > 0;
    if (jetting) {
      state.jetTime -= dt;
      pl.vy = JET_V;
      if (rand() < 0.7) {
        state.particles.push({
          x: pl.x + (rand() - 0.5) * 8, y: pl.y + PLAYER_R,
          vx: (rand() - 0.5) * 40, vy: 120 + rand() * 80,
          life: 0.3, max: 0.3, color: rand() < 0.5 ? '#ffb84d' : '#ff6b6b', s: 3,
        });
      }
    } else {
      pl.vy += GRAVITY * dt;
    }

    const prevFoot = pl.y + PLAYER_R;
    pl.x += pl.vx * dt;
    pl.y += pl.vy * dt;

    // wall wrap
    if (pl.x < -PLAYER_R) pl.x = W + PLAYER_R;
    else if (pl.x > W + PLAYER_R) pl.x = -PLAYER_R;

    // platform collisions (only while falling and not jetting)
    const foot = pl.y + PLAYER_R;
    let landed = null;
    if (!jetting && pl.vy > 0) {
      for (const p of state.platforms) {
        if (p.broken) continue;
        if (prevFoot <= p.y + 4 && foot >= p.y &&
            pl.x + PLAYER_R * 0.7 > p.x && pl.x - PLAYER_R * 0.7 < p.x + p.w) {
          pl.y = p.y - PLAYER_R;
          landed = p;
          if (p.spring) {
            pl.vy = SPRING_V;
            state.camBoost = 90;
            beep(300, 0.22, 'square', 0.05, 900);
            puff(pl.x, p.y, '#ffd86b', 12, 160);
          } else {
            pl.vy = JUMP_V;
            beep(240 + rand() * 40, 0.07, 'triangle', 0.04);
          }
          pl.squash = 1;
          if (p.type === 'crumble') {
            p.broken = true;
            p.fallVy = 40;
            puff(p.x + p.w / 2, p.y + 6, '#d6a35c', 10, 90);
            beep(160, 0.12, 'sawtooth', 0.03, 90);
          } else {
            puff(pl.x, p.y, p.type === 'move' ? '#4de3ff' : '#7dffb2', 5, 70);
          }
          break;
        }
      }
    }
    // sticky contact: while rising off a moving pad (or just launched by a
    // spring) the jelly keeps riding it horizontally for a short window
    if (landed && (landed.type === 'move' || landed.spring)) {
      state.carry = landed;
      state.carryT = landed.spring ? 0.55 : 0.18;
    } else if (state.carryT > 0) {
      state.carryT -= dt;
      if (state.carryT <= 0) state.carry = null;
    } else {
      state.carry = null;
    }

    // pickups
    for (const pk of state.pickups) {
      if (pk.taken) continue;
      const dx = pl.x - pk.x, dy = pl.y - pk.y;
      if (dx * dx + dy * dy < (pk.r + PLAYER_R) * (pk.r + PLAYER_R)) {
        pk.taken = true;
        if (pk.kind === 'gem') {
          state.bonus += 15;
          state.stars += 1;
          beep(760 + rand() * 120, 0.12, 'triangle', 0.05, 1200);
          puff(pk.x, pk.y, '#7de3ff', 8, 100);
        } else {
          state.jetTime = JET_TIME;
          state.bonus += 25;
          beep(500, 0.3, 'sawtooth', 0.05, 1000);
          puff(pk.x, pk.y, '#ffb84d', 14, 140);
        }
      }
    }

    // camera + world scroll (spring hits get a brief extra kick for drama)
    const camPush = state.camBoost > 0 ? 1.35 : 1;
    if (state.camBoost > 0) state.camBoost -= dt;
    if (pl.y < CAM_LINE) {
      const dy = (CAM_LINE - pl.y) * camPush;
      pl.y -= dy;
      state.scroll += dy;
      for (const p of state.platforms) p.y += dy;
      for (const pk of state.pickups) pk.y += dy;
      for (const pa of state.particles) pa.y += dy;
      genUp();
    }

    // moving platforms + broken platform falls + cleanup
    const carried = state.carry; // platform the jelly is resting on, if any
    for (const p of state.platforms) {
      if (p.type === 'move' && !p.broken) {
        const dx = p.dir * p.speed * dt;
        p.x += dx;
        if (p.x < 6) { p.x = 6; p.dir = 1; }
        else if (p.x + p.w > W - 6) { p.x = W - 6 - p.w; p.dir = -1; }
        // ride moving platforms while standing on them
        if (carried && carried === p) {
          pl.x += dx;
          if (pl.x < -PLAYER_R) pl.x = W + PLAYER_R;
          else if (pl.x > W + PLAYER_R) pl.x = -PLAYER_R;
        }
      }
      if (p.broken) p.fallVy += GRAVITY * 0.6 * dt;
    }
    state.platforms = state.platforms.filter((p) => p.y < H + 60);
    state.pickups = state.pickups.filter((pk) => !pk.taken && pk.y < H + 40);

    // particles
    for (const pa of state.particles) {
      pa.life -= dt;
      pa.x += pa.vx * dt;
      pa.y += pa.vy * dt;
      pa.vy += 500 * dt;
    }
    state.particles = state.particles.filter((pa) => pa.life > 0);

    // squash decay
    pl.squash = Math.max(0, pl.squash - dt * 4);

    // death by falling
    if (pl.y - PLAYER_R > H + 24) {
      gameOver();
    }

    updateHud();
  }

  // ------------------------------------------------------------------ draw
  function draw() {
    // background
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#0a0c1a');
    grad.addColorStop(1, '#101527');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // parallax stars
    for (const st of stars) {
      const y = (st.y + state.scroll * st.layer) % H;
      ctx.globalAlpha = 0.25 + st.layer;
      ctx.fillStyle = '#9ca8d6';
      ctx.fillRect(st.x, y, st.s, st.s);
    }
    ctx.globalAlpha = 1;

    // platforms
    for (const p of state.platforms) {
      ctx.save();
      if (p.broken) {
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.sin(p.fallVy * 0.02) * 0.2);
        ctx.translate(-p.x, -p.y);
        ctx.globalAlpha = 0.7;
      }
      ctx.fillStyle = p.type === 'move' ? '#2bb8d8' : p.type === 'crumble' ? '#a97b45' : '#3ecf7f';
      roundRect(p.x, p.y, p.w, p.h, 7);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      roundRect(p.x + 3, p.y + 2, p.w - 6, 4, 2);
      ctx.fill();
      if (p.type === 'crumble') {
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(p.x + p.w * 0.3, p.y + 2);
        ctx.lineTo(p.x + p.w * 0.42, p.y + p.h - 2);
        ctx.moveTo(p.x + p.w * 0.68, p.y + 2);
        ctx.lineTo(p.x + p.w * 0.6, p.y + p.h - 2);
        ctx.stroke();
      }
      if (p.spring) {
        const sx = p.x + p.w / 2;
        ctx.strokeStyle = '#ffd86b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let i = 0; i <= 4; i++) {
          const yy = p.y - 2 - i * 3;
          const xx = sx + (i % 2 === 0 ? -5 : 5);
          if (i === 0) ctx.moveTo(sx, p.y - 2);
          else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
        ctx.fillStyle = '#ffd86b';
        roundRect(sx - 8, p.y - 18, 16, 4, 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // pickups (jetpacks + gems)
    for (const pk of state.pickups) {
      const bob = Math.sin(state.time * 4 + pk.x) * 3;
      ctx.save();
      ctx.translate(pk.x, pk.y + bob);
      if (pk.kind === 'gem') {
        ctx.rotate(state.time * 2);
        ctx.fillStyle = '#7de3ff';
        ctx.beginPath();
        ctx.moveTo(0, -pk.r);
        ctx.lineTo(pk.r * 0.8, 0);
        ctx.lineTo(0, pk.r);
        ctx.lineTo(-pk.r * 0.8, 0);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.beginPath();
        ctx.moveTo(0, -pk.r * 0.55);
        ctx.lineTo(pk.r * 0.3, 0);
        ctx.lineTo(0, pk.r * 0.25);
        ctx.lineTo(-pk.r * 0.3, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = '#ffb84d';
        roundRect(-6, -10, 12, 20, 5);
        ctx.fill();
        ctx.fillStyle = '#4de3ff';
        roundRect(-4, -7, 8, 6, 2);
        ctx.fill();
        ctx.fillStyle = '#ff6b6b';
        ctx.beginPath();
        ctx.moveTo(-4, 10);
        ctx.lineTo(0, 16 + Math.sin(state.time * 20) * 3);
        ctx.lineTo(4, 10);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // particles
    for (const pa of state.particles) {
      ctx.globalAlpha = Math.max(0, pa.life / pa.max);
      ctx.fillStyle = pa.color;
      ctx.fillRect(pa.x - pa.s / 2, pa.y - pa.s / 2, pa.s, pa.s);
    }
    ctx.globalAlpha = 1;

    // player jelly blob
    const pl = state.player;
    const sq = pl.squash;
    const sx = 1 + sq * 0.35;
    const sy = 1 - sq * 0.3;
    ctx.save();
    ctx.translate(pl.x, pl.y);
    ctx.scale(sx, sy);
    const bodyGrad = ctx.createRadialGradient(-4, -6, 2, 0, 0, PLAYER_R + 4);
    bodyGrad.addColorStop(0, '#c8ffe2');
    bodyGrad.addColorStop(1, '#3ecf7f');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, PLAYER_R, 0, Math.PI * 2);
    ctx.fill();
    // eyes
    ctx.fillStyle = '#0b0d18';
    const lookX = Math.max(-3, Math.min(3, pl.vx * 0.01));
    ctx.beginPath();
    ctx.arc(-5 + lookX, -3, 2.4, 0, Math.PI * 2);
    ctx.arc(5 + lookX, -3, 2.4, 0, Math.PI * 2);
    ctx.fill();
    // mouth
    ctx.strokeStyle = '#0b0d18';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(lookX, 3, 4, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.restore();

    // jetpack flame under player while boosting
    if (state.jetTime > 0) {
      ctx.fillStyle = '#ffb84d';
      ctx.beginPath();
      ctx.moveTo(pl.x - 6, pl.y + PLAYER_R);
      ctx.lineTo(pl.x, pl.y + PLAYER_R + 12 + Math.random() * 8);
      ctx.lineTo(pl.x + 6, pl.y + PLAYER_R);
      ctx.closePath();
      ctx.fill();
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ------------------------------------------------------------------ loop
  let last = 0;
  function frame(ts) {
    if (!last) last = ts;
    const dt = Math.min(0.033, (ts - last) / 1000);
    last = ts;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ input
  const keys = { left: false, right: false };
  let pointerX = null;

  function applySteer() {
    let s = 0;
    if (keys.left) s -= 1;
    if (keys.right) s += 1;
    if (s === 0 && pointerX !== null && state.phase === 'playing') {
      const dx = pointerX - state.player.x;
      if (Math.abs(dx) > 10) s = Math.sign(dx);
    }
    state.steer = s;
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { keys.left = true; e.preventDefault(); }
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { keys.right = true; e.preventDefault(); }
    if ((e.key === ' ' || e.key === 'Enter') && state.phase !== 'playing') {
      overlayButton.click();
      e.preventDefault();
    }
    applySteer();
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
    applySteer();
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    pointerX = (e.clientX - rect.left) * (W / rect.width);
    applySteer();
  });

  canvas.addEventListener('pointerleave', () => { pointerX = null; applySteer(); });

  overlayButton.addEventListener('click', () => {
    if (state.paused) resumeGame();
    else start();
  });

  const pauseBtn = document.getElementById('pause-btn');
  if (pauseBtn) pauseBtn.addEventListener('click', () => {
    if (state.phase === 'playing') pause();
  });

  if (muteBtn) muteBtn.addEventListener('click', () => {
    muted = !muted;
    try { localStorage.setItem('jellyJumpMuted', muted ? '1' : '0'); } catch { /* ignore */ }
    updateHud();
    if (!muted) beep(660, 0.08, 'triangle', 0.04);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'p' || e.key === 'P') {
      if (state.phase === 'playing') pause();
      e.preventDefault();
    }
    if (e.key === 'm' || e.key === 'M') {
      muted = !muted;
      try { localStorage.setItem('jellyJumpMuted', muted ? '1' : '0'); } catch { /* ignore */ }
      updateHud();
    }
  });

  // ------------------------------------------------------------------ boot
  reset();
  draw();
  requestAnimationFrame(frame);

  // ------------------------------------------------------------------ test hook
  window.__jellyJump = {
    state,
    SAVE_KEY,
    start,
    reset,
    stepOnce: (dt) => update(dt),
    setSteer: (n) => { state.steer = n; },
    setPlayer: (x, y, vx, vy) => {
      state.player.x = x; state.player.y = y;
      state.player.vx = vx; state.player.vy = vy;
    },
    addPlatform: (x, y, type = 'normal') => spawnPlatform(x, y, type),
    clearPlatforms: () => { state.platforms = []; },
    addPickup: (x, y, kind = 'jet') => {
      state.pickups.push({ x, y, r: kind === 'gem' ? GEM_R : 11, taken: false, kind });
    },
    pause,
    resumeGame,
    STAR_KEY,
    heightM,
    score,
    loadBest,
    setScroll: (px) => { state.scroll = px; },
    playerXY: () => ({ x: state.player.x, y: state.player.y }),
  };
})();