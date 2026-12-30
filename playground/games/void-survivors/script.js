/* ==========================================================================
   Void Survivors — script.js
   Top-down arena survival shooter. Vanilla JS, IIFE, no modules.
   Move with WASD/arrows (or touch-drag), dash with Space/Shift.
   Guns aim themselves at the nearest threat. Collect gems, level up,
   pick upgrades, and survive the waves.
   ========================================================================== */
(function () {
  'use strict';

  // --------------------------------------------------------------------------
  // DOM
  // --------------------------------------------------------------------------
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var W = canvas.width;   // 720
  var H = canvas.height;  // 540

  var elScore = document.getElementById('score');
  var elWave = document.getElementById('wave');
  var elBest = document.getElementById('best');
  var elHpFill = document.getElementById('hp-fill');
  var elHpText = document.getElementById('hp-text');
  var elXpFill = document.getElementById('xp-fill');
  var elXpText = document.getElementById('xp-text');
  var elHint = document.getElementById('hint');
  var elOverlay = document.getElementById('overlay');
  var elOverlayTitle = document.getElementById('overlay-title');
  var elOverlayText = document.getElementById('overlay-text');
  var elOverlayBest = document.getElementById('overlay-best');
  var elPlayAgain = document.getElementById('play-again');
  var elLevelup = document.getElementById('levelup-overlay');
  var elLevelupSub = document.getElementById('levelup-sub');
  var elChoices = document.getElementById('upgrade-choices');

  // --------------------------------------------------------------------------
  // Constants
  // --------------------------------------------------------------------------
  var BEST_KEY = 'voidSurvivorsBest_v1';
  var WAVE_SECONDS = 25;
  var MAX_ENEMIES = 80;
  var MAX_PARTICLES = 320;

  var ENEMY_TYPES = {
    chaser: { r: 13, speed: 66, speedPerWave: 3, speedCap: 125, hp: 4, hpPerWave: 0.8, dmg: 12, score: 10, gems: 1, color: '#ff5d8f' },
    dart:   { r: 9,  speed: 150, speedPerWave: 4, speedCap: 260, hp: 2, hpPerWave: 0.2, dmg: 8,  score: 15, gems: 1, color: '#ffd86b' },
    tank:   { r: 20, speed: 42, speedPerWave: 1.5, speedCap: 85, hp: 14, hpPerWave: 2, dmg: 22, score: 40, gems: 3, color: '#9b6bff' },
    spitter: { r: 12, speed: 74, speedPerWave: 2.5, speedCap: 140, hp: 5, hpPerWave: 0.6, dmg: 10, score: 20, gems: 2, color: '#ff9d5c' },
    splitter: { r: 16, speed: 58, speedPerWave: 2, speedCap: 110, hp: 9, hpPerWave: 1.2, dmg: 14, score: 25, gems: 2, color: '#7cffb0', splitInto: 2 },
    mote:   { r: 7,  speed: 150, speedPerWave: 5, speedCap: 260, hp: 1, hpPerWave: 0.1, dmg: 6, score: 5, gems: 0, color: '#b9ffdd' }
  };

  // --------------------------------------------------------------------------
  // State
  // --------------------------------------------------------------------------
  var mode = 'ready'; // ready | playing | paused | levelup | over
  var player, enemies, bullets, foes, gems, particles, popups;
  var score, kills, wave, waveTimer, spawnTimer, survived, uidCounter;
  var pendingLevels, choices;
  var best = loadBest();
  var shake = 0;
  var stars = [];
  var keys = {};
  var touchTarget = null;
  var hudCache = {};

  function loadBest() {
    try { return parseInt(localStorage.getItem(BEST_KEY), 10) || 0; } catch (e) { return 0; }
  }
  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) { /* private mode */ }
  }

  function resetState() {
    player = {
      x: W / 2, y: H / 2, r: 13,
      hp: 100, maxHp: 100,
      speed: 230, speedCap: 420,
      fireRate: 3, dmg: 2, shots: 1, shotsCap: 5, pierce: 0, pierceCap: 4,
      magnet: 90, magnetCap: 340,
      crit: 0, critCap: 0.6,
      level: 1, xp: 0,
      aim: -Math.PI / 2,
      fireTimer: 0,
      dashCd: 0, dashCdMax: 2.2, dashTime: 0, dashDx: 0, dashDy: 0,
      faceX: 0, faceY: -1,
      invuln: 0
    };
    enemies = [];
    bullets = [];
    foes = [];
    gems = [];
    particles = [];
    popups = [];
    score = 0;
    kills = 0;
    wave = 1;
    waveTimer = 0;
    spawnTimer = 0.6;
    survived = 0;
    uidCounter = 0;
    pendingLevels = 0;
    choices = [];
    shake = 0;
  }

  function xpNeedFor(level) {
    return 5 + (level - 1) * 4;
  }

  // --------------------------------------------------------------------------
  // Audio (tiny synth blips, created lazily on first user gesture)
  // --------------------------------------------------------------------------
  var audioCtx = null;
  function ensureAudio() {
    if (audioCtx) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    } catch (e) { audioCtx = null; }
  }
  function blip(freq, dur, type, gain, slide) {
    if (!audioCtx) return;
    try {
      var t = audioCtx.currentTime;
      var osc = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      osc.type = type || 'square';
      osc.frequency.setValueAtTime(freq, t);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
      g.gain.setValueAtTime(gain || 0.04, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch (e) { /* ignore */ }
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------
  var MOVE_KEYS = {
    arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down',
    arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right'
  };

  document.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    // Pause toggle must work in both directions, even while paused.
    // BUG-VOID-1: guard against OS key-repeat before toggling, else holding
    // P auto-repeats ~30/s and flickers pause on/off.
    if (!e.repeat && (k === 'p' || k === 'escape') && (mode === 'playing' || mode === 'paused')) { togglePause(); return; }
    // While paused, no keys may be latched (prevents drift on resume).
    if (mode === 'paused') return;
    // OS key-repeat must not re-latch keys (drift on resume).
    if (e.repeat) return;
    if (MOVE_KEYS[k] || k === ' ' || k === 'shift') {
      // BUG-VOID-2: preventDefault unconditionally (not just while playing/
      // ready). In `over` mode Space restarts the game (below), so a reflexive
      // Space press would otherwise scroll the page — same class as BUG-ORBIT-2.
      e.preventDefault();
    }
    keys[k] = true;
    ensureAudio();
    if (mode === 'ready') { startGame(); return; }
    if (mode === 'over' && (k === ' ' || k === 'enter')) { resetAndHide(); return; }
    if (mode === 'playing' && (k === ' ' || k === 'shift')) tryDash();
  });

  document.addEventListener('keyup', function (e) {
    keys[e.key.toLowerCase()] = false;
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && mode === 'playing') togglePause();
  });
  window.addEventListener('blur', function () {
    if (mode === 'playing') togglePause();
  });

  function canvasPoint(clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (W / rect.width),
      y: (clientY - rect.top) * (H / rect.height)
    };
  }

  canvas.addEventListener('touchstart', function (e) {
    e.preventDefault();
    ensureAudio();
    if (mode === 'ready') { startGame(); return; }
    var t = e.changedTouches[0];
    touchTarget = canvasPoint(t.clientX, t.clientY);
  }, { passive: false });

  canvas.addEventListener('touchmove', function (e) {
    e.preventDefault();
    var t = e.changedTouches[0];
    touchTarget = canvasPoint(t.clientX, t.clientY);
  }, { passive: false });

  canvas.addEventListener('touchend', function (e) {
    e.preventDefault();
    if (e.touches.length === 0) touchTarget = null;
  }, { passive: false });

  canvas.addEventListener('click', function () {
    ensureAudio();
    if (mode === 'ready') startGame();
    else if (mode === 'playing') tryDash();
  });

  elPlayAgain.addEventListener('click', function () {
    ensureAudio();
    resetAndHide();
  });

  function moveInput() {
    var dx = 0, dy = 0;
    if (keys.arrowleft || keys.a) dx -= 1;
    if (keys.arrowright || keys.d) dx += 1;
    if (keys.arrowup || keys.w) dy -= 1;
    if (keys.arrowdown || keys.s) dy += 1;
    if (dx === 0 && dy === 0 && touchTarget) {
      var tdx = touchTarget.x - player.x;
      var tdy = touchTarget.y - player.y;
      var td = Math.hypot(tdx, tdy);
      if (td > 14) { dx = tdx / td; dy = tdy / td; }
    }
    var len = Math.hypot(dx, dy);
    if (len > 0) { dx /= len; dy /= len; }
    return { dx: dx, dy: dy };
  }

  // --------------------------------------------------------------------------
  // Game flow
  // --------------------------------------------------------------------------
  function startGame() {
    mode = 'playing';
    elHint.classList.add('hidden');
    blip(520, 0.12, 'triangle', 0.05, 240);
  }

  function togglePause() {
    if (mode === 'playing') {
      mode = 'paused';
      // Drop any latched keys: blur/visibilitychange pause without delivering
      // keyup, so a key held while alt-tabbing away would otherwise keep
      // drifting the ship after resume.
      keys = {};
      blip(300, 0.1, 'sine', 0.04, -80);
    } else if (mode === 'paused') {
      mode = 'playing';
      blip(500, 0.1, 'sine', 0.04, 140);
    }
  }

  function resetAndHide() {
    // BUG-VOID-3: a mouse click on Play Again leaves the button focused.
    // In `ready` mode Enter then runs startGame() AND native button
    // activation re-fires this handler, instantly cancelling the start.
    // Drop focus so keyboard Enter can start the game.
    if (document.activeElement === elPlayAgain) elPlayAgain.blur();
    resetState();
    elOverlay.classList.add('hidden');
    elLevelup.classList.add('hidden');
    elHint.classList.remove('hidden');
    mode = 'ready';
    syncHud(true);
  }

  function gameOver() {
    mode = 'over';
    var isBest = score > best;
    if (isBest) { best = score; saveBest(best); }
    elOverlayTitle.textContent = isBest ? 'New Best!' : 'Overrun';
    elOverlayText.textContent = 'You survived ' + Math.floor(survived) + 's through wave ' + wave +
      ' and shredded ' + kills + ' invaders for ' + score + ' points.';
    elOverlayBest.textContent = 'Best score: ' + best;
    elOverlay.classList.remove('hidden');
    blip(180, 0.5, 'sawtooth', 0.06, -140);
    syncHud(true);
  }

  // --------------------------------------------------------------------------
  // Spawning
  // --------------------------------------------------------------------------
  function makeEnemy(type, x, y) {
    var def = ENEMY_TYPES[type];
    var hp = Math.round(def.hp + def.hpPerWave * (wave - 1));
    return {
      uid: ++uidCounter,
      type: type,
      x: x, y: y,
      r: def.r,
      speed: Math.min(def.speedCap, def.speed + def.speedPerWave * (wave - 1)),
      hp: hp,
      maxHp: hp,
      dmg: def.dmg,
      score: def.score,
      gems: def.gems,
      color: def.color,
      phase: Math.random() * Math.PI * 2,
      hitFlash: 0,
      fireCd: 1.2 + Math.random() * 1.2
    };
  }

  function spawnMinion(type, x, y) {
    if (enemies.length >= MAX_ENEMIES) return;
    var def = ENEMY_TYPES[type];
    var a = Math.random() * Math.PI * 2;
    var dist = def.r + 6 + Math.random() * 12;
    enemies.push(makeEnemy(type, x + Math.cos(a) * dist, y + Math.sin(a) * dist));
  }

  function spawnEnemy(forceType) {
    if (enemies.length >= MAX_ENEMIES) return;
    var type = forceType;
    if (!type) {
      var roll = Math.random();
      if (wave >= 5 && roll < 0.1) type = 'splitter';
      else if (wave >= 3 && roll < 0.22) type = 'tank';
      else if (wave >= 4 && roll < 0.36) type = 'spitter';
      else if (wave >= 2 && roll < 0.6) type = 'dart';
      else type = 'chaser';
    }
    var def = ENEMY_TYPES[type];
    // Spawn just outside a random edge.
    var edge = Math.floor(Math.random() * 4);
    var x, y;
    if (edge === 0) { x = Math.random() * W; y = -def.r - 4; }
    else if (edge === 1) { x = W + def.r + 4; y = Math.random() * H; }
    else if (edge === 2) { x = Math.random() * W; y = H + def.r + 4; }
    else { x = -def.r - 4; y = Math.random() * H; }
    enemies.push(makeEnemy(type, x, y));
  }

  function currentSpawnInterval() {
    return Math.max(0.28, 1.5 - (wave - 1) * 0.12);
  }

  // --------------------------------------------------------------------------
  // Combat helpers
  // --------------------------------------------------------------------------
  function nearestEnemy() {
    var bestD = Infinity, target = null;
    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i];
      var d = (e.x - player.x) * (e.x - player.x) + (e.y - player.y) * (e.y - player.y);
      if (d < bestD) { bestD = d; target = e; }
    }
    return target;
  }

  function tryDash() {
    if (player.dashCd > 0 || player.dashTime > 0) return;
    var mv = moveInput();
    var dx = mv.dx, dy = mv.dy;
    if (dx === 0 && dy === 0) {
      // No movement input: dash in the direction we were last moving/facing.
      // Never fall back to player.aim — guns auto-aim at the nearest enemy,
      // which would always fling the player straight into the closest threat.
      dx = player.faceX; dy = player.faceY;
      var m = Math.sqrt(dx * dx + dy * dy);
      if (m < 0.001) { dx = Math.cos(player.aim); dy = Math.sin(player.aim); m = 1; }
      dx /= m; dy /= m;
    }
    player.dashDx = dx;
    player.dashDy = dy;
    player.dashTime = 0.16;
    player.dashCd = player.dashCdMax;
    burst(player.x, player.y, '#4de3ff', 10, 160);
    blip(760, 0.1, 'sine', 0.05, 300);
  }

  function fire() {
    var target = nearestEnemy();
    if (!target) return;
    var ang = Math.atan2(target.y - player.y, target.x - player.x);
    player.aim = ang;
    var n = player.shots;
    var spread = 0.16 * (n - 1);
    for (var i = 0; i < n; i++) {
      var a = ang - spread / 2 + (n > 1 ? (spread * i) / (n - 1) : 0);
      var crit = player.crit > 0 && Math.random() < player.crit;
      bullets.push({
        x: player.x + Math.cos(a) * (player.r + 4),
        y: player.y + Math.sin(a) * (player.r + 4),
        vx: Math.cos(a) * 500,
        vy: Math.sin(a) * 500,
        r: crit ? 4.5 : 3.5,
        life: 0.95,
        dmg: crit ? player.dmg * 2.5 : player.dmg,
        crit: crit,
        pierceLeft: player.pierce,
        hitIds: {}
      });
    }
    blip(340 + Math.random() * 60, 0.05, 'square', 0.018, -120);
  }

  function killEnemy(e, idx) {
    enemies.splice(idx, 1);
    kills++;
    score += e.score;
    popup(e.x, e.y, '+' + e.score, e.color);
    burst(e.x, e.y, e.color, e.type === 'tank' ? 26 : 12, e.type === 'tank' ? 260 : 170);
    for (var g = 0; g < e.gems; g++) {
      var a = Math.random() * Math.PI * 2;
      var sp = 40 + Math.random() * 60;
      gems.push({
        x: e.x, y: e.y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: 5, spin: Math.random() * Math.PI
      });
    }
    shake = Math.min(10, shake + (e.type === 'tank' ? 6 : 2));
    var splitInto = ENEMY_TYPES[e.type] ? (ENEMY_TYPES[e.type].splitInto || 0) : 0;
    for (var s = 0; s < splitInto; s++) spawnMinion('mote', e.x, e.y);
    blip(e.type === 'tank' ? 120 : 220, 0.18, 'sawtooth', 0.05, -80);
  }

  function damagePlayer(amount, force) {
    if (mode !== 'playing') return;
    if (!force && (player.invuln > 0 || player.dashTime > 0)) return;
    player.hp -= amount;
    player.invuln = 0.7;
    shake = Math.min(12, shake + 5);
    popup(player.x, player.y - 20, '-' + amount, '#ff5d8f');
    burst(player.x, player.y, '#ff5d8f', 10, 180);
    blip(140, 0.2, 'square', 0.06, -60);
    if (player.hp <= 0) {
      player.hp = 0;
      gameOver();
    }
  }

  function gainXp(n) {
    player.xp += n;
    while (player.xp >= xpNeedFor(player.level)) {
      player.xp -= xpNeedFor(player.level);
      player.level++;
      pendingLevels++;
    }
    if (pendingLevels > 0 && mode === 'playing') showLevelUp();
  }

  // --------------------------------------------------------------------------
  // Upgrades
  // --------------------------------------------------------------------------
  var UPGRADE_POOL = [
    { name: 'Rapid Fire', desc: '+25% fire rate', ok: function () { return player.fireRate < 12; }, apply: function () { player.fireRate = Math.min(12, player.fireRate * 1.25); } },
    { name: 'Heavy Rounds', desc: '+1 bullet damage', ok: function () { return true; }, apply: function () { player.dmg += 1; } },
    { name: 'Split Shot', desc: '+1 extra bullet', ok: function () { return player.shots < player.shotsCap; }, apply: function () { player.shots = Math.min(player.shotsCap, player.shots + 1); } },
    { name: 'Overclocked Boots', desc: '+14% move speed', ok: function () { return player.speed < player.speedCap; }, apply: function () { player.speed = Math.min(player.speedCap, player.speed * 1.14); } },
    { name: 'Piercing Rounds', desc: 'Bullets pierce +1 enemy', ok: function () { return player.pierce < player.pierceCap; }, apply: function () { player.pierce = Math.min(player.pierceCap, player.pierce + 1); } },
    { name: 'Nano Repair', desc: 'Restore 45 HP', ok: function () { return player.hp < player.maxHp; }, apply: function () { player.hp = Math.min(player.maxHp, player.hp + 45); } },
    { name: 'Magnet Core', desc: '+50% gem pickup range', ok: function () { return player.magnet < player.magnetCap; }, apply: function () { player.magnet = Math.min(player.magnetCap, player.magnet * 1.5); } },
    { name: 'Precision Optics', desc: '+10% crit chance (crits hit 2.5x)', ok: function () { return player.crit < player.critCap; }, apply: function () { player.crit = Math.min(player.critCap, player.crit + 0.1); } },
    { name: 'Reinforced Hull', desc: '+20 max HP, heal 20', ok: function () { return true; }, apply: function () { player.maxHp += 20; player.hp = Math.min(player.maxHp, player.hp + 20); } },
    { name: 'Phase Capacitor', desc: '-18% dash cooldown', ok: function () { return player.dashCdMax > 1.0; }, apply: function () { player.dashCdMax *= 0.82; } }
  ];

  function showLevelUp() {
    mode = 'levelup';
    // Pick 3 distinct available upgrades.
    var available = UPGRADE_POOL.filter(function (u) { return u.ok(); });
    choices = [];
    var poolCopy = available.slice();
    while (choices.length < 3 && poolCopy.length) {
      var i = Math.floor(Math.random() * poolCopy.length);
      choices.push(poolCopy.splice(i, 1)[0]);
    }
    elLevelupSub.textContent = 'Level ' + player.level + ' — choose an upgrade';
    elChoices.innerHTML = '';
    choices.forEach(function (u, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade-btn';
      btn.setAttribute('data-index', String(idx));
      var name = document.createElement('span');
      name.className = 'upgrade-btn-name';
      name.textContent = u.name;
      var desc = document.createElement('span');
      desc.className = 'upgrade-btn-desc';
      desc.textContent = u.desc;
      btn.appendChild(name);
      btn.appendChild(desc);
      btn.addEventListener('click', function () { chooseUpgrade(idx); });
      elChoices.appendChild(btn);
    });
    elLevelup.classList.remove('hidden');
    blip(660, 0.25, 'triangle', 0.06, 220);
  }

  function chooseUpgrade(idx) {
    if (mode !== 'levelup' || !choices[idx]) return;
    choices[idx].apply();
    pendingLevels--;
    blip(880, 0.12, 'sine', 0.05, 160);
    if (pendingLevels > 0) {
      showLevelUp();
    } else {
      choices = [];
      elLevelup.classList.add('hidden');
      mode = 'playing';
    }
  }

  // --------------------------------------------------------------------------
  // Particles + popups
  // --------------------------------------------------------------------------
  function burst(x, y, color, count, speed) {
    for (var i = 0; i < count; i++) {
      if (particles.length >= MAX_PARTICLES) break;
      var a = Math.random() * Math.PI * 2;
      var sp = speed * (0.3 + Math.random() * 0.7);
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.5 + Math.random() * 0.35,
        maxLife: 0.85,
        size: 1.5 + Math.random() * 2.5,
        color: color
      });
    }
  }

  function popup(x, y, text, color) {
    if (popups.length > 40) popups.shift();
    popups.push({ x: x, y: y, text: text, color: color, life: 0.9 });
  }

  // --------------------------------------------------------------------------
  // Update
  // --------------------------------------------------------------------------
  function update(dt) {
    survived += dt;
    shake = Math.max(0, shake - dt * 30);

    // Wave progression.
    waveTimer += dt;
    if (waveTimer >= WAVE_SECONDS) {
      waveTimer = 0;
      wave++;
      score += wave * 5;
      popup(W / 2, H / 2 - 60, 'WAVE ' + wave, '#4de3ff');
      blip(440, 0.3, 'triangle', 0.05, 180);
    }

    // Spawning.
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnTimer = currentSpawnInterval();
      spawnEnemy();
      if (wave >= 4 && Math.random() < 0.3) spawnEnemy();
    }

    // --- Player ---
    player.invuln = Math.max(0, player.invuln - dt);
    player.dashCd = Math.max(0, player.dashCd - dt);
    var mv = moveInput();
    if (player.dashTime > 0) {
      player.dashTime -= dt;
      player.x += player.dashDx * 900 * dt;
      player.y += player.dashDy * 900 * dt;
      if (particles.length < MAX_PARTICLES) {
        particles.push({ x: player.x, y: player.y, vx: 0, vy: 0, life: 0.25, maxLife: 0.25, size: 8, color: '#4de3ff' });
      }
    } else {
      player.x += mv.dx * player.speed * dt;
      player.y += mv.dy * player.speed * dt;
      if (mv.dx !== 0 || mv.dy !== 0) { player.faceX = mv.dx; player.faceY = mv.dy; }
    }
    player.x = Math.max(player.r, Math.min(W - player.r, player.x));
    player.y = Math.max(player.r, Math.min(H - player.r, player.y));

    // Auto-fire at nearest threat.
    player.fireTimer -= dt;
    if (player.fireTimer <= 0 && enemies.length) {
      fire();
      player.fireTimer = 1 / player.fireRate;
    }

    // --- Bullets ---
    for (var bi = bullets.length - 1; bi >= 0; bi--) {
      var b = bullets[bi];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) {
        bullets.splice(bi, 1);
        continue;
      }
      for (var ei = enemies.length - 1; ei >= 0; ei--) {
        var e = enemies[ei];
        if (b.hitIds[e.uid]) continue;
        var dx = e.x - b.x, dy = e.y - b.y;
        var rr = e.r + b.r;
        if (dx * dx + dy * dy <= rr * rr) {
          e.hp -= b.dmg;
          e.hitFlash = 0.08;
          b.hitIds[e.uid] = true;
          if (b.crit) popup(e.x, e.y - e.r - 10, 'CRIT!', '#ffd86b');
          burst(b.x, b.y, b.crit ? '#ffd86b' : '#e8ecff', b.crit ? 6 : 3, 110);
          if (e.hp <= 0) {
            killEnemy(e, ei);
          }
          if (b.pierceLeft > 0) {
            b.pierceLeft--;
          } else {
            bullets.splice(bi, 1);
          }
          break;
        }
      }
    }

    // --- Enemies ---
    for (var i = 0; i < enemies.length; i++) {
      var en = enemies[i];
      en.hitFlash = Math.max(0, en.hitFlash - dt);
      var tx = player.x - en.x, ty = player.y - en.y;
      var d = Math.hypot(tx, ty) || 1;
      var vx = (tx / d) * en.speed;
      var vy = (ty / d) * en.speed;
      if (en.type === 'dart') {
        // Sine-wave strafe perpendicular to the chase vector.
        en.phase += dt * 6;
        var sway = Math.sin(en.phase) * en.speed * 0.6;
        vx += (-ty / d) * sway;
        vy += (tx / d) * sway;
      } else if (en.type === 'spitter') {
        // Ranged kiter: holds ~190px and fires plasma bolts at the player.
        var want = 190;
        if (d < want - 30) { vx = -(tx / d) * en.speed; vy = -(ty / d) * en.speed; }
        else if (d < want + 30) {
          vx = (-ty / d) * en.speed * 0.8;
          vy = (tx / d) * en.speed * 0.8;
        } else { vx *= 0.4; vy *= 0.4; }
        en.fireCd -= dt;
        if (en.fireCd <= 0 && d < 360) {
          en.fireCd = 2.1 + Math.random() * 0.9;
          foes.push({ x: en.x, y: en.y, vx: (tx / d) * 250, vy: (ty / d) * 250, r: 5, life: 3.2, dmg: en.dmg });
          blip(260, 0.08, 'sawtooth', 0.02, -60);
        }
      }
      en.x += vx * dt;
      en.y += vy * dt;

      // Gentle separation so packs don't stack into one blob.
      for (var j = i + 1; j < enemies.length; j++) {
        var o = enemies[j];
        var sx = o.x - en.x, sy = o.y - en.y;
        var minD = en.r + o.r;
        var sd = sx * sx + sy * sy;
        if (sd > 0 && sd < minD * minD) {
          var sl = Math.sqrt(sd);
          var push = ((minD - sl) / sl) * 0.5;
          en.x -= sx * push * 0.5;
          en.y -= sy * push * 0.5;
          o.x += sx * push * 0.5;
          o.y += sy * push * 0.5;
        }
      }

      // Contact damage.
      var pdx = player.x - en.x, pdy = player.y - en.y;
      var pr = en.r + player.r - 2;
      if (pdx * pdx + pdy * pdy <= pr * pr) {
        damagePlayer(en.dmg, false);
        if (mode !== 'playing') return;
      }
    }

    // --- Enemy plasma ---
    for (var fi = foes.length - 1; fi >= 0; fi--) {
      var f = foes[fi];
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.life -= dt;
      if (f.life <= 0 || f.x < -20 || f.x > W + 20 || f.y < -20 || f.y > H + 20) {
        foes.splice(fi, 1);
        continue;
      }
      var fdx = player.x - f.x, fdy = player.y - f.y;
      var fr = f.r + player.r;
      if (fdx * fdx + fdy * fdy <= fr * fr) {
        foes.splice(fi, 1);
        damagePlayer(f.dmg, false);
        if (mode !== 'playing') return;
      }
    }

    // --- Gems ---
    for (var gi = gems.length - 1; gi >= 0; gi--) {
      var g = gems[gi];
      g.spin += dt * 4;
      g.vx *= 0.92;
      g.vy *= 0.92;
      var gdx = player.x - g.x, gdy = player.y - g.y;
      var gd = Math.hypot(gdx, gdy) || 1;
      if (gd < player.magnet) {
        var pull = 620 * dt;
        g.vx += (gdx / gd) * pull;
        g.vy += (gdy / gd) * pull;
      }
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      if (gd < player.r + g.r + 4) {
        gems.splice(gi, 1);
        gainXp(1);
        blip(980, 0.06, 'sine', 0.03, 240);
        if (mode !== 'playing') return; // level-up overlay takes over
      }
    }

    // --- Particles / popups ---
    for (var pi = particles.length - 1; pi >= 0; pi--) {
      var p = particles[pi];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      if (p.life <= 0) particles.splice(pi, 1);
    }
    for (var qi = popups.length - 1; qi >= 0; qi--) {
      var pp = popups[qi];
      pp.life -= dt;
      pp.y -= 34 * dt;
      if (pp.life <= 0) popups.splice(qi, 1);
    }
  }

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------
  function makeStars() {
    stars = [];
    for (var i = 0; i < 90; i++) {
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: Math.random() < 0.85 ? 1 : 1.8,
        a: 0.25 + Math.random() * 0.5
      });
    }
  }

  function render() {
    ctx.save();
    if (shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    // Background.
    ctx.fillStyle = '#070a18';
    ctx.fillRect(-12, -12, W + 24, H + 24);

    // Starfield.
    for (var si = 0; si < stars.length; si++) {
      var st = stars[si];
      ctx.globalAlpha = st.a;
      ctx.fillStyle = '#cdd6ff';
      ctx.fillRect(st.x, st.y, st.r, st.r);
    }
    ctx.globalAlpha = 1;

    // Arena grid.
    ctx.strokeStyle = 'rgba(120, 140, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var gx = 60; gx < W; gx += 60) { ctx.moveTo(gx, 0); ctx.lineTo(gx, H); }
    for (var gy = 60; gy < H; gy += 60) { ctx.moveTo(0, gy); ctx.lineTo(W, gy); }
    ctx.stroke();

    // Gems.
    for (var gi = 0; gi < gems.length; gi++) {
      var g = gems[gi];
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.spin);
      ctx.fillStyle = '#4de3ff';
      ctx.shadowColor = '#4de3ff';
      ctx.shadowBlur = 10;
      ctx.fillRect(-g.r + 1, -g.r + 1, (g.r - 1) * 2, (g.r - 1) * 2);
      ctx.restore();
    }

    // Bullets.
    for (var bi = 0; bi < bullets.length; bi++) {
      var b = bullets[bi];
      ctx.fillStyle = b.crit ? '#ffd86b' : '#e8ecff';
      ctx.shadowColor = b.crit ? '#ffd86b' : '#4de3ff';
      ctx.shadowBlur = b.crit ? 12 : 8;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // Enemy plasma.
    for (var fi = 0; fi < foes.length; fi++) {
      var f = foes[fi];
      ctx.fillStyle = '#ff9d5c';
      ctx.shadowColor = '#ff9d5c';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // Enemies.
    for (var ei = 0; ei < enemies.length; ei++) {
      var e = enemies[ei];
      ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : e.color;
      ctx.shadowColor = e.color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      // Class ring: spitters get a charge ring, splitters a broken ring.
      if (e.type === 'spitter') {
        ctx.strokeStyle = 'rgba(255, 216, 107, 0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r + 4, 0, Math.PI * 2);
        ctx.stroke();
      } else if (e.type === 'splitter') {
        ctx.strokeStyle = 'rgba(124, 255, 176, 0.8)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r + 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // Eye toward the player.
      var ex = player.x - e.x, ey = player.y - e.y;
      var el = Math.hypot(ex, ey) || 1;
      ctx.fillStyle = '#070a18';
      ctx.beginPath();
      ctx.arc(e.x + (ex / el) * e.r * 0.4, e.y + (ey / el) * e.r * 0.4, Math.max(2, e.r * 0.22), 0, Math.PI * 2);
      ctx.fill();
      // HP bar when damaged.
      if (e.hp < e.maxHp) {
        var bw = e.r * 2;
        ctx.fillStyle = 'rgba(5, 6, 15, 0.7)';
        ctx.fillRect(e.x - e.r, e.y - e.r - 8, bw, 4);
        ctx.fillStyle = '#7cffb0';
        ctx.fillRect(e.x - e.r, e.y - e.r - 8, bw * Math.max(0, e.hp / e.maxHp), 4);
      }
    }

    // Player (triangle ship aimed at target; blink while invulnerable).
    var blink = player.invuln > 0 && Math.floor(player.invuln * 12) % 2 === 0;
    if (mode !== 'over' && !blink) {
      ctx.save();
      ctx.translate(player.x, player.y);
      ctx.rotate(player.aim);
      ctx.fillStyle = player.dashTime > 0 ? '#9bf0ff' : '#4de3ff';
      ctx.shadowColor = '#4de3ff';
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.moveTo(player.r + 5, 0);
      ctx.lineTo(-player.r * 0.8, player.r * 0.75);
      ctx.lineTo(-player.r * 0.35, 0);
      ctx.lineTo(-player.r * 0.8, -player.r * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.shadowBlur = 0;

      // Dash cooldown ring.
      if (player.dashCd > 0) {
        ctx.strokeStyle = 'rgba(77, 227, 255, 0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(player.x, player.y, player.r + 7, -Math.PI / 2,
          -Math.PI / 2 + (1 - player.dashCd / player.dashCdMax) * Math.PI * 2);
        ctx.stroke();
      }
    }

    // Particles.
    for (var pi = 0; pi < particles.length; pi++) {
      var p = particles[pi];
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // Popups.
    ctx.textAlign = 'center';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    for (var qi = 0; qi < popups.length; qi++) {
      var pp = popups[qi];
      ctx.globalAlpha = Math.max(0, Math.min(1, pp.life / 0.9));
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, pp.x, pp.y);
    }
    ctx.globalAlpha = 1;

    // Ready-mode prompt.
    if (mode === 'ready') {
      ctx.fillStyle = 'rgba(5, 6, 15, 0.55)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#e8ecff';
      ctx.font = '800 30px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('VOID SURVIVORS', W / 2, H / 2 - 30);
      ctx.font = '600 16px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = '#8a93c4';
      ctx.fillText('Press any key or tap to start', W / 2, H / 2 + 6);
      ctx.font = '500 13px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('WASD / arrows to move · Space to dash · P pause · guns aim themselves', W / 2, H / 2 + 34);
    }

    // Paused overlay.
    if (mode === 'paused') {
      ctx.fillStyle = 'rgba(5, 6, 15, 0.6)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#e8ecff';
      ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('PAUSED', W / 2, H / 2 - 8);
      ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = '#8a93c4';
      ctx.fillText('Press P or Esc to resume', W / 2, H / 2 + 22);
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // HUD
  // --------------------------------------------------------------------------
  function syncHud(force) {
    var hpPct = Math.max(0, Math.round((player.hp / player.maxHp) * 100));
    var xpPct = Math.max(0, Math.min(100, Math.round((player.xp / xpNeedFor(player.level)) * 100)));
    var vals = {
      score: String(score),
      wave: String(wave),
      best: String(best),
      hp: hpPct + '%',
      xp: 'Lv ' + player.level
    };
    if (force || hudCache.score !== vals.score) { elScore.textContent = vals.score; hudCache.score = vals.score; }
    if (force || hudCache.wave !== vals.wave) { elWave.textContent = vals.wave; hudCache.wave = vals.wave; }
    if (force || hudCache.best !== vals.best) { elBest.textContent = vals.best; hudCache.best = vals.best; }
    if (force || hudCache.hp !== vals.hp) {
      elHpFill.style.width = hpPct + '%';
      elHpFill.classList.toggle('is-low', hpPct <= 30);
      elHpText.textContent = vals.hp;
      hudCache.hp = vals.hp;
    }
    elXpFill.style.width = xpPct + '%';
    if (force || hudCache.xp !== vals.xp) {
      elXpText.textContent = vals.xp;
      hudCache.xp = vals.xp;
    }
  }

  // --------------------------------------------------------------------------
  // Main loop
  // --------------------------------------------------------------------------
  var lastTime = 0;
  function loop(t) {
    if (!lastTime) lastTime = t;
    var dt = Math.min(0.05, (t - lastTime) / 1000);
    lastTime = t;
    if (mode === 'playing') update(dt);
    render();
    syncHud(false);
    requestAnimationFrame(loop);
  }

  // --------------------------------------------------------------------------
  // Boot
  // --------------------------------------------------------------------------
  resetState();
  makeStars();
  syncHud(true);
  requestAnimationFrame(loop);

  // --------------------------------------------------------------------------
  // Test hook (used by smoke-void-survivors.js)
  // --------------------------------------------------------------------------
  window.__voidSurvivors = {
    state: function () {
      return {
        mode: mode,
        hp: player.hp, maxHp: player.maxHp,
        score: score, best: best,
        wave: wave, level: player.level,
        xp: player.xp, xpNeed: xpNeedFor(player.level),
        kills: kills, survived: survived,
        enemies: enemies.length, bullets: bullets.length, gems: gems.length, foes: foes.length,
        fireRate: player.fireRate, dmg: player.dmg, shots: player.shots,
        speed: player.speed, pierce: player.pierce, magnet: player.magnet,
        crit: player.crit,
        dashCd: player.dashCd, dashCdMax: player.dashCdMax,
        pendingLevels: pendingLevels
      };
    },
    start: function () { if (mode === 'ready') startGame(); },
    pause: function () { if (mode === 'playing') togglePause(); },
    resume: function () { if (mode === 'paused') togglePause(); },
    reset: resetAndHide,
    spawn: function (type) { spawnEnemy(type || 'chaser'); },
    hurt: function (n) { damagePlayer(n || 1, true); },
    addXp: function (n) { gainXp(n || 1); },
    keysPressed: function () { return Object.keys(keys); },
    chooseUpgrade: chooseUpgrade
  };
})();