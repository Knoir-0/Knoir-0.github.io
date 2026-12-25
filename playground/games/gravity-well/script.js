/* Gravity Well — canvas gravity-slingshot arcade game (vanilla JS) */
(function () {
  'use strict';

  // Logical world is fixed at 900x600; rendering scales to the canvas.
  var W = 900;
  var H = 600;
  var GAME_TIME = 60;
  var SHIP_R = 7;
  var DUST_TARGET = 26;
  var HOOVER_R = 95; // stardust inside this radius gets vacuumed toward the ship
  var BEST_KEY = 'gravityWellBest';

  var canvas = document.getElementById('gw-canvas');
  var ctx = canvas.getContext('2d');
  var scoreEl = document.getElementById('gw-score');
  var timerEl = document.getElementById('gw-timer');
  var bestEl = document.getElementById('gw-best');
  var startOverlay = document.getElementById('gw-start-overlay');
  var overOverlay = document.getElementById('gw-over-overlay');
  var overTitle = document.getElementById('gw-over-title');
  var finalScoreEl = document.getElementById('gw-final-score');
  var finalBestEl = document.getElementById('gw-final-best');
  var newBestEl = document.getElementById('gw-new-best');

  // ----- state -----
  var state = 'start'; // start | playing | dying | over
  var paused = false;
  var pausedBy = null; // 'blur' | 'hidden' | 'key'
  var ship, planets, dust, particles, stars, trail;
  var score, timeLeft, best, gravMult, dustMilestone;
  var dyingT = 0;
  var shakeT = 0;
  var lastTime = 0;
  var pointerDown = false;
  var pointerX = W / 2;
  var pointerY = H / 2 - 100;

  best = loadBest();
  bestEl.textContent = String(best);
  newBestEl.classList.add('gw-hidden');

  function loadBest() {
    try { return parseInt(localStorage.getItem(BEST_KEY), 10) || 0; }
    catch (e) { return 0; }
  }

  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) { /* ignore */ }
  }

  function rand(a, b) { return a + Math.random() * (b - a); }

  // ----- setup -----
  function makeStars() {
    var arr = [];
    for (var i = 0; i < 90; i++) {
      arr.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: rand(0.4, 1.6),
        depth: rand(0.25, 1),
        tw: Math.random() * Math.PI * 2
      });
    }
    return arr;
  }

  function makeDust() {
    var d = { x: 0, y: 0, tw: Math.random() * Math.PI * 2 };
    var tries = 0;
    do {
      d.x = rand(20, W - 20);
      d.y = rand(20, H - 20);
      tries++;
    } while (tries < 40 && tooCloseToPlanet(d.x, d.y, 46));
    return d;
  }

  function tooCloseToPlanet(x, y, pad) {
    for (var i = 0; i < planets.length; i++) {
      var p = planets[i];
      var dx = x - p.x, dy = y - p.y;
      if (Math.sqrt(dx * dx + dy * dy) < p.r + pad) return true;
    }
    return false;
  }

  function makePlanet(nearShip) {
    var p = { x: 0, y: 0, r: rand(18, 40), hue: Math.random() < 0.5 ? 190 : 310, spin: rand(0, Math.PI * 2) };
    var tries = 0;
    do {
      p.x = rand(p.r + 30, W - p.r - 30);
      p.y = rand(p.r + 30, H - p.r - 30);
      tries++;
    } while (tries < 60 && (tooCloseToPlanet(p.x, p.y, 90) ||
      (nearShip && Math.hypot(p.x - ship.x, p.y - ship.y) < 170)));
    return p;
  }

  function reset() {
    ship = { x: W / 2, y: 110, vx: 0, vy: 0, angle: Math.PI / 2 };
    // Assign an empty array BEFORE creating planets: makePlanet() reads
    // planets.length via tooCloseToPlanet(), which throws if planets is
    // still undefined (broke the Launch button / boot loop).
    planets = [];
    planets.push(makePlanet(true));
    planets.push(makePlanet(true));
    dust = [];
    for (var i = 0; i < DUST_TARGET; i++) dust.push(makeDust());
    particles = [];
    trail = [];
    stars = makeStars();
    score = 0;
    timeLeft = GAME_TIME;
    gravMult = 1;
    dustMilestone = 0;
    dyingT = 0;
    shakeT = 0;
    scoreEl.textContent = '0';
    timerEl.textContent = String(GAME_TIME);
    timerEl.classList.remove('gw-timer-low');
  }

  // ----- input -----
  function canvasPos(e) {
    var rect = canvas.getBoundingClientRect();
    var cx = (e.touches ? e.touches[0].clientX : e.clientX);
    var cy = (e.touches ? e.touches[0].clientY : e.clientY);
    return {
      x: ((cx - rect.left) / rect.width) * W,
      y: ((cy - rect.top) / rect.height) * H
    };
  }

  function onDown(e) {
    pointerDown = true;
    var p = canvasPos(e);
    pointerX = p.x; pointerY = p.y;
    e.preventDefault();
  }
  function onMove(e) {
    var p = canvasPos(e);
    pointerX = p.x; pointerY = p.y;
    if (pointerDown) e.preventDefault();
  }
  function onUp() { pointerDown = false; }

  canvas.addEventListener('mousedown', onDown);
  canvas.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  canvas.addEventListener('touchstart', onDown, { passive: false });
  canvas.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onUp);

  window.addEventListener('keydown', function (e) {
    if (e.repeat) return; // ignore OS key repeat (BUG-GW-1)
    if ((e.key === 'r' || e.key === 'R') && state !== 'start') startGame();
    // GW-2: P / Escape toggles a manual pause (stays paused until pressed again,
    // unlike the auto blur/hidden pauses which resume on focus).
    if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
      if (paused && pausedBy === 'key') {
        paused = false;
        pausedBy = null;
        lastTime = performance.now();
      } else {
        pause('key');
      }
    }
  });

  window.addEventListener('blur', function () { pause('blur'); });
  window.addEventListener('focus', resume);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pause('hidden');
    else resume();
  });

  function pause(reason) {
    if (!paused && (state === 'playing' || state === 'dying')) {
      paused = true;
      pausedBy = reason;
      // GW-1: the pointerup that clears thrust may never arrive if the window
      // lost focus mid-hold — clear the latch so the ship doesn't thrust at a
      // stale pointer position after resume.
      pointerDown = false;
    }
  }

  function resume() {
    // Auto-resume only for auto-pauses (blur / tab switch), so a manual
    // P-pause sticks around until the player explicitly resumes.
    if (paused && pausedBy !== 'key') {
      paused = false;
      pausedBy = null;
      lastTime = performance.now();
    }
  }

  document.getElementById('gw-start-btn').addEventListener('click', startGame);
  document.getElementById('gw-restart-btn').addEventListener('click', startGame);

  function startGame() {
    reset();
    state = 'playing';
    paused = false; // GW-2 nit: a restart while key-paused must not stay paused
    pausedBy = null;
    startOverlay.classList.add('gw-hidden');
    overOverlay.classList.add('gw-hidden');
    newBestEl.classList.add('gw-hidden');
    lastTime = performance.now();
  }

  // ----- game over -----
  function gameOver(title) {
    overTitle.textContent = title;
    finalScoreEl.textContent = String(score);
    if (score > best) {
      best = score;
      saveBest(best);
      bestEl.textContent = String(best);
      newBestEl.classList.remove('gw-hidden');
    }
    finalBestEl.textContent = String(best);
    overOverlay.classList.remove('gw-hidden');
    state = 'over';
  }

  function crash() {
    state = 'dying';
    dyingT = 0.8;
    shakeT = 0.5;
    for (var i = 0; i < 60; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = rand(40, 320);
      particles.push({
        x: ship.x, y: ship.y,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: rand(0.4, 1.0), maxLife: 1,
        color: Math.random() < 0.5 ? '0,229,255' : '255,106,213',
        r: rand(1, 3)
      });
    }
  }

  function burst(x, y, color, n) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = rand(20, 140);
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: rand(0.25, 0.6), maxLife: 0.6,
        color: color, r: rand(0.8, 2)
      });
    }
  }

  // ----- update -----
  function update(dt) {
    if (state === 'playing') {
      timeLeft -= dt;
      if (timeLeft <= 0) {
        timeLeft = 0;
        timerEl.textContent = '0';
        gameOver("Time's Up!");
        return;
      }
      timerEl.textContent = String(Math.ceil(timeLeft));
      timerEl.classList.toggle('gw-timer-low', timeLeft <= 10);

      // gravity from planets
      var ax = 0, ay = 0;
      for (var i = 0; i < planets.length; i++) {
        var p = planets[i];
        var dx = p.x - ship.x, dy = p.y - ship.y;
        var d2 = dx * dx + dy * dy;
        var d = Math.sqrt(d2) || 1;
        var force = (p.r * p.r * 900) * gravMult / Math.max(d2, p.r * p.r);
        ax += (dx / d) * force;
        ay += (dy / d) * force;
        p.spin += dt * 0.4;

        if (d < p.r + SHIP_R) { crash(); return; }
      }

      // thrust toward pointer
      if (pointerDown) {
        var tx = pointerX - ship.x, ty = pointerY - ship.y;
        var td = Math.hypot(tx, ty);
        if (td > 4) {
          ax += (tx / td) * 420;
          ay += (ty / td) * 420;
        }
      }

      ship.vx += ax * dt;
      ship.vy += ay * dt;
      // gentle drag so orbits stay manageable
      ship.vx *= Math.pow(0.9, dt * 60 / 60);
      ship.vy *= Math.pow(0.9, dt * 60 / 60);
      var speed = Math.hypot(ship.vx, ship.vy);
      var maxSpeed = 460;
      if (speed > maxSpeed) {
        ship.vx = ship.vx / speed * maxSpeed;
        ship.vy = ship.vy / speed * maxSpeed;
      }
      ship.x += ship.vx * dt;
      ship.y += ship.vy * dt;

      // face pointer while thrusting, else face travel direction
      if (pointerDown) {
        ship.angle = Math.atan2(pointerY - ship.y, pointerX - ship.x);
      } else if (speed > 20) {
        ship.angle = Math.atan2(ship.vy, ship.vx);
      }

      // bounce softly off world edges
      if (ship.x < SHIP_R) { ship.x = SHIP_R; ship.vx = Math.abs(ship.vx) * 0.6; }
      if (ship.x > W - SHIP_R) { ship.x = W - SHIP_R; ship.vx = -Math.abs(ship.vx) * 0.6; }
      if (ship.y < SHIP_R) { ship.y = SHIP_R; ship.vy = Math.abs(ship.vy) * 0.6; }
      if (ship.y > H - SHIP_R) { ship.y = H - SHIP_R; ship.vy = -Math.abs(ship.vy) * 0.6; }

      // trail
      trail.push({ x: ship.x, y: ship.y });
      if (trail.length > 40) trail.shift();

      // dust collection (with HOOVER_R stardust vacuum — FR5)
      for (var j = 0; j < dust.length; j++) {
        var mo = dust[j];
        mo.tw += dt * 4;
        var mx = mo.x - ship.x, my = mo.y - ship.y;
        var md = Math.sqrt(mx * mx + my * my);
        if (md < HOOVER_R && md > SHIP_R + 7) {
          // vacuum: pull the mote toward the ship, stronger when closer
          var k = Math.min(4 * (1 - md / HOOVER_R) * dt, 1);
          mo.x -= mx * k;
          mo.y -= my * k;
          mx = mo.x - ship.x;
          my = mo.y - ship.y;
        }
        if (mx * mx + my * my < (SHIP_R + 7) * (SHIP_R + 7)) {
          score++;
          scoreEl.textContent = String(score);
          burst(mo.x, mo.y, '255,216,107', 8);
          dust[j] = makeDust();
          if (score - dustMilestone >= 10) {
            dustMilestone = score;
            if (planets.length < 7) planets.push(makePlanet(true));
            gravMult += 0.07;
          }
        }
      }
    } else if (state === 'dying') {
      dyingT -= dt;
      if (dyingT <= 0) gameOver('Game Over');
    }

    // particles + shake always update
    for (var k = particles.length - 1; k >= 0; k--) {
      var pt = particles[k];
      pt.life -= dt;
      if (pt.life <= 0) { particles.splice(k, 1); continue; }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= Math.pow(0.6, dt);
      pt.vy *= Math.pow(0.6, dt);
    }
    if (shakeT > 0) shakeT -= dt;
  }

  // ----- render -----
  function render(now) {
    var scale = canvas.width / W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    // background
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, W, H);

    // screen shake
    if (shakeT > 0) {
      var m = shakeT * 14;
      ctx.translate(rand(-m, m), rand(-m, m));
    }

    // starfield (parallax drift with ship position)
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var px = s.x - (ship ? (ship.x - W / 2) * s.depth * 0.03 : 0);
      var py = s.y - (ship ? (ship.y - H / 2) * s.depth * 0.03 : 0);
      var alpha = 0.3 + 0.5 * s.depth * (0.6 + 0.4 * Math.sin(now / 900 + s.tw));
      ctx.fillStyle = 'rgba(220,235,255,' + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(px, py, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!ship) return;

    // stardust
    for (var j = 0; j < dust.length; j++) {
      var mo = dust[j];
      var g = 0.55 + 0.45 * Math.sin(mo.tw);
      ctx.fillStyle = 'rgba(255,216,107,' + (0.5 + 0.5 * g).toFixed(3) + ')';
      ctx.shadowColor = 'rgba(255,216,107,0.9)';
      ctx.shadowBlur = 8 * g;
      ctx.beginPath();
      ctx.arc(mo.x, mo.y, 2.4 + g, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // planets
    for (var pi = 0; pi < planets.length; pi++) {
      var p = planets[pi];
      var glow = ctx.createRadialGradient(p.x, p.y, p.r * 0.4, p.x, p.y, p.r * 2.2);
      var gc = p.hue === 190 ? '0,229,255' : '255,0,200';
      glow.addColorStop(0, 'rgba(' + gc + ',0.35)');
      glow.addColorStop(1, 'rgba(' + gc + ',0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 2.2, 0, Math.PI * 2);
      ctx.fill();

      var body = ctx.createRadialGradient(
        p.x - p.r * 0.35, p.y - p.r * 0.35, p.r * 0.2,
        p.x, p.y, p.r
      );
      if (p.hue === 190) {
        body.addColorStop(0, '#8ff4ff');
        body.addColorStop(0.55, '#1490b8');
        body.addColorStop(1, '#06283a');
      } else {
        body.addColorStop(0, '#ff9dee');
        body.addColorStop(0.55, '#b8208f');
        body.addColorStop(1, '#3a0630');
      }
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();

      // orbit ring accent
      ctx.strokeStyle = 'rgba(' + gc + ',0.35)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.r * 1.5, p.r * 0.5, p.spin, 0, Math.PI * 2);
      ctx.stroke();
    }

    // trail
    if (state === 'playing' && trail.length > 1) {
      for (var t = 1; t < trail.length; t++) {
        var a = t / trail.length;
        ctx.strokeStyle = 'rgba(0,229,255,' + (a * 0.5).toFixed(3) + ')';
        ctx.lineWidth = a * 2.4;
        ctx.beginPath();
        ctx.moveTo(trail[t - 1].x, trail[t - 1].y);
        ctx.lineTo(trail[t].x, trail[t].y);
        ctx.stroke();
      }
    }

    // ship
    if (state === 'playing') {
      ctx.save();
      ctx.translate(ship.x, ship.y);
      ctx.rotate(ship.angle);

      if (pointerDown) {
        var fl = rand(8, 16);
        var flame = ctx.createLinearGradient(-SHIP_R, 0, -SHIP_R - fl, 0);
        flame.addColorStop(0, 'rgba(255,179,71,0.95)');
        flame.addColorStop(1, 'rgba(255,60,60,0)');
        ctx.fillStyle = flame;
        ctx.beginPath();
        ctx.moveTo(-SHIP_R + 1, -3.4);
        ctx.lineTo(-SHIP_R - fl, 0);
        ctx.lineTo(-SHIP_R + 1, 3.4);
        ctx.closePath();
        ctx.fill();
      }

      ctx.shadowColor = 'rgba(0,229,255,0.9)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = '#eafcff';
      ctx.beginPath();
      ctx.moveTo(SHIP_R + 3, 0);
      ctx.lineTo(-SHIP_R, -SHIP_R * 0.72);
      ctx.lineTo(-SHIP_R * 0.4, 0);
      ctx.lineTo(-SHIP_R, SHIP_R * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.shadowBlur = 0;
    }

    // particles
    for (var pk = 0; pk < particles.length; pk++) {
      var pt = particles[pk];
      var pa = Math.max(pt.life / pt.maxLife, 0);
      ctx.fillStyle = 'rgba(' + pt.color + ',' + pa.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // paused veil
    if (paused) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = 'rgba(6,6,20,0.6)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#eafcff';
      ctx.font = '700 28px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('PAUSED', W / 2, H / 2);
      ctx.font = '400 14px system-ui, sans-serif';
      ctx.fillStyle = '#8b8bb8';
      ctx.fillText(
        pausedBy === 'key'
          ? 'press P or Esc to resume'
          : 'click back into the window to resume',
        W / 2, H / 2 + 26);
    }
  }

  // ----- resize -----
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }
  window.addEventListener('resize', resize);

  // ----- main loop -----
  function frame(now) {
    var dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    if (!paused) update(dt);
    render(now);
    requestAnimationFrame(frame);
  }

  resize();
  reset();
  state = 'start';
  lastTime = performance.now();
  requestAnimationFrame(frame);

  // Minimal test hooks (used by smoke-gravity-well.js)
  window.__gravityWell = {
    state: function () { return state; },
    paused: function () { return paused; },
    pointerDown: function () { return pointerDown; },
    pausedBy: function () { return pausedBy; },
    pressKey: function (key) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: key }));
    },
    // FR5 hooks: let the smoke test place the ship / dust deterministically
    setShip: function (x, y) { ship.x = x; ship.y = y; ship.vx = 0; ship.vy = 0; },
    setDust: function (arr) { dust = arr; },
    getDust: function () { return dust; },
    getShip: function () { return ship; }
  };
})();