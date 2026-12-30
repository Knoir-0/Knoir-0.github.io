// Regression test for BUG-PIN-1: the global keyup handler released the
// plunger on ANY plunger keyup while `state.plunger.holding` was true, with
// no `heldKeys` check (the flipper branches already did one). With two plunger
// keys held (e.g. Space + ArrowDown), releasing one fired the plunger even
// though the other key was still held.
// Fix (mirror flipper pattern): on plunger keyup, only call releasePlunger()
// when no plunger key remains in heldKeys.
//
// Runs games/cyber-pinball/script.js headlessly in a vm sandbox with a stub
// DOM and fake rAF (no Chrome needed).
// Usage: node smoke-cyber-pinball-plunger.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/cyber-pinball/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// --- Minimal DOM stub -------------------------------------------------------
const noopCtx = new Proxy({}, {
  get(t, prop) {
    if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
      return () => ({ addColorStop: () => {} });
    }
    if (typeof prop === 'string') return t[prop] !== undefined ? t[prop] : () => {};
    return undefined;
  },
  set(t, prop, v) { t[prop] = v; return true; },
});

function makeEl(id) {
  const listeners = {};
  const classes = new Set();
  return {
    id,
    textContent: '',
    width: 422,
    height: 760,
    style: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => (classes.has(c) ? classes.delete(c) : classes.add(c)),
      contains: (c) => classes.has(c),
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 422, height: 760 }),
    setPointerCapture() {},
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    focus() {},
    blur() {},
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
}

const elements = {};
const IDS = ['board', 'board-wrap', 'score-value', 'best-value', 'ball-value',
  'mult-value', 'pause-btn', 'mute-btn', 'overlay', 'overlay-title',
  'overlay-text', 'overlay-meta', 'overlay-button', 'banner-toast',
  'btn-left', 'btn-right', 'btn-launch', 'btn-nudge'];
IDS.forEach((id) => { elements[id] = makeEl(id); });

const winListeners = {};
const docListeners = {};

class KeyboardEvent {
  constructor(type, opts) {
    this.type = type;
    this.key = opts && opts.key !== undefined ? opts.key : '';
    this.code = opts && opts.code !== undefined ? opts.code : '';
    this.repeat = !!(opts && opts.repeat);
    this.ctrlKey = !!(opts && opts.ctrlKey);
    this.metaKey = !!(opts && opts.metaKey);
    this.altKey = !!(opts && opts.altKey);
    this.target = opts && opts.target;
    this.defaultPrevented = false;
  }
  preventDefault() { this.defaultPrevented = true; }
}

const sandbox = {
  document: {
    hidden: false,
    getElementById: (id) => elements[id] || makeEl(id),
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: () => 1,
  performance: { now: () => Date.now() },
  devicePixelRatio: 1,
  console,
  KeyboardEvent,
  Math, Date, JSON, Array, Object, String, Number, Map, Set, Proxy,
  parseInt, parseFloat, isNaN, setTimeout, clearTimeout,
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'cyber-pinball-script.js' });

const pin = sandbox.window.__cyberPinball;
check('test hook window.__cyberPinball exposed', !!pin);

function pressKey(key, code) {
  const ev = new KeyboardEvent('keydown', { key, code });
  (winListeners['keydown'] || []).forEach((fn) => fn(ev));
  return ev;
}
function releaseKey(code) {
  const ev = new KeyboardEvent('keyup', { code });
  (winListeners['keyup'] || []).forEach((fn) => fn(ev));
  return ev;
}

function chargeSteps(n) {
  // step() advances plunger charge (dt * 1.15 per step, clamped dt = 1/25).
  for (let i = 0; i < n; i++) pin.step(1 / 20);
}

const launched = () => pin.ballPositions().some((b) => b.vy < -500);
const chuteBall = () => pin.ballPositions().some((b) => !b.inPlay);

// --- BUG-PIN-1: releasing one of two held plunger keys must NOT launch ------

pin.start();
check('game starts in playing phase', pin.state().phase === 'playing');
check('ball spawns in plunger chute', chuteBall());
check('ball not yet launched', !launched());

pressKey(' ', 'Space');
pressKey('ArrowDown', 'ArrowDown');
chargeSteps(4); // build charge well above the 0.08 launch threshold

// THE BUG: keyup of Space while ArrowDown is still held used to fire the plunger.
releaseKey('Space');
check('keyup of Space with ArrowDown still held does NOT launch (BUG-PIN-1)', !launched());
check('chute ball still sitting in chute', chuteBall());

// Releasing the last held plunger key launches normally.
releaseKey('ArrowDown');
check('keyup of last held plunger key launches the ball', launched());

// --- Single plunger key still works (no regression of the basic path) -------
pin.start();
check('restart: playing again', pin.state().phase === 'playing');
pressKey('KeyS', 'KeyS');
chargeSteps(4);
releaseKey('KeyS');
check('single KeyS tap still launches', launched());

// --- All three plunger keys held: release in any order, launch on last ------
pin.start();
['Space', 'ArrowDown', 'KeyS'].forEach((c) => pressKey(c === 'Space' ? ' ' : c === 'KeyS' ? 's' : c, c));
chargeSteps(4);
releaseKey('KeyS');
check('3-key hold: first release does not launch (BUG-PIN-1)', !launched());
releaseKey('ArrowDown');
check('3-key hold: second release does not launch (BUG-PIN-1)', !launched());
releaseKey('Space');
check('3-key hold: final release launches', launched());

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);