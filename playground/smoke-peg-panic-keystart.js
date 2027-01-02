// Regression test for BUG-PEG-1 (peg-panic): there was no keyboard path to
// start or restart a round. Space/Enter on the title/roundover overlay was
// preventDefaulted (script.js:594-597) but only routed to fire() when
// phase === 'aiming' (title phase is 'idle'), and the same unconditional
// preventDefault blocked native activation of the Tab-focused overlay button,
// so a keyboard-only user could never start or restart a round.
//
// Fix: when the phase is not 'aiming' and the overlay is visible, route
// Space/Enter to the overlay button's action (overlayButton.click()); and
// early-return (letting native activation through) when e.target IS the
// overlay button.
//
// Runs games/peg-panic/script.js headlessly in a vm sandbox with a stub
// DOM (no Chrome needed).
// Usage: node smoke-peg-panic-keystart.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/peg-panic/script.js'), 'utf8');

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
    width: 480,
    height: 540,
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
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 540 }),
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
['board', 'score-value', 'best-value', 'balls-value', 'overlay',
  'overlay-title', 'overlay-text', 'overlay-button', 'combo-badge',
  'board-wrap',
].forEach((id) => { elements[id] = makeEl(id); });

const winListeners = {};
const bodyEl = makeEl('body');

function keyEvent(key, target) {
  return {
    type: 'keydown',
    key,
    target: target || bodyEl,
    repeat: false,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    preventDefault() { this.defaultPrevented = true; },
  };
}

const sandbox = {
  document: {
    readyState: 'complete',
    hidden: false,
    getElementById: (id) => elements[id] || makeEl(id),
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: () => 1, // never pump frames; tests are keydown-only
  performance: { now: () => Date.now() },
  console,
  Math, Date, JSON, Array, Object, String, Number, parseInt, parseFloat, isNaN,
  setTimeout, clearTimeout,
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'peg-panic-script.js' });

const PP = sandbox.window.__pegPanic;
check('test hook window.__pegPanic exposed', !!PP);

const S = PP.state;
const overlay = elements['overlay'];
const overlayButton = elements['overlay-button'];

const fireKey = (key, target) => {
  const ev = keyEvent(key, target);
  (winListeners['keydown'] || []).slice().forEach((fn) => fn(ev));
  return ev;
};

const overlayVisible = () => !overlay.classList.contains('hidden');

// --- Boot: title overlay visible, phase 'idle' -------------------------------
check('boots in idle phase with title overlay visible',
  S.phase === 'idle' && overlayVisible());

// --- BUG-PEG-1 core: Space on the title overlay starts the round -------------
let ev = fireKey(' ');
check('Space on title overlay starts the round (phase -> aiming)', S.phase === 'aiming');
check('Space on title overlay is preventDefaulted', ev.defaultPrevented === true);
check('overlay hidden after keyboard start', !overlayVisible());
check('balls reset to START_BALLS on start', S.ballsLeft > 0);

// --- Regression: Space still fires while aiming ------------------------------
const ballsBefore = S.ballsLeft;
ev = fireKey(' ');
check('Space while aiming fires a ball (phase -> flying)', S.phase === 'flying');
check('firing decrements ballsLeft', S.ballsLeft === ballsBefore - 1);
check('Space while flying is still preventDefaulted', ev.defaultPrevented === true);

// --- Space during 'flying' with overlay hidden must do nothing ---------------
const ballsMid = S.ballsLeft;
const ballMid = S.ball;
ev = fireKey(' ');
check('Space mid-flight does NOT restart (phase stays flying)', S.phase === 'flying');
check('Space mid-flight does NOT consume a ball', S.ballsLeft === ballsMid);
check('Space mid-flight leaves the live ball intact', S.ball === ballMid);

// --- Roundover via keyboard: reach endRound, then Enter restarts -------------
PP.setBalls(0);                     // next loseBall ends the round
PP.dropBall(200, 1000, 0, 100);     // below the floor (H=540)
PP.stepOnce(0.016);
check('round ends: phase roundover + overlay visible',
  S.phase === 'roundover' && overlayVisible());

ev = fireKey('Enter');
check('Enter on roundover overlay restarts (phase -> aiming)', S.phase === 'aiming');
check('restart restores START_BALLS', S.ballsLeft === ballsBefore);
check('overlay hidden after keyboard restart', !overlayVisible());
check('Enter on overlay is preventDefaulted', ev.defaultPrevented === true);

// --- Focused-button guard: e.target === overlayButton -> native activation ---
// Simulate a fresh roundover with the overlay button focused.
PP.setBalls(0);
PP.dropBall(200, 1000, 0, 100);
PP.stepOnce(0.016);
check('setup: roundover again with overlay visible', S.phase === 'roundover' && overlayVisible());

// Space with the overlay button focused: the global handler must stand down
// (no preventDefault -> native activation will fire the click handler).
ev = fireKey(' ', overlayButton);
check('Space with overlay button focused is NOT preventDefaulted', ev.defaultPrevented === false);
check('Space with overlay button focused does NOT double-fire from handler',
  S.phase === 'roundover'); // still roundover; native activation not simulated in stub

// Simulate the browser's native activation of the focused button.
overlayButton.click();
check('native activation of focused overlay button restarts the round',
  S.phase === 'aiming' && !overlayVisible());

// --- Regression: paused Space/Enter resume path untouched --------------------
fireKey(' ');                       // fire a ball so pause is possible
check('fired again for pause test', S.phase === 'flying');
fireKey('Escape');
check('Escape pauses mid-flight', PP.isPaused());
ev = fireKey(' ');
check('Space while paused resumes (pause path intact)', !PP.isPaused());
check('paused resume does not fire a second ball', S.phase === 'flying');

// --- Regression: egg letters still work during aiming ------------------------
S.goldenSeq = 0;
fireKey('g');
check('egg letters still feed the sequence during aiming', S.goldenSeq > 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);