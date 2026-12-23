// Headless smoke test for the SUPER NOVA easter egg in games/comet-catcher.
// Usage: node smoke-comet-nova.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8820;
const CDP_PORT = 9250;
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

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/comet-nova-smoke-profile',
    '--window-size=900,800', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; } catch {}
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
    // Real keydown via CDP so the document/window listeners see genuine events.
    const typeKey = async (key, code) => {
      const kc = key.toUpperCase();
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: code || ('Key' + kc), windowsVirtualKeyCode: kc.charCodeAt(0) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: code || ('Key' + kc), windowsVirtualKeyCode: kc.charCodeAt(0) });
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    // 1. Boot clean
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposes nova API', await evalJs(
      `!!window.__cometCatcher && typeof window.__cometCatcher.nova === 'function' &&
       typeof window.__cometCatcher.novaActive === 'function'`));

    // 2. Start the game
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('game running before typing', await evalJs(`window.__cometCatcher.state().running === true`));

    // 3. Partial word does nothing
    for (const k of ['N', 'O', 'V']) await typeKey(k);
    check('partial word NOV does not activate', await evalJs(`window.__cometCatcher.state().novaT === 0`));

    // 4. Wrong letter resets the sequence (and a fresh N restarts it)
    await typeKey('X');
    for (const k of ['O', 'V']) await typeKey(k); // after reset these match nothing
    check('wrong letter resets sequence (X kills NOV)', await evalJs(`window.__cometCatcher.state().novaT === 0`));
    for (const k of ['N', 'O', 'V', 'A']) await typeKey(k);
    check('full N-O-V-A activates SUPER NOVA', await evalJs(`window.__cometCatcher.state().novaT > 4`));

    // 5. Re-completing the word while active is a no-op (timer not refreshed)
    const t1 = await evalJs(`window.__cometCatcher.state().novaT`);
    await sleep(400);
    for (const k of ['N', 'O', 'V', 'A']) await typeKey(k);
    const t2 = await evalJs(`window.__cometCatcher.state().novaT`);
    check('re-typing while active does not refresh timer', t2 < t1, `t1=${t1} t2=${t2}`);

    // 6. During nova, a shard is vaporized: +3 score, combo up, no life lost
    await evalJs(`(() => {
      window.__cometCatcher.clearItems();
      window.__cometCatcher.setSpawnTimer(999);
      window.__cometCatcher.spawnNow('shard', 240);
      window.__cometCatcher.setNetX(240);
    })()`);
    await sleep(400);
    const r6 = await evalJs(`window.__cometCatcher.state()`);
    check('nova zap: shard scores +3 without losing a life', r6 && r6.score === 3 && r6.lives === 3 && r6.combo === 1,
      r6 ? `score=${r6.score} lives=${r6.lives} combo=${r6.combo}` : 'null');

    // 7. Nova decays on its own after ~5s
    await sleep(5200);
    check('nova expires after ~5s', await evalJs(`window.__cometCatcher.state().novaT === 0`));

    // 8. After nova, shards hurt again
    await evalJs(`(() => {
      window.__cometCatcher.clearItems();
      window.__cometCatcher.setSpawnTimer(999);
      window.__cometCatcher.spawnNow('shard', 240);
      window.__cometCatcher.setNetX(240);
    })()`);
    await sleep(400);
    const r8 = await evalJs(`window.__cometCatcher.state()`);
    check('post-nova shard costs a life again', r8 && r8.lives === 2 && r8.score === 3,
      r8 ? `lives=${r8.lives} score=${r8.score}` : 'null');

    // 9. New game clears nova state
    await evalJs(`window.__cometCatcher.nova()`);
    check('hook nova() activates outside typing flow', await evalJs(`window.__cometCatcher.novaActive()`));
    await evalJs(`document.getElementById('overlay-button').click()`);
    await evalJs(`window.__cometCatcher.reset()`);
    await evalJs(`window.__cometCatcher.start ? window.__cometCatcher.start() : null`);
    check('nova cleared on reset+restart', await evalJs(
      `window.__cometCatcher.state().novaT === 0 && window.__cometCatcher.state().running === true`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'COMET NOVA SMOKE OK' : `COMET NOVA SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });