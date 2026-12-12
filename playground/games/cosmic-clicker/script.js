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

/** Total passive stardust per second (with prestige multiplier). */
function getProduction() {
  return getBaseProduction() * getPrestigeMultiplier();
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

  pulseElement(els.starButton);
  updateStats();
  updateShopAffordability();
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
  items.forEach((btn) => {
    const def = UPGRADE_DEFS.find((d) => d.id === btn.dataset.upgrade);
    if (!def || state.lifetimeStardust < def.unlockAt) return;
    const affordable = state.stardust >= getUpgradeCost(def);
    btn.disabled = !affordable;
    btn.classList.toggle('disabled', !affordable);
    btn.classList.toggle('purchased', getUpgradeCount(def.id) > 0 && !affordable);
  });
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

  // Clicks per second: count clicks in the last 5 seconds.
  const now = Date.now();
  state._recentClicks = state._recentClicks.filter((t) => now - t < 5000);
  if (els.clicksPerSecond) {
    els.clicksPerSecond.textContent = (state._recentClicks.length / 5).toFixed(1);
  }

  updatePrestigeButton();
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
      upgrades: state.upgrades,
      savedAt: Date.now(),
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    setSaveStatus('Game saved ✓');
    return true;
  } catch (err) {
    console.warn('Cosmic Clicker: save failed.', err);
    setSaveStatus('Save failed ✗');
    return false;
  }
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

    // Merge saved upgrade counts onto the current definitions (version-safe).
    if (Array.isArray(data.upgrades)) {
      for (const saved of data.upgrades) {
        const entry = state.upgrades.find((u) => u.id === saved.id);
        if (entry) entry.count = Math.max(0, Number(saved.count) || 0);
      }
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
function gameTick() {
  const earned = getProduction() * (TICK_INTERVAL_MS / 1000);
  if (earned > 0) {
    state.stardust += earned;
    state.lifetimeStardust += earned;
  }
  updateStats();
  updateShopAffordability();
}

/* --------------------------------------------------------------------------
   12. INITIALIZATION
   -------------------------------------------------------------------------- */
function init() {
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

  // Game loop.
  setInterval(gameTick, TICK_INTERVAL_MS);

  // Autosave every 30 seconds.
  setInterval(saveGame, SAVE_INTERVAL_MS);

  // Save on page unload (and on mobile tab hide).
  window.addEventListener('beforeunload', saveGame);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveGame();
  });

  setSaveStatus('Ready');
}

// Start once the DOM is ready.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}