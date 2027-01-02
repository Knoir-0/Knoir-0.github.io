// Regression test for BUG-PEG-2 (peg-panic): the 'p'/'b' toggle branches of
// the global keydown handler had no modifier guard, so Ctrl/Cmd+P (browser
// print) toggled precision-aim AND called preventDefault() (blocking print),
// and Ctrl/Cmd+B likewise (bold shortcut hijacked on some platforms).
// The egg-letter handler directly below already checked meta/ctrl/alt.
//
// Fix: early-return from the P/B branches when e.metaKey || e.ctrlKey ||
// e.altKey, letting the browser shortcut pass through untouched.
//
// Runs games/peg-panic/script.js headlessly in a vm sandbox with a stub
// DOM (no Chrome needed).
// Usage: node smoke-peg-panic-modifiers.js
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

function keyEvent(key, opts) {
  const ev = {
    type: 'keydown',
    key,
    repeat: false,
    defaultPrevented: false,
    metaKey: !!(opts && opts.metaKey),
    ctrlKey: !!(opts && opts.ctrlKey),
    altKey: !!(opts && opts.altKey),
    preventDefault() { this.defaultPrevented = true; },
  };
  return ev;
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
sandbox.dispatchEvent = (ev) => { (winListeners[ev.type] || []).slice().forEach((fn) => fn(ev)); };
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'peg-panic-script.js' });

const PP = sandbox.window.__pegPanic;
check('test hook window.__pegPanic exposed', !!PP);

const fireKey = (key, opts) => {
  const ev = keyEvent(key, opts);
  (winListeners['keydown'] || []).slice().forEach((fn) => fn(ev));
  return ev;
};

const S = PP.state;
check('boots with precision/blastGuide off', !S.precision && !S.blastGuide);

// --- Unmodified P/B still toggle (and consume the event) ---------------------
fireKey('p');
check("bare 'p' toggles precision ON", S.precision === true);
fireKey('P');
check("bare 'P' toggles precision OFF", S.precision === false);
fireKey('b');
check("bare 'b' toggles blastGuide ON", S.blastGuide === true);
fireKey('b');
check("bare 'b' toggles blastGuide OFF", S.blastGuide === false);

const evP = fireKey('p');
check("bare 'p' is preventDefaulted", evP.defaultPrevented === true);

// --- BUG-PEG-2: modifier combos must pass through untouched ------------------
S.precision = false;
S.blastGuide = false;

let ev = fireKey('p', { ctrlKey: true });
check("Ctrl+P does NOT toggle precision", S.precision === false);
check('Ctrl+P is NOT preventDefaulted (print works)', ev.defaultPrevented === false);

ev = fireKey('P', { metaKey: true });
check('Cmd+P does NOT toggle precision (uppercase P)', S.precision === false);
check('Cmd+P is NOT preventDefaulted', ev.defaultPrevented === false);

ev = fireKey('p', { altKey: true });
check("Alt+P does NOT toggle precision", S.precision === false);
check('Alt+P is NOT preventDefaulted', ev.defaultPrevented === false);

ev = fireKey('p', { ctrlKey: true, metaKey: true, altKey: true });
check('Ctrl+Cmd+Alt+P does NOT toggle precision', S.precision === false);
check('Ctrl+Cmd+Alt+P is NOT preventDefaulted', ev.defaultPrevented === false);

ev = fireKey('b', { ctrlKey: true });
check("Ctrl+B does NOT toggle blastGuide", S.blastGuide === false);
check('Ctrl+B is NOT preventDefaulted', ev.defaultPrevented === false);

ev = fireKey('B', { metaKey: true });
check('Cmd+B does NOT toggle blastGuide (uppercase B)', S.blastGuide === false);
check('Cmd+B is NOT preventDefaulted', ev.defaultPrevented === false);

ev = fireKey('b', { altKey: true });
check('Alt+B does NOT toggle blastGuide', S.blastGuide === false);
check('Alt+B is NOT preventDefaulted', ev.defaultPrevented === false);

// --- Modifier combos must not feed the easter-egg buffer ----------------------
S.goldenSeq = 0;
fireKey('g', { ctrlKey: true });
check('Ctrl+G does NOT feed egg sequence', S.goldenSeq === 0);
fireKey('o', { metaKey: true });
check('Cmd+O does NOT feed egg sequence', S.goldenSeq === 0);

// --- Regression guards: other keys unaffected --------------------------------
S.precision = false;
S.blastGuide = false;
const before = S.aimAngle;
fireKey('ArrowLeft');
check('ArrowLeft still nudges aimAngle', S.aimAngle !== before);

const evSpace = fireKey(' ');
check('Space still preventDefaulted', evSpace.defaultPrevented === true);

const evEsc = fireKey('Escape');
check('Escape still preventDefaulted (pause path intact)', evEsc.defaultPrevented === true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);