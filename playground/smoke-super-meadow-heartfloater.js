// Regression test for BUG-MEADOW-2: collecting a heart pickup with hearts
// below max emitted the floater '+1 UP' — the 1-UP mushroom's label. Heart
// restore now reads '+1 ♥' (the full-hearts branch stays '+200').
//
// Runs games/super-meadow/script.js headlessly in a vm sandbox with a stub
// DOM and a fake rAF loop (no Chrome needed), following the pattern of
// smoke-flappy-space-scroll.js / smoke-neon-invaders-space-scroll.js.
// Usage: node smoke-super-meadow-heartfloater.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/super-meadow/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// --- Minimal DOM stub -------------------------------------------------------
const noopCtx = new Proxy({}, {
  get(t, prop) {
    if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') {
      return () => ({ addColorStop: () => {} });
    }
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
    width: 960,
    height: 540,
    style: {},
    children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 540 }),
    setAttribute() {},
    getAttribute: () => null,
    appendChild(c) { el.children.push(c); },
    focus() {},
    blur() {},
    click() { (listeners['click'] || []).forEach((fn) => fn({ target: el })); },
  };
  return el;
}

const elements = {};
['board', 'score', 'coins', 'level', 'high-score', 'lives', 'timer',
  'overlay', 'overlay-title', 'overlay-text', 'overlay-button',
  'level-select', 'mute-btn', 'pause-btn',
].forEach((id) => { elements[id] = makeEl(id); });

const winListeners = {};

let rafCb = null;
let now = 0;
const sandbox = {
  document: {
    hidden: false,
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => makeEl(tag),
    querySelectorAll: () => [],
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame: (fn) => { rafCb = fn; return 1; },
  performance: { now: () => now },
  devicePixelRatio: 1,
  console,
  Math, Date, JSON, Array, Object, String, Number, Boolean,
  parseInt, parseFloat, isNaN, isFinite, setTimeout, clearTimeout,
};
sandbox.window = sandbox;
sandbox.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
sandbox.removeEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'super-meadow-script.js' });

const meadow = sandbox.window.__meadow;
check('test hook window.__meadow exposed', !!meadow);
check('test hook exposes floaters() / pickups()', !!(meadow && meadow.floaters && meadow.pickups));

function pumpFrames(n) {
  for (let i = 0; i < n; i++) {
    now += 16;
    if (rafCb) { const cb = rafCb; rafCb = null; cb(now); }
  }
}

pumpFrames(2); // let the boot rAF chain settle

// --- Scenario: pick up a heart while hearts < MAX ----------------------------
meadow.start(); // startNewGame -> level 1, hearts = START_HEARTS (2) < MAX (4)
check('game is playing after start()', meadow.state().state === 'playing');

const before = meadow.state();
check('hearts start below max (restore branch reachable)', before.hearts < 4, `hearts=${before.hearts}`);

const p = meadow.player();
check('player spawned', !!p && !p.dead);

// Drop a heart pickup right on top of the player and let the loop collect it.
const heartPk = { type: 'heart', x: p.x, y: p.y - 8, taken: false, anim: 0 };
meadow.pickups().push(heartPk);
meadow.floaters().length = 0;
pumpFrames(2);

const after = meadow.state();
check('heart pickup was consumed', heartPk.taken === true);
check('heart was restored', after.hearts === before.hearts + 1, `hearts ${before.hearts} -> ${after.hearts}`);

const texts = meadow.floaters().map((f) => f.text);
check('a floater was emitted', texts.length > 0, JSON.stringify(texts));
check("heart floater is '+1 ♥' (BUG-MEADOW-2 fix)", texts.includes('+1 ♥'), JSON.stringify(texts));
check("heart floater is NOT '+1 UP' (mushroom label)", !texts.includes('+1 UP'), JSON.stringify(texts));

// --- Scenario: 1-UP mushroom keeps its own label -----------------------------
const p2 = meadow.player();
meadow.pickups().push({ type: 'mushroom', x: p2.x, y: p2.y - 8, taken: false, anim: 0 });
meadow.floaters().length = 0;
const livesBefore = meadow.state().lives;
pumpFrames(2);
check('mushroom grants a life', meadow.state().lives === livesBefore + 1);
const mTexts = meadow.floaters().map((f) => f.text);
check("mushroom floater is '1-UP!'", mTexts.includes('1-UP!'), JSON.stringify(mTexts));

pumpFrames(30); // idle frames must not throw
check('loop keeps running without errors', true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);