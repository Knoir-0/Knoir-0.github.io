/* ==========================================================================
   COSMIC CLICKER — Game Logic
   A space-themed idle/clicker game. No dependencies, no sound.
   ========================================================================== */

'use strict';

/* --------------------------------------------------------------------------
   1. UPGRADE DEFINITIONS
   Each upgrade has:
     id             — matches the data-upgrade attribute on buy buttons
     name           — display name
     description    — shop flavor text
     baseCost       — cost of the first unit
     costMultiplier — cost scaling per unit owned (cost = baseCost * mult^count)
     baseProduction — stardust per second each unit produces (0 = click upgrade)
     clickBonus     — flat stardust added per click, per unit owned
     unlockAt       — lifetime stardust required before it appears in the shop
   -------------------------------------------------------------------------- */
const UPGRADE_DEFS = [
  {
    id: 'auto-clicker',
    name: 'Auto-Clicker',
    description: 'A tiny robot that clicks for you.',
    baseCost: 15,
    costMultiplier: 1.15,
    baseProduction: 0.1,
    clickBonus: 0,
    unlockAt: 0,
  },
  {
    id: 'stardust-gloves',
    name: 'Stardust Gloves',
    description: '+1 stardust per click, per glove.',
    baseCost: 100,
    costMultiplier: 1.5,
    baseProduction: 0,
    clickBonus: 1,
    unlockAt: 50,
  },
  {
    id: 'nebula-harvester',
    name: 'Nebula Harvester',
    description: 'Sweeps stardust from nearby nebulae.',
    baseCost: 500,
    costMultiplier: 1.18,
    baseProduction: 2,
    clickBonus: 0,
    unlockAt: 250,
  },
  {
    id: 'black-hole',
    name: 'Black Hole',
    description: 'Gravity does the work for you.',
    baseCost: 5000,
    costMultiplier: 1.2,
    baseProduction: 15,
    clickBonus: 0,
    unlockAt: 2500,
  },
  {
    id: 'supernova-reactor',
    name: 'Supernova Reactor',
    description: 'Harnesses the power of dying stars.',
    baseCost: 60000,
    costMultiplier: 1.22,
    baseProduction: 120,
    clickBonus: 0,
    unlockAt: 30000,
  },
  {
    id: 'galactic-core',
    name: 'Galactic Core',
    description: 'Taps directly into a galactic heart.',
    baseCost: 1000000,
    costMultiplier: 1.25,
    baseProduction: 1500,
    clickBonus: 0,
    unlockAt: 500000,
  },
];

/* --------------------------------------------------------------------------
   2. GAME STATE
   -------------------------------------------------------------------------- */
const SAVE_KEY = 'cosmicClickerSave_v1';
const SAVE_INTERVAL_MS = 30000;   // autosave every 30s
const TICK_INTERVAL_MS = 100;     // game loop: 10 ticks per second
const CLICK_ANIM_MS = 900;        // floating "+N" animation duration

const state = {
  stardust: 0,
  totalClicks: 0,
  lifetimeStardust: 0,            // never resets except on prestige
  prestigeLevel: 0,
  goldenCaught: 0,                 // lifetime golden stars collected
  upgrades: UPGRADE_DEFS.map((def) => ({ id: def.id, count: 0 })),
  // Runtime-only trackers (not saved):
  _sessionStart: Date.now(),
  _recentClicks: [],              // timestamps for clicks-per-second calc
};

/* --------------------------------------------------------------------------
   3. DOM REFERENCES (guarded — null-safe)
   -------------------------------------------------------------------------- */
const $ = (id) => document.getElementById(id);

const els = {
  starButton:        $('star-button'),
  stardustCount:     $('stardust-count'),
  stardustPerSecond: $('stardust-per-second'),
  totalClicks:       $('total-clicks'),
  lifetimeStardust:  $('lifetime-stardust'),
  clicksPerSecond:   $('clicks-per-second'),
  prestigeLevel:     $('prestige-level'),
  prestigeButton:    $('prestige-button'),
  saveStatusText:    $('save-status-text'),
  shop:              $('shop'),
  goldenCaught:      $('golden-caught'),
  achGrid:           $('ach-grid'),
  achCount:          $('ach-count'),
  buffBar:           $('buff-bar'),
  saveIndicator:     $('save-indicator'),
  saveNowButton:     $('save-now-button'),
  resetButton:       $('reset-button'),
};

/* --------------------------------------------------------------------------
   4. HELPERS — math & formatting
   -------------------------------------------------------------------------- */

/** Cost of the next unit of a given upgrade definition. */
function getUpgradeCost(def) {
  const owned = getUpgradeCount(def.id);
  return Math.ceil(def.baseCost * Math.pow(def.costMultiplier, owned));
}

/** How many of an upgrade the player owns. */
function getUpgradeCount(id) {
  const entry = state.upgrades.find((u) => u.id === id);
  return entry ? entry.count : 0;
}

/** Permanent multiplier from prestige: +25% per prestige level. */
function getPrestigeMultiplier() {
  return 1 + state.prestigeLevel * 0.25;
}

/** Stardust earned per manual click (base 1, + glove bonuses, x prestige). */
function getClickValue() {
  let base = 1;
  for (const def of UPGRADE_DEFS) {
    if (def.clickBonus > 0) base += def.clickBonus * getUpgradeCount(def.id);
  }
  return base * getPrestigeMultiplier();
}

/** Total passive stardust per second (before prestige multiplier). */
function getBaseProduction() {
  let total = 0;
  for (const def of UPGRADE_DEFS) {
    total += def.baseProduction * getUpgradeCount(def.id);
  }
  return total;
}

/** Total passive stardust per second (with prestige multiplier + active buffs). */
function getProduction() {
  return getBaseProduction() * getPrestigeMultiplier() * getBuffMultiplier();
}

/**
 * Format large numbers with K/M/B/T suffixes.
 * e.g. 999 -> "999", 1500 -> "1.50K", 2.5e6 -> "2.50M"
 */
function formatNumber(n) {
  if (!isFinite(n)) return '∞';
  if (n < 0) return '-' + formatNumber(-n);

  const SUFFIXES = [
    { value: 1e12, suffix: 'T' },
    { value: 1e9,  suffix: 'B' },
    { value: 1e6,  suffix: 'M' },
    { value: 1e3,  suffix: 'K' },
  ];

  for (const { value, suffix } of SUFFIXES) {
    if (n >= value) {
      return (n / value).toFixed(2) + suffix;
    }
  }
  // Below 1K: show integers as integers, small fractions with 1 decimal.
  return n < 10 && n % 1 !== 0 ? n.toFixed(1) : Math.floor(n).toString();
}

/** Human-readable per-unit effect of an upgrade, shown in the shop. */
function getUpgradeRateLabel(def) {
  if (def.baseProduction > 0) return `+${formatNumber(def.baseProduction)} ✦/s each`;
  if (def.clickBonus > 0) return `+${def.clickBonus} ✦ per click`;
  return '';
}

/* --------------------------------------------------------------------------
    4.5 TEMPORARY PRODUCTION BUFFS (from golden stars)
    -------------------------------------------------------------------------- */
const buffs = []; // { mult, label, icon, until } — runtime only, never saved

/** Product of all active buff multipliers (1 when none). */
function getBuffMultiplier() {
  const now = Date.now();
  let mult = 1;
  for (const b of buffs) {
    if (b.until > now) mult *= b.mult;
  }
  return mult;
}

/** Prune expired buffs and render the buff bar. Called from the game tick. */
function updateBuffBar() {
  const now = Date.now();
  for (let i = buffs.length - 1; i >= 0; i--) {
    if (buffs[i].until <= now) buffs.splice(i, 1);
  }
  if (!els.buffBar) return;
  const html = buffs
    .map((b) => `<span class="buff-chip">${b.icon} ${b.label} — ${Math.ceil((b.until - now) / 1000)}s</span>`)
    .join('');
  if (els.buffBar.innerHTML !== html) els.buffBar.innerHTML = html;
  // Warm-up glow on the star + scene while any buff is active.
  document.body.classList.toggle('frenzy-active', buffs.length > 0);
}

/* --------------------------------------------------------------------------
    4.6 GOLDEN STARS — random clickable bonus events
    -------------------------------------------------------------------------- */
const GOLDEN_FIRST_DELAY_MS = 25000;                 // first star of a session
const GOLDEN_MIN_DELAY_MS = 40000;
const GOLDEN_MAX_DELAY_MS = 90000;
const GOLDEN_LIFETIME_MS = 10000;
const FRENZY_DURATION_MS = 20000;
const FRENZY_MULTIPLIER = 7;

let goldenEl = null;
let goldenSpawnTimer = null;
let goldenDespawnTimer = null;

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function scheduleGoldenStar(delay) {
  clearTimeout(goldenSpawnTimer);
  goldenSpawnTimer = setTimeout(
    spawnGoldenStar,
    delay !== undefined ? delay : randRange(GOLDEN_MIN_DELAY_MS, GOLDEN_MAX_DELAY_MS)
  );
}

function spawnGoldenStar() {
  despawnGoldenStar();
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'golden-star';
  el.setAttribute('aria-label', 'Golden star — click for a bonus!');
  el.textContent = '★';
  // Keep clear of the right-hand sidebar on wide screens.
  el.style.left = `${randRange(6, 72)}vw`;
  el.style.top = `${randRange(12, 70)}vh`;
  el.addEventListener('click', collectGoldenStar);
  document.body.appendChild(el);
  goldenEl = el;
  goldenDespawnTimer = setTimeout(() => {
    despawnGoldenStar();
    scheduleGoldenStar(); // missed it — next one soon-ish
  }, GOLDEN_LIFETIME_MS);
}

function despawnGoldenStar() {
  clearTimeout(goldenDespawnTimer);
  if (goldenEl) {
    goldenEl.remove();
    goldenEl = null;
  }
}

function collectGoldenStar() {
  if (!goldenEl) return;
  const rect = goldenEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  despawnGoldenStar();

  state.goldenCaught += 1;

  if (Math.random() < 0.5) {
    // Lucky: a big instant payout scaled by current economy.
    const bonus = Math.max(100, getProduction() * 120 + getClickValue() * 25);
    state.stardust += bonus;
    state.lifetimeStardust += bonus;
    spawnFloatingText(`+${formatNumber(bonus)} ★`, cx, cy);
    toast(`🌟 Lucky star! +${formatNumber(bonus)} stardust`, 'bonus');
  } else {
    // Frenzy: temporary production multiplier.
    buffs.push({
      mult: FRENZY_MULTIPLIER,
      label: `Frenzy ×${FRENZY_MULTIPLIER}`,
      icon: '🔥',
      until: Date.now() + FRENZY_DURATION_MS,
    });
    spawnFloatingText(`FRENZY ×${FRENZY_MULTIPLIER}!`, cx, cy);
    toast(`🔥 Stardust Frenzy! Production ×${FRENZY_MULTIPLIER} for ${FRENZY_DURATION_MS / 1000}s`, 'bonus');
  }
  spawnClickParticles(cx, cy, { count: 26, gold: true, spread: 1.3 });

  updateStats();
  updateShopAffordability();
  scheduleGoldenStar();
}

/* --------------------------------------------------------------------------
    4.7 MODULE HOOKS — host API for optional feature modules
    (e.g. achievements.js registers save/load/tick callbacks here)
    -------------------------------------------------------------------------- */
const saveHooks = [];
const loadHooks = [];
const tickHooks = [];

/** Run every registered save hook and merge their payloads into one object. */
function collectModuleSave() {
  const out = {};
  for (const fn of saveHooks) {
    try {
      Object.assign(out, fn() || {});
    } catch (err) {
      console.warn('Cosmic Clicker: module save hook failed.', err);
    }
  }
  return out;
}

/** Show a transient toast notification (bottom-right stack). */
function toast(text, kind) {
  let stack = document.getElementById('cosmic-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'cosmic-toast-stack';
    stack.className = 'cosmic-toast-stack';
    document.body.appendChild(stack);
  }
  const el = document.createElement('div');
  el.className = 'cosmic-toast' + (kind ? ' cosmic-toast--' + kind : '');
  el.setAttribute('role', 'status');
  el.textContent = String(text);
  stack.appendChild(el);
  setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.remove(), 450);
  }, 4000);
}

/** API consumed by achievements.js (and any future module). */
window.CosmicAPI = {
  state,
  getProduction,
  getClickValue,
  getUpgradeCount,
  formatNumber,
  toast,
  registerSave: (fn) => { if (typeof fn === 'function') saveHooks.push(fn); },
  registerLoad: (fn) => { if (typeof fn === 'function') loadHooks.push(fn); },
  onTick: (fn) => { if (typeof fn === 'function') tickHooks.push(fn); },
};

/* --------------------------------------------------------------------------
    4.8 ACHIEVEMENTS PANEL (renders the module's defs; unlocks come from it)
    -------------------------------------------------------------------------- */
let achRenderedCount = -1;

function renderAchievementsPanel() {
  const mod = window.AchievementsModule;
  if (!mod || !els.achGrid) return;
  els.achGrid.innerHTML = '';
  for (const def of mod.defs) {
    const chip = document.createElement('div');
    chip.className = 'ach-chip';
    chip.dataset.ach = def.id;
    chip.title = `${def.name} — ${def.description}`;
    chip.setAttribute('role', 'img');
    chip.setAttribute('aria-label', `${def.name}: ${def.description}`);
    chip.textContent = def.icon;
    els.achGrid.appendChild(chip);
  }
  achRenderedCount = -1;
  updateAchievementsPanel();
}

/** Cheap per-tick refresh: only touches the DOM when the count changed. */
function updateAchievementsPanel() {
  const mod = window.AchievementsModule;
  if (!mod || !els.achGrid) return;
  const count = mod.count();
  if (els.achCount) els.achCount.textContent = `${count}/${mod.total()}`;
  if (count === achRenderedCount) return;
  achRenderedCount = count;
  els.achGrid.querySelectorAll('.ach-chip').forEach((chip) => {
    chip.classList.toggle('unlocked', mod.isUnlocked(chip.dataset.ach));
  });
}

/* --------------------------------------------------------------------------
    4.9 KEYBOARD — Space clicks the star (accessibility)
    -------------------------------------------------------------------------- */
let lastKeyClickAt = 0;
function handleKeyClick(event) {
  if (event.code !== 'Space' && event.key !== ' ') return;
  // Let natively-focusable controls keep their own Space activation.
  const ae = document.activeElement;
  if (ae && ['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) return;
  event.preventDefault();
  const now = Date.now();
  if (now - lastKeyClickAt < 60) return; // throttle key auto-repeat
  lastKeyClickAt = now;
  if (els.starButton) handleStarClick({ clientX: 0, clientY: 0 });
}

/* --------------------------------------------------------------------------
   5. VISUAL FEEDBACK — floating "+N" animation
   -------------------------------------------------------------------------- */
function spawnFloatingText(text, x, y) {
  const el = document.createElement('div');
  el.className = 'float-text';
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.position = 'fixed';
  el.style.pointerEvents = 'none';
  el.style.fontWeight = 'bold';
  el.style.color = '#ffd86b';
  el.style.textShadow = '0 0 6px rgba(255, 216, 107, 0.8)';
  el.style.zIndex = '9999';
  el.style.transition = `transform ${CLICK_ANIM_MS}ms ease-out, opacity ${CLICK_ANIM_MS}ms ease-out`;
  document.body.appendChild(el);

  // Trigger the animation on the next frame so the transition applies.
  requestAnimationFrame(() => {
    el.style.transform = 'translateY(-60px) scale(1.3)';
    el.style.opacity = '0';
  });

  setTimeout(() => el.remove(), CLICK_ANIM_MS);
}

/** Brief "pulse" class on an element for tactile feedback. */
function pulseElement(el) {
  if (!el) return;
  el.classList.add('pulse');
  setTimeout(() => el.classList.remove('pulse'), 150);
}

/* --------------------------------------------------------------------------
   5.5 CANVAS VISUALS — drifting starfield, shooting stars, click particles
   -------------------------------------------------------------------------- */
const visuals = {
  canvas: null,
  ctx: null,
  width: 0,
  height: 0,
  dpr: 1,
  stars: [],       // background twinkling stars
  particles: [],   // short-lived burst particles
  shooters: [],    // shooting stars
  moteTimer: 0,    // passive-income motes spawn timer (seconds)
  shootTimer: 0,   // shooting-star spawn timer (seconds)
  reducedMotion: false,
};

function initVisuals() {
  const canvas = $('space-canvas');
  if (!canvas || !canvas.getContext) return;
  visuals.canvas = canvas;
  visuals.ctx = canvas.getContext('2d');
  visuals.reducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  resizeVisualsCanvas();
  window.addEventListener('resize', resizeVisualsCanvas);
  // If the canvas starts out 0x0 (hidden layout), the rect check above
  // early-returns and stars would stay empty until a window resize.
  // A ResizeObserver re-runs the resize (and reseed) whenever the
  // canvas gains a real size, even without a window resize event.
  if (typeof ResizeObserver !== 'undefined') {
    try { new ResizeObserver(resizeVisualsCanvas).observe(canvas); } catch (_) { /* old impls */ }
  }
  seedVisualStars();
  if (visuals.reducedMotion) { drawStaticVisuals(); return; } // static starfield only — no animation loop
  requestAnimationFrame(visualsFrame);
}

function resizeVisualsCanvas() {
  const { canvas, ctx } = visuals;
  if (!canvas || !ctx) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  visuals.dpr = Math.min(window.devicePixelRatio || 1, 2);
  visuals.width = rect.width;
  visuals.height = rect.height;
  canvas.width = Math.round(rect.width * visuals.dpr);
  canvas.height = Math.round(rect.height * visuals.dpr);
  ctx.setTransform(visuals.dpr, 0, 0, visuals.dpr, 0, 0);
  const outOfBounds = visuals.stars.some((s) => s.x > visuals.width || s.y > visuals.height);
  if (visuals.stars.length === 0 || outOfBounds) seedVisualStars();
  if (visuals.reducedMotion) drawStaticVisuals();
}

/** Paint one static starfield frame (used when prefers-reduced-motion: reduce). */
function drawStaticVisuals() {
  const { ctx, width, height } = visuals;
  if (!ctx || !width || !height) return;
  ctx.clearRect(0, 0, width, height);
  for (const s of visuals.stars) {
    if (s.x > width || s.y > height) continue; // skip stragglers from a larger viewport
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fillStyle = s.hue === 0 ? 'rgba(255, 255, 255, 0.55)' : `hsla(${s.hue}, 90%, 75%, 0.55)`;
    ctx.fill();
  }
}

function seedVisualStars() {
  const count = Math.round(Math.min(140, (visuals.width * visuals.height) / 6000));
  visuals.stars = [];
  for (let i = 0; i < count; i++) {
    visuals.stars.push({
      x: Math.random() * visuals.width,
      y: Math.random() * visuals.height,
      r: randRange(0.4, 1.6),
      speed: randRange(2, 9),               // slow downward drift, px/s
      twinkle: Math.random() * Math.PI * 2, // phase
      twinkleSpeed: randRange(0.6, 2.2),
      hue: Math.random() < 0.85 ? 0 : (Math.random() < 0.5 ? 190 : 265), // some cyan/violet
    });
  }
}

/**
 * Burst of sparkly particles at a screen position (clientX/clientY coords).
 * opts: { count, gold, spread } — gold tints the burst amber (golden stars).
 */
function spawnClickParticles(x, y, opts) {
  if (visuals.reducedMotion || !visuals.canvas) return;
  const rect = visuals.canvas.getBoundingClientRect();
  const px = x - rect.left;
  const py = y - rect.top;
  if (px < -60 || py < -60 || px > visuals.width + 60 || py > visuals.height + 60) return;
  const count = (opts && opts.count) || 14;
  const gold = !!(opts && opts.gold);
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = randRange(40, 220) * ((opts && opts.spread) || 1);
    visuals.particles.push({
      x: px,
      y: py,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 30,
      life: randRange(0.35, 0.8),
      age: 0,
      r: randRange(1, 3),
      gold,
      hue: gold ? 45 : (Math.random() < 0.5 ? 230 : 190),
    });
  }
  if (visuals.particles.length > 400) {
    visuals.particles.splice(0, visuals.particles.length - 400);
  }
}

/** Re-trigger the star's shockwave ring (CSS animation restart trick). */
function triggerShockwave() {
  const wave = document.querySelector('.star-scene .shockwave');
  if (!wave) return;
  wave.classList.remove('zap');
  void wave.offsetWidth; // reflow so the animation restarts
  wave.classList.add('zap');
}

/** Pop the big score readout with the .bump class when the number changes. */
let lastScoreText = '';
function bumpScoreOnUpdate() {
  if (!els.stardustCount) return;
  const text = els.stardustCount.textContent;
  if (text === lastScoreText) return;
  lastScoreText = text;
  els.stardustCount.classList.add('bump');
  clearTimeout(bumpScoreOnUpdate._t);
  bumpScoreOnUpdate._t = setTimeout(() => {
    els.stardustCount.classList.remove('bump');
  }, 120);
}

let visualsLastTime = 0;
function visualsFrame(now) {
  const { ctx, width, height } = visuals;
  if (!ctx) return;
  const dt = Math.min((now - visualsLastTime) / 1000 || 0.016, 0.05);
  visualsLastTime = now;

  ctx.clearRect(0, 0, width, height);

  const frenzy = getBuffMultiplier() > 1;

  // --- background twinkling stars (slow drift + sinusoidal twinkle) ---
  for (const s of visuals.stars) {
    s.y += s.speed * dt;
    if (s.y > height + 2) { s.y = -2; s.x = Math.random() * width; }
    s.twinkle += s.twinkleSpeed * dt;
    const alpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(s.twinkle));
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    if (s.hue === 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    } else {
      ctx.fillStyle = `hsla(${s.hue}, 90%, 75%, ${alpha})`;
    }
    ctx.fill();
  }

  // --- shooting stars, roughly every 4–9 seconds ---
  visuals.shootTimer -= dt;
  if (visuals.shootTimer <= 0 && visuals.shooters.length < 2) {
    visuals.shootTimer = randRange(4, 9);
    visuals.shooters.push({
      x: randRange(width * 0.1, width * 0.9),
      y: randRange(0, height * 0.3),
      vx: randRange(260, 420) * (Math.random() < 0.5 ? -1 : 1),
      vy: randRange(120, 220),
      age: 0,
      life: randRange(0.6, 1.1),
    });
  }
  for (let i = visuals.shooters.length - 1; i >= 0; i--) {
    const sh = visuals.shooters[i];
    sh.age += dt;
    sh.x += sh.vx * dt;
    sh.y += sh.vy * dt;
    if (sh.age >= sh.life) { visuals.shooters.splice(i, 1); continue; }
    const fade = 1 - sh.age / sh.life;
    const tail = 0.09;
    const grad = ctx.createLinearGradient(
      sh.x - sh.vx * tail, sh.y - sh.vy * tail, sh.x, sh.y
    );
    grad.addColorStop(0, 'rgba(139, 156, 255, 0)');
    grad.addColorStop(1, `rgba(255, 255, 255, ${0.9 * fade})`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sh.x - sh.vx * tail, sh.y - sh.vy * tail);
    ctx.lineTo(sh.x, sh.y);
    ctx.stroke();
  }

  // --- passive-income motes rising from the star ---
  visuals.moteTimer -= dt;
  if (visuals.moteTimer <= 0 && els.starButton && getProduction() > 0) {
    visuals.moteTimer = frenzy ? 0.35 : randRange(0.9, 1.6);
    const rect = els.starButton.getBoundingClientRect();
    const canvasRect = visuals.canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2 - canvasRect.left;
    const cy = rect.top + rect.height / 2 - canvasRect.top;
    for (let i = 0; i < (frenzy ? 3 : 1); i++) {
      visuals.particles.push({
        x: cx + randRange(-rect.width / 2, rect.width / 2),
        y: cy + randRange(-20, 20),
        vx: randRange(-12, 12),
        vy: randRange(-70, -40),
        life: randRange(0.9, 1.5),
        age: 0,
        r: randRange(1, 2.2),
        gold: frenzy,
        hue: frenzy ? 30 : 210,
      });
    }
  }

  // --- burst particles ---
  for (let i = visuals.particles.length - 1; i >= 0; i--) {
    const p = visuals.particles[i];
    p.age += dt;
    if (p.age >= p.life) { visuals.particles.splice(i, 1); continue; }
    p.vy += 140 * dt; // light gravity
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const fade = 1 - p.age / p.life;
    if (p.gold) {
      ctx.fillStyle = `rgba(255, 216, 107, ${fade})`;
    } else {
      ctx.fillStyle = `hsla(${p.hue}, 95%, 72%, ${fade})`;
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * fade + 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  requestAnimationFrame(visualsFrame);
}

/* --------------------------------------------------------------------------
   6. CLICK HANDLER
   -------------------------------------------------------------------------- */
function handleStarClick(event) {
  const earned = getClickValue();
  state.stardust += earned;
  state.lifetimeStardust += earned;
  state.totalClicks += 1;

  // Track click timestamps for clicks-per-second stat.
  const now = Date.now();
  state._recentClicks.push(now);

  // Floating "+N" at the cursor (fallback: center of the button).
  let x = event.clientX;
  let y = event.clientY;
  if ((!x && !y) && els.starButton) {
    const rect = els.starButton.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + rect.height / 2;
  }
  spawnFloatingText(`+${formatNumber(earned)}`, x, y);
  spawnClickParticles(x, y);
  triggerShockwave();

  pulseElement(els.starButton);
  updateStats();
  updateShopAffordability();

  // Feature modules (achievements, buffs UI, …) get a say every tick.
  for (const fn of tickHooks) {
    try { fn(); } catch (err) { /* a broken module must not kill the loop */ }
  }
  updateBuffBar();
  updateAchievementsPanel();
}

/* --------------------------------------------------------------------------
   7. SHOP — rendering & purchasing
   -------------------------------------------------------------------------- */

/** Build the shop DOM once. Buy buttons use data-upgrade attributes. */
function renderShop() {
  els.shop.innerHTML = '';

  for (const def of UPGRADE_DEFS) {
    const btn = document.createElement('button');
    btn.className = 'upgrade-card';
    btn.dataset.upgrade = def.id;
    btn.dataset.unlockAt = def.unlockAt;
    btn.addEventListener('click', () => buyUpgrade(def.id));
    els.shop.appendChild(btn);
  }
  updateShop();
}

/** Refresh shop text, visibility, and affordability styling. */
function updateShop() {
  const items = els.shop.querySelectorAll('.upgrade-card');
  items.forEach((btn) => {
    const def = UPGRADE_DEFS.find((d) => d.id === btn.dataset.upgrade);
    if (!def) return;

    const unlocked = state.lifetimeStardust >= def.unlockAt;
    btn.style.display = unlocked ? '' : 'none';
    if (!unlocked) return;

    const cost = getUpgradeCost(def);
    const count = getUpgradeCount(def.id);
    const affordable = state.stardust >= cost;

    btn.innerHTML =
      `<span class="upgrade-icon">✦</span>` +
      `<span class="upgrade-info">` +
        `<span class="upgrade-name">${def.name}</span>` +
        `<span class="upgrade-desc">${def.description}</span>` +
        `<span class="upgrade-rate">${getUpgradeRateLabel(def)}</span>` +
      `</span>` +
      `<span class="upgrade-cost">${formatNumber(cost)} ✦</span>` +
      `<span class="upgrade-owned">Owned: ${count}</span>`;

    btn.disabled = !affordable;
    btn.classList.toggle('disabled', !affordable);
    btn.classList.toggle('purchased', count > 0 && !affordable);
  });
}

/** Lightweight affordability refresh (called on click/tick without full rebuild). */
function updateShopAffordability() {
  const items = els.shop.querySelectorAll('.upgrade-card');
  let newlyUnlocked = false;
  items.forEach((btn) => {
    const def = UPGRADE_DEFS.find((d) => d.id === btn.dataset.upgrade);
    if (!def) return;
    // BUG-CLICKER-1: an item that crosses its unlock threshold during passive
    // income must become visible here, not wait for a purchase/reload.
    const unlocked = state.lifetimeStardust >= def.unlockAt;
    if (unlocked && btn.style.display === 'none') {
      newlyUnlocked = true;
      return;
    }
    if (!unlocked) return;
    const affordable = state.stardust >= getUpgradeCost(def);
    btn.disabled = !affordable;
    btn.classList.toggle('disabled', !affordable);
    btn.classList.toggle('purchased', getUpgradeCount(def.id) > 0 && !affordable);
  });
  if (newlyUnlocked) updateShop(); // full refresh: unhide + render newly-unlocked cards
}

/** Purchase one unit of an upgrade if affordable. */
function buyUpgrade(id) {
  const def = UPGRADE_DEFS.find((d) => d.id === id);
  if (!def) return;

  const cost = getUpgradeCost(def);
  if (state.stardust < cost) return;

  state.stardust -= cost;
  const entry = state.upgrades.find((u) => u.id === id);
  if (entry) entry.count += 1;

  const card = els.shop.querySelector(`[data-upgrade="${id}"]`);
  if (card) {
    card.classList.add('just-bought');
    setTimeout(() => card.classList.remove('just-bought'), 500);
  }

  updateShop();
  updateStats();
}

/* --------------------------------------------------------------------------
   8. STATS PANEL
   -------------------------------------------------------------------------- */
function updateStats() {
  if (els.stardustCount)     els.stardustCount.textContent = formatNumber(state.stardust);
  if (els.stardustPerSecond) els.stardustPerSecond.textContent = formatNumber(getProduction()) + ' stardust / sec';
  if (els.totalClicks)       els.totalClicks.textContent = formatNumber(state.totalClicks);
  if (els.lifetimeStardust)  els.lifetimeStardust.textContent = formatNumber(state.lifetimeStardust);
  if (els.prestigeLevel)     els.prestigeLevel.textContent = state.prestigeLevel;
  if (els.goldenCaught)      els.goldenCaught.textContent = formatNumber(state.goldenCaught);

  // Clicks per second: count clicks in the last 5 seconds.
  const now = Date.now();
  state._recentClicks = state._recentClicks.filter((t) => now - t < 5000);
  if (els.clicksPerSecond) {
    els.clicksPerSecond.textContent = (state._recentClicks.length / 5).toFixed(1);
  }

  updatePrestigeButton();
  bumpScoreOnUpdate();
}

/* --------------------------------------------------------------------------
   9. PRESTIGE SYSTEM
   Reset progress in exchange for a permanent +25% multiplier per level.
   Requirement: at least 1,000,000 lifetime stardust.
   -------------------------------------------------------------------------- */
const PRESTIGE_REQUIREMENT = 1_000_000;

/**
 * Prestige levels available right now. Lifetime earnings determine the
 * total level reachable (floor(sqrt(lifetime / REQ))); anything at or
 * below the current prestigeLevel has already been claimed, so it is
 * subtracted — otherwise the same lifetime earnings could be
 * prestiged over and over for unbounded levels.
 */
function getPendingPrestigeLevels() {
  const total = Math.floor(Math.sqrt(state.lifetimeStardust / PRESTIGE_REQUIREMENT));
  return Math.max(0, total - state.prestigeLevel);
}

/**
 * Stardust needed (lifetime) to reach the next prestige level.
 * Inverse of getPendingPrestigeLevels(): pending = floor(sqrt(lifetime / REQ)),
 * so the next level unlocks at REQ * (currentLevel + 1)^2.
 */
function getNextPrestigeThreshold() {
  return PRESTIGE_REQUIREMENT * Math.pow(state.prestigeLevel + 1, 2);
}

function updatePrestigeButton() {
  if (!els.prestigeButton) return;
  const pending = getPendingPrestigeLevels();
  if (pending > 0) {
    els.prestigeButton.disabled = false;
    els.prestigeButton.textContent =
      `Prestige (+${pending} level${pending > 1 ? 's' : ''}) — ` +
      `new multiplier: ${(1 + (state.prestigeLevel + pending) * 0.25).toFixed(2)}x`;
  } else {
    els.prestigeButton.disabled = true;
    const needed = getNextPrestigeThreshold();
    const remaining = Math.max(0, Math.ceil(needed - state.lifetimeStardust));
    els.prestigeButton.textContent =
      `Prestige (need ${formatNumber(remaining)} more lifetime stardust)`;
  }
}

function doPrestige() {
  const pending = getPendingPrestigeLevels();
  if (pending <= 0) return;

  const confirmed = window.confirm(
    `Prestige now for +${pending} level(s)?\n\n` +
    `You will lose all stardust and upgrades, but gain a permanent ` +
    `multiplier of ${(1 + (state.prestigeLevel + pending) * 0.25).toFixed(2)}x.`
  );
  if (!confirmed) return;

  state.prestigeLevel += pending;
  state.stardust = 0;
  state.totalClicks = 0;
  // lifetimeStardust is intentionally kept — it drives future prestige gains.
  // Pending levels are computed relative to prestigeLevel, so already-claimed
  // levels are not re-granted after this reset.
  state.upgrades.forEach((u) => { u.count = 0; });

  saveGame();
  updateShop();
  updateStats();
}

/* --------------------------------------------------------------------------
   10. SAVE / LOAD (localStorage)
   -------------------------------------------------------------------------- */
function saveGame() {
  try {
    const payload = {
      stardust: state.stardust,
      totalClicks: state.totalClicks,
      lifetimeStardust: state.lifetimeStardust,
      prestigeLevel: state.prestigeLevel,
      goldenCaught: state.goldenCaught,
      upgrades: state.upgrades,
      modules: collectModuleSave(),
      savedAt: Date.now(),
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    flashSaveIndicator(true);
    setSaveStatus('Game saved ✓');
    return true;
  } catch (err) {
    console.warn('Cosmic Clicker: save failed.', err);
    flashSaveIndicator(false);
    setSaveStatus('Save failed ✗');
    return false;
  }
}

/** Blink the save indicator dot through "saving" → "saved" (or off on failure). */
function flashSaveIndicator(ok) {
  const ind = els.saveIndicator;
  if (!ind) return;
  ind.classList.remove('saved');
  ind.classList.add('saving');
  setTimeout(() => {
    ind.classList.remove('saving');
    if (ok) ind.classList.add('saved');
  }, 500);
}

function loadGame() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;

    const data = JSON.parse(raw);
    state.stardust        = Number(data.stardust) || 0;
    state.totalClicks     = Number(data.totalClicks) || 0;
    state.lifetimeStardust = Number(data.lifetimeStardust) || 0;
    state.prestigeLevel   = Number(data.prestigeLevel) || 0;
    state.goldenCaught    = Math.max(0, Number(data.goldenCaught) || 0);

    // Merge saved upgrade counts onto the current definitions (version-safe).
    if (Array.isArray(data.upgrades)) {
      for (const saved of data.upgrades) {
        const entry = state.upgrades.find((u) => u.id === saved.id);
        if (entry) entry.count = Math.max(0, Number(saved.count) || 0);
      }
    }

    // Let feature modules restore their own state (old saves simply pass undefined).
    for (const fn of loadHooks) {
      try { fn(data.modules); } catch (err) { console.warn('Cosmic Clicker: module load hook failed.', err); }
    }

    // Offline progress: award production for time away (capped at 8 hours).
    if (data.savedAt) {
      const awaySeconds = Math.min(Math.max(0, (Date.now() - data.savedAt) / 1000), 8 * 3600);
      const offline = getProduction() * awaySeconds;
      if (offline > 0) {
        state.stardust += offline;
        state.lifetimeStardust += offline;
        setSaveStatus(`Welcome back! +${formatNumber(offline)} offline stardust`);
      }
    }
    return true;
  } catch (err) {
    console.warn('Cosmic Clicker: load failed.', err);
    return false;
  }
}

let saveStatusTimer = null;
function setSaveStatus(text) {
  if (!els.saveStatusText) return;
  els.saveStatusText.textContent = text;
  clearTimeout(saveStatusTimer);
  saveStatusTimer = setTimeout(() => {
    els.saveStatusText.textContent = '';
  }, 3000);
}

/* --------------------------------------------------------------------------
   11. GAME LOOP — runs every 100ms
   -------------------------------------------------------------------------- */
// BUG-CLICKER-2: background-tab setInterval throttling can stretch the 100ms
// tick to ~once per minute, so award production for the REAL elapsed wall-clock
// time between ticks instead of a fixed TICK_INTERVAL_MS slice. Catch-up is
// clamped to TICK_MAX_CATCHUP_MS so a single tick can't award a huge unbounded
// amount after an extreme stall (laptop sleep, debugger pause, …); longer absences
// are still covered by the offline award in loadGame() on reload.
let lastTickAt = Date.now();
const TICK_MAX_CATCHUP_MS = 60000;

function gameTick() {
  const now = Date.now();
  let elapsedMs = now - lastTickAt;
  lastTickAt = now;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) elapsedMs = TICK_INTERVAL_MS;
  if (elapsedMs > TICK_MAX_CATCHUP_MS) elapsedMs = TICK_MAX_CATCHUP_MS;
  const earned = getProduction() * (elapsedMs / 1000);
  if (earned > 0) {
    state.stardust += earned;
    state.lifetimeStardust += earned;
  }
  // Feature modules get a say every tick (achievements etc.).
  for (const fn of tickHooks) {
    try { fn(); } catch (err) { /* a broken module must not kill the loop */ }
  }
  updateBuffBar();
  updateAchievementsPanel();
  updateStats();
  updateShopAffordability();
}

/* --------------------------------------------------------------------------
   12. INITIALIZATION
   -------------------------------------------------------------------------- */
function init() {
  // BUG-CLICKER-3: show the default status BEFORE loadGame() so an offline
  // "Welcome back! +X" message set by loadGame() is not overwritten in the
  // same synchronous pass (text would never paint).
  setSaveStatus('Ready');
  loadGame();
  renderShop();
  updateStats();

  // Main click target.
  if (els.starButton) {
    els.starButton.addEventListener('click', handleStarClick);
  }

  // Prestige button.
  if (els.prestigeButton) {
    els.prestigeButton.addEventListener('click', doPrestige);
  }

  // Top-bar save / reset.
  if (els.saveNowButton) {
    els.saveNowButton.addEventListener('click', saveGame);
  }
  if (els.resetButton) {
    els.resetButton.addEventListener('click', () => {
      const ok = window.confirm('Erase ALL progress?\n\nStardust, upgrades, prestige AND achievements will be lost forever.');
      if (!ok) return;
      try { localStorage.removeItem(SAVE_KEY); } catch (err) { /* ignore */ }
      location.reload();
    });
  }

  // Keyboard: Space clicks the star.
  document.addEventListener('keydown', handleKeyClick);

  // Achievements panel (module script has already run — defer guarantees order).
  renderAchievementsPanel();

  // Canvas visuals: starfield, particles, shockwaves (no-ops if canvas missing).
  initVisuals();

  // Golden stars: first one a little after startup, then every 40–90s.
  scheduleGoldenStar(randRange(GOLDEN_FIRST_DELAY_MS, GOLDEN_FIRST_DELAY_MS * 2));

  // Game loop.
  lastTickAt = Date.now();
  setInterval(gameTick, TICK_INTERVAL_MS);

  // Autosave every 30 seconds.
  setInterval(saveGame, SAVE_INTERVAL_MS);

  // Save on page unload (and on mobile tab hide).
  window.addEventListener('beforeunload', saveGame);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveGame();
  });
}

// Start once the DOM is ready. Note: while deferred scripts execute,
// document.readyState is already "interactive", so we must wait for
// DOMContentLoaded (which fires AFTER all deferred scripts, including
// achievements.js) rather than calling init() immediately.
if (document.readyState === 'complete') {
  init();
} else {
  document.addEventListener('DOMContentLoaded', init);
}