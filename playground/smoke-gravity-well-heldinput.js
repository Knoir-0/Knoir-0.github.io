// Regression test for BUG-GW-3 (gravity-well): held movement input was
// permanently lost after pause/blur resume. pause() calls clearAllInputs(),
// but keydown returned early on e.repeat BEFORE the input[dir] latch, so every
// OS key-repeat after resume was discarded — thrust never resumed until the
// key was released and re-pressed. Same for a held pointer (input.pointer was
// only re-set by touchstart/mousedown, which don't re-fire).
//
// Fix: latch input[dir] BEFORE the e.repeat early-return (idempotent), and
// track physical pointer-down state (pointerHeld) so resume()/toggleKeyPause()
// can re-latch input.pointer while the pointer is still held.
//
// Runs games/gravity-well/script.js headlessly in a vm sandbox with a stub
// DOM (no Chrome needed).
// Usage: node smoke-gravity-well-heldinput.js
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
    if (prop === 'measureText') return () => ({ width: 0 });
    if (typeof prop === 'string') return t[prop] !== undefined ? t[prop] : () => {};
    return undefined;
  },
  set(t, prop, v) { t[prop] = v; return true; },
});

function makeEl(id) {
  const listeners = {};
  const el = {
    id,
    textContent: '',
    innerHTML: '',
    width: 900,
    height: 600,
    style: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, force) {
        const on = force !== undefined ? force : !this._set.has(c);
        on ? this._set.add(c) : this._set.delete(c);
      },
      contains(c) { return this._set.has(c); },
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 600 }),
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    focus() {},
    blur() {},
    click() { (listeners['click'] || []).forEach((fn) => fn({ target: el })); },
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
  return el;
}

const elements = {};
['gw-canvas', 'gw-score', 'gw-timer', 'gw-best', 'gw-mute-btn',
  'gw-start-overlay', 'gw-over-overlay', 'gw-over-title', 'gw-final-score',
  'gw-final-best', 'gw-final-meta', 'gw-new-best', 'gw-mode-desc',
  'gw-start-btn', 'gw-restart-btn',
].forEach((id) => { elements[id] = makeEl(id); });
const canvas = elements['gw-canvas'];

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
    querySelectorAll: () => [], // no mode buttons needed for this test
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
sandbox.dispatchEvent = (ev) => { (winListeners[ev.type] || []).slice().forEach((fn) => fn(ev)); };
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'gravity-well-script.js' });

const GW = sandbox.window.__gravityWell;
check('test hook window.__gravityWell exposed', !!GW);

const winFire = (type, ev) => (winListeners[type] || []).slice().forEach((fn) => fn(ev || { type }));
const key = (keyName, opts) => GW.pressKey(keyName, opts);

// --- BUG-GW-3: held keyboard input survives pause/blur resume ---------------
GW.start();
check('game started', GW.state() === 'playing');

// 1. Hold ArrowUp (non-repeat press) then blur-pause: inputs cleared.
key('ArrowUp');
check('ArrowUp press latches input.up', GW.input().up === true);
winFire('blur');
check('blur pauses and clears inputs', GW.paused() && GW.input().up === false);

// 2. OS key-repeat of the still-held key while paused: must re-latch (fix).
key('ArrowUp', { repeat: true });
check('repeat keydown while paused re-latches input.up (BUG-GW-3)',
  GW.input().up === true, `input.up=${GW.input().up}`);

// 3. Resume via focus: thrust must still be active without re-pressing.
winFire('focus');
check('focus resumes the game', !GW.paused());
check('held thrust survives blur/resume (BUG-GW-3)', GW.input().up === true,
  `input.up=${GW.input().up}`);

// 4. The latched input actually moves the ship (isolate from well gravity).
GW.clearWells();
GW.clearAstros();
const ship = GW.getShip();
GW.setShip(450, 300, 0, 0);
GW.stepOnce(0.05);
check('ship thrusts upward after resume without re-press (BUG-GW-3)',
  ship.vy < 0, `vy=${ship.vy}`);

// 5. keyup still clears the latch.
winFire('keyup', { type: 'keyup', key: 'ArrowUp', code: 'ArrowUp', repeat: false });
check('keyup clears input.up', GW.input().up === false);

// --- BUG-GW-3: held pointer survives pause/blur resume -----------------------
const downEv = { type: 'mousedown', clientX: 450, clientY: 300, preventDefault() {} };
canvas.dispatch('mousedown', downEv);
check('pointerdown latches input.pointer', GW.pointerDown() === true);
winFire('blur');
check('blur clears input.pointer', GW.pointerDown() === false);
winFire('focus');
check('held pointer re-latched on resume (BUG-GW-3)', GW.pointerDown() === true,
  `input.pointer=${GW.pointerDown()}`);
winFire('mouseup', { type: 'mouseup' });
check('mouseup clears input.pointer', GW.pointerDown() === false);

// --- Key-pause path also re-latches a held pointer ---------------------------
canvas.dispatch('mousedown', downEv);
key('p'); // key pause
check('key pause clears input.pointer', GW.pointerDown() === false && GW.paused());
winFire('focus');
check('focus does NOT resume a key-pause', GW.paused()); // pausedBy === 'key'
key('p'); // key resume
check('key resume re-latches held pointer (BUG-GW-3)',
  !GW.paused() && GW.pointerDown() === true,
  `paused=${GW.paused()} pointer=${GW.pointerDown()}`);
winFire('mouseup', { type: 'mouseup' });

// --- Non-dir repeat guard intact (BUG-GW-1): repeats must not re-trigger -----
const mutedBefore = GW.isMuted();
key('m', { repeat: true });
check('repeated M does not toggle mute (repeat guard intact)',
  GW.isMuted() === mutedBefore);
const scoreBefore = GW.score();
const t0 = GW.time();
key('r', { repeat: true });
check('repeated R does not restart mid-run (repeat guard intact)',
  GW.state() === 'playing' && GW.time() >= t0,
  `state=${GW.state()} time ${t0} -> ${GW.time()}`);

// --- Scroll prevention intact for repeats (BUG-GW-2) -------------------------
const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', repeat: true });
winFire('keydown', ev);
check('repeat ArrowDown still preventDefaulted (BUG-GW-2 intact)',
  ev.defaultPrevented === true);
winFire('keyup', { type: 'keyup', key: 'ArrowDown', code: 'ArrowDown' });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);