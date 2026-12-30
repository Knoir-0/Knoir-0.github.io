// Regression test for BUG-PIN-4: the ball-saver rescue branch in
// handleBallDrain() auto-launched the saved ball (vy = -1480) but never armed
// the skill shot (only releasePlunger() set state.skillShotTimer) and skipped
// updateHud(), so a skill shot could never score on a saver ball.
// Fix: the saver branch now sets state.skillShotTimer = 4.5 and calls
// updateHud() before returning.
//
// Runs games/cyber-pinball/script.js headlessly in a vm sandbox with a stub
// DOM and fake rAF (no Chrome needed).
// Usage: node smoke-cyber-pinball-saverskill.js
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
sandbox.addEventListener = () => {};
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'cyber-pinball-script.js' });

const pin = sandbox.window.__cyberPinball;
check('test hook window.__cyberPinball exposed', !!pin);

// Drain threshold: b.y > H + BALL_R + 12 = 760 + 9.5 + 12 = 781.5.
// Spawning a ball at y=800 guarantees a drain on the next stepSimulation().
function drainOneBall() {
  pin.clearBalls();
  pin.spawnBall(211, 800, 0, 0, true);
  pin.step(0.01);
}

// --- Baseline: normal plunger launch arms the skill shot ---------------------
pin.start();
check('game starts in playing phase', pin.state().phase === 'playing');
pin.launch(0.85);
check('plunger launch arms skill shot (baseline)', pin.state().skillShotTimer > 0);

// --- THE BUG: saver respawn must arm the skill shot --------------------------
pin.start();
check('restart: skill shot timer cleared by spawnPlungerBall', pin.state().skillShotTimer === 0);
pin.setBallSaver(5);
drainOneBall();
check('ball saver consumed on rescue', pin.state().ballSaverTimer === 0);
check('saver respawned a ball', pin.state().activeBalls === 1, `activeBalls=${pin.state().activeBalls}`);
check('saver respawn did NOT lose a ball', pin.state().ballsLeft === 3, `ballsLeft=${pin.state().ballsLeft}`);
check('saver respawn arms skill shot (BUG-PIN-4)', pin.state().skillShotTimer === 4.5,
  `skillShotTimer=${pin.state().skillShotTimer}`);
check('saver skill shot lane is valid', pin.state().skillShotLane >= 0 && pin.state().skillShotLane <= 2);
const saved = pin.ballPositions()[0];
check('saved ball auto-launched upward', saved && saved.vy < -1000, `vy=${saved && saved.vy}`);
check('saved ball spawns in plunger chute (not in play)', saved && !saved.inPlay);

// --- Skill shot timer decays normally after the saver rescue ------------------
pin.step(1.0);
const decayed = pin.state().skillShotTimer;
check('skill shot timer decays after saver rescue', decayed > 0 && decayed < 4.5, `skillShotTimer=${decayed}`);

// --- No saver active: drain still costs a ball, no skill shot ----------------
pin.start();
drainOneBall();
check('drain without saver loses the ball', pin.state().ballsLeft === 2, `ballsLeft=${pin.state().ballsLeft}`);
check('drain without saver does not arm skill shot', pin.state().skillShotTimer === 0);
const nextBall = pin.ballPositions()[0];
check('next ball spawns in plunger chute', nextBall && !nextBall.inPlay && nextBall.vy === 0);

// --- HUD refreshed after saver rescue ----------------------------------------
pin.start();
pin.setBallSaver(5);
drainOneBall();
check('HUD score element still rendered after saver rescue',
  elements['score-value'].textContent !== '');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);