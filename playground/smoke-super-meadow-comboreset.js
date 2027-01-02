// Regression test for BUG-MEADOW-5 (super-meadow): coin combo survived
// level transitions. Grab a coin, touch the flag inside COMBO_WINDOW,
// advance (Enter -> nextLevel) and the first coin of the NEXT level
// awarded the stale multiplier with a fake "COMBO xN" pill, because
// loadLevel() never reset game.combo/game.comboTimer and combo decay
// lives only in updateItems (which doesn't run during LEVEL_CLEAR).
//
// Fix: loadLevel() now resets game.combo = 0 and game.comboTimer = 0,
// covering nextLevel(), startLevel(), and respawn() (respawn was already
// covered by killPlayer's reset; now doubly safe).
//
// Usage: node smoke-super-meadow-comboreset.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8833;
const CDP = 9265;
const PROFILE = '/tmp/super-meadow-comboreset-smoke-profile';
const GAME_URL = `http://127.0.0.1:${PORT}/games/super-meadow/index.html`;

function serve() {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = req.url.split('?')[0];
      if (urlPath === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      const p = path.join(__dirname, urlPath === '/' ? 'index.html' : urlPath);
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
  try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${PROFILE}`,
    '--window-size=1100,800', 'about:blank',
  ], { stdio: 'ignore' });

  let failures = 0;
  const check = (name, cond) => {
    if (cond) console.log('  ok -', name);
    else { console.log('  FAIL -', name); failures++; }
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
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails.text);
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push(msg.params.entry.text);
      }
    };
    await new Promise((r) => (ws.onopen = r));
    const send = (method, params = {}) => new Promise((resolve) => {
      const myId = ++id;
      pending.set(myId, resolve);
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
    const evalJS = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (res.result && res.result.exceptionDetails) {
        errors.push(res.result.exceptionDetails.text);
        return undefined;
      }
      return res.result && res.result.result ? res.result.result.value : undefined;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    await evalJS(`window.__meadow.start()`);
    await sleep(250);
    check('game starts playing', (await evalJS(`window.__meadow.state().state`)) === 'playing');

    // 1. Simulate an active combo, then flag-touch + Enter (levelClear -> nextLevel)
    const cleared = await evalJS(`(() => {
      game.combo = 3; game.comboTimer = 0.9;
      levelClear();
      nextLevel();
      return { combo: game.combo, comboTimer: game.comboTimer, state: game.state, levelIndex: game.levelIndex };
    })()`);
    check('nextLevel clears stale combo', cleared && cleared.combo === 0, JSON.stringify(cleared));
    check('nextLevel clears stale comboTimer', cleared && cleared.comboTimer === 0);
    check('nextLevel advances and resumes play', cleared && cleared.state === 'playing' && cleared.levelIndex === 1);

    // 2. First coin of the new level awards base points (no stale multiplier)
    const firstCoin = await evalJS(`(() => {
      const before = game.score;
      awardCoin(player.x + player.w / 2, player.y);
      return { delta: game.score - before, combo: game.combo };
    })()`);
    check('first coin after transition awards base 50 (no stale xN multiplier)',
      firstCoin && firstCoin.delta === 50 && firstCoin.combo === 1, JSON.stringify(firstCoin));

    // 3. startLevel (level-select jump) also resets combo
    const jumped = await evalJS(`(() => {
      game.combo = 5; game.comboTimer = 0.5;
      window.__meadow.loadLevel(2);
      return { combo: game.combo, comboTimer: game.comboTimer, levelIndex: game.levelIndex };
    })()`);
    check('startLevel/loadLevel resets combo on level jump',
      jumped && jumped.combo === 0 && jumped.comboTimer === 0, JSON.stringify(jumped));

    // 4. Respawn path: combo cleared (killPlayer + loadLevel both reset)
    const respawned = await evalJS(`(() => {
      game.combo = 2; game.comboTimer = 0.8;
      killPlayer();
      return { afterKill: game.combo, afterKillTimer: game.comboTimer };
    })()`);
    check('killPlayer still resets combo (pre-existing behavior intact)',
      respawned && respawned.afterKill === 0 && respawned.afterKillTimer === 0);

    // 5. Normal in-play combo decay still works (updateItems decrements timer)
    await sleep(900); // let deathTimer resolve into respawn
    const decay = await evalJS(`(() => {
      awardCoin(player.x, player.y); // combo = 1, timer ~ COMBO_WINDOW
      const armed = game.combo === 1 && game.comboTimer > 0;
      updateItems(2); // simulate 2s of decay (window is 1.1s)
      return { armed, combo: game.combo, comboTimer: game.comboTimer };
    })()`);
    check('in-play combo decay still works after transition',
      decay && decay.armed && decay.combo === 0 && decay.comboTimer <= 0, JSON.stringify(decay));

    check('zero console/runtime errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGKILL');
    srv.close();
    try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }

  if (failures > 0) { console.log(`\n${failures} check(s) FAILED`); process.exit(1); }
  console.log('\nALL CHECKS PASSED');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });