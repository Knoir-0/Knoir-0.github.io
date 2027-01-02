// Consolidated pure-Node VM smoke test for games/breakout.
// Replaces the three Chrome/CDP smoke tests:
//   smoke-breakout.js, smoke-breakout-boss.js, smoke-breakout-repeat.js
// plus core gameplay coverage. Runs fully offline via smoke-harness.js
// (no Chrome, no http server, no /tmp writes, no real sleeps).
// Usage: node smoke-breakout.js
//
// Regression coverage:
//  - BRK-2: last ball dropping on the same frame the last brick dies must
//    advance the level, not fire Game Over (level-clear is checked first).
//  - BOSS easter egg: partial word / wrong-letter reset / B-O-S-S activation,
//    letter input ignored while active, deterministic timer decay, and
//    BUG-BOSS-1 Wide+BOSS paddle-width overlap (200 -> 136 -> 92).
//  - BUG-BOSS-2: OS key repeat (P/Escape/M/Space) must be ignored, and
//    window blur must auto-pause and un-latch held movement keys.
'use strict';

const { loadPage, createRunner } = require('./smoke-harness');

const { check, finish } = createRunner('breakout (VM consolidated)');

const env = loadPage('games/breakout/index.html');
const win = env.window;
const B = win.__breakout;

if (!B) throw new Error('window.__breakout test hook missing');

const st = () => B.state();

// Step the sim until pred() holds or the step budget runs out.
function stepUntil(pred, dt, maxSteps) {
  for (let i = 0; i < maxSteps; i++) {
    B.step(dt);
    if (pred()) return true;
  }
  return pred();
}

// ==================== 1. Boot + repeat/blur guards ====================
// Runs first because the fresh-boot 'idle' phase is only observable at load.
console.log('\n[1] Boot + key-repeat / blur guards');

{
  const s = st();
  check('1a. Page loads and breakout boots: idle phase, bricks and ball ready',
    s.phase === 'idle' && s.aliveBricks > 0 && s.ballCount >= 1,
    `phase=${s.phase} bricks=${s.aliveBricks} balls=${s.ballCount}`);
}

{
  // Repeat Space in 'idle' must not start the game; fresh Space does.
  env.keyDown(' ', { repeat: true });
  env.keyUp(' ');
  const afterRepeat = st().phase;
  env.pressKey(' ');
  const afterFresh = st().phase;
  check("1b. repeat Space in 'idle' does not start the game", afterRepeat === 'idle', `phase=${afterRepeat}`);
  check("1c. fresh Space in 'idle' starts the game", afterFresh === 'playing', `phase=${afterFresh}`);
}

{
  // Repeat P/Escape must not toggle pause; fresh presses still do.
  env.keyDown('p', { repeat: true });
  env.keyUp('p');
  const afterRepeatP = st().phase;
  env.pressKey('p');
  const afterFreshP = st().phase;
  env.keyDown('Escape', { repeat: true });
  env.keyUp('Escape');
  const afterRepeatEsc = st().phase;
  env.pressKey('Escape');
  const afterFreshEsc = st().phase;
  check('1d. repeat KeyP mid-play does not pause', afterRepeatP === 'playing', `phase=${afterRepeatP}`);
  check('1e. fresh KeyP pauses', afterFreshP === 'paused', `phase=${afterFreshP}`);
  check('1f. repeat Escape while paused does not resume', afterRepeatEsc === 'paused', `phase=${afterRepeatEsc}`);
  check('1g. fresh Escape resumes', afterFreshEsc === 'playing', `phase=${afterFreshEsc}`);
}

{
  // Repeat M must not re-toggle mute; fresh M presses do.
  const before = st().muted;
  env.keyDown('m', { repeat: true });
  env.keyUp('m');
  const afterRepeat = st().muted;
  env.pressKey('m');
  const afterFresh = st().muted;
  env.pressKey('m');
  const afterFresh2 = st().muted;
  check('1h. repeat KeyM does not toggle mute', afterRepeat === before, `muted ${before} -> ${afterRepeat}`);
  check('1i. fresh KeyM toggles mute', afterFresh !== before, `muted ${before} -> ${afterFresh}`);
  check('1j. second fresh KeyM toggles back', afterFresh2 === before, `muted ${afterFresh} -> ${afterFresh2}`);
}

{
  // Repeat Space in 'gameover' must not restart; fresh Space does.
  B.start();
  B.launch();
  B.setLives(1);
  B.dropBall();
  stepUntil(() => st().phase === 'gameover', 0.05, 30);
  const reached = st().phase;
  env.keyDown(' ', { repeat: true });
  env.keyUp(' ');
  const afterRepeat = st().phase;
  env.pressKey(' ');
  const afterFresh = st().phase;
  check('1k. gameover reached for restart test', reached === 'gameover', `phase=${reached}`);
  check('1l. repeat Space in gameover does not restart', afterRepeat === 'gameover', `phase=${afterRepeat}`);
  check('1m. fresh Space in gameover restarts', afterFresh === 'playing', `phase=${afterFresh}`);
}

{
  // Blur while playing: auto-pause + un-latch held keys; blur while paused is a no-op.
  B.start();
  B.launch();
  env.keyDown('ArrowLeft');
  const latched = B.keys();
  env.blurWindow();
  const afterBlur = { phase: st().phase, keys: B.keys() };
  env.pressKey('p'); // resume
  const afterResume = { phase: st().phase, keys: B.keys() };
  env.pressKey('p'); // pause again
  env.blurWindow();
  const afterBlurPaused = st().phase;
  env.keyUp('ArrowLeft');
  check('1n. fresh ArrowLeft latches keys.left', latched.left === true, JSON.stringify(latched));
  check('1o. blur while playing auto-pauses', afterBlur.phase === 'paused', `phase=${afterBlur.phase}`);
  check('1p. blur un-latches held ArrowLeft', afterBlur.keys.left === false, JSON.stringify(afterBlur.keys));
  check('1q. resume after blur restores playing with keys still clear',
    afterResume.phase === 'playing' && afterResume.keys.left === false,
    `phase=${afterResume.phase} keys=${JSON.stringify(afterResume.keys)}`);
  check('1r. blur while paused is a no-op (stays paused)', afterBlurPaused === 'paused', `phase=${afterBlurPaused}`);
}

// ==================== 2. Core gameplay ====================
console.log('\n[2] Core gameplay');

{
  // Paddle keyboard movement, proven observably: a Wide capsule spawned far
  // left can only be caught once ArrowLeft has actually driven the paddle
  // there (fresh paddle spans x=214..306; capsule sits at x=10).
  B.start();
  env.keyDown('ArrowLeft');
  const latched = B.keys();
  for (let i = 0; i < 12; i++) B.step(0.05); // 480 px/s * 0.6s >> 214 px, clamps at wall
  B.spawnPowerup('W', 10);
  const caughtLeft = stepUntil(() => st().buffs.wide > 0, 0.05, 6);
  env.keyUp('ArrowLeft');
  const released = B.keys();
  check('2a. ArrowLeft drives paddle to the left wall and catches a far-left capsule',
    latched.left === true && caughtLeft === true, `latched=${JSON.stringify(latched)} wide=${st().buffs.wide.toFixed(1)}`);
  check('2b. keyup un-latches ArrowLeft', released.left === false, JSON.stringify(released));
}

{
  // Same proof in the other direction: fresh paddle center, drive right,
  // capsule at x=510 is only reachable from the right wall.
  B.start();
  env.keyDown('ArrowRight');
  for (let i = 0; i < 12; i++) B.step(0.05);
  B.spawnPowerup('W', 510);
  const caughtRight = stepUntil(() => st().buffs.wide > 0, 0.05, 6);
  env.keyUp('ArrowRight');
  check('2c. ArrowRight drives paddle to the right wall and catches a far-right capsule',
    caughtRight === true, `wide=${st().buffs.wide.toFixed(1)}`);
}

{
  // Launch + ball physics: after launch() the ball flies up and shatters a
  // brick (score rises, alive brick count drops).
  B.start();
  const bricksBefore = st().aliveBricks;
  B.launch();
  const scored = stepUntil(() => st().score > 0, 0.016, 3000);
  const s = st();
  check('2d. launched ball flies and breaks a brick (score rises, bricks drop)',
    scored === true && s.score > 0 && s.aliveBricks < bricksBefore,
    `score=${s.score} bricks ${bricksBefore} -> ${s.aliveBricks}`);
}

{
  // Best score persistence: written to localStorage as the run scores...
  const stored = env.localStorage.getItem('breakout-high-score');
  check('2e. best score persisted to localStorage under breakout-high-score',
    st().highScore > 0 && stored === String(st().highScore),
    `highScore=${st().highScore} stored=${stored}`);
}

{
  // ...and re-loaded from storage on a fresh boot.
  const env2 = loadPage('games/breakout/index.html', { storage: { 'breakout-high-score': '999' } });
  const s2 = env2.window.__breakout.state();
  check('2f. best score reloaded from storage on boot',
    s2.highScore === 999 && s2.phase === 'idle' && env2.errors.length === 0,
    `highScore=${s2.highScore} phase=${s2.phase}`);
}

{
  // BRK-2 regression: with lives=1, clear every brick but one, then in ONE
  // synchronous frame drop the last ball AND destroy the last brick.
  // Before the fix: game-over fires despite the board being cleared.
  // After the fix: level advances, run continues.
  B.start();
  B.launch();
  B.setLives(1);
  B.clearAllButOne();
  const before = st();
  const setupOk = before.aliveBricks === 1;
  B.dropBall();          // last ball below the floor
  B.destroyLastBrick();  // board cleared in the same frame
  B.step(0.016);
  const after = st();
  check('2g. BRK-2 setup leaves exactly one brick alive', setupOk, `bricks=${before.aliveBricks}`);
  check('2h. BRK-2 regression: board clear on last ball advances level (not game over)',
    after.phase === 'playing' && after.level === before.level + 1,
    `phase=${after.phase} level ${before.level} -> ${after.level}`);
  check('2i. BRK-2 regression: lives preserved after simultaneous clear',
    after.lives === 1, `lives=${after.lives}`);
  check('2j. BRK-2 regression: new level has fresh bricks and a ball on paddle',
    after.aliveBricks > 0 && after.ballCount >= 1,
    `bricks=${after.aliveBricks} balls=${after.ballCount}`);
}

{
  // Sanity: with bricks still on the board, losing the last life is Game Over.
  // (Also proves launch() unstuck the ball: a stuck ball cannot be dropped.)
  B.start();
  B.launch();
  B.setLives(1);
  B.dropBall();
  B.step(0.016);
  const s = st();
  check('2k. genuine last-life loss still ends the game',
    s.phase === 'gameover' && s.lives === 0, `phase=${s.phase} lives=${s.lives}`);
}

{
  // Sanity: losing a life with lives remaining keeps playing and respawns.
  B.start();
  B.launch();
  B.setLives(2);
  const livesBefore = st().lives;
  B.dropBall();
  B.step(0.016);
  const s = st();
  check('2l. non-fatal life loss decrements lives and respawns a ball',
    s.phase === 'playing' && s.lives === livesBefore - 1 && s.ballCount >= 1,
    `lives ${livesBefore} -> ${s.lives} phase=${s.phase}`);
}

// ==================== 3. BOSS easter egg + BUG-BOSS-1 ====================
// The ball is kept STUCK on the paddle for this whole section (never
// launched), so stepping only decays timers/paddle width — no random
// power-up drops, no ball fumbles, fully deterministic.
console.log('\n[3] BOSS easter egg + BUG-BOSS-1');

{
  B.start();
  B.resetBoss();
  for (const k of ['b', 'o', 's']) env.pressKey(k);
  check('3a. partial word B-O-S does not activate boss', B.bossActive() === false);
}

{
  // Wrong letter resets the sequence: BOSX then BOS (3 letters) stays off.
  env.pressKey('x');
  for (const k of ['b', 'o', 's']) env.pressKey(k);
  check('3b. wrong-letter reset: BOSX resets, next 3 letters stay off', B.bossActive() === false);
}

{
  // Complete the word -> boss active, timer full, paddle widens toward 200.
  B.resetBoss();
  for (const k of ['b', 'o', 's', 's']) env.pressKey(k);
  const activated = B.bossActive() && st().bossT > 7;
  for (let i = 0; i < 30; i++) B.step(0.016); // ~0.48s of lerp toward 200px
  const s = st();
  check('3c. BOSS activates: bossActive + full timer', activated, `bossT=${st().bossT}`);
  check('3d. BOSS activation widens paddle toward 200px',
    s.paddleW > 150 && s.bossT > 7, `paddleW=${Math.round(s.paddleW)} bossT=${s.bossT.toFixed(2)}`);
}

{
  // Letters while boss active are ignored entirely (timer untouched).
  const tBefore = st().bossT;
  for (const k of ['b', 'o', 's', 's']) env.pressKey(k);
  const tAfter = st().bossT;
  check('3e. re-typing BOSS while active is ignored (timer untouched)',
    B.bossActive() === true && tAfter === tBefore, `bossT ${tBefore} -> ${tAfter}`);
}

{
  // Deterministic decay via step(): boss off after ~8s of sim time, paddle
  // lerps back to the 92px base width. No real sleeps involved.
  const bossEnded = stepUntil(() => !B.bossActive(), 0.05, 400);
  for (let i = 0; i < 200; i++) B.step(0.016); // settle the width lerp
  const s = st();
  check('3f. boss decays to 0 via deterministic stepping', bossEnded === true && s.bossT === 0,
    `bossT=${s.bossT}`);
  check('3g. paddle returns to base width after boss expiry',
    s.paddleW < 95, `paddleW=${Math.round(s.paddleW)}`);
}

{
  // BUG-BOSS-1 regression: Wide power-up x BOSS-mode paddle width.
  // Wide lasts 12s, BOSS 8s. Catch Wide with the ball stuck on the paddle
  // (no launch -> no game-over risk), then trigger BOSS: paddle must go to
  // 200 (not 136). Sequential expiry: 200 -> 136 (boss ends, wide lives)
  // -> 92 (wide ends, no boss).
  B.start();
  B.resetBoss();
  B.spawnPowerup('W'); // spawns directly above the centered paddle
  const caught = stepUntil(() => st().buffs.wide > 0, 0.05, 20);
  const sWide = st();
  check('3h. Wide capsule caught with ball stuck (no game-over risk)',
    caught === true && sWide.wide > 0 && sWide.phase === 'playing',
    `wide=${sWide.wide.toFixed(1)} phase=${sWide.phase}`);

  B.boss();
  for (let i = 0; i < 30; i++) B.step(0.016);
  const sBoss = st();
  check('3i. BOSS on top of Wide keeps golden 200px paddle (BUG-BOSS-1)',
    B.bossActive() === true && sBoss.wide > 0 && sBoss.paddleW > 150,
    `boss=${B.bossActive()} wide=${sBoss.wide.toFixed(1)} paddleW=${Math.round(sBoss.paddleW)}`);

  // Ride out the boss window; Wide outlives it -> targetW drops to 136.
  stepUntil(() => !B.bossActive(), 0.05, 400);
  for (let i = 0; i < 40; i++) B.step(0.016);
  const sMid = st();
  check('3j. after BOSS ends with Wide still active, paddle settles at 136',
    B.bossActive() === false && sMid.wide > 0 && Math.abs(sMid.paddleW - 136) < 3,
    `wide=${sMid.wide.toFixed(1)} paddleW=${Math.round(sMid.paddleW)}`);

  // Wide expires too; no boss left -> base width 92.
  stepUntil(() => st().buffs.wide === 0, 0.05, 400);
  for (let i = 0; i < 200; i++) B.step(0.016);
  const sEnd = st();
  check('3k. after Wide expiry (boss inactive), paddle returns to base 92',
    sEnd.buffs.wide === 0 && sEnd.paddleW < 95,
    `wide=${sEnd.buffs.wide.toFixed(1)} paddleW=${Math.round(sEnd.paddleW)}`);
}

{
  // A new game clears boss state entirely.
  B.boss();
  B.start();
  const s = st();
  check('3l. startNewGame resets boss state',
    B.bossActive() === false && s.bossT === 0 && s.paddleW < 95,
    `bossT=${s.bossT} paddleW=${Math.round(s.paddleW)}`);
}

// ==================== 4. Console/page errors ====================
console.log('\n[4] Errors');

{
  const all = [...env.errors];
  check('4a. no page/console errors across the whole suite', all.length === 0,
    all.join(' | ').slice(0, 300));
}

finish();