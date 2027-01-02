// Smoke test for Shadowgrid (vm sandbox + stub DOM, no browser required)
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

function makeClassList(initial) {
  const set = new Set(initial || []);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    toggle: (c, force) => (force === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : (force ? set.add(c) : set.delete(c))),
    contains: (c) => set.has(c),
  };
}

function makeEl(id, initialClasses) {
  const listeners = {};
  return {
    id,
    textContent: '',
    classList: makeClassList(initialClasses),
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k]; },
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    dispatch(ev, payload) { (listeners[ev] || []).forEach((fn) => fn(payload || {})); },
    click() { this.dispatch('click', {}); },
    blur() {},
    closest() { return null; },
    getContext() {
      const noop = () => {};
      return {
        clearRect: noop, fillRect: noop, strokeRect: noop, beginPath: noop,
        moveTo: noop, lineTo: noop, closePath: noop, arc: noop, ellipse: noop,
        roundRect: noop, fill: noop, stroke: noop, save: noop, restore: noop,
        translate: noop, rotate: noop, scale: noop, fillText: noop,
        set fillStyle(_) {}, set strokeStyle(_) {}, set lineWidth(_) {},
        set globalAlpha(_) {}, set shadowColor(_) {}, set shadowBlur(_) {},
        set font(_) {}, set textAlign(_) {}, set textBaseline(_) {},
      };
    },
  };
}

const els = {
  'board': makeEl('board'),
  'score-value': makeEl('score-value'),
  'best-value': makeEl('best-value'),
  'vault-value': makeEl('vault-value'),
  'nodes-value': makeEl('nodes-value'),
  'lives-value': makeEl('lives-value'),
  'dash-status': makeEl('dash-status'),
  'chirp-status': makeEl('chirp-status'),
  'pause-btn': makeEl('pause-btn'),
  'mute-btn': makeEl('mute-btn'),
  'banner-toast': makeEl('banner-toast'),
  'overlay': makeEl('overlay'),
  'overlay-title': makeEl('overlay-title'),
  'overlay-text': makeEl('overlay-text'),
  'overlay-meta': makeEl('overlay-meta'),
  'overlay-button': makeEl('overlay-button'),
  'overlay-secondary-button': makeEl('overlay-secondary-button', ['is-hidden']),
  'btn-up': makeEl('btn-up'),
  'btn-down': makeEl('btn-down'),
  'btn-left': makeEl('btn-left'),
  'btn-right': makeEl('btn-right'),
  'btn-sneak': makeEl('btn-sneak'),
  'btn-chirp': makeEl('btn-chirp'),
  'btn-dash': makeEl('btn-dash'),
};

const winListeners = {};
const docListeners = {};
const storage = {};

const sandbox = {
  console,
  Math,
  Date,
  Number,
  String,
  Array,
  Set,
  setTimeout: () => 0,
  requestAnimationFrame: () => 0,
  localStorage: {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
  },
  document: {
    hidden: false,
    getElementById: (id) => els[id] || makeEl(id),
    addEventListener: (ev, fn) => { (docListeners[ev] = docListeners[ev] || []).push(fn); },
  },
  window: {
    addEventListener: (ev, fn) => { (winListeners[ev] = winListeners[ev] || []).push(fn); },
  },
};
sandbox.window.window = sandbox.window;

const code = fs.readFileSync('games/shadowgrid/script.js', 'utf8');
vm.runInNewContext(code, sandbox);

const api = sandbox.window.__shadowgrid;
assert(api, 'window.__shadowgrid should be exposed');

let passed = 0;
function check(cond, msg) {
  assert(cond, msg);
  passed++;
}

// 1. Starts in title phase
check(api.state().phase === 'title', 'Initial phase is title');

// 2. Start transitions to playing
api.start();
check(api.state().phase === 'playing', 'start() sets phase to playing');
check(api.drones().length >= 2, 'Vault 1 spawns patrol drones');

// 3. Movement & Dash
const startPos = api.fox();
api.triggerDash();
api.step(0.05);
const afterDash = api.fox();
check(Math.hypot(afterDash.x - startPos.x, afterDash.y - startPos.y) > 5, 'Dash moves the fox');

// 4. Decoy Chirp lures drones
api.triggerChirp();
const investigating = api.drones().some((d) => d.mode === 'investigate');
check(investigating, 'Decoy Chirp puts nearby drone into investigate mode');

// 5. FOX Easter egg during playing
const fireKey = (key, codeStr) => {
  (winListeners.keydown || []).forEach((fn) => fn({ key, code: codeStr, preventDefault: () => {} }));
};
fireKey('f', 'KeyF');
fireKey('o', 'KeyO');
fireKey('x', 'KeyX');
check(api.state().eggTimer > 0, 'Typing FOX activates Nine-Tails mode');

// 6. Pause & blur auto-pause
fireKey('p', 'KeyP');
check(api.state().phase === 'paused', 'P pauses the game');
fireKey('p', 'KeyP');
check(api.state().phase === 'playing', 'P resumes the game');
(winListeners.blur || []).forEach((fn) => fn({}));
check(api.state().phase === 'paused', 'blur auto-pauses while playing');

// 7. Procedural Vault 7+
api.loadVault(7);
check(api.drones().length >= 3, 'Procedural Vault 7 loads with drones');

console.log(`Shadowgrid smoke passed: ${passed}/${passed} checks`);
