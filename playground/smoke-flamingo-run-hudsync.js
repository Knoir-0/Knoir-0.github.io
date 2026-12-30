// Regression test for BUG-FLAM-3 (games/flamingo-run): the collision frame
// calls gameOver() and returns from stepOnce() BEFORE the HUD score update,
// while state.score already advanced that frame — so the HUD pill trailed the
// overlay/game-over score. Fix: gameOver() now syncs scoreValue.textContent
// to String(state.score).
//
// Runs games/flamingo-run/script.js headlessly in a vm sandbox with a stub DOM
// (no Chrome needed).
// Usage: node smoke-flamingo-run-hudsync.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/flamingo-run/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// --- Minimal DOM stub --------------------------------------------------------
function makeEl(id) {
  const classes = new Set();
  return {
    id: id || '',
    textContent: '',
    style: {},
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    addEventListener() {},
    click() {},
    blur() {},
    focus() {},
  };
}

const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => ctxStub),
  set: (t, p, v) => { t[p] = v; return true; },
});
const canvas = makeEl('board');
canvas.width = 800;
canvas.height = 300;
canvas.getContext = () => ctxStub;
canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 300 });

const elements = { board: canvas };
const document = {
  hidden: false,
  getElementById: (id) => elements[id] || (elements[id] = makeEl(id)),
  createElement: (tag) => makeEl(tag),
  addEventListener: () => {},
  body: makeEl('body'),
};

const sandbox = {
  document,
  console,
  Math,
  Date,
  setTimeout: () => 0,
  performance: { now: () => 0 },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  requestAnimationFrame: () => 0,
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'flamingo-run-script.js' });

const api = sandbox.window.__flamingoRun;
check('test hook exposed', !!api);
if (!api) process.exit(1);

const scoreEl = elements['score-value'];
const overlayTextEl = elements['overlay-text'];

// --- Scenario: play until score > 0, then force a collision on a frame where
// the score advances again; the HUD pill must match the overlay score. -------
api.start();
check('game starts in playing phase', api.state.phase === 'playing');

// Step a few frames normally to accumulate score (HUD updated each frame).
for (let i = 0; i < 10; i++) api.stepOnce(0.016);
const scoreBefore = api.state.score;
check('score accumulates during play', scoreBefore > 0);
check('HUD tracks score during play', scoreEl.textContent === String(scoreBefore),
  `hud=${scoreEl.textContent} score=${scoreBefore}`);

// Place a palm right on the player and step: the collision frame advances the
// score, then gameOver() returns before stepOnce's HUD update.
api.clearObstacles();
api.state.obstacles.push({
  type: 'palmSmall', kind: 'palm', x: 70, w: 26, h: 48, yOff: 0, ph: 0,
});
api.stepOnce(0.016);

check('collision ends the run', api.state.phase === 'over');
check('game over overlay shown', /score \d+/.test(overlayTextEl.textContent),
  `overlay="${overlayTextEl.textContent}"`);

const overlayScore = Number((overlayTextEl.textContent.match(/score (\d+)/) || [])[1]);
check('overlay score matches state.score', overlayScore === api.state.score,
  `overlay=${overlayScore} state=${api.state.score}`);
check('HUD pill matches state.score on death frame (BUG-FLAM-3)',
  scoreEl.textContent === String(api.state.score),
  `hud=${scoreEl.textContent} state=${api.state.score}`);
check('HUD pill matches overlay score on death frame (BUG-FLAM-3)',
  scoreEl.textContent === String(overlayScore),
  `hud=${scoreEl.textContent} overlay=${overlayScore}`);
check('death frame score did not advance past HUD pre-collision value by >0 without sync',
  Number(scoreEl.textContent) === Number(overlayTextEl.textContent.match(/score (\d+)/)[1]));

// --- Scenario: death frame where score advances (dist crosses a 10-px mark).
// Force score just below a boundary so the colliding frame increments it. ----
api.start();
api.state.dist = 99; // next step adds speed*dt px; with dt big enough to cross 100
api.clearObstacles();
api.state.obstacles.push({
  type: 'palmSmall', kind: 'palm', x: 70, w: 26, h: 48, yOff: 0, ph: 0,
});
api.stepOnce(0.05); // speed ~285 * 0.05 = ~14px -> dist 113 -> score crosses 9->11
const advanced = api.state.score;
check('score advanced on the collision frame', advanced > 9,
  `score=${advanced}`);
check('HUD synced to advanced score on collision frame (BUG-FLAM-3)',
  scoreEl.textContent === String(advanced),
  `hud=${scoreEl.textContent} state=${advanced}`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);