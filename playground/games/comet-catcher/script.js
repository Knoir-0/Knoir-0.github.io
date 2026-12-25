// Comet Catcher — survival catcher: catch falling stardust, dodge comet shards.
'use strict';

(function () {
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const livesEl = document.getElementById('lives');
  const comboEl = document.getElementById('combo');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');

  const SAVE_KEY = 'cometCatcherBest_v1';
  const NET_W = 84;
  const NET_H = 12;
  const NET_Y = H - 28;
  const NET_SPEED = 420;
  const MAX_LIVES = 3;

  // ---- persistence ----
  function loadBest() {
    try {
      return Math.max(0, parseInt(localStorage.getItem(SAVE_KEY) || '0', 10) || 0);
    } catch {
      return 0;
    }
  }

  function saveBest(score) {
    try {
      localStorage.setItem(SAVE_KEY, String(score));
    } catch {
      /* private mode — ignore */
    }
  }

  // ---- audio ----
  let audioCtx = null;
  function beep(freq, dur, type, gain) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = type || 'sine';
      osc.frequency.value = freq;
      g.gain.value = gain || 0.04;
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + (dur || 0.08));
      osc.connect(g).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + (dur || 0.08));
    } catch {
      /* audio blocked — ignore */
    }
  }

  // ---- state ----
  const state = {
    running: false,
    paused: false,
    score: 0,
    lives: MAX_LIVES,
    combo: 0,
    best: loadBest(),
    elapsed: 0,
    netX: W / 2,
    pointerX: null,
    keys: { left: false, right: false },
    items: [],
    particles: [],
    toasts: [],
    stars: [],
    spawnTimer: 0.8,
    shake: 0,
    overlayAction: 'start',
    novaT: 0,
    novaSeq: 0,
  };

  // Easter egg: type "nova" mid-game to trigger SUPER NOVA — 5s of violet
  // net energy that zaps comet shards harmlessly for bonus points.
  const NOVA_WORD = 'nova';

  function novaActive() {
    return state.novaT > 0;
  }

  function activateNova() {
    state.novaT = 5;
    addToast('\u{1F31F} SUPER NOVA!', '#c084fc');
    beep(660, 0.09, 'triangle', 0.05);
    setTimeout(function () { beep(880, 0.09, 'triangle', 0.05); }, 90);
    setTimeout(function () { beep(1320, 0.14, 'triangle', 0.05); }, 180);
  }

  function handleNovaLetter(e) {
    if (state.paused) return; // egg letters ignored (and not consumed) while paused (FR12)
    const k = (e.key || '').toLowerCase();
    if (k.length !== 1 || k < 'a' || k > 'z') return;
    if (k === NOVA_WORD[state.novaSeq]) {
      state.novaSeq += 1;
      if (state.novaSeq === NOVA_WORD.length) {
        state.novaSeq = 0;
        if (state.running && !novaActive()) activateNova();
      }
    } else {
      // wrong letter resets; a fresh 'n' restarts the sequence
      state.novaSeq = k === 'n' ? 1 : 0;
    }
  }

  // pre-seeded parallax starfield
  for (let i = 0; i < 60; i++) {
    state.stars.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: Math.random() * 1.4 + 0.3,
      s: Math.random() * 14 + 4,
      a: Math.random() * 0.6 + 0.2,
    });
  }

  function difficulty() {
    // 0 → gentle, grows toward ~1 over the first two minutes
    return Math.min(1, state.elapsed / 120);
  }

  function comboMultiplier() {
    return 1 + Math.floor(state.combo / 5);
  }

  function reset() {
    state.running = false;
    state.paused = false;
    state.score = 0;
    state.lives = MAX_LIVES;
    state.combo = 0;
    state.elapsed = 0;
    state.netX = W / 2;
    state.pointerX = null;
    state.items = [];
    state.particles = [];
    state.toasts = [];
    state.spawnTimer = 0.8;
    state.shake = 0;
    state.novaT = 0;
    state.novaSeq = 0;
    syncHud();
  }

  // ---- pause (FR12) ----
  function pauseGame() {
    if (!state.running || state.paused) return;
    state.paused = true;
    state.keys.left = false;
    state.keys.right = false;
    state.pointerX = null;
    state.overlayAction = 'resume';
    overlayTitle.textContent = 'Paused';
    overlayText.textContent = 'Take your time — the sky will wait. Press P or Resume to keep catching.';
    overlayButton.textContent = 'Resume';
    overlay.classList.remove('hidden');
  }

  function resumeGame() {
    if (!state.running || !state.paused) return;
    state.paused = false;
    overlay.classList.add('hidden');
    lastTs = 0; // don't bill paused time to the simulation
    requestAnimationFrame(frame);
  }

  function togglePause() {
    if (!state.running) return;
    if (state.paused) resumeGame();
    else pauseGame();
  }

  function start() {
    reset();
    state.running = true;
    overlay.classList.add('hidden');
    lastTs = 0;
    requestAnimationFrame(frame);
  }

  function endRound() {
    state.running = false;
    if (state.score > state.best) {
      state.best = state.score;
      saveBest(state.best);
    }
    syncHud();
    state.overlayAction = 'restart';
    overlayTitle.textContent = 'Sky Gone Dark';
    overlayText.textContent =
      'You scored ' + state.score + ' point' + (state.score === 1 ? '' : 's') +
      ' and survived ' + Math.floor(state.elapsed) + 's. Best: ' + state.best + '.';
    overlayButton.textContent = 'Catch Again';
    overlay.classList.remove('hidden');
    beep(180, 0.25, 'sawtooth', 0.05);
  }

  function syncHud() {
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(state.best);
    livesEl.textContent = '❤'.repeat(state.lives) + '·'.repeat(MAX_LIVES - state.lives);
    comboEl.textContent = 'x' + comboMultiplier();
  }

  function addToast(text, color) {
    state.toasts.push({ text: text, color: color, life: 1.1, y: NET_Y - 40 });
  }

  function burst(x, y, color, n) {
    for (let i = 0; i < (n || 10); i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 140;
      state.particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        color: color,
        life: 0.4 + Math.random() * 0.4,
      });
    }
  }

  // ---- spawning ----
  function spawnItem() {
    const d = difficulty();
    const shardChance = 0.22 + d * 0.16;
    const goldChance = 0.10;
    const roll = Math.random();
    let type = 'mote';
    if (roll < shardChance) type = 'shard';
    else if (roll < shardChance + goldChance) type = 'gold';
    state.items.push({
      type: type,
      x: 20 + Math.random() * (W - 40),
      y: -14,
      r: type === 'shard' ? 11 : 8,
      vy: (type === 'shard' ? 130 : 100) * (1 + d * 0.9) * (0.85 + Math.random() * 0.4),
      vx: (Math.random() - 0.5) * 40,
      spin: Math.random() * Math.PI * 2,
      dead: false,
    });
  }

  function catchItem(it) {
    it.dead = true;
    if (it.type === 'shard') {
      if (novaActive()) {
        // SUPER NOVA: shards get vaporized instead of hurting the net
        state.score += 3;
        state.combo += 1;
        burst(it.x, it.y, '#c084fc', 18);
        addToast('nova zap! +3', '#c084fc');
        beep(980, 0.08, 'sawtooth', 0.04);
        syncHud();
        return;
      }
      state.lives -= 1;
      state.combo = 0;
      state.shake = 0.5;
      burst(it.x, it.y, '#f87171', 16);
      addToast('shard! -1 life', '#f87171');
      beep(140, 0.2, 'square', 0.06);
      if (state.lives <= 0) {
        endRound();
        return;
      }
    } else {
      state.combo += 1;
      const mult = comboMultiplier();
      const base = it.type === 'gold' ? 5 : 1;
      const gained = base * mult;
      state.score += gained;
      burst(it.x, it.y, it.type === 'gold' ? '#fbbf24' : '#4de3ff', 10);
      if (it.type === 'gold') addToast('+' + gained + ' gold!', '#fbbf24');
      if (state.combo % 5 === 0) addToast('x' + mult + ' multiplier!', '#a855f7');
      beep(it.type === 'gold' ? 880 : 520 + Math.min(state.combo, 20) * 12, 0.06, 'triangle', 0.04);
    }
    syncHud();
  }

  // ---- input ----
  function isTypingTarget(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
  }

  window.addEventListener('keydown', function (e) {
    if (isTypingTarget(e)) return;
    if (e.repeat) return; // ignore OS key repeat (BUG-CC-1)
    const k = (e.key || '').toLowerCase();
    if (k === 'p' || e.key === 'Escape') {
      e.preventDefault();
      togglePause();
      return; // no steering, no egg letters while toggling
    }
    handleNovaLetter(e);
    if (state.paused) return; // paused: ignore steering
    if (k === 'arrowleft' || k === 'a') state.keys.left = true;
    if (k === 'arrowright' || k === 'd') state.keys.right = true;
  });

  window.addEventListener('keyup', function (e) {
    const k = (e.key || '').toLowerCase();
    if (k === 'arrowleft' || k === 'a') state.keys.left = false;
    if (k === 'arrowright' || k === 'd') state.keys.right = false;
  });

  // Alt-tab / window switch: never leave a key latched down (BP-2) and
  // auto-pause so nothing moves while the player is away (FR12).
  window.addEventListener('blur', function () {
    state.keys.left = false;
    state.keys.right = false;
    pauseGame();
  });

  function pointerXFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    return ((e.clientX - rect.left) / rect.width) * W;
  }

  canvas.addEventListener('pointermove', function (e) {
    state.pointerX = pointerXFromEvent(e);
  });
  canvas.addEventListener('pointerdown', function (e) {
    state.pointerX = pointerXFromEvent(e);
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  });

  overlayButton.addEventListener('click', function () {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    if (state.running && state.paused) resumeGame();
    else start();
  });

  // ---- update ----
  function update(dt) {
    if (state.paused) return; // simulation fully frozen (FR12)
    state.elapsed += dt;
    if (state.novaT > 0) state.novaT = Math.max(0, state.novaT - dt);

    // net steering
    const dir = (state.keys.right ? 1 : 0) - (state.keys.left ? 1 : 0);
    if (dir !== 0) {
      state.netX += dir * NET_SPEED * dt;
      state.pointerX = null;
    } else if (state.pointerX !== null) {
      state.netX += (state.pointerX - state.netX) * Math.min(1, dt * 18);
    }
    state.netX = Math.max(NET_W / 2, Math.min(W - NET_W / 2, state.netX));

    // spawning ramps up over time
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnItem();
      const gap = Math.max(0.34, 0.85 - difficulty() * 0.45);
      state.spawnTimer = gap * (0.7 + Math.random() * 0.6);
    }

    // items fall; shards drift toward the net for extra menace
    const netX0 = state.netX - NET_W / 2;
    const netX1 = state.netX + NET_W / 2;
    for (const it of state.items) {
      if (it.dead) continue;
      it.spin += dt * 2.4;
      if (it.type === 'shard') {
        const pull = Math.sign(state.netX - it.x) * 26 * difficulty();
        it.vx += pull * dt;
        it.vx = Math.max(-70, Math.min(70, it.vx));
      }
      it.x += it.vx * dt;
      it.y += it.vy * dt;
      if (it.x < it.r) { it.x = it.r; it.vx = Math.abs(it.vx); }
      if (it.x > W - it.r) { it.x = W - it.r; it.vx = -Math.abs(it.vx); }

      // catch band vs net
      if (it.y + it.r >= NET_Y && it.y - it.r <= NET_Y + NET_H &&
          it.x >= netX0 - it.r * 0.5 && it.x <= netX1 + it.r * 0.5) {
        catchItem(it);
        if (!state.running) return;
        continue;
      }

      // fell past the floor
      if (it.y - it.r > H) {
        it.dead = true;
        if (it.type !== 'shard') {
          if (state.combo >= 5) addToast('streak lost', '#8b93b8');
          state.combo = 0;
          syncHud();
        }
      }
    }
    state.items = state.items.filter(function (it) { return !it.dead; });

    // particles
    for (const p of state.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 300 * dt;
    }
    state.particles = state.particles.filter(function (p) { return p.life > 0; });

    // toasts
    for (const t of state.toasts) {
      t.life -= dt;
      t.y -= 24 * dt;
    }
    state.toasts = state.toasts.filter(function (t) { return t.life > 0; });

    // parallax stars
    for (const s of state.stars) {
      s.y += s.s * dt;
      if (s.y > H) { s.y = -2; s.x = Math.random() * W; }
    }

    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt);
  }

  // ---- draw ----
  function drawItem(it) {
    ctx.save();
    ctx.translate(it.x, it.y);
    if (it.type === 'shard') {
      ctx.rotate(it.spin);
      ctx.shadowColor = '#f87171';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#7f1d1d';
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -it.r);
      ctx.lineTo(it.r * 0.9, 0);
      ctx.lineTo(0, it.r);
      ctx.lineTo(-it.r * 0.9, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      const gold = it.type === 'gold';
      ctx.shadowColor = gold ? '#fbbf24' : '#4de3ff';
      ctx.shadowBlur = 14;
      // comet tail
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = gold ? '#fbbf24' : '#4de3ff';
      ctx.beginPath();
      ctx.moveTo(-it.r * 0.6, 0);
      ctx.lineTo(0, -it.r * 3.2);
      ctx.lineTo(it.r * 0.6, 0);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      // body
      ctx.beginPath();
      ctx.arc(0, 0, it.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-it.r * 0.3, -it.r * 0.3, it.r * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function draw() {
    ctx.save();
    if (state.shake > 0) {
      ctx.translate((Math.random() - 0.5) * 8 * state.shake, (Math.random() - 0.5) * 8 * state.shake);
    }
    ctx.clearRect(-10, -10, W + 20, H + 20);

    // starfield
    for (const s of state.stars) {
      ctx.globalAlpha = s.a;
      ctx.fillStyle = '#cdd6ff';
      ctx.fillRect(s.x, s.y, s.r, s.r);
    }
    ctx.globalAlpha = 1;

    // net
    const grad = ctx.createLinearGradient(state.netX - NET_W / 2, 0, state.netX + NET_W / 2, 0);
    if (novaActive()) {
      const pulse = 0.6 + 0.4 * Math.sin(state.elapsed * 10);
      grad.addColorStop(0, '#a855f7');
      grad.addColorStop(1, '#e879f9');
      ctx.shadowColor = '#c084fc';
      ctx.shadowBlur = 18 + pulse * 14;
    } else {
      grad.addColorStop(0, '#f59e0b');
      grad.addColorStop(1, '#fcd34d');
      ctx.shadowColor = '#fcd34d';
      ctx.shadowBlur = 16;
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(state.netX - NET_W / 2, NET_Y, NET_W, NET_H, 6);
    ctx.fill();
    ctx.shadowBlur = 0;
    // net glow lip
    ctx.fillStyle = 'rgba(252, 211, 77, 0.25)';
    ctx.beginPath();
    ctx.ellipse(state.netX, NET_Y, NET_W / 2, 8, 0, Math.PI, 0);
    ctx.fill();

    for (const it of state.items) drawItem(it);

    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // toasts
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of state.toasts) {
      ctx.globalAlpha = Math.min(1, t.life);
      ctx.fillStyle = t.color;
      ctx.shadowColor = t.color;
      ctx.shadowBlur = 10;
      ctx.font = 'bold 18px system-ui';
      ctx.fillText(t.text, W / 2, t.y);
    }
    ctx.restore();
  }

  let lastTs = 0;
  function frame(ts) {
    if (!state.running) return;
    if (!lastTs) lastTs = ts;
    let dt = (ts - lastTs) / 1000;
    lastTs = ts;
    if (dt > 0.05) dt = 0.05; // tab-switch guard
    if (!state.paused) update(dt);
    if (state.running) {
      draw();
      if (!state.paused) requestAnimationFrame(frame);
    }
  }

  // boot
  reset();
  draw();

  // ---- test hook (deterministic, used by smoke-comet-catcher.js) ----
  window.__cometCatcher = {
    state: function () {
      return {
        running: state.running,
        score: state.score,
        lives: state.lives,
        combo: state.combo,
        best: state.best,
        elapsed: state.elapsed,
        netX: state.netX,
        items: state.items.map(function (it) { return { type: it.type, x: it.x, y: it.y }; }),
        keys: { left: state.keys.left, right: state.keys.right },
        novaT: state.novaT,
      };
    },
    start: start,
    reset: reset,
    togglePause: togglePause,
    isRunning: function () { return state.running; },
    isPaused: function () { return state.paused; },
    setState: function (o) {
      if (o && 'paused' in o) state.paused = !!o.paused;
    },
    comets: function () {
      return state.items.map(function (it) { return { type: it.type, x: it.x, y: it.y }; });
    },
    eggBuf: function () { return NOVA_WORD.slice(0, state.novaSeq); },
    resetEgg: function () { state.novaSeq = 0; },
    nova: activateNova,
    novaActive: novaActive,
    resetNova: function () { state.novaT = 0; state.novaSeq = 0; },
    setElapsed: function (t) { state.elapsed = t; },
    setNetX: function (x) { state.netX = x; state.pointerX = null; },
    setSpawnTimer: function (t) { state.spawnTimer = t; },
    clearItems: function () { state.items = []; },
    setLives: function (n) { state.lives = n; syncHud(); },
    spawnNow: function (type, x) {
      spawnItem();
      const it = state.items[state.items.length - 1];
      it.type = type;
      it.x = x;
      it.y = NET_Y - 30; // just above the net so the next frame catches/misses it
      it.vx = 0;
      it.vy = 120;
      return { type: it.type, x: it.x };
    },
  };
})();