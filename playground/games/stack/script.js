/* ==========================================================================
   Neon Stack — script.js
   Drop sliding blocks to grow a tower. Perfect drops restore width;
   overhangs get sliced off and fall into the void.
   IIFE, no dependencies. Best score in localStorage.
   ========================================================================== */
(() => {
  'use strict';

  // ----- Constants -------------------------------------------------------
  const W = 420;            // logical canvas width
  const H = 560;            // logical canvas height
  const BLOCK_H = 34;       // block height
  const BASE_W = 170;       // starting block width
  const MAX_W = 210;        // width cap for perfect-drop recovery
  const PERFECT_EPS = 5;    // center-alignment tolerance (px)
  const RECOVER = 7;        // width restored on a perfect drop
  const GROUND_PAD = 26;    // px from canvas bottom to base block bottom
  const SAVE_KEY = 'stackBest_v1';
  const GRAVITY = 1600;     // debris gravity (px/s^2)
  const VISIBLE_ROWS = 6;   // rows kept above the camera floor

  // ----- DOM -------------------------------------------------------------
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const heightEl = document.getElementById('height');
  const comboEl = document.getElementById('combo');
  const bestEl = document.getElementById('best');
  const hintEl = document.getElementById('hint');
  const overlayEl = document.getElementById('overlay');
  const overlayTextEl = document.getElementById('overlay-text');
  const overlayBestEl = document.getElementById('overlay-best');
  const playAgainBtn = document.getElementById('play-again');
  const overlayTitleEl = document.getElementById('overlay-title');

  // Handle high-DPI displays.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // ----- State -----------------------------------------------------------
  let phase = 'ready';        // ready | playing | over
  let blocks = [];            // { x, w, hue } bottom-to-top
  let current = null;         // { x, w, dir, speed }
  let debris = [];            // falling slices { x, y, w, h, vx, vy, rot, vr, hue }
  let floats = [];            // floating texts { x, y, text, life, hue }
  let cam = 0;                // camera offset (smoothed)
  let combo = 0;
  let best = loadBest();
  let runStartBest = best;    // best at the start of this run (ST1 regression fix)
  let lastTime = 0;
  let overTimer = null;
  let paused = false;       // FR7: pause flag (game keeps running, updates frozen)

  // Easter egg: type G-O-L-D mid-game for golden hour. ✨
  const GOLD_WORD = 'GOLD';
  let goldSeq = 0;
  let goldUntil = 0;

  function goldActive() {
    return Date.now() < goldUntil;
  }

  // Shimmering gold hue for the golden-hour easter egg.
  function goldHue() {
    return 46 + Math.sin(Date.now() / 180) * 8;
  }

  function handleGoldLetter(e) {
    if (!/^Key[A-Z]$/.test(e.code)) return;
    const letter = e.code.slice(3);
    if (GOLD_WORD[goldSeq] === letter) {
      goldSeq += 1;
      if (goldSeq === GOLD_WORD.length) {
        goldSeq = 0;
        if (phase === 'playing' && !goldActive()) {
          goldUntil = Date.now() + 6000;
          floats.push({ x: W / 2, y: H / 2, text: '✨ GOLDEN HOUR ✨', life: 1.6, hue: 48 });
        }
      }
    } else {
      // Wrong letter: restart, letting this letter seed a fresh sequence.
      goldSeq = letter === GOLD_WORD[0] ? 1 : 0;
    }
  }

  function loadBest() {
    try {
      const v = parseInt(localStorage.getItem(SAVE_KEY), 10);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch {
      return 0;
    }
  }

  function saveBest(v) {
    try { localStorage.setItem(SAVE_KEY, String(v)); } catch { /* ignore */ }
  }

  function height() {
    return Math.max(0, blocks.length - 1);
  }

  function speedFor(rows) {
    return Math.min(420, 150 + rows * 7);
  }

  // ----- Setup -----------------------------------------------------------
  function reset() {
    blocks = [{ x: (W - BASE_W) / 2, w: BASE_W, hue: 205 }];
    current = null;
    debris = [];
    floats = [];
    cam = 0;
    combo = 0;
    paused = false;
    overlayTitleEl.textContent = 'Tower Toppled';
    playAgainBtn.textContent = 'Play Again';
    goldSeq = 0;
    goldUntil = 0;
    phase = 'ready';
    runStartBest = best;
    if (overTimer) { clearTimeout(overTimer); overTimer = null; }
    overlayEl.classList.add('hidden');
    hintEl.classList.remove('hidden');
    syncHud();
    spawn();
  }

  function spawn() {
    const w = blocks[blocks.length - 1].w;
    const fromLeft = blocks.length % 2 === 1;
    current = {
      x: fromLeft ? 0 : W - w,
      w,
      dir: fromLeft ? 1 : -1,
      speed: speedFor(height()),
    };
  }

  // ----- HUD -------------------------------------------------------------
  function syncHud() {
    heightEl.textContent = String(height());
    comboEl.textContent = combo >= 2 ? `×${combo}` : '—';
    bestEl.textContent = best > 0 ? String(best) : '—';
  }

  // ----- Core mechanic ----------------------------------------------------
  function drop() {
    if (phase === 'over') return;
    if (paused) return; // FR7: no drops while paused.
    if (phase === 'ready') {
      phase = 'playing';
      hintEl.classList.add('hidden');
    }
    if (!current) return;

    const below = blocks[blocks.length - 1];
    const cCenter = current.x + current.w / 2;
    const bCenter = below.x + below.w / 2;
    const diff = cCenter - bCenter;
    const row = blocks.length;
    const hue = (195 + row * 9) % 360;

    if (Math.abs(diff) <= PERFECT_EPS) {
      // Perfect: snap flush, regain a sliver of width, build combo.
      combo += 1;
      const newW = Math.min(MAX_W, below.w + RECOVER);
      const newX = bCenter - newW / 2;
      blocks.push({ x: newX, w: newW, hue });
      floats.push({
        x: cCenter,
        y: rowTopScreen(row) - 12,
        text: combo >= 2 ? `PERFECT ×${combo}` : 'PERFECT',
        life: 1,
        hue: 50,
      });
    } else {
      // Imperfect: keep only the overlap, slice the overhang off.
      combo = 0;
      const left = Math.max(current.x, below.x);
      const right = Math.min(current.x + current.w, below.x + below.w);
      const overlap = right - left;
      if (overlap <= 0) {
        // Total miss — the whole block plummets.
        addDebris(current, row, 0, 60);
        current = null;
        gameOver();
        return;
      }
      blocks.push({ x: left, w: overlap, hue });
      // Slice falls away from the tower.
      const sliceLeft = current.x < below.x;
      const sliceW = sliceLeft ? below.x - current.x : current.x + current.w - right;
      if (sliceW > 0.5) {
        addDebris(
          { x: sliceLeft ? current.x : right, w: sliceW },
          row,
          sliceLeft ? -70 : 70,
          0
        );
      }
    }

    syncHud();

    const h = height();
    if (h > best) {
      best = h;
      saveBest(best);
    }
    spawn();
    syncHud();
  }

  function addDebris(block, row, vx, vyBoost) {
    debris.push({
      x: block.x,
      y: rowTopScreen(row, cam), // world-ish y captured at drop time
      w: block.w,
      h: BLOCK_H,
      vx,
      vy: vyBoost,
      rot: 0,
      vr: (vx >= 0 ? 1 : -1) * (2 + Math.random() * 3),
      hue: (195 + row * 9) % 360,
    });
  }

  function gameOver() {
    phase = 'over';
    syncHud();
    overTimer = setTimeout(() => {
      const h = height();
      overlayTextEl.textContent =
        h === 0
          ? 'The tower never left the ground.'
          : `You stacked ${h} block${h === 1 ? '' : 's'} into the night sky.`;
      overlayBestEl.textContent =
        h > 0 && h > runStartBest ? `New best: ${best}!` : `Best: ${best}`;
      overlayEl.classList.remove('hidden');
      playAgainBtn.focus();
    }, 700);
  }

  // ----- Pause (FR7) -------------------------------------------------------
  function pause() {
    if (paused || phase === 'over') return;
    paused = true;
    overlayTitleEl.textContent = 'Paused';
    overlayTextEl.textContent = 'Your tower is holding steady. Press P, Escape, or Resume to continue.';
    overlayBestEl.textContent = `Height: ${height()} · Best: ${best}`;
    playAgainBtn.textContent = 'Resume';
    overlayEl.classList.remove('hidden');
  }

  function resume() {
    if (!paused) return;
    paused = false;
    overlayTitleEl.textContent = 'Tower Toppled';
    playAgainBtn.textContent = 'Play Again';
    overlayEl.classList.add('hidden');
  }

  function togglePause() {
    if (paused) resume();
    else pause();
  }

  // ----- Camera / geometry --------------------------------------------------
  function camTarget() {
    return Math.max(0, (blocks.length - VISIBLE_ROWS) * BLOCK_H);
  }

  function rowTopScreen(row) {
    return H - GROUND_PAD - (row + 1) * BLOCK_H + cam;
  }

  // ----- Update ------------------------------------------------------------
  function update(dt) {
    if (paused) return; // FR7: freeze slide, debris, floats, and camera while paused.
    // Smooth camera toward its target.
    const target = camTarget();
    cam += (target - cam) * Math.min(1, dt * 6);
    if (Math.abs(target - cam) < 0.3) cam = target;

    // Slide the active block.
    if (current && phase !== 'over') {
      current.x += current.dir * current.speed * dt;
      if (current.x <= 0) {
        current.x = 0;
        current.dir = 1;
      } else if (current.x + current.w >= W) {
        current.x = W - current.w;
        current.dir = -1;
      }
    }

    // Debris physics.
    for (const d of debris) {
      d.vy += GRAVITY * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.rot += d.vr * dt;
    }
    debris = debris.filter((d) => d.y < H + 120);

    // Floating texts.
    for (const f of floats) f.life -= dt * 0.9;
    floats = floats.filter((f) => f.life > 0);
  }

  // ----- Draw ----------------------------------------------------------------
  function drawBlock(x, y, w, hue, glow) {
    ctx.save();
    if (glow) {
      ctx.shadowColor = `hsla(${hue}, 95%, 65%, 0.8)`;
      ctx.shadowBlur = 14;
    }
    ctx.fillStyle = `hsl(${hue}, 85%, 55%)`;
    ctx.fillRect(x, y, w, BLOCK_H);
    ctx.shadowBlur = 0;
    // Top edge highlight.
    ctx.fillStyle = `hsla(${hue}, 95%, 78%, 0.9)`;
    ctx.fillRect(x, y, w, 3);
    // Bottom shade.
    ctx.fillStyle = 'rgba(5, 6, 15, 0.35)';
    ctx.fillRect(x, y + BLOCK_H - 4, w, 4);
    ctx.restore();
  }

  function draw() {
    // Backdrop.
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0b0e21');
    g.addColorStop(1, '#05060f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Horizon glow line at ground level.
    ctx.strokeStyle = 'rgba(77, 227, 255, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, H - GROUND_PAD + 1);
    ctx.lineTo(W, H - GROUND_PAD + 1);
    ctx.stroke();

    // Tower.
    const gold = goldActive();
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const y = rowTopScreen(i);
      if (y > H || y + BLOCK_H < 0) continue;
      drawBlock(b.x, y, b.w, gold ? goldHue() : b.hue, i === blocks.length - 1);
    }

    // Active block.
    if (current && phase !== 'over') {
      const y = rowTopScreen(blocks.length);
      drawBlock(current.x, y, current.w, gold ? goldHue() : (195 + blocks.length * 9) % 360, true);
    }

    // Debris.
    for (const d of debris) {
      ctx.save();
      ctx.translate(d.x + d.w / 2, d.y + d.h / 2);
      ctx.rotate(d.rot);
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = `hsl(${gold ? goldHue() : d.hue}, 85%, 55%)`;
      ctx.fillRect(-d.w / 2, -d.h / 2, d.w, d.h);
      ctx.restore();
    }

    // Floating texts.
    for (const f of floats) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      ctx.fillStyle = `hsl(${f.hue}, 95%, 70%)`;
      ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(f.text, f.x, f.y - (1 - f.life) * 28);
      ctx.restore();
    }
  }

  // ----- Loop ------------------------------------------------------------------
  function frame(t) {
    const dt = Math.min(0.05, (t - lastTime) / 1000 || 0);
    lastTime = t;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  // ----- Input -------------------------------------------------------------------
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (paused) return; // FR7: taps must not drop while paused.
    drop();
  });

  document.addEventListener('keydown', (e) => {
    // BUG-STACK-1: preventDefault Space/Enter/ArrowUp before the repeat/paused
    // guards so holding the drop key (auto-repeat) or pausing can't scroll the
    // page. Still gated on the overlay being hidden so the Play Again button
    // keeps native Space/Enter activation.
    if ((e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowUp') &&
        overlayEl.classList.contains('hidden')) {
      e.preventDefault();
    }
    if (e.repeat) return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'KeyP' || e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
      togglePause(); // FR7: P / Escape toggle pause (no-op after game over).
      return;
    }
    if (paused) return; // FR7: freeze gameplay keys while paused (letters not consumed).
    handleGoldLetter(e);
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowUp') {
      if (!overlayEl.classList.contains('hidden')) return; // button handles it
      drop();
    }
  });

  // FR7: auto-pause when the window/tab loses focus mid-game.
  window.addEventListener('blur', () => {
    if (phase === 'playing' && !paused) pause();
  });

  playAgainBtn.addEventListener('click', () => {
    if (paused) {
      resume(); // FR7: paused-aware button resumes instead of restarting.
    } else {
      reset();
    }
    canvas.focus();
  });

  // ----- Boot ----------------------------------------------------------------------
  reset();
  syncHud();
  requestAnimationFrame(frame);

  // Minimal test hook (used by the smoke test; harmless in normal play).
  window.__stack = {
    state: () => {
      const below = blocks[blocks.length - 1];
      return {
        phase,
        height: height(),
        combo,
        best,
        paused,
        blocks: blocks.length,
        cur: current ? { x: current.x, w: current.w } : null,
        below: below ? { x: below.x, w: below.w } : null,
        debris: debris.length,
      };
    },
    drop,
    reset,
    pause, // FR7 test hooks
    resume,
    togglePause,
    isPaused: () => paused,
    endGame: gameOver, // deterministic game-over for smoke tests (ST1 regression)
    gold: () => {
      goldUntil = Date.now() + 6000;
      floats.push({ x: W / 2, y: H / 2, text: '✨ GOLDEN HOUR ✨', life: 1.6, hue: 48 });
    },
    goldActive,
    resetGold: () => { goldSeq = 0; goldUntil = 0; },
  };
})();