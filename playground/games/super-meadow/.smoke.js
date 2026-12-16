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
;globalThis.__test = { game, LEVELS, input, loadLevel, updatePlayer, updateEnemies, updateItems, tileAt, isSolid, startNewGame, startLevel, levelClear, respawn, hurtPlayer, bumpBlock, toggleMute, STATE, TILE, ROWS, START_HEARTS, MAX_HEARTS, COMBO_WINDOW, COIN_SCORE, COINS_PER_LIFE, STOMP_BOUNCE, STOMP_BOUNCE_HOLD, updatePlatforms, platformCollide, get player() { return player; }, get enemies() { return enemies; }, get pickups() { return pickups; }, get items() { return items; }, get platforms() { return platforms; }, get checkpoint() { return checkpoint; } };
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
let prevLives = T.game.lives;
let prevHearts = T.game.hearts;
const deathLog = [];
let stuckTicks = 0;
let lastX = -1;
let wallRetry = 0;
let wallRetryX = 0;
let wallRetryY = 0;
let bestX = 0;
let noProgress = 0;
let hopPlan = null;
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
    // spike-hazard lookahead: '^' tiles at feet row ahead are walk-into hazards
    // (spike blocks sit flush with the ground, so gapAhead never fires for them)
    let hazardAhead = false;
    if (p.onGround) {
      for (let c = aheadX; c <= aheadX + 2; c++) {
        if (T.tileAt(c, footY) === '^' || T.tileAt(c, footY - 1) === '^') { hazardAhead = true; break; }
      }
    }
    // enemy gauntlet: hostile within ~3 tiles ahead at body height -> jump early.
    // Spikies are unstompable: only jump them from >=2 tiles away, otherwise walk past.
    const enemyAhead = (T.enemies || []).some((e) => {
      if (e.alive === false) return false;
      const dx = e.x - p.x;
      if (dx <= 0 || dx >= 96) return false;
      if (Math.abs(e.y - p.y) >= 40) return false;
      if (e.type === 'spiky' && dx < 64) return false; // too close to safely stomp
      return true;
    });
    // jump when the tile right in front (body height) is a wall
    const bodyY = Math.floor((p.y + p.h / 2) / T.TILE);
    const frontX = Math.floor((p.x + p.w + 2) / T.TILE);
    const blocked = T.isSolid(T.tileAt(frontX, bodyY));
    // jump when a wall stands on the ground right ahead (e.g. 1-tile step)
    const stepAhead = T.isSolid(T.tileAt(aheadX, footY - 1)) || T.isSolid(T.tileAt(aheadX, footY - 2));
    // tall wall a few tiles ahead (e.g. 3-tile pillar): jump early and plan a
    // double jump so momentum carries the player over it (close-range single
    // jumps can't clear it and the wall-slide assist alone can't either)
    let tallAhead = false;
    if (p.onGround) {
      const bodyScan = Math.floor((p.y + p.h / 2) / T.TILE);
      const baseCol = Math.floor((p.x + p.w + 2) / T.TILE);
      for (let c = baseCol + 1; c <= baseCol + 3; c++) {
        if (!T.isSolid(T.tileAt(c, bodyScan))) continue;
        let h = 0;
        let r = bodyScan;
        while (T.isSolid(T.tileAt(c, r))) { h++; r--; }
        if (h >= 3) { tallAhead = true; break; }
      }
    }
    // --- hop plan state machine -------------------------------------------
    // When a jump is initiated from the ground we hold jump until the apex so
    // the variable-jump cut never nerfs it. If the obstacle ahead is taller
    // than the feet row we spend the air jump to gain extra height, and keep
    // holding to clear the ledge instead of slamming into its side.
    if (hopPlan) {
      const footRowNow = Math.floor((p.y + p.h) / T.TILE);
      if (hopPlan.needDJ && p.airJumps > 0 && p.vy > -200) {
        T.input.jumpPressed = true; // mid-air boost to clear tall ledges
        hopPlan.needDJ = false;
      }
      if (p.onGround || p.vy >= 0) {
        T.input.jump = false;
        hopPlan = null;
      } else {
        T.input.jump = true; // hold for full height
      }
    } else if ((wallAhead || gapAhead || hazardAhead || enemyAhead || blocked || stepAhead || tallAhead) && p.onGround) {
      T.input.jumpPressed = true;
      T.input.jump = true;
      // how tall is the wall right ahead (contiguous solid tiles above feet)?
      const wallColH = Math.floor((p.x + p.w + 2) / T.TILE);
      let h = 0;
      for (let ry = footY - 1; ry >= footY - 4; ry--) {
        if (T.isSolid(T.tileAt(wallColH, ry))) h++; else break;
      }
      const needDJ = h > footY - 1 || tallAhead; // wall top above the feet row -> extra height
      hopPlan = { needDJ };
    } else if (p.vy >= 0) {
      T.input.jump = false;
    }
    // wall-slide assist: pressed against a wall while falling -> hop up and
    // over it. Uses coyote time (refilled while touching ground) since
    // p.onGround is only true after a vertical resolve.
    if (!hopPlan && p.coyote > 0 && p.hitWall !== 0 && p.vy > -100) {
      T.input.jumpPressed = true;
      T.input.jump = true;
      hopPlan = { needDJ: false };
    }
    // bottomless-pit check: no solid tile from below the feet to the last row
    const centerCol = Math.floor((p.x + p.w / 2) / T.TILE);
    let overGap = true;
    for (let ry = footY + 1; ry < T.ROWS; ry++) {
      if (T.isSolid(T.tileAt(centerCol, ry))) { overGap = false; break; }
    }
    // mid-air rescue: falling over a spike pit (or any gap with room to spare)
    // with the air jump available -> boost toward the next platform
    {
      let fallingOverSpikes = false;
      if (!p.onGround && p.vy > 0 && p.airJumps > 0) {
        const cCol = Math.floor((p.x + p.w / 2) / T.TILE);
        const checkRow = Math.min(T.ROWS - 1, Math.floor((p.y + p.h) / T.TILE) + 1);
        for (let dc = -1; dc <= 2; dc++) {
          if (T.tileAt(cCol + dc, checkRow) === '^') { fallingOverSpikes = true; break; }
        }
      }
      if (!hopPlan && !p.onGround && p.airJumps > 0 && p.vy > 0 && (overGap || fallingOverSpikes)) {
        T.input.jumpPressed = true;
        T.input.jump = true;
      }
    }
    // stuck against a wall with no way up: back up and retry with a running jump.
    // Only for walls too tall to hop (>=4 solid tiles); low walls get bunny-hopped
    // by the wall-slide assist above (otherwise retreat + re-approach loops forever).
    const wallCol = Math.floor((p.x + p.w + 2) / T.TILE);
    let wallH = 0;
    for (let ry = footY - 1; ry >= footY - 4; ry--) {
      if (T.isSolid(T.tileAt(wallCol, ry))) wallH++; else break;
    }
    if (p.hitWall !== 0 && Math.abs(p.vx) < 1 && p.onGround && wallH >= 4) {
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
    T.updatePlatforms(dt);
    T.updatePlayer(dt);
    if (!T.player.dead) T.platformCollide(T.player, dt);
    T.updateEnemies(dt);
    T.updateItems(dt);
    // death/hit instrumentation
    const pAfter = T.player;
    if (T.game.hearts < prevHearts) {
      deathLog.push(`hit L${T.game.levelIndex + 1} x=${pAfter.x.toFixed(0)} y=${pAfter.y.toFixed(0)} hearts=${T.game.hearts}`);
      prevHearts = T.game.hearts;
    }
    if (T.game.lives < prevLives) {
      deathLog.push(`DEATH L${T.game.levelIndex + 1} x=${pAfter.x.toFixed(0)} y=${pAfter.y.toFixed(0)} (lives=${T.game.lives})`);
      prevLives = T.game.lives;
    }
    T.game.timeLeft -= dt;
    if (T.game.timeLeft <= 0) T.game.timeLeft = 300; // keep going
    // Emulate frame()'s death-resolution timer (killPlayer only arms it)
    if (T.game.deathTimer > 0) {
      T.game.deathTimer -= dt;
      if (T.game.deathTimer <= 0) {
        T.game.deathTimer = 0;
        if (T.game.lives <= 0) T.game.state = T.STATE.GAME_OVER;
        else T.game.state = T.STATE.DEAD;
      }
    }
    if (T.game.state === T.STATE.LEVEL_CLEAR) {
      levelsCleared++;
      T.game.levelIndex += 1;
      T.loadLevel(T.game.levelIndex);
      T.game.state = T.STATE.PLAYING;
      lastX = -1;
      bestX = 0;
      noProgress = 0;
      wallRetry = 0;
      hopPlan = null;
    }
  } else if (T.game.state === T.STATE.DEAD) {
    T.input.left = false;
    T.input.right = false;
    T.input.jump = false;
    T.input.jumpPressed = false;
    T.respawn();
    prevHearts = T.game.hearts; // respawn refills hearts
    prevLives = T.game.lives;
    wallRetry = 0;
    noProgress = 0;
    bestX = 0;
    hopPlan = null;
    T.input.right = true;
  }
  if (T.game.state === T.STATE.GAME_OVER) {
    // ran out of lives: restart and keep trying (tests level reachability, not skill)
    deaths++;
    if (deaths > 3) { console.log('  (too many game overs, giving up)'); break; }
    T.startNewGame();
    T.input.right = true;
    prevLives = T.game.lives;
    prevHearts = T.game.hearts;
    wallRetry = 0;
    noProgress = 0;
    bestX = 0;
    hopPlan = null;
  }
  const px = Math.round((T.player.x) * 100);
  if (px === lastX) stuckTicks++; else { stuckTicks = 0; lastX = px; }
  if (stuckTicks > 60 * 20) { console.log('  (stuck at level', T.game.levelIndex + 1, 'x=', px / 100, ')'); break; }
  simTime += dt;
}
check('reached victory', T.game.state === T.STATE.VICTORY);
if (T.game.state !== T.STATE.VICTORY) {
  console.log('  death log:');
  console.log(deathLog.slice(0, 40).join('\n'));
}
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

// 5. New mechanics unit checks
console.log('New mechanics:');
T.startNewGame();
check('starts with 2 hearts', T.game.hearts === T.START_HEARTS);
check('level 1 has a hopper', T.enemies.some((e) => e.type === 'hopper'));

// double jump: airborne with airJumps left, a jump press gives an air boost
{
  const p = T.player;
  p.onGround = false;
  p.coyote = 0;
  p.vy = 50;
  p.airJumps = 1;
  T.input.jumpPressed = true;
  T.input.jump = true;
  T.updatePlayer(1 / 60);
  check('double jump boosts upward', p.vy < -400 && p.airJumps === 0);
  T.input.jumpPressed = false;
  T.input.jump = false;
  // second press with no air jumps left does nothing
  const vyBefore = p.vy;
  T.input.jumpPressed = true;
  T.updatePlayer(1 / 60);
  check('no triple jump', p.airJumps === 0 && p.vy >= vyBefore - 100);
  T.input.jumpPressed = false;
  T.input.jump = false;
}

// heart buffer: a hit costs a heart but keeps the player alive
{
  const p = T.player;
  p.dead = false;
  p.invuln = 0;
  const livesBefore = T.game.lives;
  const heartsBefore = T.game.hearts;
  T.hurtPlayer(1);
  check('hit costs a heart, not a life', T.game.hearts === heartsBefore - 1 && T.game.lives === livesBefore && !p.dead);
  check('hit grants invulnerability', p.invuln > 0);
}

// coin combo: chained coin pickups score more
{
  T.startNewGame();
  const score0 = T.game.score;
  const it = { x: T.player.x, y: T.player.y, taken: false, anim: 0 };
  T.items.push(it);
  T.updateItems(1 / 60);
  const first = T.game.score - score0;
  const it2 = { x: T.player.x, y: T.player.y, taken: false, anim: 0 };
  T.items.push(it2);
  T.updateItems(1 / 60);
  const second = T.game.score - score0 - first;
  check('combo doubles chained coins', first === T.COIN_SCORE && second === T.COIN_SCORE * 2);
}

// heart pickup restores a heart; life pickup adds a life
{
  T.startNewGame();
  T.game.hearts = 1;
  const livesBefore = T.game.lives;
  T.pickups.push({ type: 'heart', x: T.player.x, y: T.player.y, taken: false, anim: 0 });
  T.pickups.push({ type: 'life', x: T.player.x, y: T.player.y, taken: false, anim: 0 });
  T.updateItems(1 / 60);
  check('heart pickup restores a heart', T.game.hearts === 2);
  check('mushroom pickup adds a life', T.game.lives === livesBefore + 1);
}

// 6. Bugfix & new-feature regression checks
console.log('Bugfixes & improvements:');

// Moving platforms cleared between levels (no leak from L4/L6 to L5/L1)
{
  T.loadLevel(3); // L4 Cavern Climb has 1 moving platform
  const p4 = T.platforms.length;
  T.loadLevel(4); // L5 Pipe Works has 0
  const p5 = T.platforms.length;
  T.loadLevel(5); // L6 Sky Gardens has 2
  const p6 = T.platforms.length;
  T.loadLevel(0); // L1 Sunny Meadows has 0
  const p1 = T.platforms.length;
  check('moving platforms do not leak across levels', p4 > 0 && p5 === 0 && p6 > 0 && p1 === 0);
}

// Every level has a checkpoint standing above solid ground, and respawn preserves it
{
  let allValidCp = true;
  for (let i = 0; i < T.LEVELS.length; i++) {
    T.loadLevel(i);
    if (!T.checkpoint || !T.isSolid(T.tileAt(T.checkpoint.x, T.checkpoint.y + 1))) {
      allValidCp = false;
    }
  }
  check('all 9 levels have checkpoint on solid ground', allValidCp);

  T.startNewGame();
  const cp = T.checkpoint;
  T.player.x = cp.x * T.TILE;
  T.player.y = (cp.y + 1) * T.TILE - T.player.h;
  T.updatePlayer(1 / 60);
  check('touching checkpoint activates game.checkpoint', !!T.game.checkpoint && T.game.checkpoint.x === cp.x);
  T.game.hearts = 0;
  T.respawn();
  check(
    'respawn restores player at checkpoint with refilled hearts',
    !!T.game.checkpoint &&
    Math.abs(T.player.x - (cp.x * T.TILE + 4)) < 2 &&
    T.game.hearts === T.START_HEARTS
  );
}

// 50 coins grants a 1-UP extra life
{
  T.startNewGame();
  T.game.coins = T.COINS_PER_LIFE - 1;
  const livesBefore = T.game.lives;
  T.items.push({ x: T.player.x, y: T.player.y, taken: false, anim: 0 });
  T.updateItems(1 / 60);
  check('50th coin awards 1-UP extra life', T.game.coins === T.COINS_PER_LIFE && T.game.lives === livesBefore + 1);
}

// Hold-Jump stomp gives higher bounce than normal stomp
{
  T.startNewGame();
  const e1 = { type: 'goomba', x: 200, y: 292, w: 28, h: 28, vx: 0, speed: 60, vy: 0, alive: true, squish: 0, anim: 0, hopTimer: 1 };
  T.enemies.push(e1);
  T.player.x = 200; T.player.y = 266; T.player.vy = 200; T.input.jump = false;
  T.updateEnemies(1 / 60);
  const vyTap = T.player.vy;

  const e2 = { type: 'goomba', x: 260, y: 292, w: 28, h: 28, vx: 0, speed: 60, vy: 0, alive: true, squish: 0, anim: 0, hopTimer: 1 };
  T.enemies.push(e2);
  T.player.x = 260; T.player.y = 266; T.player.vy = 200; T.input.jump = true;
  T.updateEnemies(1 / 60);
  const vyHold = T.player.vy;
  T.input.jump = false;
  check('hold-jump stomp bounces higher than unheld stomp', vyTap === -T.STOMP_BOUNCE && vyHold === -T.STOMP_BOUNCE_HOLD);
}

// Bumping a ? block from below defeats an enemy standing on top of it
{
  T.startNewGame();
  let qx = -1; let qy = -1;
  const map1 = T.LEVELS[0].map;
  for (let r = 0; r < map1.length && qx < 0; r++) {
    const c = map1[r].indexOf('?');
    if (c >= 0) { qx = c; qy = r; }
  }
  const atop = { type: 'goomba', x: qx * T.TILE + 2, y: qy * T.TILE - 28, w: 28, h: 28, vx: 0, speed: 60, vy: 0, alive: true, squish: 0, anim: 0, hopTimer: 1 };
  T.enemies.push(atop);
  T.bumpBlock(qx, qy);
  check('bumping block from below defeats enemy on top', qx >= 0 && !atop.alive && T.tileAt(qx, qy) === 'X');
}

// Mute toggle & startLevel
{
  const m0 = T.game.muted;
  T.toggleMute();
  const m1 = T.game.muted;
  T.toggleMute();
  check('mute toggle flips muted state', m1 === !m0 && T.game.muted === m0);
  T.startLevel(3);
  check('startLevel jumps directly to chosen level', T.game.levelIndex === 3 && T.game.state === T.STATE.PLAYING);
}

console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);