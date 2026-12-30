// Regression test for BUG-PIN-3: clearInputs() (called on blur, visibility
// change, pause, game start, game over) did not clear the activeCanvasPointers
// map, so stale pointerId -> role entries survived. A recycled pointer ID
// could later wrongly release a DIFFERENT active pointer's flipper/plunger:
//   1. pointerdown id=1 (left half)       -> map {1:'left'}, left flipper pressed
//   2. window blur                        -> clearInputs() releases flipper,
//                                            but (pre-fix) map kept {1:'left'}
//   3. resume; pointerdown id=2 (left)    -> pointer 2 now holds the flipper
//   4. stray pointerup id=1 (stale)       -> pre-fix: setLeftFlipper(false)
//      releases the flipper pointer 2 is still holding. Post-fix: map was
//      cleared on blur, so id=1 has no role and the release is a no-op.
// Fix: activeCanvasPointers.clear() inside clearInputs().
//
// Runs games/cyber-pinball/script.js headlessly in a vm sandbox with a stub
// DOM and fake rAF (no Chrome needed).
// Usage: node smoke-cyber-pinball-pointerclear.js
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
      toggle: (c, force) => {
        const on = force !== undefined ? !!force : !classes.has(c);
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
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
  KeyboardEvent: class { constructor() { this.repeat = false; } preventDefault() {} },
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

const canvas = elements['board'];
const btnLeft = elements['btn-left'];

// Canvas is 460 game units wide mapped onto the 422px stub rect.
// Left flipper zone: x < 211  -> clientX < ~193.6 ; use 100.
// Chute zone: x >= PLUNGER_WALL_X - 8 = 396 -> clientX >= ~363.3 ; use 410.
function pointerDown(pointerId, clientX) {
  canvas.dispatch('pointerdown', {
    pointerId, clientX, clientY: 400, preventDefault() {},
  });
}
function pointerUp(pointerId) {
  canvas.dispatch('pointerup', { pointerId, preventDefault() {} });
}
function blur() {
  (winListeners['blur'] || []).forEach((fn) => fn({ type: 'blur' }));
}
function stepTimes(n) {
  for (let i = 0; i < n; i++) pin.step(1 / 60);
}

// --- BUG-PIN-3: stale canvas pointers must not survive clearInputs ----------

pin.start();
check('game starts in playing phase', pin.state().phase === 'playing');

// 1. pointer 1 presses the left flipper via canvas.
pointerDown(1, 100);
check('pointer 1 press shows btn-left as down', btnLeft.classList.contains('is-down'));
stepTimes(30);
const pressedAngle = pin.state().leftFlipperAngle;
check('left flipper held up (negative up-angle)', pressedAngle < -0.4, `angle=${pressedAngle}`);

// 2. Window blur -> clearInputs() + auto-pause.
blur();
check('blur pauses the game', pin.state().phase === 'paused');
check('blur releases the left flipper UI state', !btnLeft.classList.contains('is-down'));

// 3. Resume and press the left flipper with a NEW pointer (id 2).
pin.resume();
check('resume returns to playing phase', pin.state().phase === 'playing');
pointerDown(2, 100);
check('pointer 2 press shows btn-left as down', btnLeft.classList.contains('is-down'));
stepTimes(30);

// 4. THE BUG: a stray pointerup for the stale id 1 (its finger lifted during
// the pause) used to release the flipper pointer 2 was still holding.
pointerUp(1);
check('stray pointerup of stale id 1 does NOT release pointer 2\'s flipper (BUG-PIN-3)',
  btnLeft.classList.contains('is-down'));
stepTimes(30);
const stillHeldAngle = pin.state().leftFlipperAngle;
check('left flipper still held up after stray release (BUG-PIN-3)',
  Math.abs(stillHeldAngle - pressedAngle) < 1e-6,
  `was ${pressedAngle}, now ${stillHeldAngle}`);

// 5. The genuinely active pointer still releases normally.
pointerUp(2);
check('real pointerup releases the flipper', !btnLeft.classList.contains('is-down'));
stepTimes(60);
const restAngle = pin.state().leftFlipperAngle;
check('left flipper returns toward rest after real release',
  restAngle > -0.4, `rest angle=${restAngle}`);

// --- Pause (P key path) also clears stale pointers --------------------------

pin.pause();
check('pause switches to paused phase', pin.state().phase === 'paused');
pin.resume();
pointerDown(3, 100);
check('after pause/resume, pointer 3 press is down', btnLeft.classList.contains('is-down'));
pointerUp(3);
check('pointer 3 releases normally after pause/resume', !btnLeft.classList.contains('is-down'));

// --- Plunger chute pointer: stale entry must not misfire after clearInputs --

pin.start();
const chuteBefore = pin.ballPositions().some((b) => !b.inPlay);
check('plunger ball waiting in chute', chuteBefore);
pointerDown(4, 410); // grab plunger
check('plunger grab shows btn-launch as down', elements['btn-launch'].classList.contains('is-down'));
blur(); // clearInputs + pause: holding cleared, (pre-fix) map kept {4:'plunger'}
check('blur pauses during plunger hold', pin.state().phase === 'paused');
pin.resume();
// A stray pointerup for the stale id 4 must be a no-op: no plunger held, and
// (post-fix) no stale role at all. Pre-fix the role lookup also found 'plunger',
// but only fired if holding — the observable difference is the map is empty,
// verified here by confirming a fresh pointer can grab and release cleanly.
pointerUp(4);
check('stale plunger pointerup after blur is harmless', pin.state().phase === 'playing');
pointerDown(5, 410); // fresh grab with a new id
check('fresh pointer can grab plunger after stale blur',
  elements['btn-launch'].classList.contains('is-down'));
pointerUp(5);
check('fresh plunger pointer releases', !elements['btn-launch'].classList.contains('is-down'));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);