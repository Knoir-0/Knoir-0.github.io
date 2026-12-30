// Regression test for BUG-PIN-2: the canvas pointerdown handler tested the
// plunger-chute zone only together with hasPlungerBall(), so mid-play taps in
// the chute zone (x >= PLUNGER_WALL_X - 8, no plunger ball waiting) fell
// through to the else branch and silently fired the RIGHT FLIPPER.
// Fix: test the chute zone first and ignore taps there when !hasPlungerBall().
//
// Runs games/cyber-pinball/script.js headlessly in a vm sandbox with a stub
// DOM and fake rAF (no Chrome needed).
// Usage: node smoke-cyber-pinball-chutetap.js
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

const sandbox = {
  document: {
    hidden: false,
    getElementById: (id) => elements[id] || makeEl(id),
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: () => 1,
  performance: { now: () => Date.now() },
  devicePixelRatio: 1,
  console,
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

// Canvas: rect width 422, logical W 460 → x = clientX * 460 / 422.
// PLUNGER_WALL_X = 404, so chute zone is x >= 396 → clientX >= ~363.4.
// Right playfield (211 <= x < 396) → clientX in (~193.5, ~363.4).
// Left zone (x < 211) → clientX < ~193.5.
function pointerDown(clientX, pointerId) {
  elements['board'].dispatch('pointerdown', {
    pointerId, clientX, clientY: 700, preventDefault() {},
  });
}
function pointerUp(clientX, pointerId) {
  elements['board'].dispatch('pointerup', {
    pointerId, clientX, clientY: 700, preventDefault() {},
  });
}
const rightPressed = () => elements['btn-right'].classList.contains('is-down');
const leftPressed = () => elements['btn-left'].classList.contains('is-down');
const launchHeld = () => elements['btn-launch'].classList.contains('is-down');

// --- Setup: game running, ball waiting in the chute --------------------------
pin.start();
check('game starts in playing phase', pin.state().phase === 'playing');
const plungerBall = () => pin.ballPositions().some((b) => !b.inPlay && b.vy > -120);
check('ball spawns in plunger chute', plungerBall());

// --- Chute tap WITH plunger ball: grabs the plunger (baseline) ---------------
pointerDown(400, 1);
check('chute tap with plunger ball holds plunger', launchHeld());
check('chute tap with plunger ball does NOT press right flipper', !rightPressed());
pointerUp(400, 1);

// --- THE BUG: mid-play chute tap (no plunger ball) must NOT fire right flipper
pin.launch(0.85); // ball leaves the chute → hasPlungerBall() === false
check('after launch no plunger ball remains', !plungerBall());
check('right flipper idle before tap', !rightPressed());

pointerDown(400, 2); // chute zone, but no plunger ball
check('mid-play chute tap does NOT press right flipper (BUG-PIN-2)', !rightPressed());
check('mid-play chute tap does NOT press left flipper', !leftPressed());
check('mid-play chute tap does NOT hold plunger', !launchHeld());
pointerUp(400, 2);
check('release after ignored chute tap keeps right flipper idle', !rightPressed());

// --- Regression: flipper zones still work mid-play ---------------------------
pointerDown(300, 3); // right playfield
check('right playfield tap still presses right flipper', rightPressed());
pointerUp(300, 3);
check('right playfield release clears right flipper', !rightPressed());

pointerDown(100, 4); // left zone
check('left-zone tap still presses left flipper', leftPressed());
pointerUp(100, 4);
check('left-zone release clears left flipper', !leftPressed());

// --- Regression: chute tap with plunger ball still grabs plunger -------------
pin.start(); // fresh game, ball back in chute
check('restart: ball back in chute', plungerBall());
pointerDown(400, 5);
check('chute tap with plunger ball still holds plunger after fix', launchHeld());
check('chute tap with plunger ball still avoids right flipper', !rightPressed());
pointerUp(400, 5);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);