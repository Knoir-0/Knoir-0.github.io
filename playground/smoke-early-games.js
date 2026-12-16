// Headless smoke test for the 4 upgraded early games:
// Snake, 2048, Memory Match, and Breakout.
// Usage: node smoke-early-games.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8810;
const CDP = 9240;
const PROFILE = '/tmp/early-games-smoke-profile';

function serve() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const p = path.join(__dirname, cleanUrl === '/' ? 'index.html' : cleanUrl);
      fs.readFile(p, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'text/plain' });
        res.end(data);
      });
    }).listen(PORT, () => resolve(srv));
  });
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${PROFILE}`,
    '--window-size=900,900', 'about:blank',
  ], { stdio: 'ignore' });

  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail) => {
    if (ok) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
  };

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP}/json`); break; } catch {}
    }
    if (!targets) throw new Error('CDP not reachable');
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value).join(' '));
      }
    };
    await new Promise((r) => (ws.onopen = r));
    const send = (method, params = {}) =>
      new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) {
        const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'eval error';
        errors.push(desc);
        console.log('  EVAL ERROR:', desc);
      }
      return r.result?.result?.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');

    async function nav(gamePath) {
      await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/${gamePath}` });
      await sleep(500);
    }

    // ==================== 1. SNAKE ====================
    console.log('\n[1/4] Snake');
    await nav('games/snake/index.html');
    const snakeInit = await evalJs('window.__snake && window.__snake.state()');
    check('Snake loads cleanly', Boolean(snakeInit && snakeInit.state === 'ready' && snakeInit.mode === 'classic'));

    const snakeTurnQueue = await evalJs(`(() => {
      const s = window.__snake;
      s.start();
      // Initial dir is RIGHT (1,0), head at (10,10). Queue UP then LEFT in one tick.
      s.queueDir('up');
      s.queueDir('left');
      s.stepTick();
      const after1 = s.state();
      s.stepTick();
      const after2 = s.state();
      return { after1, after2 };
    })()`);
    check(
      'Snake 2-step turn queue executes UP then LEFT cleanly',
      snakeTurnQueue.after1.head.y === 9 && snakeTurnQueue.after2.head.x === 9 && snakeTurnQueue.after2.head.y === 9,
      JSON.stringify(snakeTurnQueue)
    );

    const snakeEatAndBonus = await evalJs(`(() => {
      const s = window.__snake;
      s.start();
      // Place normal food right ahead of head (11, 10) and bonus at (12, 10)
      s.setFoodAt(11, 10);
      s.spawnBonusAt(12, 10);
      s.stepTick();
      const s1 = s.state();
      s.stepTick();
      const s2 = s.state();
      return { s1, s2 };
    })()`);
    check(
      'Snake eats food + golden bonus & increments streak/score',
      snakeEatAndBonus.s1.score === 10 && snakeEatAndBonus.s1.streak === 1 && snakeEatAndBonus.s2.score > 10 && snakeEatAndBonus.s2.length === 5,
      JSON.stringify(snakeEatAndBonus)
    );

    const snakePortal = await evalJs(`(() => {
      const s = window.__snake;
      s.setMode('portal');
      s.start();
      // Step right 12 times from x=10 across x=19 -> wraps to x=0..2 without crashing
      for (let i = 0; i < 12; i++) s.stepTick();
      return s.state();
    })()`);
    check(
      'Snake Portal mode wraps around board without dying',
      snakePortal.state === 'running' && snakePortal.mode === 'portal' && snakePortal.head.x === 2,
      JSON.stringify(snakePortal)
    );

    const snakeControls = await evalJs(`(() => {
      const s = window.__snake;
      s.togglePause();
      const paused = s.state().state === 'paused';
      s.togglePause();
      const resumed = s.state().state === 'running';
      s.toggleMute();
      const muted = s.state().muted === true;
      s.toggleMute();
      return { paused, resumed, muted };
    })()`);
    check('Snake pause/resume & mute toggle work', snakeControls.paused && snakeControls.resumed && snakeControls.muted);

    // ==================== 2. 2048 ====================
    console.log('\n[2/4] 2048');
    await nav('games/2048/index.html');
    const g2048Init = await evalJs(`(() => {
      window.__game2048.start();
      return {
        state: window.__game2048.state(),
        tileDomCount: document.querySelectorAll('#tiles .tile .tile-inner').length,
      };
    })()`);
    check('2048 starts with 2 tile DOM elements', g2048Init.state.state === 'playing' && g2048Init.tileDomCount === 2, JSON.stringify(g2048Init));

    const g2048MergeUndo = await evalJs(`(() => {
      const g = window.__game2048;
      g.setGrid([
        [2, 2, 0, 0],
        [4, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ]);
      const moved = g.move('left');
      const afterMove = g.state();
      const gridAfter = afterMove.grid;
      const undone = g.undo();
      const afterUndo = g.state();
      const gridUndo = afterUndo.grid;
      return { moved, afterMove, gridAfter, undone, afterUndo, gridUndo };
    })()`);
    check(
      '2048 merges tiles, increments score/moves, and Undo restores prior state',
      g2048MergeUndo.moved &&
      g2048MergeUndo.gridAfter[0][0] === 4 &&
      g2048MergeUndo.afterMove.score === 4 &&
      g2048MergeUndo.afterMove.moves === 1 &&
      g2048MergeUndo.undone &&
      g2048MergeUndo.gridUndo[0][0] === 2 &&
      g2048MergeUndo.gridUndo[0][1] === 2 &&
      g2048MergeUndo.afterUndo.score === 0 &&
      g2048MergeUndo.afterUndo.moves === 0,
      JSON.stringify(g2048MergeUndo)
    );

    const g2048HighTile = await evalJs(`(() => {
      const g = window.__game2048;
      g.setGrid([
        [2048, 2048, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ]);
      g.move('left');
      return {
        peak: g.state().peak,
        has4096Class: Boolean(document.querySelector('.tile--4096')),
      };
    })()`);
    check('2048 renders 4096 tile style cleanly', g2048HighTile.peak === 4096 && g2048HighTile.has4096Class, JSON.stringify(g2048HighTile));

    // ==================== 3. MEMORY MATCH ====================
    console.log('\n[3/4] Memory Match');
    await nav('games/memory-match/index.html');
    const mmSizes = await evalJs(`(() => {
      const m = window.__memoryMatch;
      const c4x4 = m.cards().length;
      m.setMode('4x5');
      const c4x5 = m.cards().length;
      m.setMode('6x4');
      const c6x4 = m.cards().length;
      m.setMode('4x4');
      return { c4x4, c4x5, c6x4 };
    })()`);
    check('Memory Match switches between 4x4 (16), 4x5 (20), and 6x4 (24)', mmSizes.c4x4 === 16 && mmSizes.c4x5 === 20 && mmSizes.c6x4 === 24, JSON.stringify(mmSizes));

    const mmFastFlipAndWin = await evalJs(`(() => {
      const m = window.__memoryMatch;
      m.restart();
      const cards = m.cards();
      // Find two different symbols for mismatch + fast-flip 3rd card
      const first = cards[0];
      const diff = cards.find((c) => c.symbol !== first.symbol);
      const third = cards.find((c) => c.index !== first.index && c.index !== diff.index);
      m.clickCard(first.index);
      m.clickCard(diff.index);
      // Immediately click 3rd card without waiting 700ms (fast-flip)
      m.clickCard(third.index);
      const afterFastFlip = {
        firstFlipped: m.cards()[first.index].flipped,
        thirdFlipped: m.cards()[third.index].flipped,
        moves: m.state().moves,
      };
      // Finish matching third's partner, then solve all remaining pairs
      const thirdPartner = cards.find((c) => c.symbol === third.symbol && c.index !== third.index);
      m.clickCard(thirdPartner.index);

      const remaining = m.cards().filter((c) => !c.matched);
      const bySym = {};
      remaining.forEach((c) => { (bySym[c.symbol] = bySym[c.symbol] || []).push(c.index); });
      Object.values(bySym).forEach(([a, b]) => {
        m.clickCard(a);
        m.clickCard(b);
      });
      return {
        afterFastFlip,
        finalState: m.state(),
        stars: document.getElementById('victory-stars').textContent,
      };
    })()`);
    check(
      'Memory Match fast-flip closes mismatch immediately',
      !mmFastFlipAndWin.afterFastFlip.firstFlipped && mmFastFlipAndWin.afterFastFlip.thirdFlipped && mmFastFlipAndWin.afterFastFlip.moves === 1,
      JSON.stringify(mmFastFlipAndWin.afterFastFlip)
    );
    check(
      'Memory Match full clear triggers victory, streak, stars, and saves best',
      mmFastFlipAndWin.finalState.won && mmFastFlipAndWin.finalState.bestStreak === 8 && mmFastFlipAndWin.finalState.best !== null && mmFastFlipAndWin.stars.includes('★'),
      JSON.stringify(mmFastFlipAndWin)
    );

    // ==================== 4. BREAKOUT ====================
    console.log('\n[4/4] Breakout');
    await nav('games/breakout/index.html');
    const brkInit = await evalJs(`(() => {
      const b = window.__breakout;
      b.start();
      b.launch();
      b.step(0.05);
      return b.state();
    })()`);
    check('Breakout starts & launches cleanly', brkInit.phase === 'playing' && brkInit.level === 1 && brkInit.aliveBricks > 40, JSON.stringify(brkInit));

    const brkExplodeAndPowerups = await evalJs(`(() => {
      const b = window.__breakout;
      const beforeBricks = b.state().aliveBricks;
      b.triggerExplosive();
      const afterExplode = b.state();
      // Catch Wide, Multi, Fire, Extra Life powerups directly above paddle
      b.spawnPowerup('W');
      b.spawnPowerup('M');
      b.spawnPowerup('F');
      b.spawnPowerup('L');
      for (let i = 0; i < 15; i++) b.step(0.02);
      const afterBuffs = b.state();
      return { beforeBricks, afterExplode, afterBuffs };
    })()`);
    check(
      'Breakout explosive brick chain-destroys neighbors & boosts combo/score',
      brkExplodeAndPowerups.beforeBricks - brkExplodeAndPowerups.afterExplode.aliveBricks >= 6 &&
      brkExplodeAndPowerups.afterExplode.score > 0 &&
      brkExplodeAndPowerups.afterExplode.combo >= 4,
      JSON.stringify({ before: brkExplodeAndPowerups.beforeBricks, after: brkExplodeAndPowerups.afterExplode })
    );
    check(
      'Breakout power-ups apply Wide, Multi-ball, Fireball, and +1 Life',
      brkExplodeAndPowerups.afterBuffs.buffs.wide > 0 &&
      brkExplodeAndPowerups.afterBuffs.buffs.fire > 0 &&
      brkExplodeAndPowerups.afterBuffs.ballCount >= 3 &&
      brkExplodeAndPowerups.afterBuffs.lives === 4,
      JSON.stringify(brkExplodeAndPowerups.afterBuffs)
    );

    const brkLevelAdvance = await evalJs(`(() => {
      const b = window.__breakout;
      b.clearAllButOne();
      b.destroyLastBrick();
      b.step(0.016);
      const s = b.state();
      b.togglePause();
      const paused = b.state().phase === 'paused';
      b.togglePause();
      return { level: s.level, aliveBricks: s.aliveBricks, highScore: s.highScore, paused };
    })()`);
    check(
      'Breakout advances to Level 2, persists high score, and pauses cleanly',
      brkLevelAdvance.level === 2 && brkLevelAdvance.aliveBricks > 20 && brkLevelAdvance.highScore > 0 && brkLevelAdvance.paused,
      JSON.stringify(brkLevelAdvance)
    );

    check('Zero console/page errors across all 4 games', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();