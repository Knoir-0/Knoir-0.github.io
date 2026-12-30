// Regression test for BUG-MINE-3: typing "zen" on a FRESH board starts the
// game clock via activateZen() (to drive the countdown), and the tick
// incremented `seconds` unconditionally — so idle time spent before the first
// reveal inflated the game clock and could be saved as a bogus best time.
// Fix: the tick only increments `seconds` once mines are placed (zenT still
// decrements either way, and stopZen's pre-reveal cleanup still applies).
//
// Runs games/minesweeper/script.js headlessly in a vm sandbox with a stub
// DOM and a deterministic fake interval scheduler (no Chrome needed).
// Usage: node smoke-minesweeper-clock.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/minesweeper/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// --- Minimal DOM stub -------------------------------------------------------
function makeEl() {
  const classes = new Set();
  return {
    textContent: '',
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
    addEventListener: () => {},
    focus: () => {},
    appendChild: function (el) { this.children.push(el); },
  };
}

const elements = {};
['board', 'mines-count', 'timer', 'best-time', 'flag-toggle', 'new-game',
  'overlay', 'overlay-emoji', 'overlay-title', 'overlay-text', 'overlay-best',
  'play-again'].forEach((id) => { elements[id] = makeEl(); });

const bodyEl = makeEl();

// --- Deterministic fake interval scheduler ----------------------------------
let intervals = new Map();
let nextId = 1;
const fakeSetInterval = (fn) => { const id = nextId++; intervals.set(id, fn); return id; };
const fakeClearInterval = (id) => { intervals.delete(id); };
const tick = () => { for (const fn of [...intervals.values()]) fn(); };
const timerRunning = () => intervals.size > 0;

let savedBest = null;
const sandbox = {
  document: {
    getElementById: (id) => elements[id] || makeEl(),
    createElement: () => makeEl(),
    addEventListener: () => {},
    body: bodyEl,
  },
  localStorage: {
    getItem: () => savedBest,
    setItem: (k, v) => { savedBest = v; },
    removeItem: () => { savedBest = null; },
  },
  setInterval: fakeSetInterval,
  clearInterval: fakeClearInterval,
  setTimeout: () => 0,
  clearTimeout: () => {},
  console,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'minesweeper-script.js' });

const api = sandbox.window.__minesweeper;
check('test hook exposed', !!api && typeof api.zen === 'function');
const clock = () => elements['timer'].textContent;

// --- 1. Pre-reveal zen must NOT advance the game clock ------------------------
api.reset();
api.zen(); // starts the countdown timer on a fresh board (intended design)
check('zen on fresh board starts the countdown timer (intended)',
  timerRunning() && api.state().zen > 0 && bodyEl.classList.contains('zen-mode'));

for (let i = 0; i < 8; i++) tick(); // 8 idle seconds before any reveal
check('BUG-MINE-3: idle pre-reveal ticks do not advance the clock',
  clock() === '000', `timer advanced to ${clock()} before first reveal`);
check('zen countdown still ticks pre-reveal', api.state().zen === 7,
  `zen=${api.state().zen}, expected 7 (15 - 8)`);

// --- 2. After the first reveal the clock counts from zero ---------------------
api.reveal(0); // places mines, clock starts counting
check('first reveal starts counting', api.state().placed && timerRunning());
tick(); tick(); tick();
check('clock counts up after reveal', clock() === '003', `timer=${clock()}, expected 003`);

// --- 3. Best time is not polluted by pre-reveal idle time ---------------------
// Zen-idle for 8 ticks, then reveal cell 0 and win the board; the saved best
// must equal the post-reveal clock (no idle inflation).
savedBest = null;
api.reset();
api.zen();
for (let i = 0; i < 8; i++) tick(); // idle pre-reveal
api.reveal(0); // first reveal places mines and starts counting
tick(); tick(); tick(); // exactly 3 post-reveal seconds
const postReveal = api.state();
for (let i = 0; i < 81; i++) {
  if (postReveal.cells[i].mine || postReveal.cells[i].revealed) continue;
  api.reveal(i);
}
check('game won', api.state().over && elements['overlay-title'].textContent === 'Field Cleared!');
check('BUG-MINE-3: clock counts only post-reveal seconds (3 ticks -> 003)',
  clock() === '003', `timer=${clock()}, expected 003 (8 idle pre-reveal ticks leaked in)`);
check('BUG-MINE-3: saved best excludes pre-reveal idle time',
  savedBest !== null && parseInt(savedBest, 10) === 3,
  `savedBest=${savedBest}, expected 3`);

// --- 4. Regression guard: mid-game zen still rides the clock ------------------
api.reset();
api.reveal(0);
api.zen();
tick(); tick();
check('mid-game zen still decrements while clock counts',
  api.state().zen === 13 && clock() === '002',
  `zen=${api.state().zen}, clock=${clock()}`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);