// Consolidated pure-Node VM smoke test for games/2048.
// Replaces the five Chrome/CDP smoke tests:
//   smoke-2048-chicken.js, smoke-2048-eggkeys.js, smoke-2048-rainbow.js,
//   smoke-2048-repeat.js, smoke-2048-winlock.js
// plus core gameplay coverage. Runs fully offline via smoke-harness.js
// (no Chrome, no http server, no /tmp writes, no real sleeps).
// Usage: node smoke-2048.js
'use strict';

const { loadPage, createRunner } = require('./smoke-harness');

const { check, finish } = createRunner('2048 (VM consolidated)');

const env = loadPage('games/2048/index.html');
const win = env.window;
const doc = env.document;
const game = win.__game2048;

if (!game) throw new Error('window.__game2048 test hook missing');

const tileCount = () => game.state().grid.flat().filter((v) => v > 0).length;
const overlayEl = () => doc.getElementById('overlay');
const overlayTitle = () => doc.getElementById('overlay-title').textContent;
const overlayHidden = () => overlayEl().classList.contains('hidden');

// Full board where 'left' merges the only equal pair (1024+1024 -> 2048).
// After merge + random spawn (2 or 4) into the single empty cell at (0,3),
// no adjacent equal tiles remain -> board is stuck.
const STUCK_WIN_GRID = [
  [1024, 1024, 8, 16],
  [32, 64, 128, 256],
  [512, 1024, 32, 64],
  [2, 512, 128, 32],
];

// Deterministic setup: fresh game, egg sequences cleared, custom grid.
function setup(grid) {
  game.start();
  game.resetRainbow();
  game.resetChicken();
  if (grid) game.setGrid(grid);
}

// ==================== 1. Core gameplay ====================
console.log('\n[1] Core gameplay');

{
  // Boot state: two random tiles, empty score, waiting to start.
  const s = game.state();
  check('1a. Initial board spawns exactly 2 tiles, score 0, state "ready"',
    tileCount() === 2 && s.score === 0 && s.state === 'ready',
    JSON.stringify({ tiles: tileCount(), score: s.score, state: s.state }));
}

{
  // Slide + merge: two 2s merge left into a 4.
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  const ok = game.move('left');
  const s = game.state();
  check('1b. Left move merges 2+2 -> score 4, 1 move, undo available',
    ok === true && s.score === 4 && s.moves === 1 && s.undoCount === 1 && s.state === 'playing',
    JSON.stringify(s));
}

{
  // Slide without merge moves tiles and spawns one, score unchanged.
  setup([[0, 0, 0, 2], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  const ok = game.move('left');
  const s = game.state();
  check('1c. Slide-only move shifts tile and spawns a new one (no score)',
    ok === true && s.score === 0 && s.moves === 1 &&
    s.grid[0][0] === 2 && tileCount() === 2,
    JSON.stringify({ ok, grid: s.grid }));
}

{
  // Undo restores pre-move grid + score.
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  game.move('left');
  const undone = game.undo();
  const s = game.state();
  check('1d. Undo restores grid, score and move count',
    undone === true && s.score === 0 && s.moves === 0 && s.undoCount === 0 &&
    JSON.stringify(s.grid[0]) === JSON.stringify([2, 2, 0, 0]),
    JSON.stringify(s));
}

{
  // New game resets everything back to 2 starting tiles.
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  game.move('left');
  game.start();
  const s = game.state();
  check('1e. New game resets score/moves/undo and spawns 2 fresh tiles',
    s.score === 0 && s.moves === 0 && s.undoCount === 0 && tileCount() === 2 && s.state === 'playing',
    JSON.stringify({ score: s.score, moves: s.moves, tiles: tileCount() }));
}

{
  // Best score is written to localStorage as the game scores.
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  game.move('left');
  const stored = env.localStorage.getItem('2048-high-score');
  check('1f. Score updates persist best score to localStorage',
    game.state().highScore >= 4 && stored === String(game.state().highScore),
    `highScore ${game.state().highScore}, stored ${stored}`);
}

{
  // Best score is re-loaded on boot from existing storage.
  const env2 = loadPage('games/2048/index.html', { storage: { '2048-high-score': '4' } });
  check('1g. Best score reloaded from storage on boot',
    env2.window.__game2048.state().highScore === 4 && env2.errors.length === 0,
    `highScore ${env2.window.__game2048.state().highScore}`);
}

// ==================== 2. 🐔 Chicken Mode easter egg ====================
console.log('\n[2] 🐔 Chicken Mode easter egg');

{
  setup();
  for (const k of ['c', 'h', 'i', 'c']) env.pressKey(k);
  check('2a. Partial word CHIC does not activate chicken mode',
    game.chickenActive() === false);
}

{
  for (const k of ['k', 'e', 'n']) env.pressKey(k);
  check('2b. CHICKEN activates mode + body class + hopping chickens',
    game.chickenActive() === true &&
    doc.body.classList.contains('chicken-mode') &&
    doc.querySelectorAll('.chicken-hop').length > 0,
    `chickens ${doc.querySelectorAll('.chicken-hop').length}`);
}

{
  for (const k of ['c', 'h', 'i', 'c', 'k', 'e', 'n']) env.pressKey(k);
  check('2c. Re-completing word while active is a no-op',
    game.chickenActive() === true);
}

{
  game.resetChicken();
  for (const k of ['c', 'h', 'i', 'c', 'k', 'x']) env.pressKey(k);
  for (const k of ['k', 'e', 'n']) env.pressKey(k);
  check('2d. Wrong letter resets sequence (CHICK+X then KEN stays off)',
    game.chickenActive() === false);
}

{
  game.resetChicken();
  game.chicken(); // hook activation
  const activeNow = game.chickenActive();
  env.advance(5100); // past the 5000ms expiry timer (also clears chicken spans at 3600ms)
  check('2e. Hook activates and mode expires after ~5s',
    activeNow === true &&
    game.chickenActive() === false &&
    doc.body.classList.contains('chicken-mode') === false,
    JSON.stringify({ activeNow, after: game.chickenActive() }));
}

{
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  game.move('left');
  check('2f. Gameplay unaffected after easter egg code path',
    game.state().score >= 4, `score ${game.state().score}`);
}

// ==================== 3. 🌈 Rainbow Mode easter egg ====================
console.log('\n[3] 🌈 Rainbow Mode easter egg');

{
  setup();
  for (const k of ['r', 'a', 'i', 'n']) env.pressKey(k);
  check('3a. Partial word RAIN does not activate rainbow',
    game.rainbowActive() === false);
}

{
  for (const k of ['b', 'o', 'w']) env.pressKey(k);
  check('3b. RAINBOW activates mode + body class + confetti',
    game.rainbowActive() === true &&
    doc.body.classList.contains('rainbow-mode') &&
    doc.querySelectorAll('.rainbow-confetti').length > 0,
    `confetti ${doc.querySelectorAll('.rainbow-confetti').length}`);
}

{
  for (const k of ['r', 'a', 'i', 'n', 'b', 'o', 'w']) env.pressKey(k);
  check('3c. Re-completing word while active is a no-op',
    game.rainbowActive() === true);
}

{
  game.resetRainbow();
  for (const k of ['r', 'a', 'i', 'n', 'b', 'x']) env.pressKey(k);
  for (const k of ['a', 'i', 'n', 'b', 'o', 'w']) env.pressKey(k);
  check('3d. Wrong letter resets sequence (RAINB+X then AINBOW stays off)',
    game.rainbowActive() === false);
}

{
  game.resetRainbow();
  game.rainbow(); // hook activation
  const activeNow = game.rainbowActive();
  env.advance(6100); // past the 6000ms expiry timer
  check('3e. Hook activates and mode expires after ~6s',
    activeNow === true &&
    game.rainbowActive() === false &&
    doc.body.classList.contains('rainbow-mode') === false,
    JSON.stringify({ activeNow, after: game.rainbowActive() }));
}

// ==================== 4. Egg-key consumption (BUG-2048-1) ====================
console.log('\n[4] Egg-key consumption (BUG-2048-1)');

{
  // Typing RAINBOW partials must not leak into tile movement.
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  const moves0 = game.state().moves;
  env.pressKey('r');
  env.pressKey('a');
  let s = game.state();
  check('4a. R->A partial word: no move, no merge',
    s.moves === moves0 && s.score === 0, JSON.stringify(s));

  for (const k of ['i', 'n', 'b', 'o', 'w']) env.pressKey(k);
  s = game.state();
  check('4b. RAINBOW completes: activated, no move/restart leak from N or W',
    s.moves === moves0 && s.score === 0 && game.rainbowActive() === true,
    JSON.stringify(s));
}

{
  // Typing CHICKEN must not leak into gameplay or restart keys.
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  const moves0 = game.state().moves;
  for (const k of ['c', 'h', 'i', 'c', 'k', 'e', 'n']) env.pressKey(k);
  const s = game.state();
  check('4c. CHICKEN completes: active, no restart from N, moves preserved',
    s.moves === moves0 && s.score === 0 && game.chickenActive() === true &&
    doc.body.classList.contains('chicken-mode') === true,
    JSON.stringify(s));
}

{
  // Outside a word, movement keys still work.
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  const moves0 = game.state().moves;
  env.pressKey('a');
  const s = game.state();
  check('4d. No-sequence "a" still moves + merges (movement intact)',
    s.moves === moves0 + 1 && s.score === 4, JSON.stringify(s));
}

{
  // Outside a word, 'n' still restarts (e.g. after an earlier merge).
  setup([[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  env.pressKey('a'); // merge -> score 4
  env.pressKey('n'); // restart -> score 0
  check('4e. No-sequence "n" still restarts (score cleared)',
    game.state().score === 0, `score ${game.state().score}`);
}

// ==================== 5. Key-repeat guards (TT1) ====================
console.log('\n[5] Key-repeat guards (TT1)');

{
  const beforeM = game.state().muted;
  for (let i = 0; i < 5; i++) env.pressKey('m', { repeat: true });
  const afterM = game.state().muted;
  check('5a. Repeated "m" keydown does not toggle mute', afterM === beforeM,
    `muted ${beforeM} -> ${afterM}`);

  env.pressKey('m');
  check('5b. Single "m" keydown still toggles mute',
    game.state().muted !== beforeM, `muted ${afterM} -> ${game.state().muted}`);
  env.pressKey('m'); // restore
}

{
  setup([[2, 2, 0, 0], [4, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  game.move('left');
  const setupN = game.state();
  for (let i = 0; i < 5; i++) env.pressKey('n', { repeat: true });
  const afterN = game.state();
  check('5c. Repeated "n" keydown does not restart the game',
    afterN.score === setupN.score && afterN.moves === setupN.moves &&
    afterN.undoCount === setupN.undoCount,
    `score/moves/undo ${setupN.score}/${setupN.moves}/${setupN.undoCount} -> ` +
    `${afterN.score}/${afterN.moves}/${afterN.undoCount}`);

  for (let i = 0; i < 5; i++) env.pressKey('z', { repeat: true });
  for (let i = 0; i < 5; i++) env.pressKey('Backspace', { repeat: true });
  const afterZ = game.state();
  check('5d. Repeated "z"/Backspace does not undo or drain undo stack',
    afterZ.score === setupN.score && afterZ.undoCount === setupN.undoCount &&
    afterZ.moves === setupN.moves,
    `undoCount ${setupN.undoCount} -> ${afterZ.undoCount}, moves ${setupN.moves} -> ${afterZ.moves}`);

  env.pressKey('z');
  const afterRealZ = game.state();
  check('5e. Single "z" keydown still undoes',
    afterRealZ.undoCount === setupN.undoCount - 1 && afterRealZ.moves === setupN.moves - 1,
    `undoCount ${afterZ.undoCount} -> ${afterRealZ.undoCount}`);
}

{
  const beforeArrows = game.state().state;
  for (let i = 0; i < 3; i++) env.pressKey('ArrowLeft', { repeat: true });
  check('5f. Repeated arrow keydown handled without state change or errors',
    game.state().state === beforeArrows,
    `state ${beforeArrows} -> ${game.state().state}`);
}

// ==================== 6. Win-lock regression (BUG-2048-2) ====================
console.log('\n[6] Win-lock regression (BUG-2048-2)');

{
  // Section 1: Enter resume on a stuck winning board -> Game Over.
  setup();
  game.setGrid(STUCK_WIN_GRID);
  game.move('left');
  const setupEnter = { state: game.state().state, peak: game.state().peak };
  check('6a. Winning move enters "won" state',
    setupEnter.state === 'won' && setupEnter.peak === 2048, JSON.stringify(setupEnter));

  env.pressKey('Enter');
  check('6b. Enter resume on stuck board shows Game Over (state "over")',
    game.state().state === 'over' && !overlayHidden() && overlayTitle() === 'Game Over',
    JSON.stringify({ state: game.state().state, title: overlayTitle() }));
}

{
  // Section 2: overlay button resume on a stuck winning board -> Game Over, then restart.
  setup();
  game.setGrid(STUCK_WIN_GRID);
  game.move('left');
  doc.getElementById('overlay-button').click();
  check('6c. Button resume on stuck board shows Game Over (state "over")',
    game.state().state === 'over' && !overlayHidden() && overlayTitle() === 'Game Over',
    JSON.stringify({ state: game.state().state, title: overlayTitle() }));

  doc.getElementById('overlay-button').click();
  check('6d. Game Over overlay restarts the game via button',
    game.state().state === 'playing', game.state().state);
}

{
  // Section 3: normal win (room left) still resumes to playing.
  setup();
  game.setGrid([[1024, 1024, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
  game.move('left');
  const wonState = game.state().state;
  env.pressKey('Enter');
  check('6e. Normal win resumes to "playing" with overlay hidden',
    wonState === 'won' && game.state().state === 'playing' && overlayHidden(),
    JSON.stringify({ wonState, after: game.state().state }));
}

{
  // Section 4: stuck board without a win still ends immediately in move().
  setup();
  game.setGrid([
    [512, 512, 8, 16],
    [32, 64, 128, 256],
    [1024, 512, 32, 64],
    [2, 256, 128, 32],
  ]);
  game.move('left');
  check('6f. Non-winning stuck merge ends the game immediately',
    game.state().state === 'over' && !overlayHidden() && overlayTitle() === 'Game Over',
    JSON.stringify({ state: game.state().state, title: overlayTitle() }));
}

// ==================== 7. Zero page/console errors ====================
check('Zero console/page errors', env.errors.length === 0, env.errors.join(' | '));

finish();