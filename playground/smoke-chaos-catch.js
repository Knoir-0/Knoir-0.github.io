// Headless smoke test for Chaos Catch (games/chaos-catch).
// Usage: node smoke-chaos-catch.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8799;
const GAME_URL = `http://127.0.0.1:${PORT}/games/chaos-catch/index.html`;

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

// Deterministic catch: freeze ambient spawning, then drop the item right onto the paddle.
const CATCH_JS = `(() => {
  window.__chaosCatch.clearItems();
  window.__chaosCatch.setSpawnTimer(999);
  window.__chaosCatch.spawnNow(TTYPE, 240);
  window.__chaosCatch.setPaddleX(240);
})()`;

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9229', '--user-data-dir=/tmp/chaos-catch-smoke-profile',
    '--window-size=900,800', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson('http://127.0.0.1:9229/json'); break; } catch {}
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
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });
    // catch an item deterministically and return the state afterwards
    const catchOnce = async (type) => {
      await evalJs(CATCH_JS.replace('TTYPE', JSON.stringify(type)));
      await sleep(450);
      return evalJs(`window.__chaosCatch.state()`);
    };

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__chaosCatch`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('HUD shows 60s, score 0, rule Standard', await evalJs(
      `document.getElementById('time').textContent === '60' &&
       document.getElementById('score').textContent === '0' &&
       document.getElementById('rule').textContent === 'Standard'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('game is running', await evalJs(`window.__chaosCatch.state().running === true`));

    // 3. Free play runs (spawns + clock ticking)
    await sleep(1300);
    check('clock ticks and spawner runs', await evalJs(`(() => {
      const s = window.__chaosCatch.state();
      return s.running && s.timeLeft <= 60 && s.timeLeft >= 57; })()`));

    // 4. Deterministic catches
    const r1 = await catchOnce('star');
    check('star catch scores 1 and builds combo', r1 && r1.score === 1 && r1.combo === 1);
    const r2 = await catchOnce('star');
    check('second star catch scores 2, combo 2', r2 && r2.score === 2 && r2.combo === 2);
    const r3 = await catchOnce('gold');
    check('gold star scores 5 (combo x1 at 2)', r3 && r3.score === 7 && r3.combo === 3);
    const r4 = await catchOnce('star');
    check('3rd chain hit triggers x2 multiplier (+2)', r4 && r4.score === 9 && r4.combo === 4);
    const r5 = await catchOnce('bomb');
    check('bomb costs 5 points and resets combo', r5 && r5.score === 4 && r5.combo === 0);

    // 5. Missed star resets combo
    await evalJs(`window.__chaosCatch.clearItems()`);
    await catchOnce('star'); // combo -> 1
    await evalJs(`(() => {
      window.__chaosCatch.clearItems();
      window.__chaosCatch.setSpawnTimer(999);
      window.__chaosCatch.setPaddleX(20);
      window.__chaosCatch.spawnNow('star', 460); // far from paddle at x=20
    })()`);
    await sleep(1500);
    const r6 = await evalJs(`window.__chaosCatch.state()`);
    check('missed star resets combo to 0', r6 && r6.combo === 0 && r6.score === 5);

    // 6. Chaos rule mutation
    await evalJs(`(() => {
      window.__chaosCatch.setSpawnTimer(999);
      window.__chaosCatch.setRule('turbo');
    })()`);
    check('setRule swaps the active rule + HUD', await evalJs(
      `window.__chaosCatch.state().ruleId === 'turbo' &&
       document.getElementById('rule').textContent === 'Turbo Fall'`));
    // ruleTimer only advances in update(); fast-forward it via the test hook.
    await evalJs(`(() => {
      window.__chaosCatch.setTimeLeft(59); // keep clock safe
      window.__chaosCatch.setRuleTimer(0.05);
    })()`);
    await sleep(400);
    const mutated = await evalJs(`window.__chaosCatch.state()`);
    check('chaos mutates the rule on its own', mutated && mutated.running && mutated.ruleId !== 'turbo');

    // 7. End of round
    await evalJs(`window.__chaosCatch.setTimeLeft(0.05)`);
    await sleep(400);
    check('round ends when clock hits zero', await evalJs(`window.__chaosCatch.state().running === false`));
    check('game-over overlay appears', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    const scoreBeforeEnd = await evalJs(`window.__chaosCatch.state().score`);
    check('best saved to localStorage', await evalJs(
      `(() => { const b = parseInt(localStorage.getItem('chaosCatchBest_v1') || '0', 10);
         return b >= ${scoreBeforeEnd} && b > 0; })()`));
    check('best pill reflects saved best', await evalJs(
      `document.getElementById('best').textContent === localStorage.getItem('chaosCatchBest_v1')`));

    // 8. Restart from overlay
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('play again restarts a fresh round', await evalJs(
      `(() => { const s = window.__chaosCatch.state();
         return s.running && s.score === 0 && s.timeLeft > 55 && s.ruleId === 'standard'; })()`));
    await evalJs(`window.__chaosCatch.reset()`);
    check('reset stops the game and restores HUD', await evalJs(
      `(() => { const s = window.__chaosCatch.state();
         return !s.running && s.score === 0 && document.getElementById('time').textContent === '60'; })()`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'CHAOS CATCH SMOKE OK' : `CHAOS CATCH SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });