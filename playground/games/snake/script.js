/* ==========================================================================
   Playground Arcade — Snake
   Grid-based neon snake with 2-step turn queue, Portal wrap-around mode,
   speed presets, combo streaks, golden bonus stars, smooth 60fps canvas
   interpolation, particles, and Web Audio synth SFX.
   ========================================================================== */

(function () {
  'use strict';

  var GRID = 20;
  var CELL = 24; // 20 * 24 = 480px canvas
  var COMBO_WINDOW_MS = 4800;
  var BONUS_DURATION_MS = 7500;
  var BONUS_EVERY = 5;
  var MUTE_KEY = 'snake-muted';

  // Easter egg: the Konami code (up up down down left right left right B A)
  // toggles GLOW MODE — neon pink board + rainbow shimmering snake
  // (see styles.css). The choice persists via localStorage.
  var KONAMI = ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','b','a'];
  var KONAMI_MODE_KEY = 'snake-glow';
  var konamiProgress = 0;
  var glowMode = false;

  // Easter egg: typing H-O-O-V-E-R toggles GHOST MODE — the snake turns
  // translucent and phases through walls (wraps the edge) even in classic
  // mode. Persists via localStorage key 'snake-ghost'.
  var HOVER_WORD = ['h', 'o', 'o', 'v', 'e', 'r'];
  var GHOST_MODE_KEY = 'snake-ghost';
  var hoverProgress = 0;
  var ghostMode = false;

  var SPEEDS = {
    chill:  { start: 165, min: 85, step: 2 },
    normal: { start: 135, min: 62, step: 3 },
    turbo:  { start: 96,  min: 48, step: 3 },
  };

  var DIRS = {
    up:    { x: 0,  y: -1 },
    down:  { x: 0,  y: 1  },
    left:  { x: -1, y: 0  },
    right: { x: 1,  y: 0  },
  };

  // DOM
  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var boardWrapEl = document.getElementById('board-wrap');
  var scoreEl = document.getElementById('score');
  var highScoreEl = document.getElementById('high-score');
  var lengthPillEl = document.getElementById('length-pill');
  var comboPillEl = document.getElementById('combo-pill');
  var overlayEl = document.getElementById('overlay');
  var overlayTitleEl = document.getElementById('overlay-title');
  var overlayTextEl = document.getElementById('overlay-text');
  var overlayBtn = document.getElementById('overlay-button');
  var pauseBtn = document.getElementById('pause-btn');
  var muteBtn = document.getElementById('mute-btn');
  var modeBtns = document.querySelectorAll('[data-mode]');
  var speedBtns = document.querySelectorAll('[data-speed]');

  // State
  var mode = 'classic'; // 'classic' | 'portal'
  var speedKey = 'normal'; // 'chill' | 'normal' | 'turbo'
  var snake = [];
  var prevSnake = [];
  var dir = DIRS.right;
  var dirQueue = [];
  var food = { x: 14, y: 10 };
  var bonusFood = null;
  var bestAtStart = 0; // { x, y, remainingMs, durationMs }
  var applesEaten = 0;
  var score = 0;
  var highScore = 0;
  var streak = 0;
  var comboRemainingMs = 0;
  var bestStreak = 0;
  var stepMs = SPEEDS.normal.start;
  var accumulator = 0;
  var state = 'ready'; // 'ready' | 'running' | 'paused' | 'over' | 'won'
  var elapsed = 0;
  var lastFrame = 0;
  var shakeTime = 0;
  var particles = [];
  var popups = [];
  var muted = false;

  // Web Audio
  var audioCtx = null;
  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  function playTone(freq, dur, type, vol, endFreq) {
    var ac = ensureAudio();
    if (!ac) return;
    try {
      var now = ac.currentTime;
      var osc = ac.createOscillator();
      var gain = ac.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
      gain.gain.setValueAtTime(vol || 0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } catch (e) { /* ignore audio errors */ }
  }

  function sfxEat(mult) {
    var base = 420 + Math.min(mult - 1, 5) * 75;
    playTone(base, 0.09, 'triangle', 0.12, base * 1.38);
  }

  function sfxBonus() {
    playTone(587.3, 0.08, 'triangle', 0.12, 784);
    setTimeout(function () { playTone(784, 0.11, 'triangle', 0.12, 1174.7); }, 65);
  }

  function sfxCrash() {
    playTone(170, 0.24, 'sawtooth', 0.14, 52);
  }

  function sfxWin() {
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, idx) {
      setTimeout(function () { playTone(f, 0.18, 'triangle', 0.12); }, idx * 90);
    });
  }

  // Storage
  function highScoreKey() {
    return mode === 'portal' ? 'snake-high-score-portal' : 'snake-high-score';
  }

  function loadHighScore() {
    try {
      highScore = parseInt(localStorage.getItem(highScoreKey()), 10) || 0;
    } catch (e) {
      highScore = 0;
    }
    highScoreEl.textContent = String(highScore);
  }

  function saveHighScore(val) {
    try { localStorage.setItem(highScoreKey(), String(val)); } catch (e) { /* ignore */ }
  }

  function loadMute() {
    try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { muted = false; }
    updateMuteUI();
  }

  function loadGlow() {
    try { glowMode = localStorage.getItem(KONAMI_MODE_KEY) === '1'; } catch (e) { glowMode = false; }
    applyGlow();
  }

  function applyGlow() {
    document.body.classList.toggle('glow-mode', glowMode);
  }

  function loadGhost() {
    try { ghostMode = localStorage.getItem(GHOST_MODE_KEY) === '1'; } catch (e) { ghostMode = false; }
  }

  function setGhost(on) {
    ghostMode = !!on;
    try { localStorage.setItem(GHOST_MODE_KEY, ghostMode ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  function sfxGhost() {
    [392, 523.25, 659.25].forEach(function (f, idx) {
      setTimeout(function () { playTone(f, 0.16, 'sine', 0.1); }, idx * 90);
    });
  }

  function handleHoverKey(key) {
    if (typeof key !== 'string' || key.length !== 1) return;
    var k = key.toLowerCase();
    var expected = HOVER_WORD[hoverProgress];
    if (k === expected) {
      hoverProgress++;
      if (hoverProgress >= HOVER_WORD.length) {
        hoverProgress = 0;
        setGhost(!ghostMode);
        sfxGhost();
        if (state === 'running') {
          spawnPopup(snake[0].x, snake[0].y, ghostMode ? '\u{1F47B} GHOST MODE!' : 'ghost off', '#9be7ff');
          spawnParticles(snake[0].x, snake[0].y, '#9be7ff', 18);
        }
      }
    } else {
      hoverProgress = (k === HOVER_WORD[0]) ? 1 : 0;
    }
  }

  function sfxKonami() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach(function (f, idx) {
      setTimeout(function () { playTone(f, 0.14, 'triangle', 0.11); }, idx * 80);
    });
  }

  function handleKonamiKey(key) {
    var expected = KONAMI[konamiProgress];
    var match = (key === expected) || (expected.length === 1 && String(key).toLowerCase() === expected);
    if (match) {
      konamiProgress++;
      if (konamiProgress >= KONAMI.length) {
        konamiProgress = 0;
        glowMode = !glowMode;
        try { localStorage.setItem(KONAMI_MODE_KEY, glowMode ? '1' : '0'); } catch (e) { /* ignore */ }
        applyGlow();
        sfxKonami();
        if (state === 'running') {
          spawnPopup(snake[0].x, snake[0].y, glowMode ? '\u2728 GLOW MODE!' : 'glow off', '#ff9df5');
          spawnParticles(snake[0].x, snake[0].y, '#ff9df5', 18);
        }
      }
    } else {
      konamiProgress = (key === KONAMI[0]) ? 1 : 0;
    }
  }

  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
    updateMuteUI();
  }

  function updateMuteUI() {
    muteBtn.classList.toggle('is-muted', muted);
    muteBtn.textContent = muted ? '\u{1F507}' : '\u{1F50A}';
    muteBtn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  }

  // Helpers
  function cloneSnake(list) {
    return list.map(function (s) { return { x: s.x, y: s.y }; });
  }

  function bumpScore() {
    scoreEl.classList.remove('bump');
    void scoreEl.offsetWidth;
    scoreEl.classList.add('bump');
    setTimeout(function () { scoreEl.classList.remove('bump'); }, 150);
  }

  function updateHud() {
    scoreEl.textContent = String(score);
    highScoreEl.textContent = String(highScore);
    lengthPillEl.textContent = 'Len ' + snake.length;
    var mult = getMultiplier();
    if (mult > 1 && comboRemainingMs > 0) {
      comboPillEl.textContent = 'x' + mult;
      comboPillEl.classList.remove('hidden');
    } else {
      comboPillEl.classList.add('hidden');
    }
    pauseBtn.classList.toggle('is-active', state === 'paused');
    pauseBtn.textContent = state === 'paused' ? '\u25B6' : '\u275A\u275A';
  }

  function getMultiplier() {
    if (streak <= 1) return 1;
    return Math.min(5, streak);
  }

  function findEmptyCell(exclude) {
    var occupied = Object.create(null);
    for (var i = 0; i < snake.length; i++) {
      occupied[snake[i].x + ',' + snake[i].y] = true;
    }
    if (exclude) occupied[exclude.x + ',' + exclude.y] = true;
    var empty = [];
    for (var x = 0; x < GRID; x++) {
      for (var y = 0; y < GRID; y++) {
        if (!occupied[x + ',' + y]) empty.push({ x: x, y: y });
      }
    }
    if (!empty.length) return null;
    return empty[Math.floor(Math.random() * empty.length)];
  }

  function spawnParticles(gx, gy, color, count) {
    var cx = gx * CELL + CELL / 2;
    var cy = gy * CELL + CELL / 2;
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var spd = 45 + Math.random() * 140;
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.32 + Math.random() * 0.25,
        maxLife: 0.55,
        size: 2.2 + Math.random() * 2.8,
        color: color,
      });
    }
  }

  function spawnPopup(gx, gy, text, color) {
    popups.push({
      x: Math.max(36, Math.min(canvas.width - 36, gx * CELL + CELL / 2)),
      y: Math.max(24, gy * CELL + CELL / 2 - 4),
      text: text,
      color: color || '#ffd86b',
      life: 0.85,
      maxLife: 0.85,
    });
  }

  // Lifecycle
  function initGame() {
    var mid = Math.floor(GRID / 2);
    snake = [
      { x: mid,     y: mid },
      { x: mid - 1, y: mid },
      { x: mid - 2, y: mid },
    ];
    prevSnake = cloneSnake(snake);
    dir = DIRS.right;
    dirQueue = [];
    applesEaten = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    comboRemainingMs = 0;
    bonusFood = null;
    stepMs = SPEEDS[speedKey].start;
    accumulator = 0;
    particles = [];
    popups = [];
    shakeTime = 0;
    loadHighScore();
    bestAtStart = highScore;
    food = findEmptyCell(null) || { x: mid + 4, y: mid };
    updateHud();
  }

  function startGame() {
    initGame();
    state = 'running';
    hideOverlay();
    updateHud();
  }

  function togglePause() {
    if (state === 'running') {
      state = 'paused';
      showOverlay('Paused', 'Take a breath. Press <strong>P</strong> or click Resume to continue.', 'Resume', '');
      updateHud();
    } else if (state === 'paused') {
      state = 'running';
      hideOverlay();
      updateHud();
    }
  }

  function setMode(nextMode) {
    if (!nextMode || (nextMode !== 'classic' && nextMode !== 'portal')) return;
    if (mode === nextMode) return;
    mode = nextMode;
    boardWrapEl.classList.toggle('is-portal', mode === 'portal');
    modeBtns.forEach(function (btn) {
      var active = btn.dataset.mode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    initGame();
    state = 'ready';
    showOverlay(
      mode === 'portal' ? 'Portal Snake' : 'Snake',
      mode === 'portal'
        ? 'Edges wrap around! Watch your tail as you loop across the neon grid.'
        : 'Use <strong>arrow keys</strong> or <strong>WASD</strong> to steer.<br>Chain apples quickly for <strong>combo multipliers</strong> &amp; grab <strong>golden stars</strong>!',
      'Start Game',
      ''
    );
  }

  function setSpeed(nextSpeed) {
    if (!SPEEDS[nextSpeed] || speedKey === nextSpeed) return;
    speedKey = nextSpeed;
    speedBtns.forEach(function (btn) {
      var active = btn.dataset.speed === speedKey;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    initGame();
    state = 'ready';
    showOverlay(
      mode === 'portal' ? 'Portal Snake' : 'Snake',
      'Speed set to <strong>' + speedKey.toUpperCase() + '</strong>. Ready to roll!',
      'Start Game',
      ''
    );
  }

  // Input queue (up to 2 turns)
  function queueDir(d) {
    if (!d) return;
    var ref = dirQueue.length ? dirQueue[dirQueue.length - 1] : dir;
    if (d.x === ref.x && d.y === ref.y) return;
    if (d.x + ref.x === 0 && d.y + ref.y === 0) return;
    if (dirQueue.length < 2) {
      dirQueue.push(d);
    } else {
      dirQueue[1] = d;
    }
  }

  // Simulation tick
  function stepTick() {
    if (state !== 'running') return;
    prevSnake = cloneSnake(snake);

    if (dirQueue.length > 0) {
      dir = dirQueue.shift();
    }

    var head = snake[0];
    var next = { x: head.x + dir.x, y: head.y + dir.y };

    if (mode === 'portal') {
      next.x = (next.x + GRID) % GRID;
      next.y = (next.y + GRID) % GRID;
    } else if (ghostMode) {
      // GHOST MODE easter egg: walls phase — classic mode wraps like portal.
      next.x = (next.x + GRID) % GRID;
      next.y = (next.y + GRID) % GRID;
    } else if (next.x < 0 || next.x >= GRID || next.y < 0 || next.y >= GRID) {
      crash('You hit the wall.');
      return;
    }

    var willEatNormal = !!(food && next.x === food.x && next.y === food.y);
    var willEatBonus = !!(bonusFood && next.x === bonusFood.x && next.y === bonusFood.y);
    var willGrow = willEatNormal || willEatBonus;

    // Tail vacates unless growing
    var checkLen = willGrow ? snake.length : snake.length - 1;
    for (var i = 0; i < checkLen; i++) {
      if (snake[i].x === next.x && snake[i].y === next.y) {
        crash('You tangled into your own tail.');
        return;
      }
    }

    snake.unshift(next);
    if (!willGrow) {
      snake.pop();
    } else {
      // Keep prevSnake same length so tail doesn't pop abruptly
      prevSnake.push(prevSnake[prevSnake.length - 1]);
    }

    if (willEatNormal) {
      applesEaten++;
      if (comboRemainingMs > 0) {
        streak++;
      } else {
        streak = 1;
      }
      if (streak > bestStreak) bestStreak = streak;
      comboRemainingMs = COMBO_WINDOW_MS;

      var mult = getMultiplier();
      var pts = 10 * mult;
      score += pts;
      bumpScore();
      sfxEat(mult);
      spawnParticles(next.x, next.y, '#ff5d7a', 14);
      spawnPopup(next.x, next.y, mult > 1 ? '+' + pts + ' x' + mult : '+' + pts, mult > 1 ? '#ffd86b' : '#4dff88');

      var cfg = SPEEDS[speedKey];
      stepMs = Math.max(cfg.min, stepMs - cfg.step);

      if (score > highScore) {
        highScore = score;
        saveHighScore(highScore);
      }

      food = findEmptyCell(bonusFood);
      if (!food) {
        winGame();
        return;
      }

      if (applesEaten % BONUS_EVERY === 0 && !bonusFood) {
        var bCell = findEmptyCell(food);
        if (bCell) {
          bonusFood = {
            x: bCell.x,
            y: bCell.y,
            remainingMs: BONUS_DURATION_MS,
            durationMs: BONUS_DURATION_MS,
          };
        }
      }
      updateHud();
    }

    if (willEatBonus) {
      var bMult = getMultiplier();
      var bPts = 30 * bMult;
      score += bPts;
      comboRemainingMs = Math.max(comboRemainingMs, COMBO_WINDOW_MS);
      bonusFood = null;
      bumpScore();
      sfxBonus();
      spawnParticles(next.x, next.y, '#ffd86b', 22);
      spawnPopup(next.x, next.y, '+' + bPts + ' STAR!', '#ffd86b');

      if (score > highScore) {
        highScore = score;
        saveHighScore(highScore);
      }
      if (snake.length >= GRID * GRID) {
        winGame();
        return;
      }
      updateHud();
    }
  }

  function crash(reason) {
    state = 'over';
    shakeTime = 0.28;
    sfxCrash();
    spawnParticles(snake[0].x, snake[0].y, '#ff5d7a', 24);
    var isRecord = score > 0 && score > bestAtStart;
    var extra = bestStreak > 1 ? ' &middot; Best combo <strong>x' + Math.min(5, bestStreak) + '</strong>' : '';
    showOverlay(
      'Game Over',
      reason + '<br>Score: <strong>' + score + '</strong> &middot; Length <strong>' + snake.length + '</strong>' + extra + (isRecord ? '<br><strong>New Best!</strong>' : ''),
      'Play Again',
      'danger'
    );
    updateHud();
  }

  function winGame() {
    state = 'won';
    sfxWin();
    for (var i = 0; i < 4; i++) {
      spawnParticles(4 + i * 4, 8, '#ffd86b', 18);
    }
    showOverlay(
      'Perfect Clear!',
      'You filled the entire arena!<br>Final score: <strong>' + score + '</strong>',
      'Play Again',
      'win'
    );
    updateHud();
  }

  // Overlays
  function showOverlay(title, html, btnLabel, tone) {
    overlayTitleEl.textContent = title;
    overlayTitleEl.classList.toggle('overlay-title--danger', tone === 'danger');
    overlayTitleEl.classList.toggle('overlay-title--win', tone === 'win');
    overlayTextEl.innerHTML = html;
    overlayBtn.textContent = btnLabel;
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  // Rendering
  function lerpSegment(prev, curr, t) {
    if (!prev) return { x: curr.x, y: curr.y };
    // Avoid interpolating across portal wrap jumps
    if (Math.abs(curr.x - prev.x) > 1 || Math.abs(curr.y - prev.y) > 1) {
      return { x: curr.x, y: curr.y };
    }
    return {
      x: prev.x + (curr.x - prev.x) * t,
      y: prev.y + (curr.y - prev.y) * t,
    };
  }

  function drawRoundedRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawStar(cx, cy, spikes, outerR, innerR) {
    var rot = -Math.PI / 2;
    var step = Math.PI / spikes;
    ctx.beginPath();
    for (var i = 0; i < spikes * 2; i++) {
      var r = i % 2 === 0 ? outerR : innerR;
      var sx = cx + Math.cos(rot) * r;
      var sy = cy + Math.sin(rot) * r;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
      rot += step;
    }
    ctx.closePath();
  }

  function render() {
    var w = canvas.width;
    var h = canvas.height;
    var alpha = state === 'running' ? Math.max(0, Math.min(1, accumulator / stepMs)) : 1;

    ctx.save();
    if (shakeTime > 0) {
      var mag = 6 * (shakeTime / 0.28);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    // Background
    ctx.fillStyle = '#090d1f';
    ctx.fillRect(0, 0, w, h);

    // Subtle checkerboard tint + neon grid lines
    ctx.fillStyle = 'rgba(120, 140, 255, 0.025)';
    for (var gx = 0; gx < GRID; gx++) {
      for (var gy = 0; gy < GRID; gy++) {
        if ((gx + gy) % 2 === 0) {
          ctx.fillRect(gx * CELL, gy * CELL, CELL, CELL);
        }
      }
    }

    ctx.strokeStyle = mode === 'portal' ? 'rgba(155, 107, 255, 0.09)' : 'rgba(120, 140, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var g = 1; g < GRID; g++) {
      var pos = g * CELL + 0.5;
      ctx.moveTo(pos, 0); ctx.lineTo(pos, h);
      ctx.moveTo(0, pos); ctx.lineTo(w, pos);
    }
    ctx.stroke();

    // Portal border indicator
    if (mode === 'portal') {
      ctx.save();
      ctx.strokeStyle = 'rgba(155, 107, 255, ' + (0.35 + 0.2 * Math.sin(elapsed * 3)) + ')';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -elapsed * 24;
      ctx.strokeRect(2, 2, w - 4, h - 4);
      ctx.restore();
    }

    // Combo timer bar across top edge of canvas
    if (comboRemainingMs > 0 && streak >= 1) {
      var ratio = Math.max(0, comboRemainingMs / COMBO_WINDOW_MS);
      ctx.fillStyle = 'rgba(255, 216, 107, 0.16)';
      ctx.fillRect(0, 0, w, 3);
      ctx.fillStyle = streak >= 2 ? '#ffd86b' : '#4dff88';
      ctx.fillRect(0, 0, w * ratio, 3);
    }

    // Normal food (glowing neon apple)
    if (food) {
      var fx = food.x * CELL + CELL / 2;
      var fy = food.y * CELL + CELL / 2;
      var pulse = 1 + 0.12 * Math.sin(elapsed * 6);
      var grad = ctx.createRadialGradient(fx, fy, 1, fx, fy, CELL * 0.95);
      grad.addColorStop(0, 'rgba(255, 93, 122, 0.35)');
      grad.addColorStop(1, 'rgba(255, 93, 122, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(fx, fy, CELL * 0.95, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.shadowColor = '#ff5d7a';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#ff5d7a';
      ctx.beginPath();
      ctx.arc(fx, fy + 1, (CELL * 0.34) * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Specular highlight + leaf
      ctx.fillStyle = 'rgba(255, 225, 232, 0.75)';
      ctx.beginPath();
      ctx.arc(fx - 2.5, fy - 1.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4dff88';
      ctx.beginPath();
      ctx.ellipse(fx + 2, fy - 7, 3.5, 1.8, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Golden bonus fruit with radial timer ring
    if (bonusFood) {
      var bx = bonusFood.x * CELL + CELL / 2;
      var by = bonusFood.y * CELL + CELL / 2;
      var bFrac = Math.max(0, bonusFood.remainingMs / bonusFood.durationMs);

      ctx.save();
      ctx.strokeStyle = 'rgba(255, 216, 107, 0.25)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(bx, by, CELL * 0.56, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#ffd86b';
      ctx.beginPath();
      ctx.arc(bx, by, CELL * 0.56, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * bFrac);
      ctx.stroke();

      ctx.translate(bx, by);
      ctx.rotate(elapsed * 2.2);
      ctx.shadowColor = '#ffd86b';
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#ffd86b';
      drawStar(0, 0, 5, CELL * 0.38, CELL * 0.17);
      ctx.fill();
      ctx.restore();
    }

    // Snake (interpolated tail -> head)
    if (ghostMode) ctx.globalAlpha = 0.55;
    for (var i = snake.length - 1; i >= 0; i--) {
      var p = lerpSegment(prevSnake[i], snake[i], alpha);
      var isHead = i === 0;
      var t = snake.length > 1 ? i / (snake.length - 1) : 0;
      var inset = isHead ? 1.5 : 2 + t * 2.2;
      var px = p.x * CELL + inset;
      var py = p.y * CELL + inset;
      var size = CELL - inset * 2;

      ctx.save();
      if (glowMode && !isHead) {
        // GLOW MODE easter egg: rainbow shimmer that travels down the body.
        var hue = (elapsed * 140 + i * 16) % 360;
        ctx.shadowColor = 'hsl(' + hue + ', 100%, 65%)';
        ctx.shadowBlur = 14;
        ctx.fillStyle = 'hsl(' + hue + ', 100%, ' + (62 - t * 12) + '%)';
      } else if (isHead) {
        ctx.shadowColor = '#4dff88';
        ctx.shadowBlur = 16;
        ctx.fillStyle = '#b6ffd2';
      } else {
        var r = Math.round(77 * (1 - t * 0.45));
        var g = Math.round(255 - 45 * t);
        var b = Math.round(136 + 110 * t);
        ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
      }
      drawRoundedRect(px, py, size, size, isHead ? 7 : 5.5);
      ctx.fill();

      // Subtle inner dorsal highlight
      if (!isHead && i % 2 === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.beginPath();
        ctx.arc(p.x * CELL + CELL / 2, p.y * CELL + CELL / 2, size * 0.16, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      if (isHead) {
        var hx = p.x * CELL + CELL / 2;
        var hy = p.y * CELL + CELL / 2;

        // Flickering tongue when near food
        if (food && state === 'running') {
          var distFood = Math.abs(snake[0].x - food.x) + Math.abs(snake[0].y - food.y);
          if (distFood <= 4 && Math.sin(elapsed * 22) > 0) {
            ctx.strokeStyle = '#ff5d7a';
            ctx.lineWidth = 2;
            ctx.beginPath();
            var tx = hx + dir.x * (CELL * 0.46);
            var ty = hy + dir.y * (CELL * 0.46);
            var tipX = hx + dir.x * (CELL * 0.72);
            var tipY = hy + dir.y * (CELL * 0.72);
            ctx.moveTo(tx, ty);
            ctx.lineTo(tipX, tipY);
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(tipX + dir.x * 3 - dir.y * 3, tipY + dir.y * 3 + dir.x * 3);
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(tipX + dir.x * 3 + dir.y * 3, tipY + dir.y * 3 - dir.x * 3);
            ctx.stroke();
          }
        }

        // Expressive eyes
        var ex = dir.x * 4;
        var ey = dir.y * 4;
        var pxOff = -dir.y * 4.5;
        var pyOff = dir.x * 4.5;

        ctx.fillStyle = '#05060f';
        ctx.beginPath();
        ctx.arc(hx + ex + pxOff, hy + ey + pyOff, 2.7, 0, Math.PI * 2);
        ctx.arc(hx + ex - pxOff, hy + ey - pyOff, 2.7, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(hx + ex + pxOff + dir.x * 0.8, hy + ey + pyOff + dir.y * 0.8, 1, 0, Math.PI * 2);
        ctx.arc(hx + ex - pxOff + dir.x * 0.8, hy + ey - pyOff + dir.y * 0.8, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Particles
    ctx.globalAlpha = 1;
    for (var pi = 0; pi < particles.length; pi++) {
      var pt = particles[pi];
      var pAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.globalAlpha = pAlpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size * pAlpha, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Floating popups
    ctx.font = '800 13px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (var fi = 0; fi < popups.length; fi++) {
      var pop = popups[fi];
      var fAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.globalAlpha = fAlpha;
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  function frame(now) {
    if (!lastFrame) lastFrame = now;
    var dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    elapsed += dt;

    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);

    // Update particles & popups even after crash
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }
    for (var j = popups.length - 1; j >= 0; j--) {
      var pop = popups[j];
      pop.y -= 28 * dt;
      pop.life -= dt;
      if (pop.life <= 0) popups.splice(j, 1);
    }

    if (state === 'running') {
      var dtMs = dt * 1000;
      if (comboRemainingMs > 0) {
        comboRemainingMs = Math.max(0, comboRemainingMs - dtMs);
        if (comboRemainingMs === 0) {
          streak = 0;
          updateHud();
        }
      }
      if (bonusFood) {
        bonusFood.remainingMs -= dtMs;
        if (bonusFood.remainingMs <= 0) {
          bonusFood = null;
        }
      }
      accumulator += dtMs;
      var steps = 0;
      while (accumulator >= stepMs && state === 'running' && steps < 3) {
        accumulator -= stepMs;
        stepTick();
        steps++;
      }
    }

    render();
    requestAnimationFrame(frame);
  }

  // Events
  document.addEventListener('keydown', function (e) {
    var key = e.key;
    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight' || key === ' ') {
      e.preventDefault();
    }

    // BUG-SNAKE-1: ignore OS auto-repeat — holding M strobed mute (with a
    // localStorage write per flip) and holding P/Escape strobed pause.
    // Movement is edge-queued and deduped by queueDir, so nothing needs repeat.
    if (e.repeat) return;

    if (key === 'm' || key === 'M') {
      toggleMute();
      return;
    }

    handleKonamiKey(key);
    handleHoverKey(key);

    if (key === 'p' || key === 'P' || key === 'Escape') {
      if (state === 'running' || state === 'paused') togglePause();
      return;
    }

    if (key === ' ' || key === 'Enter') {
      if (state === 'ready' || state === 'over' || state === 'won') {
        startGame();
      } else if (state === 'paused') {
        togglePause();
      }
      return;
    }

    var map = {
      ArrowUp: DIRS.up,    w: DIRS.up,    W: DIRS.up,
      ArrowDown: DIRS.down, s: DIRS.down, S: DIRS.down,
      ArrowLeft: DIRS.left, a: DIRS.left, A: DIRS.left,
      ArrowRight: DIRS.right, d: DIRS.right, D: DIRS.right,
    };
    if (map[key]) {
      if (state === 'ready') startGame();
      if (state === 'running') queueDir(map[key]);
    }
  });

  overlayBtn.addEventListener('click', function () {
    if (state === 'paused') togglePause();
    else startGame();
    overlayBtn.blur();
  });

  pauseBtn.addEventListener('click', function () {
    if (state === 'running' || state === 'paused') togglePause();
    pauseBtn.blur();
  });

  muteBtn.addEventListener('click', function () {
    toggleMute();
    muteBtn.blur();
  });

  modeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      setMode(btn.dataset.mode);
      btn.blur();
    });
  });

  speedBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      setSpeed(btn.dataset.speed);
      btn.blur();
    });
  });

  var touchButtons = document.querySelectorAll('.touch-btn');
  for (var tb = 0; tb < touchButtons.length; tb++) {
    touchButtons[tb].addEventListener('click', function () {
      var d = DIRS[this.dataset.dir];
      if (!d) return;
      if (state === 'ready') startGame();
      if (state === 'running') queueDir(d);
    });
  }

  // Canvas swipe support
  var swipeStart = null;
  canvas.addEventListener('touchstart', function (e) {
    if (e.touches.length) swipeStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });

  canvas.addEventListener('touchend', function (e) {
    if (!swipeStart || !e.changedTouches.length) return;
    var dx = e.changedTouches[0].clientX - swipeStart.x;
    var dy = e.changedTouches[0].clientY - swipeStart.y;
    swipeStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    var d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? DIRS.right : DIRS.left) : (dy > 0 ? DIRS.down : DIRS.up);
    if (state === 'ready') startGame();
    if (state === 'running') queueDir(d);
  }, { passive: true });

  // FR13: auto-pause on window blur / tab hide so a run can't die unseen.
  window.addEventListener('blur', function () {
    if (state === 'running') togglePause();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'running') togglePause();
  });

  // Test hook for automated verification
  window.__snake = {
    state: function () {
      return {
        state: state,
        mode: mode,
        speed: speedKey,
        score: score,
        highScore: highScore,
        streak: streak,
        multiplier: getMultiplier(),
        length: snake.length,
        head: snake[0],
        dir: dir,
        queueLen: dirQueue.length,
        food: food,
        bonusFood: bonusFood,
        muted: muted,
        glowMode: glowMode,
        ghostMode: ghostMode,
      };
    },
    start: startGame,
    stepTick: stepTick,
    queueDir: function (name) { queueDir(DIRS[name]); },
    setMode: setMode,
    setSpeed: setSpeed,
    togglePause: togglePause,
    toggleMute: toggleMute,
    headPos: function () { return { x: snake[0].x, y: snake[0].y }; },
    setFoodAt: function (x, y) { food = { x: x, y: y }; },
    setGlow: function (on) {
      glowMode = !!on;
      try { localStorage.setItem(KONAMI_MODE_KEY, glowMode ? '1' : '0'); } catch (e) { /* ignore */ }
      applyGlow();
    },
    resetKonami: function () { konamiProgress = 0; },
    setGhost: setGhost,
    resetHover: function () { hoverProgress = 0; },
    spawnBonusAt: function (x, y) {
      bonusFood = { x: x, y: y, remainingMs: BONUS_DURATION_MS, durationMs: BONUS_DURATION_MS };
    },
    head: function () { return { x: snake[0].x, y: snake[0].y }; }, // FR13: head pos for sim-freeze checks
  };

  // Boot
  loadMute();
  loadGlow();
  loadGhost();
  initGame();
  requestAnimationFrame(frame);
})();