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
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      window.dispatchEvent(new Event('blur'));
    })()`);
    check('window blur auto-pauses and releases boost', await evalJs('window.__neonCycles.state().phase === "paused" && !window.__neonCycles.state().boostHeld'));
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));');
    check('Escape resumes from paused', await evalJs('window.__neonCycles.state().phase') === 'playing');

    // 5. Phase Jump
    await evalJs('window.__neonCycles.start(); window.__neonCycles.skipIntro();');
    const boostBeforeJump = await evalJs('window.__neonCycles.player().boost');
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));');
    const afterJump = await evalJs('window.__neonCycles.player()');
    check('Phase Jump sets jumpTicks=4 and consumes 35 boost', afterJump.jumpTicks === 4 && afterJump.boost <= boostBeforeJump - 34);

    // 6. Pickups (Shield & EMP)
    await evalJs(`(() => {
      window.__neonCycles.start();
      window.__neonCycles.skipIntro();
      const p = window.__neonCycles.player();
      window.__neonCycles.spawnPickup('shield', p.x + 1, p.y);
      window.__neonCycles.stepPlayer();
    })()`);
    check('collecting Shield pickup activates Aegis Shield', await evalJs('window.__neonCycles.player().shield === true'));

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

    // 10. Mute toggle
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));');
    check('M toggles mute on', await evalJs('window.__neonCycles.state().muted === true'));
    await evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));');
    check('M toggles mute off', await evalJs('window.__neonCycles.state().muted === false'));

    // 11. Restart from Game Over
    await evalJs('document.getElementById("overlay-button").click();');
    check('Play Again resets to Round 1, 3 lives, score 0', await evalJs('(() => { const s = window.__neonCycles.state(); return s.phase === "playing" && s.round === 1 && s.lives === 3 && s.score === 0; })()'));

    check('zero JS errors across entire run', jsErrors.length === 0, jsErrors.join(' | '));

    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(chromeProfile, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
