// Regression test for BUG-INV-3: the keydown handler's `e.repeat` early-return
// (BUG-INV-1 hold-to-stop-flicker guard) ran BEFORE the Space / ArrowLeft /
// ArrowRight e.preventDefault(), so OS key auto-repeat while holding fire or
// move scrolled the page. Fix (fleet convention per BUG-FLAPPY-2 / BUG-GW-2 /
// BUG-VOID-2 / BUG-ORBIT-2): preventDefault for Space/arrows unconditionally
// at the top of the handler, with the repeat guard kept in front of the
// gameplay switch so a held key still cannot re-trigger pause/start actions.
//
// Runs games/neon-invaders/script.js headlessly in a vm sandbox with a stub
// DOM and a fake rAF loop (no Chrome needed).
// Usage: node smoke-neon-invaders-space-scroll.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/neon-invaders/script.js'), 'utf8');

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
    if (prop === 'measureText') return () => ({ width: 0 });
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
    innerHTML: '',
    width: 480,
    height: 600,
    hidden: false,
    style: {},
    dataset: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); },
      contains(c) { return this._set.has(c); },
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 600 }),
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    focus() {},
    blur() {},
    click() { (listeners['click'] || []).forEach((fn) => fn({ target: this })); },
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
}

const elements = {};
['board', 'score', 'wave', 'high-score', 'lives', 'combo-fill', 'combo-label',
  'overlay', 'overlay-title', 'overlay-text', 'overlay-button',
].forEach((id) => { elements[id] = makeEl(id); });

const winListeners = {};
const docListeners = {};

class KeyboardEvent {
  constructor(type, opts) {
    this.type = type;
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
    querySelectorAll: () => [],   // no touch buttons in stub
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: (fn) => { rafCb = fn; return 1; },
  performance: { now: () => Date.now() },
  devicePixelRatio: 1,
  console,
  KeyboardEvent,
  Math, Date, JSON, Array, Object, String, Number, parseInt, parseFloat, isNaN,
  setTimeout, clearTimeout,
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
sandbox.removeEventListener = () => {};
sandbox.dispatchEvent = (ev) => { (winListeners[ev.type] || []).forEach((fn) => fn(ev)); };
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'neon-invaders-script.js' });

const NI = sandbox.window.__neonInvaders;
check('test hook window.__neonInvaders exposed', !!NI);

function pressKey(code, opts) {
  const ev = new KeyboardEvent('keydown', Object.assign({ code }, opts || {}));
  (docListeners['keydown'] || []).forEach((fn) => fn(ev));
  return ev;
}

function pumpFrame() { if (rafCb) { const cb = rafCb; rafCb = null; cb(Date.now()); } }

// --- BUG-INV-3: Space/arrows never scroll, even under key repeat ------------

// 1. Baseline (menu state): plain Space/ArrowLeft preventDefault.
let ev = pressKey('Space');
check('Space preventDefault (baseline, menu)', ev.defaultPrevented === true);
ev = pressKey('ArrowLeft');
check('ArrowLeft preventDefault (baseline)', ev.defaultPrevented === true);
ev = pressKey('ArrowRight');
check('ArrowRight preventDefault (baseline)', ev.defaultPrevented === true);

// 2. Start the game; during play Space/arrows still preventDefault.
NI.start();
check('game started for test setup', NI.state().state === 'playing');
ev = pressKey('Space');
check('Space preventDefault during play', ev.defaultPrevented === true);
check('Space during play latches fire', NI.isFiring() === true);
ev = pressKey('ArrowLeft');
check('ArrowLeft latches move during play', NI.keys().left === true);

// 3. THE BUG: OS key-repeat events (e.repeat) must still preventDefault.
ev = pressKey('Space', { repeat: true });
check('Space preventDefault during key-repeat (BUG-INV-3)', ev.defaultPrevented === true);
ev = pressKey('ArrowLeft', { repeat: true });
check('ArrowLeft preventDefault during key-repeat (BUG-INV-3)', ev.defaultPrevented === true);
ev = pressKey('ArrowRight', { repeat: true });
check('ArrowRight preventDefault during key-repeat (BUG-INV-3)', ev.defaultPrevented === true);

// 4. Repeat guard still holds: repeated Space must NOT re-trigger startGame
//    in menu/gameover (BUG-INV-1 guard intact), and repeated pause must be
//    ignored.
NI.gameOver();
check('state forced to gameover for guard test', NI.state().state === 'gameover');
const scoreAfterStart0 = NI.state().score;
pressKey('Space', { repeat: true });
check('repeat Space in gameover does not restart (guard intact)', NI.state().state === 'gameover');
pressKey('Space');
check('fresh Space in gameover restarts', NI.state().state === 'playing');
pressKey('KeyP');
check('KeyP pauses', NI.state().state === 'paused');
pressKey('KeyP', { repeat: true });
check('repeat KeyP stays paused (BUG-INV-1 guard intact)', NI.state().state === 'paused');
pressKey('KeyP');
check('fresh KeyP resumes', NI.state().state === 'playing');
void scoreAfterStart0;

// 5. Unrelated keys are not swallowed (and repeats thereof).
ev = pressKey('KeyB');
check('unrelated key not preventDefault', ev.defaultPrevented === false);
ev = pressKey('KeyX');
check('KeyX not preventDefault', ev.defaultPrevented === false);
ev = pressKey('KeyX', { repeat: true });
check('unrelated repeat key not preventDefault', ev.defaultPrevented === false);

// 6. Frames keep running cleanly after all key events.
pumpFrame();
NI.step(0.016);
check('update step runs without throwing after all key events', true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);