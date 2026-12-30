// Regression test for BUG-FLAPPY-2: the global keydown handler's `e.repeat`
// early-return (BUG-FLAPPY-1 hold-to-hover guard) ran BEFORE the Space /
// ArrowUp e.preventDefault(), so OS key auto-repeat while holding the flap
// key scrolled the page. Fix (fleet convention per BUG-GW-2 / BUG-VOID-2 /
// BUG-ORBIT-2): preventDefault for Space/ArrowUp unconditionally at the top
// of the handler, with the repeat guard kept in front of flap() so a held
// key still cannot machine-gun flaps.
//
// Runs games/flappy/script.js headlessly in a vm sandbox with a stub DOM and
// a fake rAF loop (no Chrome needed).
// Usage: node smoke-flappy-space-scroll.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/flappy/script.js'), 'utf8');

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
  return {
    id,
    textContent: '',
    width: 420,
    height: 600,
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 420, height: 600 }),
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    focus() {},
    blur() {},
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
}

const elements = {};
['board', 'overlay', 'overlay-title', 'overlay-text', 'overlay-button',
  'score', 'best',
].forEach((id) => { elements[id] = makeEl(id); });

const winListeners = {};
const docListeners = {};

class KeyboardEvent {
  constructor(type, opts) {
    this.type = type;
    this.key = opts && opts.key !== undefined ? opts.key : '';
    this.code = opts && opts.code !== undefined ? opts.code : '';
    this.repeat = !!(opts && opts.repeat);
    this.defaultPrevented = false;
  }
  preventDefault() { this.defaultPrevented = true; }
}

let rafCb = null;
const sandbox = {
  document: {
    hidden: false,
    getElementById: (id) => elements[id] || makeEl(id),
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: (fn) => { rafCb = fn; return 1; },
  performance: { now: () => Date.now() },
  devicePixelRatio: 1,
  console,
  KeyboardEvent,
  Math, Date, JSON, Array, Object, String, Number, parseInt, parseFloat, isNaN, setTimeout, clearTimeout,
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
sandbox.removeEventListener = () => {};
sandbox.dispatchEvent = (ev) => { (winListeners[ev.type] || []).forEach((fn) => fn(ev)); };
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'flappy-script.js' });

const flappy = sandbox.window.__flappy;
check('test hook window.__flappy exposed', !!flappy);

function pressKey(key, opts) {
  const ev = new KeyboardEvent('keydown', Object.assign({ key }, opts || {}));
  (docListeners['keydown'] || []).forEach((fn) => fn(ev));
  return ev;
}

function pumpFrame() { if (rafCb) { const cb = rafCb; rafCb = null; cb(Date.now()); } }

// --- BUG-FLAPPY-2: Space/ArrowUp never scrolls, even under key repeat -------

// 1. Baseline: plain (non-repeat) Space preventDefault in the initial state.
let ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault (baseline)', ev.defaultPrevented === true);
flappy.start(); // -> 'ready'

// 2. During play: Space still preventDefault.
ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault during play', ev.defaultPrevented === true);
check('Space during play flaps (state -> playing)', flappy.state() === 'playing');

// 3. THE BUG: OS key-repeat events (e.repeat) must still preventDefault.
ev = pressKey(' ', { code: 'Space', repeat: true });
check('Space preventDefault during key-repeat (BUG-FLAPPY-2)', ev.defaultPrevented === true);
ev = pressKey('ArrowUp', { code: 'ArrowUp', repeat: true });
check('ArrowUp preventDefault during key-repeat (BUG-FLAPPY-2)', ev.defaultPrevented === true);

// 4. Repeat guard still holds: repeated Space must NOT machine-gun flaps.
flappy.bird().vy = 100; // simulate falling
pressKey(' ', { code: 'Space', repeat: true });
check('repeat Space does not flap (BUG-FLAPPY-1 guard intact)', flappy.bird().vy === 100);
pressKey(' ', { code: 'Space' });
check('non-repeat Space still flaps (vy = -420)', flappy.bird().vy === -420);

// 5. ArrowUp preventDefault without repeat too.
ev = pressKey('ArrowUp', { code: 'ArrowUp' });
check('ArrowUp preventDefault (baseline)', ev.defaultPrevented === true);

// 6. While paused: Space must not scroll but must not flap either.
pressKey('p', { code: 'KeyP' });
check('game paused for test setup', flappy.isPaused() === true);
flappy.bird().vy = 100; // simulate falling
 ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault while paused (BUG-FLAPPY-2)', ev.defaultPrevented === true);
check('Space while paused does not flap', flappy.bird().vy === 100);

// 7. Unrelated keys are not swallowed.
ev = pressKey('x', { code: 'KeyX' });
check('unrelated key not preventDefault', ev.defaultPrevented === false);
ev = pressKey('x', { code: 'KeyX', repeat: true });
check('unrelated repeat key not preventDefault', ev.defaultPrevented === false);

pumpFrame();
check('rAF frame runs without throwing after all key events', true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);