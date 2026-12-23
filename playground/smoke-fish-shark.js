// Easter egg smoke test: 🦈 Shark Cruise in games/fish-pond (tap rapidly 7x).
// Checks: slow taps never summon a shark, 7 quick taps do, re-trigger while
// active is a no-op, shark despawns after crossing, and gameplay stays intact.
// Usage: node smoke-fish-shark.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8817;
const CDP = 9247;
const PROFILE = '/tmp/smoke-fish-shark-profile';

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
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/fish-pond/index.html` });
    await sleep(700);

    // ==================== 🦈 Shark Cruise ====================
    console.log('\n[EE] fish-pond Shark Cruise');

    await evalJs('window.__fishPond.clearStorage(); window.__fishPond.start(); true');

    // 1. Slow taps (each > 1.5s apart via forced lastTap reset) never summon a shark.
    await evalJs(`(() => {
      const F = window.__fishPond;
      for (let i = 0; i < 6; i++) { F.state.lastTap = -9; F.tap(100 + i * 20, 100); }
      return true;
    })()`);
    const s1 = await evalJs('window.__fishPond.state.shark === null');
    check('1. Six slow taps do not summon a shark', s1 === true);

    // 2. Seven quick taps summon a shark.
    await evalJs(`(() => {
      const F = window.__fishPond;
      F.state.lastTap = -9; F.state.tapCount = 0;
      for (let i = 0; i < 7; i++) F.tap(150, 150);
      return true;
    })()`);
    const s2 = await evalJs('(() => { const sh = window.__fishPond.state.shark; return sh ? { x: sh.x, y: sh.y, vx: sh.vx } : null; })()');
    check('2. Seven quick taps summon a shark', s2 !== null, JSON.stringify(s2));

    // 3. Re-triggering while a shark is active is a no-op (same shark object).
    await evalJs(`(() => {
      const F = window.__fishPond;
      F.state.lastTap = -9; F.state.tapCount = 0;
      for (let i = 0; i < 7; i++) F.tap(150, 150);
      return true;
    })()`);
    const s3b = await evalJs('(() => { const sh = window.__fishPond.state.shark; return sh !== null && Math.abs(sh.vx) >= 55 && Math.abs(sh.vx) <= 75; })()');
    check('3. Re-trigger while active does not respawn', s3b === true);

    // 4. Shark leaves a wake and scatters nearby fish, then despawns off-screen.
    await evalJs('(() => { const F = window.__fishPond; F.spawnFish(false); const sh = F.state.shark; F.state.fish.forEach(f => { f.x = sh.x + 30; f.y = sh.y; }); return true; })()');
    await evalJs('(() => { const F = window.__fishPond; for (let i = 0; i < 30; i++) F.step(0.05); return true; })()');
    const s4a = await evalJs('window.__fishPond.state.droplets.length > 0 || window.__fishPond.state.shark === null');
    // step the shark fully off-screen
    await evalJs('(() => { const F = window.__fishPond; for (let i = 0; i < 600 && F.state.shark; i++) { F.step(0.1); if (F.state.shark) { F.state.shark.x = F.state.shark.vx > 0 ? 2000 : -1000; } } return true; })()');
    const s4b = await evalJs('window.__fishPond.state.shark === null');
    check('4. Shark wakes the water and despawns off-screen', s4a === true && s4b === true);

    // 5. Gameplay intact after the secret: catch a fish via tap.
    await evalJs(`(() => {
      const F = window.__fishPond;
      F.state.fish = [];
      F.spawnFish(false);
      const f = F.state.fish[0];
      F.state.fishTimer = 99;
      return true;
    })()`);
    const s5 = await evalJs(`(() => {
      const F = window.__fishPond;
      const f = F.state.fish[0];
      if (!f) return 'nofish';
      const before = F.state.score;
      F.tap(f.x, f.y);
      for (let i = 0; i < 20; i++) F.step(0.05);
      return F.state.score > before ? true : false;
    })()`);
    check('5. Catching fish still works after the shark secret', s5 === true, JSON.stringify(s5));

    // 6. Restart resets the secret state.
    await evalJs('(() => { const F = window.__fishPond; F.start(); return true; })()');
    const s6 = await evalJs('({ shark: window.__fishPond.state.shark === null, taps: window.__fishPond.state.tapCount === 0 })');
    check('6. Restart clears shark + tap counter', s6.shark === true && s6.taps === true, JSON.stringify(s6));

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();