// Regression test for BUG-GW-2: the global keydown handler only called
// e.preventDefault() for Space when state was 'start' or 'over', so a
// reflexive Space press during play (or pause, or held-down via e.repeat)
// scrolled the page. Fix: preventDefault Space unconditionally at the top of
// the keydown handler (fleet convention per BUG-ORBIT-2 / BUG-VOID-2), with
// startGame() still gated to start/over states.
//
// Runs games/gravity-well/script.js headlessly in a vm sandbox with a stub
// DOM and a fake rAF loop (no Chrome needed).
// Usage: node smoke-gw-space-scroll.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/gravity-well/script.js'), 'utf8');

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
    value: '',
    width: 900,
    height: 600,
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 600 }),
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
}

const elements = {};
['gw-canvas', 'gw-score', 'gw-timer', 'gw-best', 'gw-mute-btn', 'gw-start-overlay',
  'gw-over-overlay', 'gw-over-title', 'gw-final-score', 'gw-final-best',
  'gw-final-meta', 'gw-new-best', 'gw-mode-desc', 'gw-start-btn', 'gw-restart-btn',
].forEach((id) => { elements[id] = makeEl(id); });

const modeBtns = [makeEl('mb-endless'), makeEl('mb-rush')];
modeBtns[0].getAttribute = () => 'endless';
modeBtns[1].getAttribute = () => 'rush';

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
    querySelectorAll: (sel) => (sel === '.gw-mode-btn' ? modeBtns : []),
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: (fn) => { rafCb = fn; return 1; },
  performance: { now: () => Date.now() },
  devicePixelRatio: 1,
  console,
  KeyboardEvent,
  AudioContext: undefined,
  Math, Date, JSON, Array, Object, String, Number, parseInt, parseFloat, isNaN, setTimeout, clearTimeout,
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
sandbox.removeEventListener = () => {};
sandbox.dispatchEvent = (ev) => { (winListeners[ev.type] || []).forEach((fn) => fn(ev)); };
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'gravity-well-script.js' });

const gw = sandbox.window.__gravityWell;
check('test hook window.__gravityWell exposed', !!gw);

function pressKey(key, opts) {
  const ev = new KeyboardEvent('keydown', Object.assign({ key }, opts || {}));
  sandbox.dispatchEvent(ev);
  return ev;
}

// Pump one animation frame so the rAF loop stays alive (guards state errors).
function pumpFrame() { if (rafCb) { const cb = rafCb; rafCb = null; cb(Date.now()); } }

// --- BUG-GW-2: Space never scrolls the page ---------------------------------
// 1. In 'start' state (was already OK — keep it working).
let ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault in start state', ev.defaultPrevented === true);
check('Space starts the game in start state', gw.state() === 'playing');

// 2. During play: must preventDefault (this is the bug).
gw.start();
ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault during play (BUG-GW-2)', ev.defaultPrevented === true);
check('Space during play does NOT restart the run', gw.state() === 'playing');

// 3. During OS key-repeat (e.repeat early-return used to skip preventDefault).
ev = pressKey(' ', { code: 'Space', repeat: true });
check('Space preventDefault during key-repeat (BUG-GW-2)', ev.defaultPrevented === true);

// 4. Paused state must also preventDefault.
gw.start();
(gw.pausedBy() ? null : pressKey('p', { code: 'KeyP' })); // pause via P key
check('game paused for test setup', gw.paused() === true);
ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault while paused (BUG-GW-2)', ev.defaultPrevented === true);
check('Space while paused does NOT start/restart', gw.state() === 'playing');

// 5. Arrow keys still preventDefault (regression guard for BUG-ORBIT-2).
ev = pressKey('ArrowUp', { code: 'ArrowUp' });
check('ArrowUp still preventDefault', ev.defaultPrevented === true);

// 6. Unrelated keys are not swallowed.
ev = pressKey('x', { code: 'KeyX' });
check('unrelated key not preventDefault', ev.defaultPrevented === false);

// 7. 'over' state: Space still starts a new run. Drive to game over via
// rush-mode timer expiry.
gw.setMode('rush');
gw.start();
gw.setTimeLeft(0.001);
for (let i = 0; i < 10 && gw.state() !== 'over'; i++) { gw.stepOnce(0.05); }
check('state reached over via rush timer expiry', gw.state() === 'over', `state=${gw.state()}`);
ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault in over/start state', ev.defaultPrevented === true);
check('Space starts a new run from over/start state', gw.state() === 'playing');

pumpFrame();
check('rAF frame runs without throwing after all key events', true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);