// Regression test for BUG-VOID-3 (games/void-survivors): a mouse click on
// Play Again leaves the button focused; pressing Enter in `ready` mode then
// runs startGame() AND native button activation re-fires resetAndHide(),
// instantly cancelling the start. Fix: resetAndHide() blurs the button.
//
// Runs games/void-survivors/script.js headlessly in a vm sandbox with a stub
// DOM that emulates browser focus + native Enter-activation of buttons
// (no Chrome needed).
// Usage: node smoke-void-playagain-enter.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/void-survivors/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); };
};

// --- Minimal DOM stub -------------------------------------------------------
function makeEl(id) {
  const classes = new Set();
  const listeners = {};
  return {
    id: id || '',
    textContent: '',
    style: {},
    children: [],
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
      contains: (c) => classes.has(c),
    },
    setAttribute: () => {},
    appendChild(el) { this.children.push(el); },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    // Emulated mouse click: browser focuses the button on mousedown, then
    // fires click listeners after keydown listeners run.
    click() { document.activeElement = this; fire(this, 'click', {}); },
    blur() { if (document.activeElement === this) document.activeElement = null; },
    focus() { document.activeElement = this; },
    _fire(type, ev) { fire(this, type, ev); },
  };
}
function fire(el, type, ev) {
  (el._listeners_cache && el._listeners_cache[type] || []).forEach((fn) => fn(ev));
}

// attach listener store accessible from fire()
function withListeners(el) {
  Object.defineProperty(el, '_listeners_cache', {
    get() { return this.__l || (this.__l = {}); },
  });
  return el;
}

const elements = {};
['game', 'score', 'wave', 'best', 'hp-fill', 'hp-text', 'xp-fill', 'xp-text',
  'hint', 'overlay', 'overlay-title', 'overlay-text', 'overlay-best',
  'play-again', 'levelup-overlay', 'levelup-sub', 'upgrade-choices',
].forEach((id) => { elements[id] = withListeners(makeEl(id)); });

// Redefine addEventListener to store into the cache used by fire().
Object.values(elements).forEach((el) => {
  el.addEventListener = function (type, fn) {
    (this.__l = this.__l || {})[type] = (this.__l[type] || []).concat(fn);
  };
});

// Canvas stub: any 2d-context method is a no-op, property sets are absorbed.
const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => ctxStub),
  set: (t, p, v) => { t[p] = v; return true; },
});
const canvas = elements['game'];
canvas.width = 720;
canvas.height = 540;
canvas.getContext = () => ctxStub;
canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 720, height: 540 });

const docListeners = {};
const document = {
  activeElement: null,
  hidden: false,
  getElementById: (id) => elements[id] || withListeners(makeEl(id)),
  createElement: (tag) => withListeners(makeEl(tag)),
  addEventListener: (type, fn) => { (docListeners[type] = docListeners[type] || []).push(fn); },
  body: withListeners(makeEl('body')),
};

const rafQueue = [];
const sandbox = {
  document,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
  console,
  Math,
  Date,
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'void-survivors-script.js' });

const api = sandbox.window.__voidSurvivors;
check('test hook exposed', !!api);

// Enter keydown emulation: document keydown listeners run first, then the
// browser natively activates a focused button (fires its click listeners).
function pressEnter() {
  const ev = { key: 'Enter', repeat: false, preventDefault() {} };
  (docListeners['keydown'] || []).forEach((fn) => fn(ev));
  const ae = document.activeElement;
  if (ae && ae.id === 'play-again') ae._fire('click', {});
}

// --- 1. Reach game-over, then click Play Again ------------------------------
check('boots in ready mode', api.state().mode === 'ready');
api.start();
check('start() begins the game', api.state().mode === 'playing');
api.hurt(99999);
check('lethal damage ends the game', api.state().mode === 'over', api.state().mode);

elements['play-again'].click(); // mouse click focuses the button, fires handler
check('play again resets to ready', api.state().mode === 'ready', api.state().mode);

// --- 2. Button must not keep focus after the click (the fix) -----------------
check('BUG-VOID-3: play-again button is blurred after click',
  document.activeElement !== elements['play-again'],
  'activeElement still the focused button');

// --- 3. Enter in ready mode must actually start the game ---------------------
pressEnter();
check('BUG-VOID-3: Enter starts the game and is not cancelled',
  api.state().mode === 'playing',
  `mode=${api.state().mode} (native button activation cancelled the start)`);

// --- 4. Sanity: reset via hook still works (blur guard is no-op when unfocused)
api.reset();
check('reset() still returns to ready', api.state().mode === 'ready');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);