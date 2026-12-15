// Magnet Rush — 60-second pellet-vacuum arcade game.
// Steer a magnet with the pointer; it pulls in gold pellets automatically.
// Hold Space (or the on-screen REPEL button) to flip polarity and shove
// red bombs away — but bombs caught in attract range cost a life.
(function () {
  'use strict';

  var W = 480;
  var H = 540;
  var ROUND_TIME = 60;
  var START_LIVES = 3;
  var MAG_R = 95;          // visual/attract radius of the magnet field
  var MAG_LERP = 0.25;     // magnet follow smoothing per 16ms tick
  var MAGNET_R = 11;       // magnet core radius
  var PULL = 2600;         // attract force scale
  var REPEL = 2200;        // repel force scale
  var PELLET_CAP = 12;
  var BOMB_CAP = 5;
  var PELLET_LIFE = 14;    // seconds before a pellet fades away
  var COMBO_WINDOW = 2.2;  // seconds between pickups to keep a combo alive
  var INVULN_TIME = 1.5;
  var SAVE_KEY = 'magnetRushBest_v1';

  var SPAWN_PELLET = 1.1;
  var SPAWN_BOMB = 2.6;
  var SPAWN_BONUS = 7;
  var SURGE_EVERY = 12;

  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var boardWrap = document.getElementById('board-wrap');
  var scoreEl = document.getElementById('score-value');
  var bestEl = document.getElementById('best-value');
  var livesEl = document.getElementById('lives-value');
  var comboEl = document.getElementById('combo-badge');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayButton = document.getElementById('overlay-button');

  var state = {
    score: 0,
    best: 0,
    timeLeft: ROUND_TIME,
    lives: START_LIVES,
    phase: 'ready', // ready | playing | over
    combo: 0,
    comboTimer: 0,
    invuln: 0,
    overReason: '',
    beatBest: false,
    magnet: { x: W / 2, y: H / 2, r: MAGNET_R, repel: false },
    target: { x: W / 2, y: H / 2 },
    pellets: [],
    spawnPellet: SPAWN_PELLET,
    spawnBomb: SPAWN_BOMB,
    spawnBonus: SPAWN_BONUS,
    surgeTimer: SURGE_EVERY,
    elapsed: 0,
    shakeT: 0
  };

  // ---------------------------------------------------------------- audio
  var audioCtx = null;
  function beep(freq, dur, type, gain) {
    try {
      if (!audioCtx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var t = audioCtx.currentTime;
      var osc = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      osc.type = type || 'square';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(gain || 0.06, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.1));
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + (dur || 0.1) + 0.02);
    } catch (e) { /* audio is optional */ }
  }

  // ---------------------------------------------------------------- save
  function loadBest() {
    try {
      var v = parseInt(localStorage.getItem(SAVE_KEY) || '0', 10);
      return isFinite(v) && v > 0 ? v : 0;
    } catch (e) { return 0; }
  }

  function saveBest() {
    try { localStorage.setItem(SAVE_KEY, String(state.best)); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- spawning
  function rand(min, max) { return min + Math.random() * (max - min); }

  function edgePoint() {
    // spawn just inside a random edge
    var side = Math.floor(Math.random() * 4);
    if (side === 0) return { x: rand(20, W - 20), y: -12 };
    if (side === 1) return { x: rand(20, W - 20), y: H + 12 };
    if (side === 2) return { x: -12, y: rand(20, H - 20) };
    return { x: W + 12, y: rand(20, H - 20) };
  }

  function countKind(kind) {
    var n = 0;
    for (var i = 0; i < state.pellets.length; i++) {
      if (state.pellets[i].kind === kind) n++;
    }
    return n;
  }

  function spawnPellet(x, y, kind) {
    var p = x === undefined ? edgePoint() : { x: x, y: y };
    var v = edgePoint();
    state.pellets.push({
      kind: kind || 'gold',
      x: p.x,
      y: p.y,
      vx: (v.x - p.x) * 0.02, // gentle drift toward the board
      vy: (v.y - p.y) * 0.02,
      age: 0
    });
  }

  function spawnBombNow(x, y) {
    var p = x === undefined ? edgePoint() : { x: x, y: y };
    state.pellets.push({
      kind: 'bomb',
      x: p.x,
      y: p.y,
      vx: x === undefined ? rand(-30, 30) : 0,
      vy: x === undefined ? rand(-30, 30) : 0,
      age: 0
    });
  }

  function surge() {
    var m = state.magnet;
    for (var i = 0; i < 6; i++) {
      if (countKind('gold') >= PELLET_CAP + 4) break;
      var a = (Math.PI * 2 * i) / 6;
      state.pellets.push({
        kind: 'gold',
        x: Math.min(W - 8, Math.max(8, m.x + Math.cos(a) * 150)),
        y: Math.min(H - 8, Math.max(8, m.y + Math.sin(a) * 150)),
        vx: 0,
        vy: 0,
        age: 0
      });
    }
    beep(760, 0.08, 'triangle', 0.05);
  }

  // difficulty: spawn intervals shrink 10% every 15s, clamped at x0.55
  function difficulty() {
    var steps = Math.floor(state.elapsed / 15);
    return Math.max(0.55, Math.pow(0.9, steps));
  }

  // ---------------------------------------------------------------- pickups
  function collect(i, isBonus) {
    var p = state.pellets[i];
    state.pellets.splice(i, 1);
    state.combo += 1;
    state.comboTimer = COMBO_WINDOW;
    var mult = 1 + Math.floor(state.combo / 5);
    state.score += (isBonus ? 25 : 10) * mult;
    if (isBonus) {
      beep(980, 0.14, 'triangle', 0.07);
      beep(1320, 0.12, 'triangle', 0.05);
    } else {
      beep(560 + Math.min(state.combo, 20) * 24, 0.06, 'square', 0.045);
    }
  }

  function hitPlayer() {
    state.lives -= 1;
    state.invuln = INVULN_TIME;
    state.combo = 0;
    state.comboTimer = 0;
    state.shakeT = 0.28;
    shakeClass();
    beep(140, 0.25, 'sawtooth', 0.09);
    if (state.lives <= 0) gameOver('lives');
  }

  function explodeNear(x, y) {
    // bomb blast shoves everything; gold pellets get marked for cleanup
    // (the main loop splices — splicing here would stale the loop index)
    for (var i = 0; i < state.pellets.length; i++) {
      var p = state.pellets[i];
      var dx = p.x - x;
      var dy = p.y - y;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      if (d < 70 && p.kind === 'gold') {
        p.dead = true;
      } else if (d < 140) {
        p.vx += (dx / d) * 220;
        p.vy += (dy / d) * 220;
      }
    }
  }

  // ---------------------------------------------------------------- flow
  function reset() {
    state.score = 0;
    state.timeLeft = ROUND_TIME;
    state.lives = START_LIVES;
    state.combo = 0;
    state.comboTimer = 0;
    state.invuln = 0;
    state.overReason = '';
    state.beatBest = false;
    state.elapsed = 0;
    state.shakeT = 0;
    state.magnet.x = W / 2;
    state.magnet.y = H / 2;
    state.magnet.repel = false;
    state.target.x = W / 2;
    state.target.y = H / 2;
    state.pellets = [];
    state.spawnPellet = SPAWN_PELLET;
    state.spawnBomb = SPAWN_BOMB;
    state.spawnBonus = SPAWN_BONUS;
    state.surgeTimer = SURGE_EVERY;
  }

  function start() {
    reset();
    state.phase = 'playing';
    overlay.classList.add('hidden');
    beep(440, 0.08, 'triangle', 0.05);
  }

  function gameOver(reason) {
    state.phase = 'over';
    state.overReason = reason;
    if (state.score > state.best) {
      state.best = state.score;
      state.beatBest = true;
      saveBest();
    }
    overlayTitle.textContent = reason === 'lives' ? 'Magnet burned out' : "Time's up";
    var msg = 'Score ' + state.score;
    if (state.beatBest) msg += ' — new best!';
    else msg += ' · best ' + state.best;
    overlayText.textContent = msg;
    overlayButton.textContent = 'Play again';
    overlay.classList.remove('hidden');
    beep(reason === 'lives' ? 110 : 330, 0.3, 'sawtooth', 0.08);
  }

  // ---------------------------------------------------------------- update
  function update(dt) {
    if (state.phase !== 'playing') return;

    state.elapsed += dt;
    state.timeLeft -= dt;
    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      gameOver('time');
      return;
    }

    if (state.invuln > 0) state.invuln -= dt;
    if (state.shakeT > 0) state.shakeT -= dt;

    // combo decay
    if (state.comboTimer > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) state.combo = 0;
    }

    // magnet follows pointer target with smoothing
    var m = state.magnet;
    var k = 1 - Math.pow(1 - MAG_LERP, dt / 0.016);
    m.x += (state.target.x - m.x) * k;
    m.y += (state.target.y - m.y) * k;

    // spawns
    var diff = difficulty();
    state.spawnPellet -= dt;
    if (state.spawnPellet <= 0) {
      state.spawnPellet = SPAWN_PELLET * diff;
      if (countKind('gold') + countKind('bonus') < PELLET_CAP) spawnPellet();
    }
    state.spawnBomb -= dt;
    if (state.spawnBomb <= 0) {
      state.spawnBomb = SPAWN_BOMB * diff;
      if (countKind('bomb') < BOMB_CAP) spawnBombNow();
    }
    state.spawnBonus -= dt;
    if (state.spawnBonus <= 0) {
      state.spawnBonus = SPAWN_BONUS;
      if (countKind('bonus') < 1) {
        var p = { x: rand(40, W - 40), y: rand(40, H - 40) };
        state.pellets.push({ kind: 'bonus', x: p.x, y: p.y, vx: rand(-24, 24), vy: rand(-24, 24), age: 0 });
      }
    }
    state.surgeTimer -= dt;
    if (state.surgeTimer <= 0) {
      state.surgeTimer = SURGE_EVERY;
      surge();
    }

    // pellets physics + magnet interaction
    for (var i = state.pellets.length - 1; i >= 0; i--) {
      var p = state.pellets[i];
      if (p.dead) { state.pellets.splice(i, 1); continue; }
      p.age += dt;
      if (p.age > PELLET_LIFE) { state.pellets.splice(i, 1); continue; }

      var dx = m.x - p.x;
      var dy = m.y - p.y;
      var d2 = dx * dx + dy * dy;
      var d = Math.sqrt(d2) || 1;

      if (p.kind === 'bomb') {
        if (m.repel) {
          // repel pushes bombs away, stronger up close
          var push = (REPEL * dt) / Math.max(d, 30);
          p.vx -= (dx / d) * push;
          p.vy -= (dy / d) * push;
        }
        // bomb touching the magnet core = hit (unless shielded)
        if (state.invuln <= 0 && d < 9 + MAGNET_R) {
          p.dead = true;
          explodeNear(p.x, p.y);
          hitPlayer();
          continue;
        }
      } else {
        // gold/bonus attracted inside the field
        if (d < MAG_R) {
          var pull = (PULL * dt) / Math.max(d, 30);
          p.vx += (dx / d) * pull;
          p.vy += (dy / d) * pull;
          if (m.repel) {
            // repel also shoves pellets away (repositioning tool)
            p.vx -= (dx / d) * pull * 1.4;
            p.vy -= (dy / d) * pull * 1.4;
          }
        }
        if (d < 10 + MAGNET_R) {
          collect(i, p.kind === 'bonus');
          continue;
        }
      }

      // damping + integrate (velocities are per-second)
      p.vx *= Math.pow(0.5, dt / 0.9);
      p.vy *= Math.pow(0.5, dt / 0.9);
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // bounce softly off walls
      if (p.x < 8) { p.x = 8; p.vx = Math.abs(p.vx) * 0.6; }
      if (p.x > W - 8) { p.x = W - 8; p.vx = -Math.abs(p.vx) * 0.6; }
      if (p.y < 8) { p.y = 8; p.vy = Math.abs(p.vy) * 0.6; }
      if (p.y > H - 8) { p.y = H - 8; p.vy = -Math.abs(p.vy) * 0.6; }
    }
  }

  // ---------------------------------------------------------------- render
  function drawMagnet() {
    var m = state.magnet;
    var blink = state.invuln > 0 && Math.floor(state.invuln * 12) % 2 === 0;

    // field ring
    ctx.beginPath();
    ctx.arc(m.x, m.y, MAG_R, 0, Math.PI * 2);
    ctx.strokeStyle = m.repel ? 'rgba(255, 107, 107, 0.35)' : 'rgba(255, 184, 77, 0.30)';
    ctx.setLineDash([6, 8]);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);

    if (blink) return;

    // core glow
    var grad = ctx.createRadialGradient(m.x, m.y, 2, m.x, m.y, MAGNET_R + 6);
    if (m.repel) {
      grad.addColorStop(0, 'rgba(255, 107, 107, 0.95)');
      grad.addColorStop(1, 'rgba(255, 107, 107, 0)');
    } else {
      grad.addColorStop(0, 'rgba(255, 184, 77, 0.95)');
      grad.addColorStop(1, 'rgba(255, 184, 77, 0)');
    }
    ctx.beginPath();
    ctx.arc(m.x, m.y, MAGNET_R + 6, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // horseshoe-ish core
    ctx.beginPath();
    ctx.arc(m.x, m.y, MAGNET_R, 0, Math.PI * 2);
    ctx.fillStyle = m.repel ? '#ff6b6b' : '#ffb84d';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(m.x, m.y, MAGNET_R - 5, 0, Math.PI * 2);
    ctx.fillStyle = '#131a2e';
    ctx.fill();

    // N/S tips
    ctx.fillStyle = m.repel ? '#ff6b6b' : '#ffb84d';
    ctx.fillRect(m.x - MAGNET_R, m.y - 3, 5, 6);
    ctx.fillRect(m.x + MAGNET_R - 5, m.y - 3, 5, 6);
  }

  function drawPellet(p) {
    var fade = p.age > PELLET_LIFE - 2 ? Math.max(0.15, (PELLET_LIFE - p.age) / 2) : 1;
    ctx.globalAlpha = fade;
    if (p.kind === 'bomb') {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ff6b6b';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#5c1f2a';
      ctx.fill();
    } else if (p.kind === 'bonus') {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#4de3ff';
      ctx.fill();
      ctx.fillStyle = '#06222b';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+', p.x, p.y + 0.5);
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd45e';
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.clearRect(0, 0, W, H);

    // faint grid backdrop
    ctx.strokeStyle = 'rgba(156, 168, 214, 0.07)';
    ctx.lineWidth = 1;
    for (var gx = 60; gx < W; gx += 60) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
    }
    for (var gy = 60; gy < H; gy += 60) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
    }

    for (var i = 0; i < state.pellets.length; i++) drawPellet(state.pellets[i]);
    drawMagnet();

    if (state.phase === 'playing' && state.magnet.repel) {
      ctx.fillStyle = 'rgba(255, 107, 107, 0.85)';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('REPEL', 12, H - 12);
    }
  }

  function syncHud() {
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(state.best);
    livesEl.textContent = String(Math.max(0, state.lives));
    if (state.combo >= 2) {
      var mult = 1 + Math.floor(state.combo / 5);
      comboEl.textContent = 'COMBO x' + mult + ' (' + state.combo + ')';
      comboEl.classList.add('active');
    } else {
      comboEl.classList.remove('active');
    }
  }

  function shakeClass() {
    boardWrap.classList.remove('shake');
    // force reflow so the animation can replay
    void boardWrap.offsetWidth;
    boardWrap.classList.add('shake');
  }

  // ---------------------------------------------------------------- loop
  var lastT = 0;
  function frame(t) {
    if (!lastT) lastT = t;
    var dt = Math.min(0.05, (t - lastT) / 1000);
    lastT = t;
    update(dt);
    render();
    syncHud();
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- input
  function toCanvas(e) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H
    };
  }

  canvas.addEventListener('pointermove', function (e) {
    var p = toCanvas(e);
    state.target.x = Math.min(W, Math.max(0, p.x));
    state.target.y = Math.min(H, Math.max(0, p.y));
  });

  canvas.addEventListener('pointerdown', function (e) {
    var p = toCanvas(e);
    state.target.x = Math.min(W, Math.max(0, p.x));
    state.target.y = Math.min(H, Math.max(0, p.y));
  });

  function setRepel(on) {
    state.magnet.repel = !!on;
  }

  window.addEventListener('keydown', function (e) {
    if (e.code === 'Space' || e.key === ' ') {
      if (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      e.preventDefault();
      setRepel(true);
    }
  });
  window.addEventListener('keyup', function (e) {
    if (e.code === 'Space' || e.key === ' ') setRepel(false);
  });

  overlayButton.addEventListener('click', function () {
    if (state.phase !== 'playing') start();
  });

  // ---------------------------------------------------------------- boot
  state.best = loadBest();
  bestEl.textContent = String(state.best);
  overlayText.textContent =
    'Vacuum gold pellets with your magnet for 60 seconds. Red bombs get pulled in too — ' +
    'hold Space or REPEL to shove them away before they touch you. Cyan bonuses are worth 25.';
  requestAnimationFrame(frame);

  // test hook
  window.__magnetRush = {
    state: state,
    start: start,
    reset: reset,
    setMagnet: function (x, y) {
      state.magnet.x = x; state.magnet.y = y;
      state.target.x = x; state.target.y = y;
    },
    setRepel: setRepel,
    setTimeLeft: function (t) { state.timeLeft = t; },
    setLives: function (n) { state.lives = n; },
    spawnPellet: function (x, y, kind) { spawnPellet(x, y, kind); },
    spawnBomb: function (x, y) { spawnBombNow(x, y); },
    clearPellets: function () { state.pellets = []; },
    stepOnce: function (dt) { update(dt); render(); syncHud(); },
    loadBest: loadBest,
    SAVE_KEY: SAVE_KEY
  };
})();