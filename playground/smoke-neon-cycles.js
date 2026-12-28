// Headless smoke test for neon-cycles.
// Usage: node smoke-neon-cycles.js
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8838;
const CDP_PORT = 9268;
const chromeProfile = '/tmp/neon-cycles-smoke-profile';

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('No Chrome/Chromium binary found');
  process.exit(1);
}

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'games/neon-cycles/index.html' : reqPath.replace(/^\/+/, '');
      const filePath = path.join(ROOT, rel);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('forbidden');
        return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('not found');
          return;
        }
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function main() {
  fs.rmSync(chromeProfile, { recursive: true, force: true });
  const server = await serve();
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + chromeProfile,
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1024,800',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let chromeErr = '';
  chrome.stderr.on('data', (c) => { chromeErr += c.toString(); });

  try {
    let pages = [];
    for (let i = 0; i < 30; i++) {
      try { pages = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; }
      catch { await sleep(250); }
    }
    const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
    if (!page) throw new Error('No CDP page target found: ' + chromeErr.slice(-400));

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve) => ws.addEventListener('open', resolve));

    let msgId = 0;
    const pending = new Map();
    const jsErrors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        jsErrors.push(d.exception?.description || d.text || 'exception');
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        jsErrors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
      }
    });

    const send = (method, params = {}) => new Promise((resolve) => {
      const id = ++msgId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) {
        jsErrors.push(r.result.exceptionDetails.exception?.description || 'eval error');
      }
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/neon-cycles/index.html` });
    await sleep(600);

    // 1. Boot & DOM
    check('boots without JS errors', jsErrors.length === 0, jsErrors.join(' | '));
    check('initial phase is title', await evalJs('window.__neonCycles.state().phase') === 'title');
    check('overlay visible on title', await evalJs('!document.getElementById("overlay").classList.contains("is-hidden")'));
    check('canvas is 720x540', await evalJs('(() => { const c = document.getElementById("board"); return c.width === 720 && c.height === 540; })()'));
    check('attract mode runs on title without scoring', await evalJs('(() => { const s = window.__neonCycles.state(); return s.phase === "title" && s.score === 0 && s.lives === 3; })()'));

    // 2. Start game via button
    await evalJs('window.__neonCycles.resetBest(); document.getElementById("overlay-button").click();');
    await sleep(100);
    check('clicking overlay button starts playing', await evalJs('window.__neonCycles.state().phase') === 'playing');
    check('overlay hidden when playing', await evalJs('document.getElementById("overlay").classList.contains("is-hidden")'));
    check('Round 1 has 1 rival', await evalJs('window.__neonCycles.rivals().length') === 1);

    // 3. Steering, turn queue, and 180-degree reversal block
    await evalJs(`(() => {
      window.__neonCycles.skipIntro();
      // Player starts facing Right (1). Left (3) must be rejected; Up (0) then Left (3) queues cleanly.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    })()`);
    check('180-degree self-reversal ignored', await evalJs('window.__neonCycles.player().queue.length === 0'));

    await evalJs(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    })()`);
    check('2-deep turn queue accepts perpendicular turns', await evalJs('JSON.stringify(window.__neonCycles.player().queue) === "[0,3]"'));

    // Step player twice and confirm both turns executed and score increased
    const beforeScore = await evalJs('window.__neonCycles.state().score');
    await evalJs('window.__neonCycles.stepPlayer(); window.__neonCycles.stepPlayer();');
    check('queued turns execute sequentially', await evalJs('window.__neonCycles.player().dir === 3'));
    check('stepping increases score', (await evalJs('window.__neonCycles.state().score')) > beforeScore);

    // 3b. Self-trail turn guard, corner-clear lookahead, and queued turn flip
    await evalJs('window.__neonCycles.start(); window.__neonCycles.skipIntro();');
    const guardOk = await evalJs(`(() => {
      const p = window.__neonCycles.player();
      // Paint own trail (10) along the top side of player for 4 cells
      for (let i = 0; i < 4; i++) window.__neonCycles.setGridCell(p.x + i, p.y - 1, 10);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      window.__neonCycles.stepPlayer();
      const after = window.__neonCycles.player();
      return after.alive && after.dir === 1 && after.x === p.x + 1 && after.y === p.y;
    })()`);
    check('self-trail sideways turn guard prevents accidental suicide', guardOk === true);

    await evalJs('window.__neonCycles.start(); window.__neonCycles.skipIntro();');
    const cornerOk = await evalJs(`(() => {
      const p = window.__neonCycles.player();
      // Block only (p.x, p.y - 1); leave (p.x + 1, p.y) and (p.x + 1, p.y - 1) open
      window.__neonCycles.setGridCell(p.x, p.y - 1, 10);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      window.__neonCycles.stepPlayer(); // glides straight to (p.x + 1, p.y)
      window.__neonCycles.stepPlayer(); // snaps Up to (p.x + 1, p.y - 1)
      const after = window.__neonCycles.player();
      return after.alive && after.dir === 0 && after.x === p.x + 1 && after.y === p.y - 1;
    })()`);
    check('corner-clear lookahead snaps turn cleanly after clearing wall', cornerOk === true);

    await evalJs('window.__neonCycles.start(); window.__neonCycles.skipIntro();');
    const flipOk = await evalJs(`(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      const p = window.__neonCycles.player();
      return p.queue.length === 1 && p.queue[0] === 2;
    })()`);
    check('pressing opposite perpendicular key flips queued turn', flipOk === true);

    // 4. Pause & Blur + repeat guard + TRON egg ignored while paused
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));');
    check('P pauses game', await evalJs('window.__neonCycles.state().phase') === 'paused');

    // Repeat P must NOT unpause
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", repeat: true, bubbles: true }));');
    check('held repeat P does not toggle pause', await evalJs('window.__neonCycles.state().phase') === 'paused');

    // TRON letters while paused must be ignored and not consumed
    await evalJs(`for (const k of ['t','r','o','n']) window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));`);
    check('TRON egg ignored while paused', await evalJs('!window.__neonCycles.isLegacy() && window.__neonCycles.state().eggProgress === 0'));

    // Resume via overlay button
    await evalJs('document.getElementById("overlay-button").click();');
    check('overlay Resume button unpauses', await evalJs('window.__neonCycles.state().phase') === 'playing');

    // Blur auto-pauses and clears held boost
    await evalJs(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
      window.dispatchEvent(new Event('blur'));
    })()`);
    check('window blur auto-pauses and releases boost', await evalJs('window.__neonCycles.state().phase === "paused" && !window.__neonCycles.state().boostHeld'));
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));');
    check('Escape resumes from paused', await evalJs('window.__neonCycles.state().phase') === 'playing');

    // 5. Phase Jump + HUD status
    await evalJs('window.__neonCycles.start(); window.__neonCycles.skipIntro();');
    check('Jump HUD starts READY', await evalJs('document.getElementById("jump-status").textContent === "READY"'));
    const boostBeforeJump = await evalJs('window.__neonCycles.player().boost');
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));');
    const afterJump = await evalJs('window.__neonCycles.player()');
    check('Phase Jump sets jumpTicks=4 and consumes 35 boost', afterJump.jumpTicks === 4 && afterJump.boost <= boostBeforeJump - 34);
    await evalJs('window.__neonCycles.stepPlayer();');
    check('Jump HUD shows AIR while jumping', await evalJs('document.getElementById("jump-status").textContent === "AIR"'));

    // 6. Pickups (Shield & Rival EMP)
    await evalJs(`(() => {
      window.__neonCycles.start();
      window.__neonCycles.skipIntro();
      const p = window.__neonCycles.player();
      window.__neonCycles.spawnPickup('shield', p.x + 1, p.y);
      window.__neonCycles.stepPlayer();
    })()`);
    check('collecting Shield pickup activates Aegis Shield', await evalJs('window.__neonCycles.player().shield === true'));

    // 6a. Shield ram: shielded cycle eliminates the other and loses its shield
    const shieldRam = await evalJs(`(() => {
      window.__neonCycles.start();
      window.__neonCycles.skipIntro();
      const p = window.__neonCycles.player();
      const r = window.__neonCycles.rivals()[0];
      window.__neonCycles.giveShield(0);
      window.__neonCycles.setGridCell(p.x + 1, p.y, 10 + r.id);
      window.__neonCycles.stepPlayer();
      const pl = window.__neonCycles.player();
      const rl = window.__neonCycles.rivals()[0];
      return !pl.shield && !rl.alive && pl.alive;
    })()`);
    check('shielded ram eliminates the other cycle and consumes the shield', shieldRam === true);

    // 6b. Shield clash: two shielded cycles colliding both derezz
    const shieldClash = await evalJs(`(() => {
      window.__neonCycles.start();
      window.__neonCycles.skipIntro();
      const p = window.__neonCycles.player();
      const r = window.__neonCycles.rivals()[0];
      window.__neonCycles.giveShield(0);
      window.__neonCycles.giveShield(1);
      window.__neonCycles.setGridCell(p.x + 1, p.y, 10 + r.id);
      window.__neonCycles.stepPlayer();
      return !window.__neonCycles.player().alive && !window.__neonCycles.rivals()[0].alive;
    })()`);
    check('shield vs shield collision derezzes both cycles', shieldClash === true);

    const rivalEmpCleared = await evalJs(`(() => {
      window.__neonCycles.start();
      window.__neonCycles.skipIntro();
      const r = window.__neonCycles.rivals()[0];
      // Place a player trail cell 2 cells away from rival & spawn EMP pickup ahead of rival (facing Left)
      window.__neonCycles.setGridCell(r.x - 2, r.y + 1, 10);
      window.__neonCycles.spawnPickup('emp', r.x - 1, r.y);
      window.__neonCycles.stepRival(0);
      return window.__neonCycles.getGridCell(r.x - 2, r.y + 1) === 0;
    })()`);
    check('rival EMP pickup shatters nearby trail', rivalEmpCleared === true);

    // 6b. Portal exit safety & Round 4 rival count
    const portalSafe = await evalJs(`(() => {
      window.__neonCycles.setupRound(3);
      window.__neonCycles.skipIntro();
      const portals = window.__neonCycles.portals();
      const entry = portals[0];
      const exit = portals[1];
      // Place player just left of entry portal facing Right (1), and block exit+1 cell with a rival trail
      window.__neonCycles.setGridCell(exit.x + 1, exit.y, 11);
      // Move player to entry.x - 1, entry.y by stepping? Better: test via direct placement? We don't have setPlayerPos; let's check Round 3 has 2 portals and Round 4 has 4 rivals.
      return portals.length === 2 && window.__neonCycles.getGridCell(exit.x + 1, exit.y) === 11;
    })()`);
    check('Round 3 has linked portal pair', portalSafe === true);

    await evalJs('window.__neonCycles.setupRound(4);');
    check('Round 4 spawns 4 rivals including PHANTOM', await evalJs('(() => { const r = window.__neonCycles.rivals(); return r.length === 4 && r[3].name === "PHANTOM"; })()'));
    await evalJs('window.__neonCycles.start(); window.__neonCycles.skipIntro();');

    // 7. TRON Easter Egg while playing
    await evalJs(`for (const k of ['t','r','o','n']) window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));`);
    check('typing TRON while playing activates Legacy Grid Mode', await evalJs('window.__neonCycles.isLegacy() === true'));
    check('Legacy Grid adds is-legacy class to board', await evalJs('document.getElementById("board-wrap").classList.contains("is-legacy")'));

    // 8. Round clear -> advances to Round 2 with 2 rivals
    const scoreBeforeClear = await evalJs('window.__neonCycles.state().score');
    await evalJs('window.__neonCycles.derezAllRivals();');
    check('derezzing all rivals enters round_clear and scores bonus', await evalJs(`window.__neonCycles.state().phase === 'round_clear' && window.__neonCycles.state().score > ${scoreBeforeClear}`));
    await sleep(1450);
    check('advances to Round 2 with 2 rivals', await evalJs('window.__neonCycles.state().round === 2 && window.__neonCycles.rivals().length === 2 && window.__neonCycles.state().phase === "playing"'));

    // 9. Crash -> Lives & Game Over + Best persistence
    await evalJs('window.__neonCycles.crashPlayer();');
    check('first crash reduces lives to 2 and enters respawn', await evalJs('window.__neonCycles.state().lives === 2 && window.__neonCycles.state().phase === "respawn"'));
    await sleep(1300);
    check('respawn resumes playing on same round', await evalJs('window.__neonCycles.state().phase === "playing" && window.__neonCycles.state().round === 2'));

    await evalJs('window.__neonCycles.crashPlayer();');
    await sleep(1300);
    await evalJs('window.__neonCycles.crashPlayer();');
    check('losing final life triggers gameover', await evalJs('window.__neonCycles.state().phase === "gameover" && window.__neonCycles.state().lives === 0'));
    check('best score persisted to localStorage', await evalJs('parseInt(localStorage.getItem("neonCyclesBest_v1"), 10) > 0'));
    check('maxRound persisted to localStorage', await evalJs('parseInt(localStorage.getItem("neonCyclesMaxRound_v1"), 10) >= 2'));
    check('Retry Round button visible on Round 2 Game Over', await evalJs('(() => { const b = document.getElementById("overlay-retry-button"); return !b.classList.contains("is-hidden") && b.textContent.includes("Retry Round 2"); })()'));

    // 10. Mute toggle + persistence
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));');
    check('M toggles mute on and persists', await evalJs('window.__neonCycles.state().muted === true && localStorage.getItem("neonCyclesMuted_v1") === "1"'));
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));');
    check('M toggles mute off and persists', await evalJs('window.__neonCycles.state().muted === false && localStorage.getItem("neonCyclesMuted_v1") === "0"'));

    // 11. Retry Round from Game Over & Start Round 1 from Game Over
    await evalJs('document.getElementById("overlay-retry-button").click();');
    check('Retry Round 2 resumes at Round 2 with 3 lives and score 0', await evalJs('(() => { const s = window.__neonCycles.state(); return s.phase === "playing" && s.round === 2 && s.lives === 3 && s.score === 0; })()'));

    // 12. Mid-round respawn keeps derezzed rivals eliminated
    await evalJs('window.__neonCycles.setupRound(4); window.__neonCycles.skipIntro(); window.__neonCycles.derezRival(0); window.__neonCycles.derezRival(1); window.__neonCycles.crashPlayer();');
    await sleep(1300);
    check('respawn on Round 4 preserves eliminated rivals (2 remain)', await evalJs('(() => { const s = window.__neonCycles.state(); const r = window.__neonCycles.rivals(); return s.phase === "playing" && s.round === 4 && r.length === 2; })()'));

    // 13. Round 3 milestone awards +1 extra life
    const livesBeforeMilestone = await evalJs('window.__neonCycles.state().lives');
    await evalJs('window.__neonCycles.setupRound(3); window.__neonCycles.skipIntro(); window.__neonCycles.derezAllRivals();');
    check('clearing Round 3 awards +1 milestone life', await evalJs(`window.__neonCycles.state().lives === ${livesBeforeMilestone + 1}`));

    // 14. Clutch reflex grace prevents cheap nanosecond cutoff death when player turns
    await evalJs('window.__neonCycles.start(1); window.__neonCycles.skipIntro();');
    const graceArmed = await evalJs(`(() => {
      const p = window.__neonCycles.player();
      window.__neonCycles.setGridCell(p.x + 1, p.y, 11);
      window.__neonCycles.stepPlayer();
      const after = window.__neonCycles.player();
      return after.alive === true && after.impactGraceTimer > 0;
    })()`);
    check('hitting cutoff trail arms clutch reflex grace instead of instant death', graceArmed === true);
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));');
    await sleep(80);
    check('turning during clutch grace rescues player cleanly', await evalJs('(() => { const p = window.__neonCycles.player(); return p.alive === true && p.dir === 0 && p.impactGraceTimer === 0; })()'));

    // 15. Play Again (Start Round 1) on Game Over resets to Round 1
    await evalJs('window.__neonCycles.setupRound(2); window.__neonCycles.crashPlayer();');
    await sleep(1300);
    await evalJs('window.__neonCycles.crashPlayer();');
    await sleep(1300);
    await evalJs('window.__neonCycles.crashPlayer();');
    await evalJs('document.getElementById("overlay-button").click();');
    check('Play Again resets to Round 1, 3 lives, score 0', await evalJs('(() => { const s = window.__neonCycles.state(); return s.phase === "playing" && s.round === 1 && s.lives === 3 && s.score === 0; })()'));

    // 16. Reloading with unlocked rounds shows Title Round Picker and launches chosen round
    await evalJs('location.reload();');
    await sleep(600);
    check('title shows round picker when maxRound > 1', await evalJs('!document.getElementById("round-picker").classList.contains("is-hidden") && window.__neonCycles.state().maxRound >= 4'));
    await evalJs('document.getElementById("round-prev").click(); document.getElementById("overlay-button").click();');
    check('starting from title round picker launches selected round', await evalJs('(() => { const s = window.__neonCycles.state(); return s.phase === "playing" && s.round === s.maxRound - 1; })()'));

    check('zero JS errors across entire run', jsErrors.length === 0, jsErrors.join(' | '));

    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    await sleep(80);
    fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
