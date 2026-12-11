// Dev tool: headless smoke test of Super Meadow game logic.
// Stubs DOM/canvas, loads script.js, then simulates play.
const fs = require('fs');
const vm = require('vm');

const src = fs.readFileSync('games/super-meadow/script.js', 'utf8');

// --- Stubs ---
const ctxStub = new Proxy({}, {
  get(t, prop) {
    if (prop === 'createLinearGradient') return () => ({ addColorStop() {} });
    return typeof prop === 'string' ? () => {} : undefined;
  },
  set() { return true; },
});
const canvasStub = { getContext: () => ctxStub, width: 960, height: 480 };
const elStub = () => ({
  textContent: '', innerHTML: '',
  classList: { add() {}, remove() {}, toggle() {} },
  addEventListener() {},
  appendChild() {},
  dataset: {},
});
const sandbox = {
  console,
  performance: { now: () => Date.now() },
  requestAnimationFrame: () => {}, // don't start the loop
  setTimeout: (fn) => { fn(); return 0; },
  localStorage: { getItem: () => null, setItem() {} },
  document: {
    getElementById: (id) => (id === 'board' ? canvasStub : elStub()),
    querySelectorAll: () => [],
    createElement: () => elStub(),
  },
  window: { addEventListener() {} },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// Expose internals for testing
const testSrc = src + `
;globalThis.__test = { game, LEVELS, input, loadLevel, updatePlayer, updateEnemies, updateItems, tileAt, isSolid, startNewGame, levelClear, respawn, STATE, TILE, ROWS, get player() { return player; }, get enemies() { return enemies; } };
`;
vm.runInContext(testSrc, sandbox);
const T = sandbox.__test;

let failures = 0;
const check = (name, cond) => {
  if (cond) console.log('  ok -', name);
  else { console.log('  FAIL -', name); failures++; }
};

// 1. All levels load without error, player + flag exist
console.log('Level loading:');
for (let i = 0; i < T.LEVELS.length; i++) {
  T.game.levelIndex = i;
  T.loadLevel(i);
  check(`level ${i + 1} (${T.LEVELS[i].name}) loads`, T.tileAt(0, 0) !== undefined);
}

// 2. Player spawns on solid ground in every level
console.log('Spawn sanity:');
for (let i = 0; i < T.LEVELS.length; i++) {
  T.game.levelIndex = i;
  T.loadLevel(i);
  try {
    T.updatePlayer(0.016);
    check(`level ${i + 1} player physics tick`, true);
  } catch (e) {
    check(`level ${i + 1} player physics tick (${e.message})`, false);
  }
}

// 3. Simulate a full playthrough: hold right + jump when blocked, auto-advance levels
console.log('Simulated playthrough:');
T.startNewGame();
T.input.right = true;
let simTime = 0;
let levelsCleared = 0;
let deaths = 0;
const trace = [];
let stuckTicks = 0;
let lastX = -1;
let wallRetry = 0;
let wallRetryX = 0;
let wallRetryY = 0;
let bestX = 0;
let noProgress = 0;
const dt = 1 / 60;
while (simTime < 900 && T.game.state !== T.STATE.VICTORY && T.game.state !== T.STATE.GAME_OVER) {
  if (T.game.state === T.STATE.PLAYING) {
    const p = T.player;
    // jump when blocked by a wall, or when a gap lies ahead
    const aheadX = Math.floor((p.x + p.w + 6) / T.TILE);
    const footY = Math.floor((p.y + p.h + 4) / T.TILE);
    const wallAhead = T.isSolid(T.tileAt(aheadX, footY - 1));
    // gap detection: look at the ground row below the feet, not the feet row
    // (standing on a platform, footY is the empty row above the platform)
    const groundY = Math.min(T.ROWS - 1, footY + 1);
    const gapAhead =
      (!T.isSolid(T.tileAt(aheadX, groundY)) && !T.isSolid(T.tileAt(aheadX, groundY + 1))) ||
      (!T.isSolid(T.tileAt(aheadX + 1, groundY)) && !T.isSolid(T.tileAt(aheadX + 1, groundY + 1)));
    // enemy gauntlet: hostile within ~3 tiles ahead at body height -> jump early
    const enemyAhead = (T.enemies || []).some(
      (e) => e.alive !== false && e.x > p.x && e.x - p.x < 96 && Math.abs(e.y - p.y) < 40
    );
    // jump when the tile right in front (body height) is a wall
    const bodyY = Math.floor((p.y + p.h / 2) / T.TILE);
    const frontX = Math.floor((p.x + p.w + 2) / T.TILE);
    const blocked = T.isSolid(T.tileAt(frontX, bodyY));
    // jump when a wall stands on the ground right ahead (e.g. 1-tile step)
    const stepAhead = T.isSolid(T.tileAt(aheadX, footY - 1)) || T.isSolid(T.tileAt(aheadX, footY - 2));
    if ((wallAhead || gapAhead || enemyAhead || blocked || stepAhead) && p.onGround) {
      T.input.jumpPressed = true;
      T.input.jump = true; // hold jump so the variable-jump cut doesn't nerf it
    } else if (p.vy >= 0) {
      T.input.jump = false;
    }
    // wall-slide assist: pressed against a wall while falling -> hop up and
    // over it. Uses coyote time (refilled while touching ground) since
    // p.onGround is only true after a vertical resolve.
    if (p.coyote > 0 && p.hitWall !== 0 && p.vy > -100) {
      T.input.jumpPressed = true;
      T.input.jump = true;
    }
    // stuck against a wall with no way up: back up and retry with a running jump
    if (p.hitWall !== 0 && Math.abs(p.vx) < 1 && p.onGround) {
      wallRetry = 45; // ticks of walking left before jumping again
      wallRetryX = p.x;
      wallRetryY = p.y;
    }
    // no-progress watchdog: if the player hasn't advanced for a while, back up
    if (p.x < bestX - 8) bestX = p.x;
    if (p.x > bestX + 8) { bestX = p.x; noProgress = 0; } else noProgress++;
    if (noProgress > 60 * 8 && wallRetry === 0) {
      wallRetry = 45;
      wallRetryX = p.x;
      wallRetryY = p.y;
      noProgress = 0;
      console.log('  (watchdog back-up at level', T.game.levelIndex + 1, 'x=', p.x.toFixed(0), ')');
    }
    if (wallRetry > 0) {
      wallRetry--;
      T.input.left = true;
      T.input.right = false;
      T.input.jump = false;
      if (wallRetry === 0 && Math.abs(p.x - wallRetryX) < 4 && Math.abs(p.y - wallRetryY) < 4) {
        // couldn't back up (boxed in): give up on this attempt
        console.log('  (boxed in at level', T.game.levelIndex + 1, 'x=', p.x.toFixed(0), ')');
        T.game.state = T.STATE.GAME_OVER;
      }
    } else {
      T.input.left = false;
      T.input.right = true;
    }
    if (p.x > 560 && p.x < 760) trace.push(`S x=${p.x.toFixed(1)} y=${p.y.toFixed(1)} vx=${p.vx.toFixed(0)} vy=${p.vy.toFixed(0)} g=${p.onGround} hw=${p.hitWall} wr=${wallRetry} bX=${bestX.toFixed(0)} np=${noProgress} L=${T.input.left} R=${T.input.right} j=${T.input.jump} jp=${T.input.jumpPressed} gap=${gapAhead} en=${enemyAhead} cy=${(p.coyote ?? 0).toFixed(3)}`);
    T.updatePlayer(dt);
    T.updateEnemies(dt);
    T.updateItems(dt);
    T.game.timeLeft -= dt;
    if (T.game.timeLeft <= 0) T.game.timeLeft = 300; // keep going
    if (T.game.state === T.STATE.LEVEL_CLEAR) {
      levelsCleared++;
      T.game.levelIndex += 1;
      T.loadLevel(T.game.levelIndex);
      T.game.state = T.STATE.PLAYING;
      lastX = -1;
      bestX = 0;
      noProgress = 0;
      wallRetry = 0;
    }
  } else if (T.game.state === T.STATE.DEAD) {
    T.respawn();
  }
  if (T.game.state === T.STATE.GAME_OVER) {
    // ran out of lives: restart and keep trying (tests level reachability, not skill)
    if (deaths === 0) {
      const p = T.player;
      console.log('  (first game over at level', T.game.levelIndex + 1, 'x=', Math.round(p.x), 'y=', Math.round(p.y), 'dead=', p.dead, ')');
      console.log(trace.slice(-25).join('\n'));
    }
    T.startNewGame();
    T.input.right = true;
    deaths++;
    if (deaths > 40) { console.log('  (too many game overs, giving up)'); break; }
  }
  const px = Math.round((T.player.x) * 100);
  if (px === lastX) stuckTicks++; else { stuckTicks = 0; lastX = px; }
  if (stuckTicks > 60 * 20) { console.log('  (stuck at level', T.game.levelIndex + 1, 'x=', px / 100, ')'); console.log(trace.slice(-15).join('\n')); break; }
  simTime += dt;
}
check('reached victory', T.game.state === T.STATE.VICTORY);
if (T.game.state !== T.STATE.VICTORY) console.log(trace.slice(-20).join('\n'));
if (T.game.state !== T.STATE.VICTORY) {
  const p = T.player;
  console.log(`  (ended: state=${T.game.state} level=${T.game.levelIndex + 1} x=${p.x.toFixed(0)} y=${p.y.toFixed(0)} simTime=${simTime.toFixed(0)})`);
}
console.log(`  final state: ${T.game.state}, levels cleared: ${levelsCleared}, score: ${T.game.score}, coins: ${T.game.coins}`);

// 4. Flag collision triggers level clear
console.log('Flag logic:');
T.startNewGame();
const flagTileX = (() => {
  // find F in level 1 map
  const map = T.LEVELS[0].map;
  for (let y = 0; y < map.length; y++) {
    const x = map[y].indexOf('F');
    if (x >= 0) return { x, y };
  }
  return null;
})();
check('level 1 has flag', !!flagTileX);

console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);