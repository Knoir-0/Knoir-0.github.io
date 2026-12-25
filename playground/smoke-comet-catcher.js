// Headless smoke test for Comet Catcher (games/comet-catcher).
// Usage: node smoke-comet-catcher.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8799;
const GAME_URL = `http://127.0.0.1:${PORT}/games/comet-catcher/index.html`;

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

// Deterministic catch: freeze ambient spawning, then drop the item right onto the net.
const CATCH_JS = (type) => `(() => {
  window.__cometCatcher.clearItems();
  window.__cometCatcher.setSpawnTimer(999);
  window.__cometCatcher.spawnNow('${type}', 240);
  window.__cometCatcher.setNetX(240);
})()`;

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9229', '--user-data-dir=/tmp/comet-catcher-smoke-profile',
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
    const results = [];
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
    const check = (name, ok, extra) => results.push({ name, ok: !!ok, extra });
    const catchOnce = async (type) => {
      await evalJs(CATCH_JS(type));
      await sleep(350);
      return evalJs(`window.__cometCatcher.state()`);
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__cometCatcher`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('HUD shows score 0 and 3 lives', await evalJs(
      `document.getElementById('score').textContent === '0' &&
       document.getElementById('lives').textContent === '\\u2764\\u2764\\u2764'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('game is running', await evalJs(`window.__cometCatcher.state().running === true`));

    // 3. Free play runs (spawner + survival clock ticking)
    await sleep(1300);
    check('survival clock ticks and spawner runs', await evalJs(`(() => {
      const s = window.__cometCatcher.state();
      return s.running && s.elapsed >= 1; })()`));

    // 4. Deterministic catches
    const r1 = await catchOnce('mote');
    check('mote catch scores 1 and builds combo', r1 && r1.score === 1 && r1.combo === 1);
    const r2 = await catchOnce('mote');
    check('second mote scores 2, combo 2', r2 && r2.score === 2 && r2.combo === 2);
    const r3 = await catchOnce('gold');
    check('gold mote scores 5 (x1 multiplier at combo 2)', r3 && r3.score === 7 && r3.combo === 3);
    // Build combo to 5 to trigger x2 multiplier (applied after combo increments).
    for (let i = 0; i < 2; i++) await catchOnce('mote'); // combo -> 5
    const r5 = await catchOnce('mote');
    check('combo chain hits x2 multiplier', r5 && r5.score === 12 && r5.combo === 6,
      r5 ? `score=${r5.score} combo=${r5.combo}` : 'null');

    // 5. Missed mote resets combo
    await evalJs(`(() => {
      window.__cometCatcher.clearItems();
      window.__cometCatcher.setSpawnTimer(999);
      window.__cometCatcher.setNetX(20);
      window.__cometCatcher.spawnNow('mote', 460); // far from net at x=20
    })()`);
    await sleep(1500);
    const r6 = await evalJs(`window.__cometCatcher.state()`);
    check('missed mote resets combo to 0', r6 && r6.combo === 0 && r6.score === 12);

    // 6. Shard costs a life, not points
    const r7 = await catchOnce('shard');
    check('shard costs one life and resets combo', r7 && r7.lives === 2 && r7.combo === 0 && r7.score === 12,
      r7 ? `lives=${r7.lives}` : 'null');
    check('lives HUD reflects damage', await evalJs(
      `document.getElementById('lives').textContent === '\\u2764\\u2764\\u00b7'`));

    // 7. Last shard ends the round and saves best
    await evalJs(`window.__cometCatcher.setLives(1)`);
    const r8 = await catchOnce('shard');
    check('final shard ends the round', r8 && r8.running === false);
    check('game-over overlay appears', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay reports score and best', await evalJs(
      `/scored 12 points/.test(document.getElementById('overlay-text').textContent)`));
    check('best saved to localStorage', await evalJs(
      `parseInt(localStorage.getItem('cometCatcherBest_v1') || '0', 10) >= 12`));
    check('best pill reflects saved best', await evalJs(
      `document.getElementById('best').textContent === localStorage.getItem('cometCatcherBest_v1')`));

    // 8. Restart from overlay
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('catch again restarts a fresh round', await evalJs(
      `(() => { const s = window.__cometCatcher.state();
         return s.running && s.score === 0 && s.lives === 3; })()`));
    await evalJs(`window.__cometCatcher.reset()`);
    check('reset stops the game and restores HUD', await evalJs(
      `(() => { const s = window.__cometCatcher.state();
         return !s.running && s.score === 0 &&
           document.getElementById('lives').textContent === '\\u2764\\u2764\\u2764'; })()`));

    // 9. BP-2 regression: stuck keys after blur + shifted letter keys
    await evalJs(`window.__cometCatcher.reset()`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))`);
    check('ArrowLeft sets keys.left', await evalJs(`window.__cometCatcher.state().keys.left === true`));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('blur'))`);
    check('window blur clears latched keys (BP-2)', await evalJs(
      `window.__cometCatcher.state().keys.left === false &&
       window.__cometCatcher.state().keys.right === false`));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'A' }))`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'D' }))`);
    check('uppercase A/D still steer (Shift/Caps Lock)', await evalJs(
      `window.__cometCatcher.state().keys.left === true &&
       window.__cometCatcher.state().keys.right === true`));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keyup', { key: 'A' }))`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keyup', { key: 'D' }))`);
    check('uppercase A/D keyup releases (BP-2)', await evalJs(
      `window.__cometCatcher.state().keys.left === false &&
       window.__cometCatcher.state().keys.right === false`));

    // 10. BUG-CC-1 regression: OS key-repeat guard on keydown
    await evalJs(`(() => {
      window.__cometCatcher.reset();
      window.__cometCatcher.start();
      window.__cometCatcher.clearItems();
      window.__cometCatcher.setSpawnTimer(999);
    })()`);
    await evalJs(CATCH_JS('mote')); // score 1 so resets would be observable
    await sleep(350);
    // Start a NOVA sequence: fresh n, o, v (all non-repeat)
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o' }))`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }))`);
    // OS auto-repeat on 'a' must NOT complete the sequence
    await evalJs(`(() => {
      for (let i = 0; i < 5; i++)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', repeat: true }));
    })()`);
    check('repeat keydown does not complete NOVA sequence (BUG-CC-1)', await evalJs(
      `window.__cometCatcher.novaActive() === false`));
    // A fresh 'a' still completes it
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))`);
    check('fresh keydown still completes NOVA sequence', await evalJs(
      `window.__cometCatcher.novaActive() === true`));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' }))`);
    // Held arrow: initial keydown latches, repeats ignored but do not clear
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))`);
    await evalJs(`(() => {
      for (let i = 0; i < 5; i++)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', repeat: true }));
    })()`);
    check('held arrow keeps steering through repeats', await evalJs(
      `window.__cometCatcher.state().keys.left === true`));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }))`);
    check('repeat keydowns never reset score or lives', await evalJs(
      `(() => { const s = window.__cometCatcher.state(); return s.running && s.score >= 1 && s.lives === 3; })()`));
    await evalJs(`window.__cometCatcher.reset()`);

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'COMET CATCHER SMOKE OK' : `COMET CATCHER SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });