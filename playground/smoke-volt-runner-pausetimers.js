// Regression test for BUG-VOLT-2: stepWorld() runs in every phase and it
// decremented the gameplay timers S.overdriveT (NEON Overdrive) and S.comboT
// (spark combo window), so pausing burned overdrive time and expired combos
// while the game was paused. Fix: gate the combo/overdrive decrements in
// stepWorld on S.phase === 'playing' (cosmetic animation keeps ticking).
//
// Runs games/volt-runner/script.js headlessly in a vm sandbox with a stub DOM
// (no Chrome needed).
// Usage: node smoke-volt-runner-pausetimers.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/volt-runner/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// --- Minimal DOM stub -------------------------------------------------------
const noopCtx = new Proxy({}, {
  get(t, prop) {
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
    width: 480,
    height: 540,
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
    focus() {},
    blur() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 540 }),
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
}

const elements = {};
['board', 'overlay', 'overlay-title', 'overlay-text', 'overlay-button',
  'score-value', 'best-value', 'dist-value', 'pause-btn', 'mute-btn',
].forEach((id) => { elements[id] = makeEl(id); });

const sandbox = {
  document: {
    hidden: false,
    getElementById: (id) => elements[id] || makeEl(id),
    querySelectorAll: () => [],
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: () => 1,
  performance: { now: () => Date.now() },
  console,
  Math, Date, JSON, Array, Object, String, Number,
  parseInt, parseFloat, isNaN, setTimeout, clearTimeout,
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'volt-runner-script.js' });

const v = sandbox.window.__voltRunner;
check('test hook window.__voltRunner exposed', !!v);

// --- Setup: start a run, arm both timers ------------------------------------
v.start();
check('game is playing', v.state.phase === 'playing');
v.clearHazards();
v.setInvuln(9999);
v.activateOverdrive();
check('overdrive active after egg', v.overdriveActive());
const od0 = v.state.overdriveT;
let combo0;
v.state.comboT = combo0 = 3; // combo window is set by spark pickup; seed directly
v.state.combo = 3;
check('overdrive timer set to full duration', od0 === v.OVERDRIVE_DURATION, `od0=${od0}`);
check('combo timer set', combo0 > 0, `combo0=${combo0}`);

// --- Timers tick while playing ----------------------------------------------
v.stepOnce(0.1);
check('overdrive ticks down while playing', v.state.overdriveT < od0,
  `${od0} -> ${v.state.overdriveT}`);
check('combo ticks down while playing', v.state.comboT < combo0,
  `${combo0} -> ${v.state.comboT}`);
const odPlay = v.state.overdriveT;
const comboPlay = v.state.comboT;

// --- THE BUG: pausing must freeze both gameplay timers -----------------------
v.togglePause();
check('phase is paused', v.state.phase === 'paused');
for (let i = 0; i < 20; i++) v.stepOnce(0.1); // 2s of paused frames
check('overdrive frozen while paused (BUG-VOLT-2)', v.state.overdriveT === odPlay,
  `${odPlay} -> ${v.state.overdriveT}`);
check('combo frozen while paused (BUG-VOLT-2)', v.state.comboT === comboPlay,
  `${comboPlay} -> ${v.state.comboT}`);
check('combo count preserved while paused', v.state.combo === 3, `combo=${v.state.combo}`);
check('overdrive still active after pause', v.overdriveActive());

// --- Resume: timers tick again ------------------------------------------------
v.togglePause();
check('phase is playing again', v.state.phase === 'playing');
v.stepOnce(0.1);
check('overdrive resumes ticking after resume', v.state.overdriveT < odPlay,
  `${odPlay} -> ${v.state.overdriveT}`);
check('combo resumes ticking after resume', v.state.comboT < comboPlay,
  `${comboPlay} -> ${v.state.comboT}`);

// --- Sanity: pre-fix behavior would drain these fully in 2s paused -----------
// (20 frames * 0.1s = 2s; combo window is 3s, overdrive 6s, so partial drain
// pre-fix would be ~2.0s — the equality checks above are the discriminating
// assertion.)
check('pause did not consume 2s of overdrive', odPlay - v.state.overdriveT < 0.15);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);