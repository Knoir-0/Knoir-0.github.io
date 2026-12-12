'use strict';

/* ============================================================================
 * Cosmic Clicker — Achievements Module
 * Plain ES2020, no dependencies, no build step.
 *
 * Depends on window.CosmicAPI (provided by host script.js BEFORE this file):
 *   { state, getProduction(), getClickValue(), getUpgradeCount(id),
 *     formatNumber(n), toast(text, kind), registerSave(fn), registerLoad(fn),
 *     onTick(fn) }
 * ==========================================================================*/

const UPGRADE_IDS = [
  'auto-clicker',
  'stardust-gloves',
  'nebula-harvester',
  'black-hole',
  'supernova-reactor',
  'galactic-core'
];

/* ---------------------------------------------------------------- helpers */

function num(src, key) {
  if (!src) return 0;
  const v = src[key];
  return (typeof v === 'number' && isFinite(v)) ? v : 0;
}

function countOf(api, id) {
  if (api && typeof api.getUpgradeCount === 'function') {
    try {
      const n = api.getUpgradeCount(id);
      return (typeof n === 'number' && isFinite(n)) ? n : 0;
    } catch (e) { return 0; }
  }
  return 0;
}

function upgradeList(state) {
  return (state && Array.isArray(state.upgrades)) ? state.upgrades : [];
}

/** Highest count owned across any single upgrade type. */
function maxOfAny(state) {
  let max = 0;
  for (const u of upgradeList(state)) {
    const c = (u && typeof u.count === 'number' && isFinite(u.count)) ? u.count : 0;
    if (c > max) max = c;
  }
  return max;
}

/** True when every one of the 6 upgrade types is owned at least once. */
function ownsAllTypes(state) {
  const owned = new Set();
  for (const u of upgradeList(state)) {
    const c = (u && typeof u.count === 'number' && isFinite(u.count)) ? u.count : 0;
    if (u && u.id && c > 0) owned.add(u.id);
  }
  return UPGRADE_IDS.every(id => owned.has(id));
}

function production(api) {
  if (api && typeof api.getProduction === 'function') {
    try { const v = api.getProduction(); return (typeof v === 'number' && isFinite(v)) ? v : 0; }
    catch (e) { return 0; }
  }
  return 0;
}

function clickValue(api) {
  if (api && typeof api.getClickValue === 'function') {
    try { const v = api.getClickValue(); return (typeof v === 'number' && isFinite(v)) ? v : 0; }
    catch (e) { return 0; }
  }
  return 0;
}

/* ------------------------------------------------------- achievement defs */

const ACHIEVEMENT_DEFS = [
  /* ---- click milestones ---- */
  { id: 'first-contact', name: 'First Contact', description: 'Click the star once. The universe notices.', icon: '✨',
    check: (s) => num(s, 'totalClicks') >= 1 },
  { id: 'click-10', name: 'Warm Hands', description: 'Click 10 times.', icon: '👆',
    check: (s) => num(s, 'totalClicks') >= 10 },
  { id: 'click-100', name: 'Finger Workout', description: 'Click 100 times.', icon: '🖐️',
    check: (s) => num(s, 'totalClicks') >= 100 },
  { id: 'click-1000', name: 'Click Machine', description: 'Click 1,000 times.', icon: '⚙️',
    check: (s) => num(s, 'totalClicks') >= 1000 },
  { id: 'click-10000', name: 'Carpal Cosmos', description: 'Click 10,000 times. See a physician.', icon: '🦴',
    check: (s) => num(s, 'totalClicks') >= 10000 },

  /* ---- lifetime stardust milestones ---- */
  { id: 'dust-1k', name: 'Pocketful of Stardust', description: 'Earn 1K stardust over your lifetime.', icon: '🌟',
    check: (s) => num(s, 'lifetimeStardust') >= 1e3 },
  { id: 'dust-1m', name: 'Million Motes', description: 'Earn 1M stardust over your lifetime.', icon: '💫',
    check: (s) => num(s, 'lifetimeStardust') >= 1e6 },
  { id: 'dust-1b', name: 'Billion Bright', description: 'Earn 1B stardust over your lifetime.', icon: '🌠',
    check: (s) => num(s, 'lifetimeStardust') >= 1e9 },
  { id: 'dust-1t', name: 'Trillion Tremor', description: 'Earn 1T stardust over your lifetime.', icon: '🌌',
    check: (s) => num(s, 'lifetimeStardust') >= 1e12 },

  /* ---- upgrade ownership ---- */
  { id: 'first-upgrade', name: 'Upgraded', description: 'Buy your first upgrade of any kind.', icon: '🛠️',
    check: (s, api) => maxOfAny(s) >= 1 || countOf(api, 'auto-clicker') >= 1 },
  { id: 'ten-of-a-kind', name: 'Specialize', description: 'Own 10 of a single upgrade type.', icon: '🔟',
    check: (s) => maxOfAny(s) >= 10 },
  { id: 'twenty-five-of-a-kind', name: 'Mass Production', description: 'Own 25 of a single upgrade type.', icon: '🏭',
    check: (s) => maxOfAny(s) >= 25 },
  { id: 'full-spectrum', name: 'Full Spectrum', description: 'Own at least one of all 6 upgrade types.', icon: '🌈',
    check: (s) => ownsAllTypes(s) },
  { id: 'automation-nation', name: 'Automation Nation', description: 'Own 50 auto-clickers.', icon: '🤖',
    check: (s, api) => countOf(api, 'auto-clicker') >= 50 },
  { id: 'event-horizon', name: 'Event Horizon', description: 'Own a black hole. Please keep it contained.', icon: '🕳️',
    check: (s, api) => countOf(api, 'black-hole') >= 1 },
  { id: 'let-it-glow', name: 'Let It Glow', description: 'Own a supernova reactor.', icon: '☢️',
    check: (s, api) => countOf(api, 'supernova-reactor') >= 1 },

  /* ---- prestige ---- */
  { id: 'reborn', name: 'Reborn', description: 'Prestige for the first time.', icon: '🔁',
    check: (s) => num(s, 'prestigeLevel') >= 1 },
  { id: 'void-veteran', name: 'Veteran of the Void', description: 'Reach prestige level 5.', icon: '🜏',
    check: (s) => num(s, 'prestigeLevel') >= 5 },

  /* ---- production / power ---- */
  { id: 'steady-stream', name: 'Steady Stream', description: 'Reach 100 stardust per second.', icon: '🌊',
    check: (s, api) => production(api) >= 100 },
  { id: 'stardust-tsunami', name: 'Stardust Tsunami', description: 'Reach 10K stardust per second.', icon: '🌀',
    check: (s, api) => production(api) >= 10000 },
  { id: 'heavy-handed', name: 'Heavy Handed', description: 'Hit for 1,000 stardust in a single click.', icon: '🔨',
    check: (s, api) => clickValue(api) >= 1000 },

  /* ---- secret-ish / fun ---- */
  { id: 'whale', name: 'Whale', description: 'Hold 1M stardust in your wallet at the same time.', icon: '🐋',
    check: (s) => num(s, 'stardust') >= 1e6 },
  { id: 'galactic-core-holder', name: 'Core Sample', description: 'Get your hands on a galactic core.', icon: '🪐',
    check: (s, api) => countOf(api, 'galactic-core') >= 1 },
];

/* ============================================================================
 * Runtime
 * ==========================================================================*/

(function initAchievementsModule() {
  const api = (typeof window !== 'undefined' && window.CosmicAPI) || null;
  const unlocked = new Set();
  const TOAST_MS = 4000;
  const FADE_MS = 420;

  function ensureStack() {
    if (typeof document === 'undefined' || !document.body) return null;
    let stack = document.getElementById('cosmic-toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'cosmic-toast-stack';
      stack.className = 'cosmic-toast-stack';
      document.body.appendChild(stack);
    }
    return stack;
  }

  /** Self-contained fallback used only when CosmicAPI.toast is unavailable. */
  function fallbackToast(text, kind) {
    try {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      const stack = ensureStack();
      if (!stack) return;
      const el = document.createElement('div');
      el.className = 'cosmic-toast cosmic-toast--' + (kind || 'info');
      el.setAttribute('role', 'status');
      el.textContent = String(text);
      stack.appendChild(el);
      window.setTimeout(function () {
        el.classList.add('hide');
        window.setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, FADE_MS);
      }, TOAST_MS);
    } catch (e) { /* never throw from a notification */ }
  }

  function notify(text) {
    try {
      if (api && typeof api.toast === 'function') {
        api.toast(text, 'achievement');
        return;
      }
    } catch (e) { /* fall through to local toast */ }
    fallbackToast(text, 'achievement');
  }

  function unlock(def) {
    if (!def || unlocked.has(def.id)) return;
    unlocked.add(def.id);
    notify('🏆 Achievement: ' + def.name);
  }

  function checkAll() {
    if (!api || !api.state) return;
    for (const def of ACHIEVEMENT_DEFS) {
      if (unlocked.has(def.id)) continue;
      let ok = false;
      try { ok = !!def.check(api.state, api); } catch (e) { ok = false; }
      if (ok) unlock(def);
    }
  }

  function serialize() {
    return { unlocked: Array.from(unlocked) };
  }

  function deserialize(data) {
    unlocked.clear();
    let list = null;
    if (Array.isArray(data)) list = data;
    else if (data && Array.isArray(data.unlocked)) list = data.unlocked;
    if (!list) return;
    const known = new Set(ACHIEVEMENT_DEFS.map(d => d.id));
    for (const id of list) {
      if (typeof id === 'string' && known.has(id)) unlocked.add(id);
    }
  }

  if (api) {
    if (typeof api.registerSave === 'function') {
      try { api.registerSave(serialize); } catch (e) { /* ignore */ }
    }
    if (typeof api.registerLoad === 'function') {
      try { api.registerLoad(deserialize); } catch (e) { /* ignore */ }
    }
    if (typeof api.onTick === 'function') {
      try { api.onTick(checkAll); } catch (e) { /* ignore */ }
    }
    checkAll();
  } else if (typeof console !== 'undefined' && console.warn) {
    console.warn('[Achievements] window.CosmicAPI missing — module idle.');
  }

  if (typeof window !== 'undefined') {
    window.AchievementsModule = {
      defs: ACHIEVEMENT_DEFS,
      unlocked: () => Array.from(unlocked),
      count: () => unlocked.size,
      total: () => ACHIEVEMENT_DEFS.length,
      isUnlocked: (id) => unlocked.has(id),
      check: checkAll
    };
  }
})();

/* ============================================================================
 * DOCUMENTATION — achievement id → condition
 * ----------------------------------------------------------------------------
 * first-contact            totalClicks >= 1
 * click-10                 totalClicks >= 10
 * click-100                totalClicks >= 100
 * click-1000               totalClicks >= 1000
 * click-10000              totalClicks >= 10000
 * dust-1k                  lifetimeStardust >= 1e3
 * dust-1m                  lifetimeStardust >= 1e6
 * dust-1b                  lifetimeStardust >= 1e9
 * dust-1t                  lifetimeStardust >= 1e12
 * first-upgrade            max owned count of any upgrade >= 1
 * ten-of-a-kind            max owned count of any single upgrade >= 10
 * twenty-five-of-a-kind    max owned count of any single upgrade >= 25
 * full-spectrum            >=1 owned of all 6 upgrade ids
 * automation-nation        getUpgradeCount('auto-clicker') >= 50
 * event-horizon            getUpgradeCount('black-hole') >= 1
 * let-it-glow              getUpgradeCount('supernova-reactor') >= 1
 * reborn                   prestigeLevel >= 1
 * void-veteran             prestigeLevel >= 5
 * steady-stream            getProduction() >= 100
 * stardust-tsunami         getProduction() >= 10000
 * heavy-handed             getClickValue() >= 1000
 * whale                    state.stardust >= 1e6 (held at once)
 * galactic-core-holder     getUpgradeCount('galactic-core') >= 1
 * ----------------------------------------------------------------------------
 * Save shape: { unlocked: string[] }  (unknown ids are dropped on load)
 * ==========================================================================*/