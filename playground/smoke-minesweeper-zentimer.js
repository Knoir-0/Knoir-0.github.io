// Regression test for BUG-MINE-2: typing "zen" on a FRESH board (before the
// first reveal) made activateZen() call startTimer(), which starts the game
// clock; when zen expired the tick called stopZen() but the timer kept
// running indefinitely until reset. Fix: stopZen() now calls stopTimer()
// when mines have not been placed yet (the zen-expiry tick routes through
// stopZen, so pre-reveal expiry cleans up too).
//
// Runs games/minesweeper/script.js headlessly in a vm sandbox with a stub
// DOM and a deterministic fake interval scheduler (no Chrome needed).
// Usage: node smoke-minesweeper-zentimer.js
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

const sandbox = {
  document: {
    getElementById: (id) => elements[id] || makeEl(),
    createElement: () => makeEl(),
    addEventListener: () => {},
    body: bodyEl,
  },
  localStorage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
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

// --- 1. Zen on a fresh board (pre-reveal) -----------------------------------
api.reset();
check('fresh board: timer not running', !timerRunning());
api.zen();
check('zen on fresh board starts countdown timer (intended design)',
  timerRunning() && api.state().zen > 0 && bodyEl.classList.contains('zen-mode'));

// Zen expires (15 ticks) with mines still unplaced -> timer must stop too.
for (let i = 0; i < 16; i++) tick();
check('zen expired pre-reveal: zen cleared', api.state().zen === 0 && !bodyEl.classList.contains('zen-mode'));
check('BUG-MINE-2: timer stopped after pre-reveal zen expiry', !timerRunning(),
  'interval still running — clock would keep inflating seconds forever');

// --- 2. Timer-riding-on-reveal is still intended -----------------------------
api.reset();
api.reveal(0); // first reveal places mines and starts the game clock
check('first reveal starts the game clock', timerRunning() && api.state().placed);
api.zen();
tick(); tick(); tick();
check('zen rides on the game clock mid-game',
  api.state().zen > 0 && elements['timer'].textContent !== '000',
  `zen=${api.state().zen} timer=${elements['timer'].textContent}`);

// --- 3. Zen expiring MID-GAME must NOT stop the game clock -------------------
for (let i = 0; i < 16; i++) tick();
check('zen expired mid-game: zen cleared', api.state().zen === 0);
check('game clock keeps running after mid-game zen expiry (fix not overbroad)',
  timerRunning(), 'stopZen stopped the clock even though mines are placed');
const before = elements['timer'].textContent;
tick();
check('clock still ticks after mid-game zen expiry', elements['timer'].textContent !== before,
  `timer stuck at ${before}`);

// --- 4. Reset stops everything ----------------------------------------------
api.reset();
check('reset stops the timer and clears zen',
  !timerRunning() && api.state().zen === 0 && !bodyEl.classList.contains('zen-mode') &&
  elements['timer'].textContent === '000');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);