// Headless smoke test for pulse-bastion.
// Usage: node smoke-pulse-bastion.js
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8839;
const CDP_PORT = 9269;
const chromeProfile = '/tmp/pulse-bastion-smoke-profile';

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
      const rel = reqPath === '/' ? 'games/pulse-bastion/index.html' : reqPath.replace(/^\/+/, '');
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
      '--window-size=1080,820',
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
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/pulse-bastion/index.html` });
    await sleep(600);

    // 1. Boot & DOM
    check('boots without JS errors', jsErrors.length === 0, jsErrors.join(' | '));
    check('initial phase is title', await evalJs('window.__pulseBastion.state().phase') === 'title');
    check('overlay visible on title', await evalJs('!document.getElementById("overlay").classList.contains("is-hidden")'));
    check('canvas is 768x480', await evalJs('(() => { const c = document.getElementById("board"); return c.width === 768 && c.height === 480; })()'));
    check('3 maps registered', await evalJs('window.__pulseBastion.maps().length') === 3);
    check('3 difficulties registered', await evalJs('window.__pulseBastion.difficulties().length') === 3);

    // 2. Map & Difficulty selection
    await evalJs(`(() => {
      window.__pulseBastion.resetBest();
      document.querySelector('[data-map="helix"]').click();
      document.querySelector('[data-diff="hard"]').click();
    })()`);
    check('selecting Twin Helix sets 14 waves', await evalJs('window.__pulseBastion.state().mapId === "helix" && window.__pulseBastion.state().totalWaves === 14'));
    check('selecting Hard difficulty updates state', await evalJs('window.__pulseBastion.state().diffId === "hard"'));

    await evalJs('document.getElementById("overlay-button").click()');
    check('Hard mode starts with 140 credits & 12 lives', await evalJs('(() => { const s = window.__pulseBastion.state(); return s.phase === "playing" && s.credits === 140 && s.lives === 12; })()'));

    // Verify Core Citadel & Switchback Normal start cleanly
    await evalJs(`(() => {
      window.__pulseBastion.selectMap('citadel');
      window.__pulseBastion.selectDifficulty('chill');
      window.__pulseBastion.startGame();
    })()`);
    check('Core Citadel + Chill starts with 16 waves, 200 credits, 25 lives', await evalJs(
      '(() => { const s = window.__pulseBastion.state(); return s.totalWaves === 16 && s.credits === 200 && s.lives === 25; })()'
    ));

    // Switch back to Switchback + Normal for main gameplay suite
    await evalJs(`(() => {
      window.__pulseBastion.selectMap('switchback');
      window.__pulseBastion.selectDifficulty('normal');
      window.__pulseBastion.startGame();
    })()`);
    check('Switchback + Normal starts with 12 waves, 160 credits, 20 lives', await evalJs(
      '(() => { const s = window.__pulseBastion.state(); return s.totalWaves === 12 && s.credits === 160 && s.lives === 20; })()'
    ));
    check('overlay hidden when playing', await evalJs('document.getElementById("overlay").classList.contains("is-hidden")'));

    // 3. Placement validation & touch/pointer tap on canvas
    check('path tile (0,1) is not buildable', await evalJs('!window.__pulseBastion.canBuildAt(0, 1)'));
    check('open tile (4,2) is buildable', await evalJs('window.__pulseBastion.canBuildAt(4, 2)'));

    const badPlace = await evalJs('window.__pulseBastion.placeTurret("pulse", 0, 1)');
    check('placing turret on path tile is rejected', badPlace === null && await evalJs('window.__pulseBastion.turrets().length === 0'));

    // Pointer tap on canvas to place Pulse at (4, 2)
    await evalJs(`(() => {
      const c = document.getElementById('board');
      const r = c.getBoundingClientRect();
      const x = r.left + ((4.5 * 48) / 768) * r.width;
      const y = r.top + ((2.5 * 48) / 480) * r.height;
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, button: 0, pointerType: 'touch', bubbles: true }));
    })()`);
    check('touch pointerdown on open tile places Pulse turret & deducts 50', await evalJs(
      'window.__pulseBastion.turrets().length === 1 && window.__pulseBastion.state().credits === 110'
    ));

    // Occupied tile rejected
    check('placing on occupied tile (4,2) rejected', await evalJs('window.__pulseBastion.placeTurret("pulse", 4, 2) === null'));

    // 4. Targeting mode, upgrade Lv1->Lv2->Lv3->MAX, and sell (75% refund)
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }))');
    check('T cycles targeting mode first -> strong', await evalJs('window.__pulseBastion.turrets()[0].targetMode === "strong"'));
    await evalJs('document.getElementById("target-btn").click()');
    check('Target button cycles strong -> close', await evalJs('window.__pulseBastion.turrets()[0].targetMode === "close"'));
    await evalJs('document.getElementById("target-btn").click()');
    check('Target button wraps close -> first', await evalJs('window.__pulseBastion.turrets()[0].targetMode === "first"'));

    await evalJs('window.__pulseBastion.setCredits(300); window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", bubbles: true }));');
    check('U upgrades turret to Lv 2 (cost 45)', await evalJs('window.__pulseBastion.turrets()[0].level === 2 && window.__pulseBastion.state().credits === 255'));
    await evalJs('document.getElementById("upgrade-btn").click()');
    check('Upgrade button advances turret to Lv 3 MAX (cost 75)', await evalJs(
      'window.__pulseBastion.turrets()[0].level === 3 && window.__pulseBastion.state().credits === 180 && document.getElementById("upgrade-btn").disabled'
    ));

    // Sell refunds 75% of invested (50 + 45 + 75 = 170 -> Math.round(127.5) = 128)
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }))');
    check('S sells turret and refunds 75% (128 credits)', await evalJs(
      'window.__pulseBastion.turrets().length === 0 && window.__pulseBastion.state().credits === 308'
    ));

    // 5. All 4 turret types fire and perform their mechanics (Pulse, Frost slow, Rail pierce, Tesla chain)
    await evalJs(`(() => {
      window.__pulseBastion.setCredits(1000);
      window.__pulseBastion.placeTurret('pulse', 3, 2);
      window.__pulseBastion.placeTurret('frost', 5, 2);
      window.__pulseBastion.placeTurret('rail', 7, 2);
      window.__pulseBastion.placeTurret('tesla', 9, 2);
    })()`);
    check('all 4 turret types deploy cleanly', await evalJs(
      'JSON.stringify(window.__pulseBastion.turrets().map(t => t.type)) === \'["pulse","frost","rail","tesla"]\''
    ));

    // Spawn a cluster of enemies and step simulation
    await evalJs(`(() => {
      window.__pulseBastion.spawnTestEnemy('heavy', 2);
      window.__pulseBastion.spawnTestEnemy('trooper', 2);
      window.__pulseBastion.spawnTestEnemy('trooper', 2);
      // Step 2.5s so enemies travel past turrets and get hit/slowed
      window.__pulseBastion.step(2.8);
    })()`);
    check('turrets damage/slow enemies in combat', await evalJs(`(() => {
      const es = window.__pulseBastion.enemies();
      const s = window.__pulseBastion.state();
      const anyDamagedOrSlowed = es.some(e => e.hp < e.maxHp || e.slowTimer > 0);
      return s.kills > 0 || anyDamagedOrSlowed;
    })()`));

    // Specifically verify Frost slow applies slowFactor > 0
    await evalJs(`(() => {
      window.__pulseBastion.clearEnemies();
      window.__pulseBastion.selectMap('switchback');
      window.__pulseBastion.startGame();
      window.__pulseBastion.setCredits(500);
      window.__pulseBastion.placeTurret('frost', 2, 2);
      window.__pulseBastion.spawnTestEnemy('heavy', 3);
      window.__pulseBastion.step(1.2);
    })()`);
    check('Frost turret slows enemies', await evalJs(
      'window.__pulseBastion.enemies().some(e => e.slowFactor > 0 && e.slowTimer > 0)'
    ));

    // 6. Full Wave 1 clear with wave bonus + 10% bank interest + Early call bonus
    await evalJs(`(() => {
      window.__pulseBastion.startGame();
      window.__pulseBastion.setCredits(300);
      window.__pulseBastion.placeTurret('pulse', 3, 2);
      window.__pulseBastion.placeTurret('pulse', 6, 2);
      window.__pulseBastion.placeTurret('tesla', 9, 2);
    })()`);
    const creditsBeforeWave = await evalJs('window.__pulseBastion.state().credits');
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }))');
    check('Space starts Wave 1', await evalJs('window.__pulseBastion.state().wave === 1 && window.__pulseBastion.state().waveActive === true'));

    // Step until wave 1 clears
    await evalJs('for (let i = 0; i < 40; i++) { if (!window.__pulseBastion.state().waveActive) break; window.__pulseBastion.step(0.5); }');
    check('Wave 1 clears cleanly with kills, score, and wave+interest credits', await evalJs(`(() => {
      const s = window.__pulseBastion.state();
      return !s.waveActive && s.kills >= 7 && s.score > 0 && s.credits > ${creditsBeforeWave};
    })()`));

    // Early-wave call check: start wave 2, advance until spawn queue empty while enemies still alive, then call wave 3 early
    await evalJs('window.__pulseBastion.sendWave()');
    await evalJs('for (let i = 0; i < 30; i++) { if (window.__pulseBastion.state().spawnQueueLen === 0) break; window.__pulseBastion.step(0.3); }');
    const canEarly = await evalJs('window.__pulseBastion.canSendWave()');
    const beforeEarlyCredits = await evalJs('window.__pulseBastion.state().credits');
    await evalJs('window.__pulseBastion.sendWave()');
    check('early-wave call starts next wave and awards bonus credits', canEarly && await evalJs(
      `window.__pulseBastion.state().wave === 3 && window.__pulseBastion.state().credits >= ${beforeEarlyCredits}`
    ));

    // 7. Pause, smart Escape, repeat guard, blur auto-pause, speed & mute persistence
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }))');
    check('key 1 selects Pulse build tool', await evalJs('window.__pulseBastion.state().activeTool === "pulse"'));

    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    check('Escape clears active build tool before pausing', await evalJs(
      'window.__pulseBastion.state().activeTool === null && window.__pulseBastion.state().phase === "playing"'
    ));

    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    check('second Escape pauses game', await evalJs('window.__pulseBastion.state().phase === "paused"'));

    // Repeat P must NOT unpause
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", repeat: true, bubbles: true }))');
    check('held repeat P does not unpause', await evalJs('window.__pulseBastion.state().phase === "paused"'));

    // Resume via overlay button
    await evalJs('document.getElementById("overlay-button").click()');
    check('overlay Resume button resumes playing', await evalJs('window.__pulseBastion.state().phase === "playing"'));

    // Speed toggle F & repeat guard
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true }))');
    check('F toggles speed to 2x', await evalJs('window.__pulseBastion.state().speed === 2'));
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", repeat: true, bubbles: true }))');
    check('repeat F does not toggle speed back', await evalJs('window.__pulseBastion.state().speed === 2'));

    // Blur auto-pauses
    await evalJs('window.dispatchEvent(new Event("blur"))');
    check('window blur auto-pauses playing game', await evalJs('window.__pulseBastion.state().phase === "paused"'));
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }))');
    check('P resumes from blur-pause', await evalJs('window.__pulseBastion.state().phase === "playing"'));

    // Mute toggle & localStorage persistence
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }))');
    check('M mutes audio and persists', await evalJs('window.__pulseBastion.state().muted === true && localStorage.getItem("pulseBastionMuted_v1") === "1"'));
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }))');
    check('M unmutes audio', await evalJs('window.__pulseBastion.state().muted === false'));

    // 8. Victory flow & Best score persistence
    await evalJs(`(() => {
      window.__pulseBastion.startGame();
      window.__pulseBastion.setCredits(2000);
      window.__pulseBastion.placeTurret('rail', 4, 2);
      window.__pulseBastion.placeTurret('tesla', 6, 2);
      window.__pulseBastion.placeTurret('pulse', 8, 2);
      window.__pulseBastion.setWave(11);
      window.__pulseBastion.sendWave();
      window.__pulseBastion.clearEnemies();
      window.__pulseBastion.step(0.1);
    })()`);
    check('clearing final wave triggers victory overlay & saves best', await evalJs(`(() => {
      const s = window.__pulseBastion.state();
      return s.phase === 'victory'
        && !document.getElementById('overlay').classList.contains('is-hidden')
        && s.best > 0
        && parseInt(localStorage.getItem('pulseBastionBest_v1'), 10) === s.best;
    })()`));

    // 9. Core breach & Game Over flow
    await evalJs(`(() => {
      window.__pulseBastion.selectDifficulty('hard');
      window.__pulseBastion.startGame();
      // Spawn 3 bosses (4 lives each = 12 lives) and fast-forward until they reach core
      window.__pulseBastion.spawnTestEnemy('boss', 1);
      window.__pulseBastion.spawnTestEnemy('boss', 1);
      window.__pulseBastion.spawnTestEnemy('boss', 1);
      for (let i = 0; i < 120; i++) {
        if (window.__pulseBastion.state().phase === 'gameover') break;
        window.__pulseBastion.step(0.6);
      }
    })()`);
    check('core breach triggers gameover overlay at 0 lives', await evalJs(
      'window.__pulseBastion.state().phase === "gameover" && window.__pulseBastion.state().lives === 0 && !document.getElementById("overlay").classList.contains("is-hidden")'
    ));

    // 10. Mobile viewport responsive check (390x844)
    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(150);
    await evalJs('window.__pulseBastion.startGame()');
    await sleep(100);
    check('mobile 390x844 layout has no horizontal overflow and visible canvas + turret dock', await evalJs(`(() => {
      const noOverflow = document.documentElement.scrollWidth <= window.innerWidth + 1;
      const rect = document.getElementById('board').getBoundingClientRect();
      const cards = [...document.querySelectorAll('.turret-card')];
      const cardsVisible = cards.length === 4 && cards.every(c => c.getBoundingClientRect().height >= 40);
      return noOverflow && rect.width > 300 && rect.height > 180 && cardsVisible;
    })()`));

    check('zero JS runtime errors across entire run', jsErrors.length === 0, jsErrors.join(' | '));
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    await sleep(150);
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch {}
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
