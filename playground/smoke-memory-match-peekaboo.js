// Headless smoke test for the 🫣 PEEKABOO easter egg in games/memory-match.
// Type "peekaboo" during a game -> free board peek (no +2 moves cost).
// Usage: node smoke-memory-match-peekaboo.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8822;
const CDP_PORT = 9252;
const GAME_URL = `http://127.0.0.1:${PORT}/games/memory-match/index.html`;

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
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/memory-match-peekaboo-profile',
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
    const typeKey = async (key) => {
      const kc = key.toUpperCase();
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: 'Key' + kc, windowsVirtualKeyCode: kc.charCodeAt(0) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: 'Key' + kc, windowsVirtualKeyCode: kc.charCodeAt(0) });
    };
    const typeWord = async (word) => { for (const ch of word) await typeKey(ch); };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exists', await evalJs(`!!window.__memoryMatch && typeof window.__memoryMatch.state === 'function'`));

    // 1. Partial word does nothing
    await typeWord('pee');
    check('partial word "pee" does not trigger peek', await evalJs(`
      window.__memoryMatch.state().peekUsed === false &&
      window.__memoryMatch.state().moves === 0 &&
      document.querySelectorAll('.card.peeking').length === 0`));

    // 2. Wrong letter mid-word resets progress
    await typeWord('peekab');
    await typeKey('X');
    await typeWord('oo');
    check('wrong letter mid-word resets the sequence', await evalJs(
      `window.__memoryMatch.state().peekUsed === false`));

    // 3. Full word triggers a FREE peek
    await typeWord('peekaboo');
    check('full "peekaboo" triggers peek', await evalJs(`
      window.__memoryMatch.state().peekUsed === true &&
      document.querySelectorAll('.card.peeking').length > 0`));
    check('peekaboo peek costs NO moves', await evalJs(
      `window.__memoryMatch.state().moves === 0`));
    check('peekaboo shows free-peek toast', await evalJs(
      `!document.getElementById('streak-toast').classList.contains('hidden') &&
       /peekaboo/i.test(document.getElementById('streak-toast').textContent)`));
    check('peek button disabled while peek active', await evalJs(
      `document.getElementById('peek-btn').disabled === true`));

    // 4. Peek auto-hides after PEEK_DURATION_MS (1300)
    await sleep(1600);
    check('peek cards hide again after duration', await evalJs(
      `document.querySelectorAll('.card.peeking').length === 0`));

    // 5. Re-typing the word after a used peek does nothing extra
    await typeWord('peekaboo');
    check('re-typing peekaboo after peek used is inert', await evalJs(
      `window.__memoryMatch.state().peekUsed === true && window.__memoryMatch.state().moves === 0`));

    // 6. Paid peek (button/hook) still costs +2 moves
    await evalJs(`window.__memoryMatch.restart(); window.__memoryMatch.peek();`);
    check('paid peek still costs +2 moves', await evalJs(
      `window.__memoryMatch.state().moves === 2 && window.__memoryMatch.state().peekUsed === true`));

    // 7. Restart clears the type buffer: partial before restart + tail after must not fire
    await evalJs(`window.__memoryMatch.restart();`);
    await typeWord('peekab');
    await evalJs(`window.__memoryMatch.restart();`);
    await typeWord('oo');
    check('restart clears typed buffer (peekab + oo does not fire)', await evalJs(
      `window.__memoryMatch.state().peekUsed === false`));
    await typeWord('peekaboo');
    check('word works again after restart', await evalJs(
      `window.__memoryMatch.state().peekUsed === true && window.__memoryMatch.state().moves === 0`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'MEMORY-MATCH PEEKABOO SMOKE OK' : `MEMORY-MATCH PEEKABOO SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });