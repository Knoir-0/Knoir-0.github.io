// Regression test for BUG-SLICE-3 (games/neon-slice): when a bomb slice drops
// lives to 0, loseLife() -> endRound() builds the overlay, but cutSegment's
// fruit loop kept cutting the remaining fruits in the same segment, scoring
// AFTER the round ended (score drifts past the shown best/final value).
// Fix: cutSegment returns immediately after the bomb branch's loseLife when
// the round is no longer running (mirrors update()).
//
// Runs games/neon-slice/script.js headlessly in a vm sandbox with a stub DOM
// (no Chrome needed).
// Usage: node smoke-neon-slice-bombend.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/neon-slice/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// --- Minimal DOM stub --------------------------------------------------------
function makeEl(id) {
  const classes = new Set();
  const el = {
    id: id || '',
    textContent: '',
    style: {},
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    addEventListener() {},
    click() {},
    blur() {},
    focus() {},
  };
  return el;
}

const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => ctxStub),
  set: (t, p, v) => { t[p] = v; return true; },
});
const canvas = makeEl('board');
canvas.width = 480;
canvas.height = 640;
canvas.getContext = () => ctxStub;
canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 480, height: 640 });

const elements = { board: canvas };
const document = {
  hidden: false,
  getElementById: (id) => elements[id] || (elements[id] = makeEl(id)),
  createElement: (tag) => makeEl(tag),
  addEventListener: () => {},
  body: makeEl('body'),
};

const sandbox = {
  document,
  console,
  Math,
  Date,
  performance: { now: () => 0 },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  requestAnimationFrame: () => 0,
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'neon-slice-script.js' });

const api = sandbox.window.__neonSlice;
check('test hook exposed', !!api);

// --- Scenario: lives=1, one slice line cuts fruit, then bomb, then fruit. ---
// Array order matters: cutSegment iterates i from length-1 down to 0, so the
// bomb (index 1) ends the round before the fruit at index 0 would be cut.
api.start();
check('game running after start', api.state().running === true);
api.freezeSpawns();
api.clearFruits();
api.setLives(1);

const fruitIdx0 = api.spawnFruitNow(120, 320, 1); // index 0 (would be cut LAST)
api.spawnBombNow(240, 320);                        // index 1 (the fatal bomb)
api.spawnFruitNow(360, 320, 1);                    // index 2 (cut first)
check('three objects on the segment', api.state().fruits.length === 3);

const scoreBefore = api.state().score;
api.slice(60, 320, 420, 320); // one horizontal slash through all three

const s = api.state();
check('round ended by the fatal bomb', s.running === false, `running=${s.running}`);
check('lives drained to 0', s.lives === 0, `lives=${s.lives}`);
check('bomb counted exactly once', s.bombsHit === 1, `bombsHit=${s.bombsHit}`);

// --- The BUG-SLICE-3 assertions ----------------------------------------------
check('BUG-SLICE-3: score did not drift after endRound',
  s.score === scoreBefore + 1, // only the index-2 fruit (score 1) counts
  `score=${s.score} (expected ${scoreBefore + 1}; post-end cuts leaked in)`);
check('BUG-SLICE-3: fruit after the bomb was not cut post-end',
  s.fruits.length === 1 && s.fruits[0].kind === 'fruit',
  `fruits=${JSON.stringify(s.fruits)}`);
check('BUG-SLICE-3: slices counter matches scored cuts',
  s.slices === 1, `slices=${s.slices}`);

// --- Sanity: normal (non-fatal) bomb still leaves the loop intact -------------
api.start();
api.freezeSpawns();
api.clearFruits();
api.setLives(3);
api.spawnBombNow(240, 320);
api.spawnFruitNow(120, 320, 1); // index 0, cut after the bomb (lives 3 -> 2)
api.slice(60, 320, 420, 320);
const s2 = api.state();
check('sanity: non-fatal bomb keeps round running', s2.running === true);
check('sanity: fruit after non-fatal bomb is still cut',
  s2.fruits.length === 0 && s2.slices === 1 && s2.score === 1,
  JSON.stringify({ fruits: s2.fruits.length, slices: s2.slices, score: s2.score }));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);