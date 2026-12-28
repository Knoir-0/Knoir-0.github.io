// Whack-a-Glow — neon whack-a-mole. Vanilla JS, canvas, no modules.
// 3x3 grid of moles: normal (+1), gold (+5, rare), bombs (cost time & combo).
// 45-second rounds, combo multiplier up to x5, best score in localStorage.
(function () {
  'use strict';

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const scoreEl = document.getElementById('score');
  const comboEl = document.getElementById('combo');
  const timeEl = document.getElementById('time');
  const bestEl = document.getElementById('best');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayBtn = document.getElementById('overlay-button');

  const SAVE_KEY = 'glowMolesBest_v1';
  const MUTE_KEY = 'glowMolesMuted_v1';
  const ROUND = 45;           // seconds
  const COLS = 3, ROWS = 3;
  const HOLE_RX = 58, HOLE_RY = 30;
  const RISE_MS = 140, FALL_MS = 170;

  function holePos(i) {
    const c = i % COLS, r = Math.floor(i / COLS);
    return { x: 80 + c * 160, y: 78 + r * 100 };
  }

  // ---- state ----
  let running = false;
  let score = 0, timeLeft = ROUND, best = 0;
  let combo = 0, maxCombo = 0, hits = 0, whiffs = 0;
  let holes = [];             // { mole: null | { type, t0, dur, hitT } , flash, flashType }
  let particles = [];
  let lastTs = 0, spawnAt = 0, elapsed = 0;

  try { best = parseInt(localStorage.getItem(SAVE_KEY) || '0', 10) || 0; } catch (e) { best = 0; }
  bestEl.textContent = best;

  function resetHoles() {
    holes = [];
    for (let i = 0; i < COLS * ROWS; i++) holes.push({ mole: null, flash: 0, flashType: '' });
  }

  function resetGame() {
    score = 0; timeLeft = ROUND; combo = 0; maxCombo = 0; hits = 0; whiffs = 0;
    particles = [];
    elapsed = 0;
    resetParty();
    spawnAt = performance.now() + 400; // 400ms warm-up before first mole (spawnAt is compared against rAF timestamps)
    resetHoles();
    updateHud();
  }

  function multiplier() {
    return multiplierOf(combo);
  }

  function updateHud() {
    scoreEl.textContent = score;
    comboEl.textContent = 'x' + multiplier();
    timeEl.textContent = Math.max(0, Math.ceil(timeLeft));
    bestEl.textContent = best;
  }

  // ---- spawning ----
  function difficulty() { return Math.min(1, elapsed / (ROUND * 1000)); }

  function spawn() {
    const free = [];
    for (let i = 0; i < holes.length; i++) if (!holes[i].mole) free.push(i);
    if (!free.length) return;
    const d = difficulty();
    const maxConcurrent = 1 + Math.floor(d * 3); // 1 -> 4 moles at once
    let active = 0;
    for (const h of holes) if (h.mole) active++;
    if (active >= maxConcurrent) return;

    const idx = free[Math.floor(Math.random() * free.length)];
    const roll = Math.random();
    let type = 'mole';
    if (roll < 0.08 + d * 0.05) type = 'bomb';
    else if (roll < 0.08 + d * 0.05 + 0.10) type = 'gold';
    const dur = (type === 'gold' ? 800 : 1050) - d * 320; // gold flees faster
    holes[idx].mole = { type, t0: performance.now(), dur: Math.max(450, dur), hitT: 0 };
  }

  // ---- easter egg: PARTY HAT MODE (type P-A-R-T-Y mid-game) ----
  const PARTY_WORD = 'PARTY';
  const PARTY_MS = 6000;
  let partySeq = '';
  let partyUntil = 0;

  function partyActive(now) {
    return (now || performance.now()) < partyUntil;
  }

  function partyLetter(ch) {
    ch = String(ch || '').toUpperCase();
    if (!/^[A-Z]$/.test(ch)) return;
    const need = PARTY_WORD[partySeq.length];
    if (ch === need) {
      partySeq += ch;
      if (partySeq === PARTY_WORD) activateParty();
    } else {
      partySeq = ch === PARTY_WORD[0] ? ch : ''; // allow restart on wrong letter
    }
  }

  function activateParty() {
    partySeq = '';
    partyUntil = performance.now() + PARTY_MS;
    // celebratory confetti from every hole
    for (let i = 0; i < holes.length; i++) {
      const p = holePos(i);
      const palette = ['#4de3ff', '#ffd86b', '#ff5d8f', '#9dff6e', '#c792ff'];
      burst(p.x, p.y - 30, palette[i % palette.length], 12);
    }
    beep(660, 0.07); setTimeout(() => beep(880, 0.07), 90); setTimeout(() => beep(1100, 0.09), 180);
  }

  let audioCtx = null;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { muted = false; }

  // FR15: M-key mute toggle — silences all beeps, persisted across sessions.
  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* private mode */ }
    if (!muted) beep(660, 0.06); // confirmation chirp when sound comes back
    return muted;
  }

  function beep(freq, dur) {
    if (muted) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'triangle'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.08, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g).connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* no audio available — stay silent */ }
  }

  function resetParty() {
    partySeq = '';
    partyUntil = 0;
  }

  // ---- effects ----
  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 160;
      particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60,
        life: 0.5 + Math.random() * 0.3, age: 0, color,
      });
    }
  }

  // ---- gameplay ----
  function bonk(idx) {
    const h = holes[idx];
    if (!running || !h.mole || h.mole.hitT) return false;
    const p = holePos(idx);
    const m = h.mole;
    m.hitT = performance.now();
    if (m.type === 'bomb') {
      score = Math.max(0, score - 3);
      timeLeft = Math.max(0, timeLeft - 2);
      combo = 0;
      h.flash = 1; h.flashType = 'bomb';
      burst(p.x, p.y - 20, '#ff5d8f', 22);
      updateHud();
      return true;
    }
    hits++;
    combo++;
    maxCombo = Math.max(maxCombo, combo);
    const base = m.type === 'gold' ? 5 : 1;
    score += base * multiplier();
    h.flash = 1; h.flashType = m.type;
    burst(p.x, p.y - 20, m.type === 'gold' ? '#ffd86b' : '#4de3ff', m.type === 'gold' ? 26 : 14);
    updateHud();
    return true;
  }

  function whiff() {
    if (!running) return;
    whiffs++;
    combo = 0; // missing resets the combo — precision matters
    updateHud();
  }

  // ---- loop ----
  function update(now, dt) {
    elapsed += dt * 1000;
    timeLeft -= dt;
    if (timeLeft <= 0) { timeLeft = 0; endGame(); return; }

    if (now >= spawnAt) {
      spawn();
      const d = difficulty();
      spawnAt = now + 640 - d * 330; // spawn rate ramps up
    }

    for (const h of holes) {
      const m = h.mole;
      if (!m) continue;
      const age = now - m.t0;
      if (m.hitT && now - m.hitT > FALL_MS) h.mole = null;
      // Remove once the mole is fully retracted (rise reaches 0 at age >= m.dur,
      // see moleRise) — otherwise clicks can bonk an invisible mole for points.
      else if (age >= m.dur && !m.hitT) h.mole = null;
      if (h.flash > 0) h.flash = Math.max(0, h.flash - dt * 3);
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.age += dt;
      if (pt.age >= pt.life) { particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 420 * dt;
    }
    // party mode: sprinkle confetti while hats are on
    if (partyActive(now) && Math.random() < dt * 6) {
      const palette = ['#4de3ff', '#ffd86b', '#ff5d8f', '#9dff6e', '#c792ff'];
      burst(
        40 + Math.random() * (canvas.width - 80),
        30 + Math.random() * 80,
        palette[Math.floor(Math.random() * palette.length)], 4
      );
    }
    timeEl.textContent = Math.max(0, Math.ceil(timeLeft));
  }

  function moleRise(m, now) {
    const age = now - m.t0;
    if (m.hitT) return Math.max(0, 1 - (now - m.hitT) / FALL_MS);
    if (age < RISE_MS) return age / RISE_MS;
    const stayEnd = m.dur - FALL_MS;
    if (age > stayEnd) return Math.max(0, 1 - (age - stayEnd) / FALL_MS);
    return 1;
  }

  function drawMole(idx, now) {
    const h = holes[idx];
    const p = holePos(idx);
    // hole
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, HOLE_RX, HOLE_RY, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#070a16';
    ctx.fill();
    ctx.strokeStyle = h.flash > 0 && h.flashType === 'bomb' ? '#ff5d8f' : '#2a3153';
    ctx.lineWidth = 2;
    ctx.stroke();
    if (!h.mole) return;

    const m = h.mole;
    const rise = moleRise(m, now);
    const bodyR = 26;
    const y = p.y + 14 - rise * 46; // peek height
    const colors = { mole: '#4de3ff', gold: '#ffd86b', bomb: '#ff5d8f' };
    const color = colors[m.type];

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 2, HOLE_RX - 4, HOLE_RY - 2, 0, Math.PI, 0); // clip above rim
    ctx.rect(p.x - HOLE_RX, p.y - 90, HOLE_RX * 2, 92);
    ctx.clip();

    // glow
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    // body
    ctx.beginPath();
    ctx.arc(p.x, y, bodyR, 0, Math.PI * 2);
    ctx.fillStyle = '#101527';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // face
    const dizzy = !!m.hitT;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    if (m.type === 'bomb') {
      // frown + X eyes
      ctx.beginPath();
      ctx.moveTo(p.x - 12, y - 8); ctx.lineTo(p.x - 4, y); ctx.moveTo(p.x - 4, y - 8); ctx.lineTo(p.x - 12, y);
      ctx.moveTo(p.x + 4, y - 8); ctx.lineTo(p.x + 12, y); ctx.moveTo(p.x + 12, y - 8); ctx.lineTo(p.x + 4, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, y + 14, 7, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (dizzy) {
      ctx.beginPath();
      ctx.moveTo(p.x - 12, y - 6); ctx.lineTo(p.x - 4, y - 6);
      ctx.moveTo(p.x + 4, y - 6); ctx.lineTo(p.x + 12, y - 6);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(p.x - 8, y - 6, 3.4, 0, Math.PI * 2);
      ctx.arc(p.x + 8, y - 6, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, y + 4, 8, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
    if (m.type === 'gold') {
      // little crown
      ctx.beginPath();
      ctx.moveTo(p.x - 10, y - bodyR - 2);
      ctx.lineTo(p.x - 10, y - bodyR - 10);
      ctx.lineTo(p.x - 4, y - bodyR - 5);
      ctx.lineTo(p.x, y - bodyR - 12);
      ctx.lineTo(p.x + 4, y - bodyR - 5);
      ctx.lineTo(p.x + 10, y - bodyR - 10);
      ctx.lineTo(p.x + 10, y - bodyR - 2);
      ctx.closePath();
      ctx.fill();
    }
    // 🎉 PARTY HAT MODE easter egg — striped party hat on every mole
    if (partyActive(now)) {
      const hatBase = y - bodyR - (m.type === 'gold' ? 12 : 2);
      const wob = Math.sin(now / 180 + idx) * 2;
      ctx.beginPath();
      ctx.moveTo(p.x - 12 + wob, hatBase);
      ctx.lineTo(p.x + 12 + wob, hatBase);
      ctx.lineTo(p.x + wob * 1.5, hatBase - 24);
      ctx.closePath();
      const hatHue = (now / 12 + idx * 60) % 360;
      ctx.fillStyle = `hsl(${hatHue.toFixed(0)}, 90%, 62%)`;
      ctx.fill();
      ctx.strokeStyle = '#101527';
      ctx.lineWidth = 2;
      ctx.stroke();
      // stripe
      ctx.beginPath();
      ctx.moveTo(p.x - 5 + wob, hatBase);
      ctx.lineTo(p.x + 5 + wob, hatBase);
      ctx.lineTo(p.x + wob * 1.5, hatBase - 11);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fill();
      // pom-pom
      ctx.beginPath();
      ctx.arc(p.x + wob * 1.5, hatBase - 25, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    ctx.restore();
  }

  function draw(now) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // ambient grid
    ctx.strokeStyle = 'rgba(42, 49, 83, 0.35)';
    ctx.lineWidth = 1;
    for (let x = 40; x < canvas.width; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let i = 0; i < holes.length; i++) drawMole(i, now);
    // particles
    for (const pt of particles) {
      ctx.globalAlpha = Math.max(0, 1 - pt.age / pt.life);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;
    // low-time pulse
    if (running && timeLeft <= 10) {
      const a = 0.12 + 0.1 * Math.sin(now / 120);
      ctx.strokeStyle = `rgba(255, 93, 143, ${a.toFixed(3)})`;
      ctx.lineWidth = 8;
      ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    }
  }

  function frame(ts) {
    if (!running) return;
    const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0);
    lastTs = ts;
    update(ts, dt);
    draw(ts);
    if (running) requestAnimationFrame(frame);
  }

  // ---- flow ----
  function startGame() {
    resetGame();
    overlay.classList.add('hidden');
    running = true;
    lastTs = performance.now();
    requestAnimationFrame(frame);
  }

  function endGame() {
    running = false;
    const acc = hits + whiffs > 0 ? Math.round((hits / (hits + whiffs)) * 100) : 0;
    let newBest = false;
    if (score > best) {
      best = score; newBest = true;
      try { localStorage.setItem(SAVE_KEY, String(best)); } catch (e) { /* private mode */ }
    }
    updateHud();
    draw(performance.now());
    overlayTitle.textContent = newBest ? '\u{1F389} New Best!' : 'Time!';
    overlayText.textContent =
      `Score ${score} · Best combo x${multiplierOf(maxCombo)} (${maxCombo} chain) · ` +
      `${hits} hits, ${whiffs} whiffs · ${acc}% accuracy` + (newBest ? '' : ` · Best ${best}`);
    overlayBtn.textContent = 'Play Again';
    overlay.classList.remove('hidden');
  }

  function multiplierOf(c) {
    if (c >= 15) return 5;
    if (c >= 10) return 4;
    if (c >= 6) return 3;
    if (c >= 3) return 2;
    return 1;
  }

  // Regression guard: multiplier() must stay in sync with multiplierOf().
  // (NIT-1 dedupe: single source of truth for combo thresholds.)

  // ---- input ----
  function cellAt(cx, cy) {
    const rect = canvas.getBoundingClientRect();
    const x = (cx - rect.left) * (canvas.width / rect.width);
    const y = (cy - rect.top) * (canvas.height / rect.height);
    for (let i = 0; i < holes.length; i++) {
      const p = holePos(i);
      const dx = (x - p.x) / (HOLE_RX + 6);
      const dy = (y - (p.y - 16)) / (HOLE_RY + 34);
      if (dx * dx + dy * dy <= 1) return i;
    }
    return -1;
  }

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!running) return;
    const idx = cellAt(e.clientX, e.clientY);
    // BUG-4 fix: bonk() returns false on empty/already-hit holes — those must
    // count as whiffs (combo reset + accuracy stat), not free combo-preserving clicks.
    if (idx < 0 || !bonk(idx)) whiff();
  });

  document.addEventListener('keydown', (e) => {
    if (e.repeat) return; // ignore OS key repeat (BUG-GLOW-1)
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); toggleMute(); return; } // FR15
    if (!running) {
      if ((e.key === ' ' || e.key === 'Enter') && !overlay.classList.contains('hidden')) {
        e.preventDefault();
        startGame();
      }
      return;
    }
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 9) { e.preventDefault(); if (!bonk(n - 1)) whiff(); return; }
    if (e.key && e.key.length === 1 && /[a-zA-Z]/.test(e.key)) partyLetter(e.key);
  });

  overlayBtn.addEventListener('click', startGame);

  // idle backdrop so the board isn't dead before the first round
  resetHoles();
  draw(performance.now());

  // test hook
  window.__glowMoles = {
    state: () => ({ running, score, timeLeft: Math.ceil(timeLeft), best, combo, maxCombo, hits, whiffs, muted }),
    active: () => holes.reduce((n, h) => n + (h.mole ? 1 : 0), 0),
    start: startGame,
    reset: () => { running = false; resetGame(); draw(performance.now()); },
    spawnNow: (idx, type, dur) => {
      if (idx == null || idx < 0 || idx >= holes.length) return false;
      holes[idx].mole = { type: type || 'mole', t0: performance.now(), dur: dur || 4000, hitT: 0 };
      return true;
    },
    bonk: (idx) => bonk(idx),
    clearHole: (idx) => { if (idx >= 0 && idx < holes.length) holes[idx].mole = null; },
    setTimeLeft: (t) => { timeLeft = t; },
    party: partyLetter,
    toggleMute,
    partyActive: () => partyActive(performance.now()),
    resetParty,
  };
})();