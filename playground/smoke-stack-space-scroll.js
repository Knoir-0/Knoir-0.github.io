// Regression test for BUG-STACK-1: the keydown handler ran `if (e.repeat)
// return` and `if (paused) return` BEFORE preventDefault() for
// Space/Enter/ArrowUp, so holding the drop key auto-repeated without
// preventDefault (the page scrolled mid-game). Fix: preventDefault Space /
// Enter / ArrowUp at the top of the handler (fleet convention per
// BUG-FLAPPY-2 / BUG-INV-3 / BUG-GW-2 / BUG-VOID-2), still gated on the
// overlay being hidden so the Play Again / Resume button keeps native
// Space/Enter activation.
//
// Runs games/stack/script.js headlessly in a vm sandbox with a stub DOM and
// a fake rAF loop (no Chrome needed).
// Usage: node smoke-stack-space-scroll.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/stack/script.js'), 'utf8');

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

function makeClassList() {
  const set = new Set();
  return {
    add(c) { set.add(c); },
    remove(c) { set.delete(c); },
    toggle(c) { set.has(c) ? set.delete(c) : set.add(c); },
    contains(c) { return set.has(c); },
  };
}

function makeEl(id) {
  const listeners = {};
  return {
    id,
    textContent: '',
    style: {},
    width: 420,
    height: 560,
    classList: makeClassList(),
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    focus() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 420, height: 560 }),
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
  };
}

const elements = {};
['game', 'height', 'combo', 'best', 'hint', 'overlay', 'overlay-text',
  'overlay-best', 'play-again', 'overlay-title',
].forEach((id) => { elements[id] = makeEl(id); });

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
const timeouts = [];
const sandbox = {
  document: {
    hidden: false,
    activeElement: { tagName: 'CANVAS' },
    getElementById: (id) => elements[id] || makeEl(id),
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: (fn) => { rafCb = fn; return 1; },
  setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
  clearTimeout: () => {},
  performance: { now: () => Date.now() },
  devicePixelRatio: 1,
  console,
  KeyboardEvent,
  AudioContext: undefined,
  Math, Date, JSON, Array, Object, String, Number, Set, Map,
  parseInt, parseFloat, isNaN,
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
sandbox.removeEventListener = () => {};
sandbox.dispatchEvent = (ev) => { (winListeners[ev.type] || []).forEach((fn) => fn(ev)); };
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'stack-script.js' });

const stack = sandbox.window.__stack;
check('test hook window.__stack exposed', !!stack);

function pressKey(key, opts) {
  const ev = new KeyboardEvent('keydown', Object.assign({ key }, opts || {}));
  (docListeners['keydown'] || []).forEach((fn) => fn(ev));
  return ev;
}

function pumpFrame() { if (rafCb) { const cb = rafCb; rafCb = null; cb(Date.now()); } }

const overlay = elements['overlay'];

// reset() at boot hides the overlay; confirm the gate precondition.
check('overlay hidden after boot (reset)', overlay.classList.contains('hidden'));

// --- Start the game with a normal Space press --------------------------------
let ev = pressKey(' ', { code: 'Space' });
check('Space preventDefault during play', ev.defaultPrevented === true);
check('Space starts the game (ready -> playing)', stack.state().phase === 'playing');
const blocksAfterStart = stack.state().blocks;

// --- BUG-STACK-1: OS key-repeat must still preventDefault --------------------
// (Pre-fix: `if (e.repeat) return` skipped preventDefault -> page scrolled.)
const blocksBefore = stack.state().blocks;
ev = pressKey(' ', { code: 'Space', repeat: true });
check('Space preventDefault on key-repeat (BUG-STACK-1)', ev.defaultPrevented === true);
check('Space repeat does NOT drop a block', stack.state().blocks === blocksBefore);

ev = pressKey('Enter', { code: 'Enter', repeat: true });
check('Enter preventDefault on key-repeat (BUG-STACK-1)', ev.defaultPrevented === true);

ev = pressKey('ArrowUp', { code: 'ArrowUp', repeat: true });
check('ArrowUp preventDefault on key-repeat (BUG-STACK-1)', ev.defaultPrevented === true);
check('no blocks dropped during repeat storm', stack.state().blocks === blocksBefore);

// --- Normal (non-repeat) Space still runs the drop action ---------------------
// (The spawned block starts at the canvas edge and may legally miss on a blind
// drop, so accept either a landed block or a miss->game-over; both prove the
// handler reached drop().)
ev = pressKey(' ', { code: 'Space' });
check('non-repeat Space preventDefault', ev.defaultPrevented === true);
{
  const s = stack.state();
  check('non-repeat Space executed drop (block landed or missed)',
    s.blocks > blocksBefore || s.phase === 'over', `phase=${s.phase} blocks=${s.blocks}`);
}

// --- Unrelated keys are not swallowed -----------------------------------------
ev = pressKey('x', { code: 'KeyX' });
check('unrelated key not preventDefault', ev.defaultPrevented === false);

// --- Fresh run, then paused: overlay is shown (Resume button), so native ------
// --- activation is kept by the overlay-hidden gate ----------------------------
stack.reset();
pressKey(' ', { code: 'Space' }); // ready -> playing
check('fresh playing run for pause tests', stack.state().phase === 'playing');
stack.pause();
check('paused for test setup', stack.isPaused() === true);
check('pause shows the overlay (Resume button)', !overlay.classList.contains('hidden'));
ev = pressKey(' ', { code: 'Space' });
check('Space NOT preventDefault while paused (button keeps native activation)', ev.defaultPrevented === false);
check('Space while paused does not resume or drop', stack.isPaused() === true);

// --- Game over: overlay shown after 700ms; Play Again keeps native activation --
stack.resume();
check('resume hides the overlay', overlay.classList.contains('hidden'));
ev = pressKey('ArrowUp', { code: 'ArrowUp' });
check('ArrowUp preventDefault again after resume', ev.defaultPrevented === true);
stack.endGame();
check('game over reached', stack.state().phase === 'over');
timeouts.splice(0).forEach((t) => t.fn()); // fire the 700ms overlay reveal
check('game-over overlay shown', !overlay.classList.contains('hidden'));
ev = pressKey(' ', { code: 'Space' });
check('Space NOT preventDefault with game-over overlay (Play Again native activation)', ev.defaultPrevented === false);

// --- Arrow keys on page focus target do not leak; frame still runs -----------
pumpFrame();
check('rAF frame runs without throwing after all key events', true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);