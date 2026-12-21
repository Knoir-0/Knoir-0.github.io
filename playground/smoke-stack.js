// Headless smoke test for Neon Stack (games/stack).
// Usage: node smoke-stack.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8795;
const CDP = 9225;
const URL_ = `http://127.0.0.1:${PORT}/games/stack/index.html`;

function serve() {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(__dirname, req.url === '/' ? 'index.html' : req.url);
      require('fs').readFile(p, (err, data) => {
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
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/stack-smoke-profile',
    '--window-size=1100,900', 'about:blank',
  ], { stdio: 'ignore' });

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
      if (r.result?.exceptionDetails) errors.push(r.result.exceptionDetails.exception?.description || 'eval error');
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: URL_ });
    await sleep(600);
    // Clear any best score persisted by a previous run, then reload fresh.
    await evalJs(`localStorage.removeItem('stackBest_v1')`);
    await send('Page.navigate', { url: URL_ });
    await sleep(800);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook present', await evalJs(`!!window.__stack`));
    let s = await evalJs(`window.__stack.state()`);
    check('boots in ready phase at height 0', s.phase === 'ready' && s.height === 0, JSON.stringify(s));
    check('hint visible before first drop', await evalJs(`!document.getElementById('hint').classList.contains('hidden')`));

    // 2. Five aligned (perfect) drops -> height 5, combo x5
    for (let i = 0; i < 5; i++) {
      // Poll until the moving block is center-aligned with the one below.
      for (let tries = 0; tries < 200; tries++) {
        s = await evalJs(`window.__stack.state()`);
        const cc = s.cur.x + s.cur.w / 2;
        const bc = s.below.x + s.below.w / 2;
        if (Math.abs(cc - bc) < 2) break;
        await sleep(8);
      }
      await evalJs(`window.__stack.drop()`);
      await sleep(30);
    }
    s = await evalJs(`window.__stack.state()`);
    check('5 aligned drops reach height 5', s.height === 5 && s.blocks === 6, JSON.stringify({ height: s.height, blocks: s.blocks }));
    check('all 5 drops registered as PERFECT (combo x5)', s.combo === 5, `combo=${s.combo}`);
    check('phase is playing', s.phase === 'playing');
    check('hint hidden after first drop', await evalJs(`document.getElementById('hint').classList.contains('hidden')`));
    check('HUD height shows 5', await evalJs(`document.getElementById('height').textContent`) === '5');
    check('HUD combo shows ×5', await evalJs(`document.getElementById('combo').textContent`) === '\u00d75');
    check('perfect drop restored width', s.below.w > 170, `w=${s.below.w}`);

    // 3. Repeated worst-aligned drops: slices shrink the tower until a
    //    total miss ends the game (a wide centered tower can never be
    //    fully missed, so we must chip away at it first).
    let heightAtDeath = 0;
    for (let tries = 0; tries < 400; tries++) {
      s = await evalJs(`window.__stack.state()`);
      if (s.phase !== 'playing') break;
      // Drop when the block is pinned at the sweep extreme (minimum overlap).
      const cc = s.cur.x + s.cur.w / 2;
      const bc = s.below.x + s.below.w / 2;
      const atEdge = cc > bc ? s.cur.x + s.cur.w >= 418.5 : s.cur.x <= 1.5;
      if (atEdge) {
        heightAtDeath = s.height;
        await evalJs(`window.__stack.drop()`);
      }
      await sleep(10);
    }
    await sleep(50);
    s = await evalJs(`window.__stack.state()`);
    check('worst-aligned drops eventually end the game', s.phase === 'over', `${s.phase} after slicing from height ${heightAtDeath}`);
    check('missed block became falling debris', s.debris >= 1, `debris=${s.debris}`);
    await sleep(900);
    check('game-over overlay appears', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('best persisted to localStorage', await evalJs(`localStorage.getItem('stackBest_v1')`) === String(heightAtDeath), `stored=${await evalJs(`localStorage.getItem('stackBest_v1')`)} expected=${heightAtDeath}`);
    check('HUD best matches final height', await evalJs(`document.getElementById('best').textContent`) === String(heightAtDeath));

    // 4. Play Again resets
    await evalJs(`document.getElementById('play-again').click()`);
    await sleep(150);
    s = await evalJs(`window.__stack.state()`);
    check('play again resets to ready/height 0', s.phase === 'ready' && s.height === 0 && s.combo === 0, JSON.stringify(s));
    check('overlay hidden after reset', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('best still remembered after reset', await evalJs(`document.getElementById('best').textContent`) === String(heightAtDeath));

    // 5. Keyboard drop works
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }))`);
    await sleep(60);
    s = await evalJs(`window.__stack.state()`);
    check('Space key drops a block', s.blocks === 2 || s.phase === 'over', JSON.stringify({ blocks: s.blocks, phase: s.phase }));

    // 6. ST1 regression: a run that merely TIES the best must NOT say "New best".
    // Seed best=20, play again (so run-start best is 20), end at height 20 -> tie.
    await evalJs(`localStorage.setItem('stackBest_v1', '20')`);
    await send('Page.navigate', { url: URL_ });
    await sleep(800);
    // Drive one aligned drop then force game over (height 1, below seeded best 20).
    await evalJs(`window.__stack.drop()`);
    await evalJs(`window.__stack.endGame()`);
    await sleep(900);
    let belowBest = await evalJs(`document.getElementById('overlay-best').textContent`);
    check('stack: run below best shows "Best: 20"', belowBest === 'Best: 20', belowBest);

    // Now the true tie case: seed best=1, stack exactly 1, force game over.
    await evalJs(`localStorage.setItem('stackBest_v1', '1')`);
    await send('Page.navigate', { url: URL_ });
    await sleep(800);
    // Poll for alignment and drop -> height exactly 1 (a tie with best).
    for (let tries = 0; tries < 200; tries++) {
      s = await evalJs(`window.__stack.state()`);
      const cc = s.cur.x + s.cur.w / 2;
      const bc = s.below.x + s.below.w / 2;
      if (Math.abs(cc - bc) < 2) break;
      await sleep(8);
    }
    await evalJs(`window.__stack.drop()`);
    s = await evalJs(`window.__stack.state()`);
    check('stack: seeded run reached height 1 (tie)', s.height === 1 && s.best === 1, JSON.stringify({ height: s.height, best: s.best }));
    await evalJs(`window.__stack.endGame()`);
    await sleep(900);
    const tieText = await evalJs(`document.getElementById('overlay-best').textContent`);
    check('stack: tie with best shows "Best: 1" not "New best" (ST1)', tieText === 'Best: 1', tieText);

    // Genuine new best must still announce.
    await evalJs(`window.__stack.reset()`);
    await sleep(100);
    for (let n = 0; n < 2; n++) {
      // Two aligned drops -> height 2, a genuine new best over the seeded 1.
      for (let tries = 0; tries < 200; tries++) {
        s = await evalJs(`window.__stack.state()`);
        const cc = s.cur.x + s.cur.w / 2;
        const bc = s.below.x + s.below.w / 2;
        if (Math.abs(cc - bc) < 2) break;
        await sleep(8);
      }
      await evalJs(`window.__stack.drop()`);
      await sleep(30);
    }
    s = await evalJs(`window.__stack.state()`);
    check('stack: setup run reached height 2', s.height === 2 && s.best === 2, JSON.stringify({ height: s.height, best: s.best }));
    await evalJs(`window.__stack.endGame()`);
    await sleep(900);
    const winText = await evalJs(`document.getElementById('overlay-best').textContent`);
    check('stack: beating best announces "New best" (ST1)', /^New best: 2!/.test(winText), winText);

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'STACK SMOKE OK' : `STACK SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });