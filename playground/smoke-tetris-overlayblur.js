// Regression test for BUG-TETRIS-3: the overlay button kept focus after a
// mouse click, so a later Enter keypress re-fired its native activation —
// the click handler's `else startGame()` branch silently wiped a live run.
// Fix (fleet convention per BUG-INV-4 / BUG-VOID-3): overlayButton.blur()
// inside the click handler, before the action, so Enter after a click
// belongs to the game instead of re-activating the stale focused button.
//
// Runs games/tetris/script.js headlessly in a vm sandbox with a stub DOM and
// a blur-tracking overlay button (no Chrome needed).
// Usage: node smoke-tetris-overlayblur.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/tetris/script.js'), 'utf8');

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

function makeEl(id, opts) {
  const listeners = {};
  const el = {
    id,
    textContent: '',
    innerHTML: '',
    width: 300,
    height: 600,
    hidden: false,
    style: {},
    dataset: {},
    blurCount: 0,
    classList: {
      _set: new Set(['hidden']),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); },
      contains(c) { return this._set.has(c); },
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 600 }),
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    focus() {},
    blur() { el.blurCount++; },
    click() { (listeners['click'] || []).forEach((fn) => fn({ target: el })); },
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
  if (opts) Object.assign(el, opts);
  return el;
}

const elements = {};
['board', 'overlay', 'overlay-title', 'overlay-text', 'overlay-button',
  'score', 'best', 'lines', 'level',
].forEach((id) => { elements[id] = makeEl(id); });
const overlayButton = elements['overlay-button'];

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
vm.runInContext(src, sandbox, { filename: 'tetris-script.js' });

const T = sandbox.window.__tetris;
check('test hook window.__tetris exposed', !!T);

function pressKey(code, opts) {
  const ev = new KeyboardEvent('keydown', Object.assign({ code }, opts || {}));
  (docListeners['keydown'] || []).forEach((fn) => fn(ev));
  return ev;
}

// --- BUG-TETRIS-3: overlay button must be blurred after a mouse click -------

// 1. Idle -> click overlay button: game starts AND the button is blurred, so
//    a later Enter cannot re-fire native activation into startGame().
check('boots into idle state', T.state().state === 'idle');
overlayButton.blurCount = 0;
overlayButton.click();
check('overlay click starts the game', T.state().state === 'playing');
check('overlay button blurred after start click (BUG-TETRIS-3)', overlayButton.blurCount === 1,
  `blurCount=${overlayButton.blurCount}`);

// 2. Mid-run: Enter is not a gameplay key (KEY_ACTIONS has no Enter), so the
//    global handler ignores it — with the button blurred, nothing
//    re-activates and the run survives with its score/lines intact.
const before = T.state();
const pieceBefore = T.piece();
pressKey('Enter');
const after = T.state();
const pieceAfter = T.piece();
check('Enter mid-run does not wipe the run (BUG-TETRIS-3)',
  after.state === 'playing' && after.score === before.score && after.lines === before.lines,
  `state=${after.state} score=${after.score} lines=${after.lines}`);
check('Enter mid-run does not respawn the piece',
  pieceAfter.x === pieceBefore.x && pieceAfter.y === pieceBefore.y,
  `${JSON.stringify(pieceBefore)} -> ${JSON.stringify(pieceAfter)}`);

// 3. Paused -> click overlay button: resumes AND blurs (same focus family).
pressKey('KeyP');
check('paused for resume-click test', T.state().state === 'paused');
overlayButton.blurCount = 0;
overlayButton.click();
check('overlay click resumes from paused', T.state().state === 'playing');
check('overlay button blurred on resume click (BUG-TETRIS-3)', overlayButton.blurCount === 1,
  `blurCount=${overlayButton.blurCount}`);

// 4. Game over -> click overlay button restarts and blurs.
//    Stack pieces in the spawn column until topping out.
for (let i = 0; i < 120 && T.state().state === 'playing'; i++) pressKey('Space');
check('crash check: game over reached', T.state().state === 'over', `state=${T.state().state}`);
overlayButton.blurCount = 0;
overlayButton.click();
check('overlay click restarts from gameover', T.state().state === 'playing');
check('overlay button blurred on restart click (BUG-TETRIS-3)', overlayButton.blurCount === 1,
  `blurCount=${overlayButton.blurCount}`);

// 5. Blur happens exactly once per click (no double-blur side effects).
overlayButton.blurCount = 0;
pressKey('KeyP'); // pause again
overlayButton.click();
check('exactly one blur per click (no double-fire)', overlayButton.blurCount === 1);

// 6. Frames keep running cleanly after all button/key events.
if (rafCb) { const cb = rafCb; rafCb = null; cb(Date.now()); }
check('tick runs without throwing after all events', true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);