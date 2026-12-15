// Rage Tap — a deliberately frustrating orb-tapping game.
// Hit the red orb to score. The orb dodges your cursor, shrinks as you get
// good, teleports away, and brings fake decoys (grey, -3 points). It taunts
// you constantly. 45-second rounds. You will lose. Probably.
'use strict';

(function () {
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  const scoreEl = document.getElementById('score');
  const streakEl = document.getElementById('streak');
  const timeEl = document.getElementById('time');
  const bestEl = document.getElementById('best');
  const tauntEl = document.getElementById('taunt');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');

  const SAVE_KEY = 'rageTapBest_v1';
  const ROUND_SECONDS = 45;
  const TAP_RADIUS = 16; // generous click target — the game is still frustrating
  const DECOY_RADIUS = 16;

  const ORB_TAUNTS = [
    'too slow', 'nope', 'missed me?', 'over here (not)', 'lol', 'too easy',
    'is that it?', 'you blink a lot', 'my grandma taps faster', 'try harder',
    'gotcha', 'behind you', 'close... no', 'still nothing', 'pathetic?',
    'almost had it (you did not)', 'brb', 'not today', 'again? cute',
  ];
  const HIT_TAUNTS = [
    'lucky', 'okay that one counted', 'fine. nice.', 'beginner\u2019s luck',
    'it slipped. once.', 'hmpf', 'congratulations', 'don\u2019t get cocky',
  ];
  const FAKE_TAUNTS = ['fake! -3', 'tricked you', 'giggle', 'not the orb. oops.', 'should have checked'];

  const state = {
    running: false,
    score: 0,
    streak: 0,
    best: loadBest(),
    timeLeft: ROUND_SECONDS,
    orb: { x: W / 2, y: H / 2, vx: 0, vy: 0, r: 22, dodgeCd: 0, idle: 0, hitFlash: 0 },
    decoys: [],
    floats: [], // { x, y, text, color, life }
    clicks: 0,
    hits: 0,
    decoyTimer: 4,
    tauntTimer: 3,
    newBest: false,
  };

  let lastTs = 0;
  let overlayAction = 'start';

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

  function orbRadius() {
    // Shrinks as you improve — the better you get, the more it hurts.
    return Math.max(12, 22 - state.hits * 0.25);
  }

  function clampOrb() {
    const o = state.orb;
    o.x = Math.min(W - o.r - 4, Math.max(o.r + 4, o.x));
    o.y = Math.min(H - o.r - 4, Math.max(o.r + 4, o.y));
  }

  function floatText(x, y, text, color) {
    state.floats.push({ x: x, y: y, text: text, color: color, life: 1.1 });
  }

  function sayTaunt(text) {
    tauntEl.textContent = text;
  }

  function shake() {
    canvas.classList.remove('shake');
    // force reflow so the animation can replay
    void canvas.offsetWidth;
    canvas.classList.add('shake');
  }

  // ---- spawning ----
  function spawnDecoy() {
    const r = DECOY_RADIUS;
    let x = 0, y = 0, tries = 0;
    do {
      x = r + 8 + Math.random() * (W - 2 * (r + 8));
      y = r + 8 + Math.random() * (H - 2 * (r + 8));
      tries++;
    } while (tries < 12 && Math.hypot(x - state.orb.x, y - state.orb.y) < 70);
    state.decoys.push({
      x: x, y: y, r: r,
      life: 2.2, // fakes linger, then vanish — pure noise
      vx: (Math.random() - 0.5) * 40,
      vy: (Math.random() - 0.5) * 40,
    });
  }

  // ---- pointer input ----
  function canvasPos(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (W / rect.width),
      y: (clientY - rect.top) * (H / rect.height),
    };
  }

  function onPointerDown(clientX, clientY) {
    if (!state.running) return;
    const p = canvasPos(clientX, clientY);
    handleTapAt(p.x, p.y);
  }

  function handleTapAt(px, py) {
    if (!state.running) return;
    const p = { x: px, y: py };
    state.clicks++;

    // Fakes first — they're drawn under the real orb, but clicking a fake
    // near the orb should still punish sloppiness.
    for (let i = 0; i < state.decoys.length; i++) {
      const d = state.decoys[i];
      if (Math.hypot(p.x - d.x, p.y - d.y) <= d.r + 4) {
        state.decoys.splice(i, 1);
        state.score = Math.max(0, state.score - 3);
        state.streak = 0;
        floatText(d.x, d.y - 10, '-3 FAKE', '#9ca3af');
        sayTaunt(pick(FAKE_TAUNTS));
        shake();
        syncHud();
        return;
      }
    }

    const o = state.orb;
    if (Math.hypot(p.x - o.x, p.y - o.y) <= o.r + 6) {
      // HIT — rare, and smug about it.
      state.hits++;
      state.streak++;
      const mult = state.streak >= 10 ? 3 : state.streak >= 5 ? 2 : 1;
      const gain = mult;
      state.score += gain;
      o.hitFlash = 0.25;
      floatText(o.x, o.y - o.r - 8, '+' + gain, '#4ade80');
      sayTaunt(pick(HIT_TAUNTS));
      // The orb bolts away from the hit point.
      const ang = Math.atan2(o.y - p.y, o.x - p.x) + (Math.random() - 0.5) * 0.8;
      const spd = 260 + Math.random() * 120;
      o.vx = Math.cos(ang) * spd;
      o.vy = Math.sin(ang) * spd;
      o.dodgeCd = 0.2;
      o.idle = 0;
      clampOrb();
      syncHud();
    } else {
      // MISS — the orb dodges if the click was nearby, otherwise it just judges.
      const dist = Math.hypot(p.x - o.x, p.y - o.y);
      if (dist < 90 && o.dodgeCd <= 0) {
        const ang = Math.atan2(o.y - p.y, o.x - p.x);
        const spd = 220 + Math.random() * 100;
        o.vx = Math.cos(ang) * spd;
        o.vy = Math.sin(ang) * spd;
        o.dodgeCd = 0.35;
      }
      state.streak = 0;
      if (Math.random() < 0.35) sayTaunt(pick(ORB_TAUNTS));
      syncHud();
    }
  }

  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    onPointerDown(e.clientX, e.clientY);
  });

  // ---- update ----
  function update(dt) {
    if (!state.running) return;

    state.timeLeft -= dt;
    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endRound();
      return;
    }

    const o = state.orb;
    o.r = orbRadius();
    o.dodgeCd = Math.max(0, o.dodgeCd - dt);
    o.hitFlash = Math.max(0, o.hitFlash - dt);

    // Drift
    o.x += o.vx * dt;
    o.y += o.vy * dt;
    // friction
    o.vx *= Math.pow(0.12, dt);
    o.vy *= Math.pow(0.12, dt);

    // Bounce off walls
    if (o.x < o.r + 4) { o.x = o.r + 4; o.vx = Math.abs(o.vx); }
    if (o.x > W - o.r - 4) { o.x = W - o.r - 4; o.vx = -Math.abs(o.vx); }
    if (o.y < o.r + 4) { o.y = o.r + 4; o.vy = Math.abs(o.vy); }
    if (o.y > H - o.r - 4) { o.y = H - o.r - 4; o.vy = -Math.abs(o.vy); }

    // Idle panic: if the orb sits still for too long, it scoots somewhere new.
    // (A stationary target is for easier games.)
    const speed = Math.hypot(o.vx, o.vy);
    if (speed < 25) {
      o.idle += dt;
      if (o.idle > 1.4) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 90 + Math.random() * 90;
        o.vx = Math.cos(ang) * spd;
        o.vy = Math.sin(ang) * spd;
        o.idle = 0;
        // Every so often, an impatient teleport instead.
        if (Math.random() < 0.25) {
          o.x = 30 + Math.random() * (W - 60);
          o.y = 30 + Math.random() * (H - 60);
        }
      }
    } else {
      o.idle = 0;
    }
    clampOrb();

    // Decoys
    state.decoyTimer -= dt;
    if (state.decoyTimer <= 0 && state.decoys.length < 4) {
      spawnDecoy();
      state.decoyTimer = 2.5 + Math.random() * 2.5;
    }
    for (let i = state.decoys.length - 1; i >= 0; i--) {
      const d = state.decoys[i];
      d.life -= dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.x < d.r || d.x > W - d.r) d.vx *= -1;
      if (d.y < d.r || d.y > H - d.r) d.vy *= -1;
      if (d.life <= 0) state.decoys.splice(i, 1);
    }

    // Taunts on a timer, even when you're doing nothing.
    state.tauntTimer -= dt;
    if (state.tauntTimer <= 0) {
      sayTaunt(pick(ORB_TAUNTS));
      state.tauntTimer = 3.5 + Math.random() * 3;
    }

    // Floating texts
    for (let i = state.floats.length - 1; i >= 0; i--) {
      const f = state.floats[i];
      f.life -= dt;
      f.y -= 24 * dt;
      if (f.life <= 0) state.floats.splice(i, 1);
    }

    syncHud();
  }

  // ---- draw ----
  function draw() {
    ctx.clearRect(0, 0, W, H);

    // faint grid, because even rage needs structure
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 40; x < W; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 40; y < H; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // decoys (fake orbs — grey, slightly smug)
    for (const d of state.decoys) {
      const alpha = Math.min(1, d.life / 0.5);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fillStyle = '#6b7280';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#9ca3af';
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // real orb
    const o = state.orb;
    const glow = o.hitFlash > 0 ? 0.9 : 0.55;
    ctx.beginPath();
    ctx.arc(o.x, o.y, o.r + 6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(244, 63, 94, ' + (glow * 0.35) + ')';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
    ctx.fillStyle = o.hitFlash > 0 ? '#fb7185' : '#f43f5e';
    ctx.fill();
    // eye highlight, so it feels alive. It is watching you.
    ctx.beginPath();
    ctx.arc(o.x - o.r * 0.3, o.y - o.r * 0.3, o.r * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.fill();

    // floating texts
    ctx.textAlign = 'center';
    ctx.font = 'bold 13px system-ui, sans-serif';
    for (const f of state.floats) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // time bar
    const frac = state.timeLeft / ROUND_SECONDS;
    ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
    ctx.fillRect(0, H - 6, W, 6);
    ctx.fillStyle = frac < 0.2 ? '#fbbf24' : '#f43f5e';
    ctx.fillRect(0, H - 6, W * frac, 6);
  }

  // ---- HUD / round flow ----
  function syncHud() {
    scoreEl.textContent = String(state.score);
    const mult = state.streak >= 10 ? 3 : state.streak >= 5 ? 2 : 1;
    streakEl.textContent = 'x' + mult + ' (' + state.streak + ')';
    timeEl.textContent = String(Math.ceil(state.timeLeft));
    bestEl.textContent = String(state.best);
  }

  function reset() {
    state.running = false;
    state.score = 0;
    state.streak = 0;
    state.timeLeft = ROUND_SECONDS;
    state.orb = { x: W / 2, y: H / 2, vx: 0, vy: 0, r: 22, dodgeCd: 0, idle: 0, hitFlash: 0 };
    state.decoys = [];
    state.floats = [];
    state.clicks = 0;
    state.hits = 0;
    state.decoyTimer = 4;
    state.tauntTimer = 3;
    state.newBest = false;
    sayTaunt('ready?');
    syncHud();
  }

  function start() {
    reset();
    state.running = true;
    overlay.classList.add('hidden');
    overlayAction = 'restart';
    sayTaunt(pick(['go on, try', 'tick tock', 'i\u2019m fast', 'you\u2019re toast']));
    lastTs = 0;
    requestAnimationFrame(frame);
  }

  function endRound() {
    state.running = false;
    if (state.score > state.best) {
      state.best = state.score;
      state.newBest = true;
      saveBest();
    }
    syncHud();
    const acc = state.clicks > 0 ? Math.round((state.hits / state.clicks) * 100) : 0;
    overlayTitle.textContent = state.newBest ? 'New Best!' : 'Time!';
    overlayText.textContent =
      'Score ' + state.score + ' \u00b7 best ' + state.best +
      ' \u00b7 accuracy ' + acc + '% (' + state.hits + '/' + state.clicks + ' taps).' +
      (state.newBest ? ' Fine. That was actually good.' :
       acc < 25 ? ' You missed more than you hit. Statistically impressive.' :
       ' The orb remains undefeated.');
    overlayButton.textContent = state.newBest ? 'Rematch (you won\u2019t)' : 'Try Again';
    overlay.classList.remove('hidden');
    sayTaunt(state.newBest ? 'lucky run' : 'better luck next time');
  }

  overlayButton.addEventListener('click', function () {
    if (overlayAction === 'start' || overlayAction === 'restart') start();
  });

  function frame(ts) {
    if (!state.running) { draw(); return; }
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

  // ---- test hook (deterministic, used by smoke-rage-tap.js) ----
  window.__rageTap = {
    state: function () {
      return {
        running: state.running,
        score: state.score,
        streak: state.streak,
        best: state.best,
        timeLeft: state.timeLeft,
        clicks: state.clicks,
        hits: state.hits,
        orb: { x: state.orb.x, y: state.orb.y, r: state.orb.r },
        decoys: state.decoys.map(function (d) { return { x: d.x, y: d.y, life: d.life }; }),
      };
    },
    start: start,
    reset: reset,
    setTimeLeft: function (t) { state.timeLeft = t; },
    setOrb: function (x, y) {
      state.orb.x = x; state.orb.y = y;
      state.orb.vx = 0; state.orb.vy = 0;
      state.orb.idle = -99; // suppress idle panic for deterministic tests
      clampOrb();
    },
    setDecoyTimer: function (t) { state.decoyTimer = t; },
    spawnDecoyNow: function (x, y) {
      spawnDecoy();
      const d = state.decoys[state.decoys.length - 1];
      d.x = x; d.y = y; d.vx = 0; d.vy = 0;
      d.life = 99; // keep it around for the test
    },
    clearDecoys: function () { state.decoys = []; },
    tap: function (x, y) { handleTapAt(x, y); },
  };
})();