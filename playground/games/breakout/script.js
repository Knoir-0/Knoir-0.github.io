/* ==========================================================================
   Breakout — script.js
   Neon arcade brick breaker with handcrafted stages, armored & explosive
   bricks, power-up capsules (Wide/Multi/Fireball/Slow/+Life), combo
   multipliers, axis-accurate bounces, particles, and Web Audio SFX.
   ========================================================================== */

(function () {
  'use strict';

  var canvas = document.getElementById('canvas');
  var ctx = canvas.getContext('2d');

  var scoreEl = document.getElementById('score');
  var highScoreEl = document.getElementById('high-score');
  var levelEl = document.getElementById('level');
  var livesEl = document.getElementById('lives');
  var pauseBtn = document.getElementById('pause-btn');
  var muteBtn = document.getElementById('mute-btn');
  var overlayEl = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayScore = document.getElementById('overlay-score');
  var overlayBtn = document.getElementById('overlay-btn');

  var W = canvas.width;   // 520
  var H = canvas.height;  // 600

  var HIGH_SCORE_KEY = 'breakout-high-score';
  var MUTE_KEY = 'breakout-muted';

  // Paddle config
  var PADDLE_BASE_W = 92;
  var PADDLE_WIDE_W = 136;
  var PADDLE_H = 14;
  var PADDLE_Y = H - 36;
  var PADDLE_SPEED = 480;

  // 🤑 Easter egg: BOSS MODE — type B-O-S-S during play and the paddle
  // becomes a golden mega-paddle for 8 seconds. The house always wins... until now.
  var BOSS_WORD = ['b', 'o', 's', 's'];
  var BOSS_DURATION = 8;
  var PADDLE_BOSS_W = 200;
  var bossT = 0;
  var bossIdx = 0;

  function bossActive() { return bossT > 0; }

  function activateBoss() {
    bossT = BOSS_DURATION;
    bossIdx = 0;
    if (state === 'playing') paddle.targetW = PADDLE_BOSS_W;
    showBanner('🤑 BOSS MODE — golden paddle!');
    spawnPopup(paddle.x + paddle.w / 2, PADDLE_Y - 30, 'BOSS MODE!', '#ffd86b');
    sfxPowerup();
  }

  function handleBossLetter(key) {
    if (typeof key !== 'string' || key.length !== 1 || !/^[a-z]$/.test(key)) return;
    if (key === BOSS_WORD[bossIdx]) {
      bossIdx += 1;
      if (bossIdx === BOSS_WORD.length) activateBoss();
    } else {
      bossIdx = key === BOSS_WORD[0] ? 1 : 0;
    }
  }

  // Ball config
  var BALL_R = 7.5;
  var BASE_BALL_SPEED = 360;
  var LEVEL_SPEED_STEP = 22;
  var MAX_BALL_SPEED = 520;
  var MAX_BALLS = 6;

  // Brick grid config
  var BRICK_COLS = 10;
  var BRICK_GAP = 6;
  var BRICK_MARGIN_X = 20;
  var BRICK_TOP = 64;
  var BRICK_H = 22;
  var BRICK_W = (W - BRICK_MARGIN_X * 2 - BRICK_GAP * (BRICK_COLS - 1)) / BRICK_COLS;

  // Row color palette (1-5 standard bricks)
  var ROW_PALETTE = {
    '1': { color: '#ff5d9e', glow: 'rgba(255, 93, 158, 0.55)', points: 50 },
    '2': { color: '#9b6bff', glow: 'rgba(155, 107, 255, 0.55)', points: 40 },
    '3': { color: '#4de3ff', glow: 'rgba(77, 227, 255, 0.55)', points: 30 },
    '4': { color: '#4dffb8', glow: 'rgba(77, 255, 184, 0.55)', points: 20 },
    '5': { color: '#ffd86b', glow: 'rgba(255, 216, 107, 0.55)', points: 10 },
    'A': { color: '#9fb4d8', glow: 'rgba(159, 180, 216, 0.55)', points: 70, hp: 2, armor: true },
    'T': { color: '#d0def5', glow: 'rgba(208, 222, 245, 0.65)', points: 110, hp: 3, armor: true },
    'E': { color: '#ff8a3d', glow: 'rgba(255, 138, 61, 0.75)', points: 60, hp: 1, explosive: true },
  };

  // Handcrafted level layouts (10 cols each, '.' = empty)
  var LEVELS = [
    {
      name: 'Neon Wall',
      rows: [
        '1111111111',
        '2222EE2222',
        '3333333333',
        '4444444444',
        '5555555555',
      ],
    },
    {
      name: 'Twin Fortresses',
      rows: [
        '1111..1111',
        '2E22..22E2',
        '3333..3333',
        '4444..4444',
        'AAAA..AAAA',
        '..555555..',
      ],
    },
    {
      name: 'Prism Diamond',
      rows: [
        '....AA....',
        '...A11A...',
        '..A2EE2A..',
        '.A331133A.',
        '..A4EE4A..',
        '...A55A...',
        '....AA....',
      ],
    },
    {
      name: 'Star Invader',
      rows: [
        '..1....1..',
        '...2..2...',
        '..333333..',
        '.4A4EE4A4.',
        '5555555555',
        '5.555555.5',
        '5.A....A.5',
      ],
    },
    {
      name: 'Cosmic Citadel',
      rows: [
        'T111EE111T',
        'T22222222T',
        'T.A3333A.T',
        'T.A4EE4A.T',
        'T..AAAA..T',
        '..555555..',
      ],
    },
  ];

  // Power-up types
  var POWERUPS = {
    W: { label: 'W', name: 'Wide',     color: '#4de3ff', duration: 12 },
    M: { label: 'M', name: 'Multi',    color: '#b482ff', duration: 0 },
    F: { label: 'F', name: 'Fireball', color: '#ff8a3d', duration: 8 },
    S: { label: 'S', name: 'Slow',     color: '#4dffb8', duration: 10 },
    L: { label: '+', name: '+1 Life',  color: '#ffd86b', duration: 0 },
  };

  // Game state
  var state = 'idle'; // 'idle' | 'playing' | 'paused' | 'gameover'
  var score = 0;
  var highScore = 0;
  var level = 1;
  var lives = 3;
  var combo = 0;
  var muted = false;

  var paddle = { x: (W - PADDLE_BASE_W) / 2, w: PADDLE_BASE_W, targetW: PADDLE_BASE_W, flash: 0 };
  var balls = [];
  var bricks = [];
  var powerups = [];
  var particles = [];
  var shockwaves = [];
  var popups = [];
  var stars = [];

  var buffs = { wide: 0, fire: 0, slow: 0 };
  var shakeTime = 0;
  var shakeMag = 0;
  var bannerText = '';
  var bannerTimer = 0;
  var aimPhase = 0;

  var keys = { left: false, right: false };
  var lastTime = 0;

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
      gain.gain.setValueAtTime(vol || 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } catch (e) { /* ignore */ }
  }

  function sfxPaddle() { playTone(320, 0.06, 'triangle', 0.09, 440); }
  function sfxWall()   { playTone(210, 0.04, 'sine', 0.05, 190); }
  function sfxBrick(c) {
    var f = 380 * Math.pow(1.07, Math.min(c, 10));
    playTone(f, 0.08, 'triangle', 0.1, f * 1.18);
  }
  function sfxArmor()  { playTone(180, 0.07, 'square', 0.07, 130); }
  function sfxBoom()   { playTone(140, 0.22, 'sawtooth', 0.14, 42); }
  function sfxPowerup() {
    playTone(523, 0.08, 'triangle', 0.1);
    setTimeout(function () { playTone(659, 0.08, 'triangle', 0.1); }, 55);
    setTimeout(function () { playTone(784, 0.12, 'triangle', 0.1); }, 110);
  }
  function sfxLifeLost() {
    playTone(260, 0.26, 'sawtooth', 0.11, 85);
  }
  function sfxLevelClear() {
    [440, 554, 659, 880].forEach(function (f, i) {
      setTimeout(function () { playTone(f, 0.16, 'triangle', 0.1); }, i * 75);
    });
  }

  // Persistence
  function loadHighScore() {
    try {
      var v = parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10);
      highScore = Number.isFinite(v) && v > 0 ? v : 0;
    } catch (e) { highScore = 0; }
    highScoreEl.textContent = String(highScore);
  }

  function saveHighScore(v) {
    try { localStorage.setItem(HIGH_SCORE_KEY, String(v)); } catch (e) { /* ignore */ }
  }

  function loadMute() {
    try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { muted = false; }
    updateMuteUI();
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

  function seedStars() {
    stars = [];
    for (var i = 0; i < 48; i++) {
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.7 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        speed: 0.8 + Math.random() * 1.8,
      });
    }
  }

  function currentBallSpeed() {
    var base = Math.min(MAX_BALL_SPEED, BASE_BALL_SPEED + (level - 1) * LEVEL_SPEED_STEP);
    return buffs.slow > 0 ? base * 0.72 : base;
  }

  function buildBricks() {
    bricks = [];
    var idx = (level - 1) % LEVELS.length;
    var loop = Math.floor((level - 1) / LEVELS.length);
    var template = LEVELS[idx];

    for (var r = 0; r < template.rows.length; r++) {
      var rowStr = template.rows[r];
      for (var c = 0; c < BRICK_COLS; c++) {
        var ch = rowStr[c] || '.';
        if (ch === '.' || !ROW_PALETTE[ch]) continue;
        var spec = ROW_PALETTE[ch];
        var hp = spec.hp || 1;
        // On level 6+, boost top row standard bricks into 2-HP armored
        if (loop > 0 && r === 0 && hp === 1 && !spec.explosive) hp = 2;
        bricks.push({
          row: r,
          col: c,
          x: BRICK_MARGIN_X + c * (BRICK_W + BRICK_GAP),
          y: BRICK_TOP + r * (BRICK_H + BRICK_GAP),
          w: BRICK_W,
          h: BRICK_H,
          color: spec.color,
          glow: spec.glow,
          points: spec.points + loop * 10,
          hp: hp,
          maxHp: hp,
          armor: Boolean(spec.armor) || hp > 1,
          explosive: Boolean(spec.explosive),
          alive: true,
          hitFlash: 0,
        });
      }
    }

    showBanner('Level ' + level + ' — ' + template.name);
  }

  function createBall(x, y, vx, vy, stuck) {
    return {
      x: x,
      y: y,
      vx: vx,
      vy: vy,
      r: BALL_R,
      stuck: Boolean(stuck),
      trail: [],
    };
  }

  function resetBallOnPaddle() {
    paddle.targetW = bossActive() ? PADDLE_BOSS_W : (buffs.wide > 0 ? PADDLE_WIDE_W : PADDLE_BASE_W);
    paddle.w = paddle.targetW;
    paddle.x = Math.max(0, Math.min(W - paddle.w, (W - paddle.w) / 2));
    balls = [createBall(paddle.x + paddle.w / 2, PADDLE_Y - BALL_R - 1, 0, 0, true)];
    combo = 0;
  }

  function launchStuckBalls() {
    var launched = false;
    var speed = currentBallSpeed();
    var angle = Math.sin(aimPhase) * 0.58; // gentle controllable launch angle
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (!b.stuck) continue;
      b.stuck = false;
      b.vx = Math.sin(angle) * speed;
      b.vy = -Math.cos(angle) * speed;
      launched = true;
    }
    if (launched) sfxPaddle();
  }

  function showBanner(text) {
    bannerText = text;
    bannerTimer = 2.0;
  }

  function addShake(duration, mag) {
    shakeTime = Math.max(shakeTime, duration);
    shakeMag = Math.max(shakeMag, mag);
  }

  function spawnParticles(x, y, color, count, speed) {
    var n = count || 10;
    var spd = speed || 150;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = 45 + Math.random() * spd;
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: 0.35 + Math.random() * 0.3,
        maxLife: 0.65,
        r: 2 + Math.random() * 2.8,
        color: color,
      });
    }
  }

  function spawnPopup(x, y, text, color) {
    popups.push({ x: x, y: y, text: text, color: color || '#ffd86b', life: 0.85, maxLife: 0.85 });
  }

  function maybeSpawnPowerup(brick) {
    if (Math.random() > 0.22) return;
    var roll = Math.random();
    var type = 'W';
    if (roll < 0.3) type = 'W';
    else if (roll < 0.58) type = 'M';
    else if (roll < 0.78) type = 'F';
    else if (roll < 0.92) type = 'S';
    else type = 'L';
    spawnPowerupAt(type, brick.x + brick.w / 2, brick.y + brick.h / 2);
  }

  function spawnPowerupAt(type, x, y) {
    if (!POWERUPS[type]) return;
    powerups.push({
      type: type,
      x: x,
      y: y,
      vy: 145,
      w: 30,
      h: 16,
    });
  }

  function applyPowerup(p) {
    var spec = POWERUPS[p.type];
    sfxPowerup();
    spawnParticles(p.x, p.y, spec.color, 12, 130);
    spawnPopup(p.x, p.y - 12, spec.name.toUpperCase() + '!', spec.color);

    if (p.type === 'W') {
      buffs.wide = spec.duration;
      paddle.targetW = bossActive() ? PADDLE_BOSS_W : PADDLE_WIDE_W;
    } else if (p.type === 'F') {
      buffs.fire = spec.duration;
    } else if (p.type === 'S') {
      buffs.slow = spec.duration;
      normalizeBallSpeeds();
    } else if (p.type === 'L') {
      if (lives < 5) lives += 1;
      updateHud();
    } else if (p.type === 'M') {
      // Split first active ball into 3 balls
      var src = balls.find(function (b) { return !b.stuck; }) || balls[0];
      if (src) {
        if (src.stuck) launchStuckBalls();
        var spd = currentBallSpeed();
        var baseAng = Math.atan2(src.vy, src.vx);
        [-0.36, 0.36].forEach(function (delta) {
          if (balls.length >= MAX_BALLS) return;
          var ang = baseAng + delta;
          var nvx = Math.cos(ang) * spd;
          var nvy = Math.sin(ang) * spd;
          if (Math.abs(nvy) < spd * 0.25) nvy = (nvy < 0 ? -1 : 1) * spd * 0.35;
          balls.push(createBall(src.x, src.y, nvx, nvy, false));
        });
      }
    }
  }

  function normalizeBallSpeeds() {
    var target = currentBallSpeed();
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (b.stuck) continue;
      var mag = Math.hypot(b.vx, b.vy) || 1;
      b.vx = (b.vx / mag) * target;
      b.vy = (b.vy / mag) * target;
    }
  }

  function addScore(pts, x, y, color) {
    score += pts;
    if (score > highScore) {
      highScore = score;
      saveHighScore(highScore);
    }
    updateHud();
    if (x !== undefined) {
      var label = combo >= 2 ? '+' + pts + ' x' + Math.min(combo, 6) : '+' + pts;
      spawnPopup(x, y, label, color || '#ffd86b');
    }
  }

  function updateHud() {
    scoreEl.textContent = String(score);
    highScoreEl.textContent = String(highScore);
    levelEl.textContent = String(level);
    var hearts = '';
    for (var i = 0; i < lives; i++) hearts += '\u2665';
    livesEl.textContent = hearts || '\u2014';
    pauseBtn.classList.toggle('is-active', state === 'paused');
    pauseBtn.textContent = state === 'paused' ? 'Resume' : 'Pause';
  }

  function showOverlay(title, text, btnLabel, scoreText) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayBtn.textContent = btnLabel;
    if (scoreText) {
      overlayScore.textContent = scoreText;
      overlayScore.classList.remove('hidden');
    } else {
      overlayScore.classList.add('hidden');
    }
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  function startNewGame() {
    score = 0;
    level = 1;
    lives = 3;
    combo = 0;
    buffs.wide = 0;
    buffs.fire = 0;
    buffs.slow = 0;
    bossT = 0;
    bossIdx = 0;
    powerups = [];
    particles = [];
    shockwaves = [];
    popups = [];
    buildBricks();
    resetBallOnPaddle();
    state = 'playing';
    updateHud();
    hideOverlay();
  }

  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      updateHud();
      showOverlay('Paused', 'Take a breath — press P or Resume to jump back in.', 'Resume');
    } else if (state === 'paused') {
      state = 'playing';
      lastTime = performance.now();
      updateHud();
      hideOverlay();
    }
  }

  function nextLevel() {
    level += 1;
    powerups = [];
    buffs.wide = Math.min(buffs.wide, 5);
    buffs.fire = 0;
    buffs.slow = 0;
    sfxLevelClear();
    buildBricks();
    resetBallOnPaddle();
    updateHud();
  }

  function damageBrick(brick, isFireball, fromExplosion) {
    if (!brick.alive) return;
    brick.hp = isFireball ? 0 : brick.hp - 1;
    brick.hitFlash = 0.14;

    var cx = brick.x + brick.w / 2;
    var cy = brick.y + brick.h / 2;

    if (brick.hp > 0) {
      sfxArmor();
      spawnParticles(cx, cy, '#d0def5', 6, 95);
      return;
    }

    brick.alive = false;
    combo += 1;
    var mult = Math.min(combo, 6);
    var earned = brick.points * mult;
    addScore(earned, cx, cy, brick.color);

    if (brick.explosive) {
      sfxBoom();
      addShake(0.22, 6);
      spawnParticles(cx, cy, '#ff8a3d', 22, 220);
      spawnParticles(cx, cy, '#ffd86b', 12, 160);
      shockwaves.push({ x: cx, y: cy, r: 8, maxR: 88, life: 0.32, maxLife: 0.32, color: '#ff8a3d' });
      // Chain-detonate neighbors
      for (var i = 0; i < bricks.length; i++) {
        var nb = bricks[i];
        if (!nb.alive) continue;
        if (Math.abs(nb.row - brick.row) <= 1 && Math.abs(nb.col - brick.col) <= 1) {
          damageBrick(nb, true, true);
        }
      }
    } else {
      if (!fromExplosion) sfxBrick(combo);
      spawnParticles(cx, cy, brick.color, 11, 155);
      maybeSpawnPowerup(brick);
    }
  }

  function checkBrickCollisions(ball) {
    var isFire = buffs.fire > 0;
    for (var i = 0; i < bricks.length; i++) {
      var b = bricks[i];
      if (!b.alive) continue;

      var closestX = Math.max(b.x, Math.min(ball.x, b.x + b.w));
      var closestY = Math.max(b.y, Math.min(ball.y, b.y + b.h));
      var dx = ball.x - closestX;
      var dy = ball.y - closestY;
      if (dx * dx + dy * dy > ball.r * ball.r) continue;

      if (!isFire) {
        // Axis-accurate bounce using penetration overlap
        var overlapLeft = (ball.x + ball.r) - b.x;
        var overlapRight = (b.x + b.w) - (ball.x - ball.r);
        var overlapTop = (ball.y + ball.r) - b.y;
        var overlapBottom = (b.y + b.h) - (ball.y - ball.r);
        var minX = Math.min(overlapLeft, overlapRight);
        var minY = Math.min(overlapTop, overlapBottom);

        if (minX < minY) {
          ball.vx = -ball.vx;
          ball.x += overlapLeft < overlapRight ? -minX : minX;
        } else {
          ball.vy = -ball.vy;
          ball.y += overlapTop < overlapBottom ? -minY : minY;
        }
      }

      damageBrick(b, isFire, false);
      if (!isFire) break; // standard ball hits one brick per substep; fireball pierces
    }
  }

  function update(dt) {
    aimPhase += dt * 2.2;
    if (bannerTimer > 0) bannerTimer = Math.max(0, bannerTimer - dt);
    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);
    if (paddle.flash > 0) paddle.flash = Math.max(0, paddle.flash - dt);

    // Buff timers
    var prevSlow = buffs.slow > 0;
    if (buffs.wide > 0) {
      buffs.wide = Math.max(0, buffs.wide - dt);
      if (buffs.wide === 0) paddle.targetW = bossActive() ? PADDLE_BOSS_W : PADDLE_BASE_W;
    }
    if (bossT > 0) {
      bossT = Math.max(0, bossT - dt);
      if (bossT === 0) {
        paddle.targetW = buffs.wide > 0 ? PADDLE_WIDE_W : PADDLE_BASE_W;
      }
    }
    if (buffs.fire > 0) buffs.fire = Math.max(0, buffs.fire - dt);
    if (buffs.slow > 0) buffs.slow = Math.max(0, buffs.slow - dt);
    if (prevSlow && buffs.slow === 0) normalizeBallSpeeds();

    // Smooth paddle width transition
    if (Math.abs(paddle.w - paddle.targetW) > 0.5) {
      var prevCenter = paddle.x + paddle.w / 2;
      paddle.w += (paddle.targetW - paddle.w) * Math.min(1, dt * 10);
      paddle.x = Math.max(0, Math.min(W - paddle.w, prevCenter - paddle.w / 2));
    }

    // Keyboard paddle control
    if (keys.left) paddle.x -= PADDLE_SPEED * dt;
    if (keys.right) paddle.x += PADDLE_SPEED * dt;
    paddle.x = Math.max(0, Math.min(W - paddle.w, paddle.x));

    // Update bricks flash
    for (var bi = 0; bi < bricks.length; bi++) {
      if (bricks[bi].hitFlash > 0) bricks[bi].hitFlash = Math.max(0, bricks[bi].hitFlash - dt);
    }

    // Update powerups
    for (var pi = powerups.length - 1; pi >= 0; pi--) {
      var p = powerups[pi];
      p.y += p.vy * dt;
      // Paddle catch
      if (
        p.y + p.h / 2 >= PADDLE_Y &&
        p.y - p.h / 2 <= PADDLE_Y + PADDLE_H &&
        p.x + p.w / 2 >= paddle.x &&
        p.x - p.w / 2 <= paddle.x + paddle.w
      ) {
        applyPowerup(p);
        powerups.splice(pi, 1);
        continue;
      }
      if (p.y - p.h / 2 > H) powerups.splice(pi, 1);
    }

    // Update balls
    for (var i = balls.length - 1; i >= 0; i--) {
      var ball = balls[i];
      if (ball.stuck) {
        ball.x = paddle.x + paddle.w / 2;
        ball.y = PADDLE_Y - ball.r - 1;
        ball.trail = [];
        continue;
      }

      ball.trail.push({ x: ball.x, y: ball.y });
      if (ball.trail.length > 9) ball.trail.shift();

      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;

      // Side walls
      if (ball.x - ball.r < 0) {
        ball.x = ball.r;
        ball.vx = Math.abs(ball.vx);
        sfxWall();
      } else if (ball.x + ball.r > W) {
        ball.x = W - ball.r;
        ball.vx = -Math.abs(ball.vx);
        sfxWall();
      }

      // Ceiling
      if (ball.y - ball.r < 0) {
        ball.y = ball.r;
        ball.vy = Math.abs(ball.vy);
        sfxWall();
      }

      // Paddle bounce
      if (
        ball.vy > 0 &&
        ball.y + ball.r >= PADDLE_Y &&
        ball.y - ball.r <= PADDLE_Y + PADDLE_H &&
        ball.x + ball.r >= paddle.x &&
        ball.x - ball.r <= paddle.x + paddle.w
      ) {
        var hit = (ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2);
        hit = Math.max(-1, Math.min(1, hit));
        var angle = hit * (Math.PI / 2.85);
        var speed = currentBallSpeed();
        ball.vx = Math.sin(angle) * speed;
        ball.vy = -Math.cos(angle) * speed;
        ball.y = PADDLE_Y - ball.r - 0.5;
        paddle.flash = 0.16;
        combo = 0; // combo resets on paddle contact
        sfxPaddle();
        spawnParticles(ball.x, PADDLE_Y, '#4de3ff', 6, 90);
      }

      // Brick collisions
      checkBrickCollisions(ball);

      // Clamp minimum vertical speed to prevent endless horizontal bounces
      var spd = Math.hypot(ball.vx, ball.vy);
      if (spd > 1 && Math.abs(ball.vy) < spd * 0.2) {
        ball.vy = (ball.vy < 0 ? -1 : 1) * spd * 0.25;
        var rem = Math.sqrt(Math.max(1, spd * spd - ball.vy * ball.vy));
        ball.vx = (ball.vx < 0 ? -1 : 1) * rem;
      }

      // Bottom out
      if (ball.y - ball.r > H) {
        balls.splice(i, 1);
      }
    }

    // Level cleared? (checked before life loss so a board-clearing shot
    // on the last ball still advances, even if lives would hit 0)
    var remaining = 0;
    for (var r = 0; r < bricks.length; r++) {
      if (bricks[r].alive) remaining++;
    }
    if (remaining === 0) {
      nextLevel();
      return;
    }

    // All balls lost?
    if (balls.length === 0) {
      lives -= 1;
      sfxLifeLost();
      addShake(0.24, 6);
      updateHud();
      if (lives <= 0) {
        state = 'gameover';
        showOverlay(
          'Game Over',
          'You cleared up to Level ' + level + '. Ready for another run?',
          'Play Again',
          'Final Score: ' + score + ' · Best: ' + highScore
        );
        return;
      }
      buffs.fire = 0;
      buffs.slow = 0;
      resetBallOnPaddle();
    }

    // Update particles / shockwaves / popups
    for (var j = particles.length - 1; j >= 0; j--) {
      var pt = particles[j];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.96;
      pt.vy *= 0.96;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(j, 1);
    }

    for (var k = shockwaves.length - 1; k >= 0; k--) {
      var sw = shockwaves[k];
      sw.life -= dt;
      var prog = 1 - sw.life / sw.maxLife;
      sw.r = 8 + (sw.maxR - 8) * prog;
      if (sw.life <= 0) shockwaves.splice(k, 1);
    }

    for (var m = popups.length - 1; m >= 0; m--) {
      var pop = popups[m];
      pop.y -= 34 * dt;
      pop.life -= dt;
      if (pop.life <= 0) popups.splice(m, 1);
    }
  }

  // Drawing
  function drawRoundRect(x, y, w, h, r) {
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

  function render(now) {
    ctx.save();
    if (shakeTime > 0) {
      var sx = (Math.random() - 0.5) * 2 * shakeMag * (shakeTime / 0.24);
      var sy = (Math.random() - 0.5) * 2 * shakeMag * (shakeTime / 0.24);
      ctx.translate(sx, sy);
    }

    // Background
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#070a1c');
    bg.addColorStop(1, '#0d1330');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle twinkling stars
    var t = (now || 0) * 0.001;
    for (var s = 0; s < stars.length; s++) {
      var st = stars[s];
      var a = 0.2 + 0.35 * (0.5 + 0.5 * Math.sin(t * st.speed + st.phase));
      ctx.fillStyle = 'rgba(210, 224, 255, ' + a.toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle horizontal guide line near paddle
    ctx.strokeStyle = 'rgba(77, 227, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(16, PADDLE_Y + PADDLE_H + 10);
    ctx.lineTo(W - 16, PADDLE_Y + PADDLE_H + 10);
    ctx.stroke();

    // Bricks
    for (var i = 0; i < bricks.length; i++) {
      var b = bricks[i];
      if (!b.alive) continue;

      ctx.save();
      ctx.shadowColor = b.glow;
      ctx.shadowBlur = b.explosive ? 14 : 9;
      ctx.fillStyle = b.hitFlash > 0 ? '#ffffff' : b.color;
      drawRoundRect(b.x, b.y, b.w, b.h, 5);
      ctx.fill();

      // Top highlight sheen
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
      drawRoundRect(b.x + 2, b.y + 2, b.w - 4, 4, 2);
      ctx.fill();

      // Explosive pulse icon
      if (b.explosive) {
        var pulse = 0.65 + 0.35 * Math.sin(t * 7);
        ctx.fillStyle = 'rgba(255, 245, 190, ' + pulse.toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(b.x + b.w / 2, b.y + b.h / 2, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Armor trim & damage cracks
      if (b.armor) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 1.4;
        drawRoundRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, 4);
        ctx.stroke();

        if (b.hp < b.maxHp) {
          ctx.strokeStyle = '#070a1c';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(b.x + b.w * 0.28, b.y + 2);
          ctx.lineTo(b.x + b.w * 0.45, b.y + b.h * 0.55);
          ctx.lineTo(b.x + b.w * 0.64, b.y + b.h - 2);
          if (b.hp === 1 && b.maxHp >= 3) {
            ctx.moveTo(b.x + b.w * 0.72, b.y + 3);
            ctx.lineTo(b.x + b.w * 0.48, b.y + b.h * 0.55);
          }
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Shockwaves
    for (var swi = 0; swi < shockwaves.length; swi++) {
      var sw = shockwaves[swi];
      ctx.save();
      ctx.globalAlpha = Math.max(0, sw.life / sw.maxLife);
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Power-up capsules
    for (var pi = 0; pi < powerups.length; pi++) {
      var p = powerups[pi];
      var spec = POWERUPS[p.type];
      ctx.save();
      ctx.shadowColor = spec.color;
      ctx.shadowBlur = 12;
      ctx.fillStyle = spec.color;
      drawRoundRect(p.x - p.w / 2, p.y - p.h / 2, p.w, p.h, 8);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#05060f';
      ctx.font = '800 11px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.label, p.x, p.y + 0.5);
      ctx.restore();
    }

    // Paddle
    ctx.save();
    var pGrad = ctx.createLinearGradient(paddle.x, PADDLE_Y, paddle.x + paddle.w, PADDLE_Y);
    if (paddle.flash > 0) {
      pGrad.addColorStop(0, '#ffffff');
      pGrad.addColorStop(1, '#4de3ff');
    } else if (bossActive()) {
      var bossShimmer = 0.5 + 0.5 * Math.sin(performance.now() / 110);
      pGrad.addColorStop(0, '#ffd86b');
      pGrad.addColorStop(1, '#ffb84d');
      ctx.shadowColor = 'rgba(255, 216, 107, 0.9)';
    } else if (buffs.wide > 0) {
      pGrad.addColorStop(0, '#4dffb8');
      pGrad.addColorStop(0.5, '#4de3ff');
      pGrad.addColorStop(1, '#4dffb8');
    } else {
      pGrad.addColorStop(0, '#4de3ff');
      pGrad.addColorStop(0.5, '#b8f5ff');
      pGrad.addColorStop(1, '#9b6bff');
    }
    ctx.shadowColor = 'rgba(77, 227, 255, 0.7)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = pGrad;
    drawRoundRect(paddle.x, PADDLE_Y, paddle.w, PADDLE_H, 7);
    ctx.fill();
    ctx.restore();

    // Balls + trails + launch aim line
    var isFire = buffs.fire > 0;
    for (var bi = 0; bi < balls.length; bi++) {
      var ball = balls[bi];

      if (ball.stuck && state === 'playing') {
        var ang = Math.sin(aimPhase) * 0.58;
        ctx.save();
        ctx.strokeStyle = 'rgba(77, 227, 255, 0.5)';
        ctx.setLineDash([4, 5]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ball.x, ball.y - 6);
        ctx.lineTo(ball.x + Math.sin(ang) * 56, ball.y - Math.cos(ang) * 56);
        ctx.stroke();
        ctx.restore();
      }

      // Trail
      for (var ti = 0; ti < ball.trail.length; ti++) {
        var tr = ball.trail[ti];
        var frac = (ti + 1) / (ball.trail.length + 1);
        ctx.fillStyle = isFire
          ? 'rgba(255, 138, 61, ' + (frac * 0.5).toFixed(2) + ')'
          : 'rgba(77, 227, 255, ' + (frac * 0.35).toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, ball.r * frac * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }

      // Ball body
      ctx.save();
      ctx.shadowColor = isFire ? '#ff8a3d' : '#ffd86b';
      ctx.shadowBlur = 16;
      ctx.fillStyle = isFire ? '#ff9b4d' : '#fff8d6';
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Particles
    for (var pti = 0; pti < particles.length; pti++) {
      var pt = particles[pti];
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Score popups
    for (var poi = 0; poi < popups.length; poi++) {
      var pop = popups[poi];
      ctx.save();
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.font = '800 13px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }

    // Active buff pills along top canvas bar
    var activeBuffs = [];
    if (buffs.wide > 0) activeBuffs.push({ label: 'WIDE ' + Math.ceil(buffs.wide) + 's', color: '#4de3ff' });
    if (buffs.fire > 0) activeBuffs.push({ label: 'FIRE ' + Math.ceil(buffs.fire) + 's', color: '#ff8a3d' });
    if (buffs.slow > 0) activeBuffs.push({ label: 'SLOW ' + Math.ceil(buffs.slow) + 's', color: '#4dffb8' });

    if (activeBuffs.length > 0) {
      var bx = 14;
      ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      for (var ab = 0; ab < activeBuffs.length; ab++) {
        var bf = activeBuffs[ab];
        var bw = ctx.measureText(bf.label).width + 16;
        ctx.fillStyle = 'rgba(10, 14, 34, 0.8)';
        drawRoundRect(bx, 12, bw, 22, 11);
        ctx.fill();
        ctx.strokeStyle = bf.color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = bf.color;
        ctx.textAlign = 'center';
        ctx.fillText(bf.label, bx + bw / 2, 23);
        bx += bw + 8;
      }
    }

    // Combo indicator top-right
    if (combo >= 2 && state === 'playing') {
      ctx.save();
      ctx.font = '800 13px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffd86b';
      ctx.fillText('COMBO x' + Math.min(combo, 6), W - 16, 27);
      ctx.restore();
    }

    // Level banner
    if (bannerTimer > 0 && state === 'playing') {
      ctx.save();
      ctx.globalAlpha = Math.min(1, bannerTimer);
      ctx.font = '800 16px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e8ecff';
      ctx.fillText(bannerText, W / 2, H * 0.56);
      ctx.restore();
    }

    // Launch prompt
    var hasStuck = balls.some(function (b) { return b.stuck; });
    if (state === 'playing' && hasStuck) {
      ctx.fillStyle = 'rgba(232, 236, 255, 0.72)';
      ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Click or press Space to launch', W / 2, PADDLE_Y - 34);
    }

    ctx.restore();
  }

  function loop(now) {
    if (!lastTime) lastTime = now;
    var dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    if (state === 'playing') {
      update(dt);
    }
    render(now);
    requestAnimationFrame(loop);
  }

  // Controls
  function movePaddleToClientX(clientX) {
    var rect = canvas.getBoundingClientRect();
    var scaleX = W / rect.width;
    var x = (clientX - rect.left) * scaleX;
    paddle.x = Math.max(0, Math.min(W - paddle.w, x - paddle.w / 2));
  }

  canvas.addEventListener('mousemove', function (e) {
    if (state === 'playing') movePaddleToClientX(e.clientX);
  });

  canvas.addEventListener('click', function () {
    if (state === 'playing') launchStuckBalls();
  });

  canvas.addEventListener('touchstart', function (e) {
    if (state !== 'playing') return;
    e.preventDefault();
    movePaddleToClientX(e.touches[0].clientX);
    launchStuckBalls();
  }, { passive: false });

  canvas.addEventListener('touchmove', function (e) {
    if (state !== 'playing') return;
    e.preventDefault();
    movePaddleToClientX(e.touches[0].clientX);
  }, { passive: false });

  document.addEventListener('keydown', function (e) {
    if (e.repeat) return; // ignore OS key repeat (BUG-BOSS-2)
    if (state === 'playing' && bossT <= 0) handleBossLetter(e.key.toLowerCase());
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      keys.left = true;
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      keys.right = true;
    } else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
      if (state === 'playing' || state === 'paused') {
        e.preventDefault();
        togglePause();
      }
    } else if (e.key === 'm' || e.key === 'M') {
      toggleMute();
    } else if (e.key === ' ' || e.key === 'Enter') {
      if (state === 'idle' || state === 'gameover') {
        e.preventDefault();
        startNewGame();
      } else if (state === 'paused') {
        e.preventDefault();
        togglePause();
      } else if (state === 'playing' && e.key === ' ') {
        e.preventDefault();
        launchStuckBalls();
      }
    }
  });

  document.addEventListener('keyup', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      keys.left = false;
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      keys.right = false;
    }
  });

  // BUG-BOSS-2: un-latch held movement keys and auto-pause on window blur
  window.addEventListener('blur', function () {
    keys.left = false;
    keys.right = false;
    if (state === 'playing') togglePause();
  });

  pauseBtn.addEventListener('click', function () {
    togglePause();
    pauseBtn.blur();
  });

  muteBtn.addEventListener('click', function () {
    toggleMute();
    muteBtn.blur();
  });

  overlayBtn.addEventListener('click', function () {
    if (state === 'paused') togglePause();
    else startNewGame();
  });

  // Test hook
  window.__breakout = {
    state: function () {
      return {
        phase: state,
        score: score,
        highScore: highScore,
        level: level,
        lives: lives,
        combo: combo,
        ballCount: balls.length,
        aliveBricks: bricks.filter(function (b) { return b.alive; }).length,
        powerupCount: powerups.length,
        buffs: { wide: buffs.wide, fire: buffs.fire, slow: buffs.slow },
        paddleW: paddle.w,
        muted: muted,
        bossT: bossT,
      };
    },
    start: startNewGame,
    launch: launchStuckBalls,
    togglePause: togglePause,
    toggleMute: toggleMute,
    step: function (dt) { update(dt || 0.016); render(performance.now()); },
    spawnPowerup: function (type, x, y) {
      spawnPowerupAt(type, x !== undefined ? x : paddle.x + paddle.w / 2, y !== undefined ? y : PADDLE_Y - 12);
    },
    triggerExplosive: function () {
      var exp = bricks.find(function (b) { return b.alive && b.explosive; });
      if (exp) damageBrick(exp, false, false);
    },
    clearAllButOne: function () {
      var kept = false;
      bricks.forEach(function (b) {
        if (!kept && b.alive && !b.explosive) { b.hp = 1; kept = true; }
        else b.alive = false;
      });
    },
    destroyLastBrick: function () {
      var last = bricks.find(function (b) { return b.alive; });
      if (last) damageBrick(last, true, false);
    },
    setLives: function (n) {
      lives = n;
      updateHud();
    },
    dropBall: function () {
      balls.forEach(function (b) { b.x = W / 2; b.y = H + 200; });
    },
    keys: function () { return { left: keys.left, right: keys.right }; },
    boss: activateBoss,
    bossActive: function () { return bossT > 0; },
    resetBoss: function () { bossT = 0; bossIdx = 0; },
  };

  // Init
  seedStars();
  loadHighScore();
  loadMute();
  buildBricks();
  resetBallOnPaddle();
  updateHud();
  requestAnimationFrame(loop);
})();