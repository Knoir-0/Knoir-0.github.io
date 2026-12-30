// Flappy Nebula — one-button flap-'em-up on canvas.
// Parallax starfield, neon gates, gentle difficulty ramp, best score in localStorage.
(function () {
  'use strict';

  var W = 420;
  var H = 600;
  var BEST_KEY = 'flappyNebulaBest';

  var GRAVITY = 1500;        // px/s^2
  var FLAP_VY = -420;        // px/s
  var MAX_FALL = 700;
  var BIRD_X = 120;
  var BIRD_R = 13;
  var GATE_W = 66;
  var GAP_START = 175;
  var GAP_MIN = 135;
  var SPEED_START = 150;     // px/s
  var SPEED_MAX = 260;
  var GATE_SPACING = 240;    // px between gate centers

  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayButton = document.getElementById('overlay-button');
  var scoreEl = document.getElementById('score');
  var bestEl = document.getElementById('best');

  var state = 'idle'; // idle | ready | playing | over
  var paused = false; // FR10: pause flag (state untouched; only meaningful while 'playing')
  var bird, gates, score, best, speed, stars;
  var nextGateX = 0;
  var lastTime = 0;
  var flashT = 0;

  // Easter egg: type "rocket" with letter keys to trigger ROCKET MODE —
  // 4s of invincible flight with a flame trail; gates get smashed through.
  var ROCKET_CODE = 'rocket';
  var rocketT = 0;        // seconds of rocket mode remaining
  var rocketSeq = [];     // recent letter keys typed
  var trail = [];         // rocket trail particles

  function loadBest() {
    try { return parseInt(localStorage.getItem(BEST_KEY), 10) || 0; } catch (e) { return 0; }
  }
  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) { /* private mode */ }
  }

  function makeStars() {
    var arr = [];
    for (var i = 0; i < 70; i++) {
      arr.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: Math.random() * 1.6 + 0.4,
        layer: Math.random() < 0.5 ? 0.25 : 0.55
      });
    }
    return arr;
  }

  function reset() {
    bird = { y: H / 2, vy: 0, tilt: 0 };
    gates = [];
    score = 0;
    speed = SPEED_START;
    nextGateX = W + 160;
    flashT = 0;
    rocketT = 0;
    rocketSeq = [];
    trail = [];
    paused = false;
    scoreEl.textContent = '0';
  }

  // ---------- FR10: pause ----------

  function pause() {
    if (state !== 'playing' || paused) return;
    paused = true;
    showOverlay('Paused', 'Take a breath. Press P or Escape to resume.', 'Resume');
  }

  function resume() {
    if (!paused) return;
    paused = false;
    hideOverlay();
  }

  function togglePause() {
    if (paused) resume();
    else pause();
  }

  function gapFor(scoreVal) {
    return Math.max(GAP_MIN, GAP_START - scoreVal * 1.5);
  }
  function speedFor(scoreVal) {
    return Math.min(SPEED_MAX, SPEED_START + scoreVal * 3);
  }

  function spawnGate(x) {
    var gap = gapFor(score);
    var margin = 70;
    var gapY = margin + Math.random() * (H - margin * 2 - gap);
    gates.push({ x: x, gapY: gapY, gap: gap, passed: false, hue: Math.floor(Math.random() * 360) });
  }

  function flap() {
    if (paused) return; // FR10: flapping ignored while paused (resume is P/Escape/button)
    if (state === 'idle' || state === 'over') return;
    if (state === 'ready') {
      state = 'playing';
      hideOverlay();
    }
    bird.vy = FLAP_VY;
  }

  function activateRocket() {
    rocketT = 4;
  }

  function handleLetter(code) {
    if (paused) return; // FR10: egg letters ignored (not consumed) while paused
    if (!/^Key[A-Z]$/.test(code)) return;
    var letter = code.slice(3).toLowerCase();
    rocketSeq.push(letter);
    if (rocketSeq.length > ROCKET_CODE.length) rocketSeq.shift();
    if (rocketSeq.join('') === ROCKET_CODE) {
      rocketSeq = [];
      activateRocket();
    }
  }

  function die() {
    paused = false;
    state = 'over';
    flashT = 0.18;
    var isNewBest = score > best;
    if (isNewBest) { best = score; saveBest(best); }
    bestEl.textContent = String(best);
    showOverlay('Crashed!', 'You scored ' + score + (isNewBest && score > 0 ? ' — new best!' : '. Best: ' + best), 'Flap Again');
  }

  function showOverlay(title, text, btnLabel) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayButton.textContent = btnLabel;
    overlay.classList.remove('hidden');
  }
  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  function startGame() {
    reset();
    state = 'ready';
    showOverlay('Flappy Nebula', 'Tap, click, or press Space to flap. First gate is free — get ready!', 'Ready');
  }

  function update(dt) {
    // Stars drift regardless of state (nice on menus too).
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      s.x -= (state === 'playing' ? speed : 30) * s.layer * dt;
      if (s.x < -2) { s.x = W + 2; s.y = Math.random() * H; }
    }

    if (state !== 'playing') return;
    if (paused) return; // FR10: freeze gravity/gates/rocket while paused

    bird.vy = Math.min(MAX_FALL, bird.vy + GRAVITY * dt);
    bird.y += bird.vy * dt;
    bird.tilt = Math.max(-0.45, Math.min(1.1, bird.vy / 500));

    // Rocket mode: countdown + trail particles (easter egg).
    if (rocketT > 0) {
      rocketT = Math.max(0, rocketT - dt);
      trail.push({
        x: BIRD_X - BIRD_R - 2,
        y: bird.y + (Math.random() * 8 - 4),
        life: 0.45,
      });
    }
    for (var t = trail.length - 1; t >= 0; t--) {
      trail[t].life -= dt;
      trail[t].x -= speed * dt;
      if (trail[t].life <= 0) trail.splice(t, 1);
    }

    speed = speedFor(score);

    // Keep the queue stocked ahead of the bird.
    if (gates.length === 0) {
      spawnGate(W + 60);
    } else {
      var rightmost = gates[gates.length - 1].x;
      while (rightmost < W + 40) {
        spawnGate(rightmost + GATE_SPACING);
        rightmost += GATE_SPACING;
      }
    }

    for (var g = gates.length - 1; g >= 0; g--) {
      var gate = gates[g];
      gate.x -= speed * dt;
      if (!gate.passed && gate.x + GATE_W < BIRD_X - BIRD_R) {
        gate.passed = true;
        score++;
        scoreEl.textContent = String(score);
      }
      if (gate.x + GATE_W < -10) gates.splice(g, 1);

      // Collision: circle vs two rects (top and bottom pillar).
      if (BIRD_X + BIRD_R > gate.x && BIRD_X - BIRD_R < gate.x + GATE_W) {
        if (bird.y - BIRD_R < gate.gapY || bird.y + BIRD_R > gate.gapY + gate.gap) {
          if (rocketT > 0) continue; // rocket mode smashes through pillars
          die();
          return;
        }
      }
    }

    if (bird.y - BIRD_R < 0 || bird.y + BIRD_R > H) {
      bird.y = Math.max(BIRD_R, Math.min(H - BIRD_R, bird.y));
      if (rocketT > 0) bird.vy = Math.max(FLAP_VY, Math.min(0, bird.vy)); // bounce off edges
      else die();
    }
  }

  function drawGate(gate) {
    var glow = 'hsl(' + gate.hue + ', 90%, 65%)';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 14;
    ctx.fillStyle = 'hsla(' + gate.hue + ', 80%, 55%, 0.28)';
    ctx.strokeStyle = glow;
    ctx.lineWidth = 2;

    // Top pillar
    ctx.fillRect(gate.x, 0, GATE_W, gate.gapY);
    ctx.strokeRect(gate.x, -2, GATE_W, gate.gapY + 2);
    // Bottom pillar
    var byTop = gate.gapY + gate.gap;
    ctx.fillRect(gate.x, byTop, GATE_W, H - byTop);
    ctx.strokeRect(gate.x, byTop, GATE_W, H - byTop + 2);
    ctx.shadowBlur = 0;
  }

  function drawBird() {
    // Rocket trail particles (behind the bird).
    for (var i = 0; i < trail.length; i++) {
      var p = trail[i];
      ctx.globalAlpha = Math.max(0, p.life / 0.45) * 0.8;
      ctx.fillStyle = p.life > 0.25 ? '#fb923c' : '#facc15';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.translate(BIRD_X, bird.y);
    ctx.rotate(bird.tilt);
    if (rocketT > 0) {
      // Rocket flame flickering behind the bird.
      var flick = 0.7 + Math.random() * 0.6;
      ctx.shadowColor = '#fb923c';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.moveTo(-BIRD_R - 1, -4);
      ctx.lineTo(-BIRD_R - 10 * flick, 0);
      ctx.lineTo(-BIRD_R - 1, 4);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.moveTo(-BIRD_R - 1, -2);
      ctx.lineTo(-BIRD_R - 5 * flick, 0);
      ctx.lineTo(-BIRD_R - 1, 2);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.shadowColor = rocketT > 0 ? '#22d3ee' : '#fbbf24';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.ellipse(0, 0, BIRD_R + 2, BIRD_R - 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    // Wing
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.ellipse(-3, 2, 7, 4.5, -0.4, 0, Math.PI * 2);
    ctx.fill();
    // Eye
    ctx.fillStyle = '#0b0e1a';
    ctx.beginPath();
    ctx.arc(6, -3, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function render() {
    ctx.clearRect(0, 0, W, H);

    // Nebula wash
    var grad = ctx.createRadialGradient(W * 0.7, H * 0.25, 40, W * 0.7, H * 0.25, 420);
    grad.addColorStop(0, 'rgba(124, 58, 237, 0.16)');
    grad.addColorStop(1, 'rgba(13, 17, 34, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      ctx.globalAlpha = s.layer + 0.2;
      ctx.fillStyle = '#c7d2fe';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (var g = 0; g < gates.length; g++) drawGate(gates[g]);
    if (bird) drawBird();

    if (rocketT > 3) {
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#22d3ee';
      ctx.fillText('\u{1F680} ROCKET MODE!', W / 2, 80);
      ctx.textAlign = 'start';
    }

    if (flashT > 0) {
      ctx.fillStyle = 'rgba(255, 80, 80, ' + (flashT * 3) + ')';
      ctx.fillRect(0, 0, W, H);
    }
  }

  function tick(ts) {
    requestAnimationFrame(tick);
    if (!lastTime) lastTime = ts;
    var dt = Math.min(0.05, (ts - lastTime) / 1000);
    lastTime = ts;
    if (flashT > 0) flashT -= dt;
    update(dt);
    render();
  }

  // ---------- Input ----------

  document.addEventListener('keydown', function (e) {
    // BUG-FLAPPY-2: preventDefault for Space/ArrowUp unconditionally and
    // BEFORE the repeat guard, so OS auto-repeat while holding the flap key
    // never scrolls the page. flap() itself stays repeat-guarded.
    if (e.code === 'Space' || e.code === 'ArrowUp') e.preventDefault();
    if (e.repeat) return; // ignore OS key repeat (BUG-FLAPPY-1: hold-to-hover)
    if (e.code === 'KeyP' || e.code === 'Escape') {
      // FR10: pause toggle (gated on 'playing' inside pause()/resume()).
      e.preventDefault();
      togglePause();
      return;
    }
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      flap();
    }
    handleLetter(e.code);
  });
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    flap();
  });

  overlayButton.addEventListener('click', function () {
    if (paused) { resume(); return; } // FR10: Resume button
    if (state === 'idle' || state === 'over') startGame();
    else flap();
  });

  // FR10: auto-pause when the tab/window loses focus mid-game.
  window.addEventListener('blur', function () {
    if (state === 'playing' && !paused) pause();
  });

  // ---------- Boot ----------

  // Test hook (used by smoke-flappy.js).
  window.__flappy = {
    setBestForTest: function (v) {
      best = v;
      bestEl.textContent = String(best);
    },
    setScoreForTest: function (v) { score = v; },
    die: die,
    rocket: activateRocket,
    rocketActive: function () { return rocketT > 0; },
    // FR4 hook surface for smoke testing.
    state: function () { return state; },
    flap: flap,
    gates: function () { return gates; },
    bird: function () { return bird; },
    start: startGame,
    reset: reset,
    setSpeedForTest: function (v) { speed = v; },
    setGatesForTest: function (arr) { gates = arr.slice(); },
    getSpeed: function () { return speed; },
    getScore: function () { return score; },
    // FR10 hooks for smoke testing.
    pause: pause,
    resume: resume,
    isPaused: function () { return paused; },
  };

  best = loadBest();
  bestEl.textContent = String(best);
  stars = makeStars();
  reset();
  requestAnimationFrame(tick);
})();