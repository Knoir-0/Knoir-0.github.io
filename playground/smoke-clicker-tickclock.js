// Regression test for BUG-CLICKER-2 (cosmic-clicker):
// gameTick() awarded a fixed TICK_INTERVAL_MS/1000 slice of production per
// timer firing, so background-tab setInterval throttling (down to ~1 firing
// per minute) silently cut passive income by up to ~90% with no compensation.
// Fix: gameTick() now tracks `lastTickAt` and awards
// getProduction() * realElapsedSec per tick, clamped to TICK_MAX_CATCHUP_MS
// (60s) so a single tick can't award an unbounded amount after an extreme
// stall (longer absences remain covered by the loadGame() offline award).
//
// Runs games/cosmic-clicker/script.js headlessly in a vm sandbox with a stub
// DOM, a fake interval scheduler, and a controllable Date.now() clock
// (no Chrome needed).
// Usage: node smoke-clicker-tickclock.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/cosmic-clicker/script.js'), 'utf8');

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
    innerHTML: '',
    disabled: false,
    style: {},
    dataset: {},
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
    removeEventListener: () => {},
    appendChild: function (el) { this.children.push(el); },
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  };
}

const bodyEl = makeEl();

// --- Controllable clock ------------------------------------------------------
let fakeNow = 1_000_000; // ms; only Date.now() is used by the game script

// --- Deterministic fake interval scheduler ----------------------------------
const intervals = new Map();
let nextId = 1;
const fakeSetInterval = (fn, delay) => { const id = nextId++; intervals.set(id, { fn, delay }); return id; };
const fakeClearInterval = (id) => { intervals.delete(id); };

const sandbox = {
  document: {
    readyState: 'complete', // init() runs immediately at script load
    getElementById: () => makeEl(),
    createElement: () => makeEl(),
    addEventListener: () => {},
    body: bodyEl,
  },
  localStorage: {
    getItem: () => null, // fresh save → no offline award on load
    setItem: () => {},
    removeItem: () => {},
  },
  setInterval: fakeSetInterval,
  clearInterval: fakeClearInterval,
  setTimeout: () => 0,
  clearTimeout: () => {},
  console,
  Date: { now: () => fakeNow },
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
sandbox.matchMedia = () => ({ matches: false });
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'cosmic-clicker-script.js' });

const api = sandbox.window.CosmicAPI;
check('CosmicAPI exposed', !!api && !!api.state);

// The game loop is the interval registered with delay === 100 (TICK_INTERVAL_MS).
const tickEntry = [...intervals.values()].find((e) => e.delay === 100);
check('game loop interval registered (delay 100ms)', !!tickEntry);
const gameTick = tickEntry.fn;

// Give the player 5 Nebula Harvesters → 2/s each × 5 = 10 stardust/sec.
const nebula = api.state.upgrades.find((u) => u.id === 'nebula-harvester');
nebula.count = 5;
const PROD = api.getProduction();
check('production is 10/s', Math.abs(PROD - 10) < 1e-9, `prod=${PROD}`);

const resetState = () => { api.state.stardust = 0; api.state.lifetimeStardust = 0; };
const near = (a, b) => Math.abs(a - b) < 1e-6;

// lastTickAt was stamped during init at fakeNow; make the first gap explicit.
resetState();

// --- 1. Normal 100ms tick still awards exactly one tick's worth -------------
fakeNow += 100;
gameTick();
check('normal 100ms tick awards production × 0.1s', near(api.state.stardust, PROD * 0.1),
  `stardust=${api.state.stardust}, expected ${PROD * 0.1}`);
check('lifetime tracks passive income', near(api.state.lifetimeStardust, PROD * 0.1));

// --- 2. Throttled background tick compensates for the REAL elapsed time -----
// Simulate a background tab where the interval fired only every 5s.
resetState();
fakeNow += 5000;
gameTick();
check('BUG-CLICKER-2: 5s-throttled tick awards production × 5s (not × 0.1s)',
  near(api.state.stardust, PROD * 5), `stardust=${api.state.stardust}, expected ${PROD * 5}`);

// Several consecutive throttled ticks recover the full wall-clock time.
resetState();
for (let i = 0; i < 6; i++) { fakeNow += 10_000; gameTick(); } // 60s of throttled time
check('BUG-CLICKER-2: six 10s-throttled ticks award the full 60s of production',
  near(api.state.stardust, PROD * 60), `stardust=${api.state.stardust}, expected ${PROD * 60}`);

// --- 3. Catch-up is clamped so one tick can't award an unbounded amount ----
resetState();
fakeNow += 120_000; // 2-minute stall (sleep/debugger) — clamp to 60s
gameTick();
check('BUG-CLICKER-2: extreme stall clamps catch-up to 60s per tick',
  near(api.state.stardust, PROD * 60), `stardust=${api.state.stardust}, expected ${PROD * 60} (clamped)`);
check('clamped tick also updates lifetime stardust',
  near(api.state.lifetimeStardust, PROD * 60));

// --- 4. Zero production stays inert (no NaN / no award) ----------------------
api.state.upgrades.forEach((u) => { u.count = 0; });
resetState();
fakeNow += 30_000;
gameTick();
check('zero production: no award, no NaN',
  api.state.stardust === 0 && Number.isFinite(api.state.stardust), `stardust=${api.state.stardust}`);

// --- 5. Normal cadence is unchanged when ticks fire on time -----------------
nebula.count = 1; // 2/s
resetState();
for (let i = 0; i < 10; i++) { fakeNow += 100; gameTick(); } // 10 on-time ticks = 1s
check('on-time cadence: 10 ticks in 1s award exactly 1s of production',
  near(api.state.stardust, api.getProduction() * 1), `stardust=${api.state.stardust}`);

console.log(failed ? `SMOKE FAIL (${failed}/${passed + failed})` : `SMOKE PASS (${passed}/${passed + failed})`);
process.exit(failed ? 1 : 0);