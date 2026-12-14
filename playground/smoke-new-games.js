// Headless smoke test for the three new games (Neon Tetris, Flappy Nebula, Synth Echo).
// Usage: node smoke-new-games.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8794;
const CDP_PORT = 9224;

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

async function openPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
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
  return { ws, send, evalJs, errors };
}

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, '--user-data-dir=/tmp/new-games-smoke-profile',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=800,900', 'about:blank',
  ], { stdio: 'ignore' });

  const results = [];
  const check = (name, ok, extra = '') => results.push({ name, ok, extra });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; } catch {}
    }
    if (!targets) throw new Error('CDP not reachable');
    const page = targets.find((t) => t.type === 'page');

    // ============ Neon Tetris ============
    {
      const { ws, send, evalJs, errors } = await openPage(page.webSocketDebuggerUrl);
      await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/tetris/index.html` });
      await sleep(1200);

      check('tetris: page loads without JS errors', errors.length === 0, errors.join(' | '));
      check('tetris: canvas present', await evalJs(`!!document.getElementById('board')`));
      check('tetris: overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));

      await evalJs(`document.getElementById('overlay-button').click()`);
      await sleep(300);
      check('tetris: overlay hides after start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));

      const key = (code, type = 'keydown') =>
        evalJs(`document.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', bubbles: true }))`);

      await key('ArrowLeft'); await key('ArrowRight'); await key('ArrowUp'); await key('KeyZ'); await key('KeyC');
      await sleep(200);
      for (let i = 0; i < 4; i++) { await key('Space'); await sleep(250); }
      const score = await evalJs(`parseInt(document.getElementById('score').textContent, 10)`);
      check('tetris: hard drops score points', score > 0, `score=${score}`);

      await key('KeyP');
      await sleep(200);
      check('tetris: pause shows overlay', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
      await evalJs(`document.getElementById('overlay-button').click()`);
      await sleep(200);
      check('tetris: resume hides overlay', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));

      // Soft drop + hold + let gravity run a bit.
      await key('ArrowDown'); await key('KeyC');
      await sleep(1500);
      check('tetris: no runtime errors during play', errors.length === 0, errors.join(' | '));
      check('tetris: HUD numeric', await evalJs(`/^\\d+$/.test(document.getElementById('level').textContent)`));
      ws.close();
    }

    // ============ Flappy Nebula ============
    {
      const { ws, send, evalJs, errors } = await openPage(page.webSocketDebuggerUrl);
      await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/flappy/index.html` });
      await sleep(1200);

      check('flappy: page loads without JS errors', errors.length === 0, errors.join(' | '));
      check('flappy: canvas present', await evalJs(`!!document.getElementById('board')`));

      await evalJs(`document.getElementById('overlay-button').click()`); // start -> ready overlay
      await sleep(200);
      const flap = () => evalJs(
        `document.getElementById('board').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`
      );
      await flap(); // ready -> playing
      await sleep(200);
      check('flappy: overlay hides on first flap', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));

      // Flap steadily for ~2.5s to stay airborne.
      for (let i = 0; i < 10; i++) { await flap(); await sleep(250); }
      check('flappy: survives 2.5s of flapping', errors.length === 0, errors.join(' | '));

      // Stop flapping -> should crash and show overlay.
      await sleep(2500);
      check('flappy: crash shows game-over overlay', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
      check('flappy: game-over title is Crashed', await evalJs(`/Crashed/.test(document.getElementById('overlay-title').textContent)`));

      // Restart works.
      await evalJs(`document.getElementById('overlay-button').click()`);
      await sleep(200);
      check('flappy: restart shows ready overlay', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
      ws.close();
    }

    // ============ Synth Echo ============
    {
      const { ws, send, evalJs, errors } = await openPage(page.webSocketDebuggerUrl);
      await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/simon/index.html` });
      await sleep(1200);

      check('simon: page loads without JS errors', errors.length === 0, errors.join(' | '));
      check('simon: 4 pads present', await evalJs(`document.querySelectorAll('.pad').length === 4`));
      check('simon: status Ready at boot', await evalJs(`document.getElementById('status').textContent === 'Ready'`));

      await evalJs(`document.getElementById('overlay-button').click()`);
      await sleep(300);
      check('simon: overlay hides and status is Watch', await evalJs(
        `document.getElementById('overlay').classList.contains('hidden') && document.getElementById('status').textContent === 'Watch'`
      ));
      check('simon: round counter shows 1', await evalJs(`document.getElementById('score').textContent === '1'`));

      // Wait for playback to finish -> Repeat.
      await sleep(1500);
      check('simon: transitions to Repeat', await evalJs(`document.getElementById('status').textContent === 'Repeat'`));

      // Press pads; if wrong the game ends, if right it advances. Either way no errors.
      for (let i = 0; i < 6; i++) {
        await evalJs(`document.querySelector('.pad[data-pad="0"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
        await sleep(350);
        const over = await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`);
        if (over) break;
      }
      check('simon: pad presses cause no JS errors', errors.length === 0, errors.join(' | '));
      const status = await evalJs(`document.getElementById('status').textContent`);
      check('simon: sane status after presses', ['Repeat', 'Watch', 'Nice', 'Over'].includes(status), `status=${status}`);
      ws.close();
    }

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'SMOKE OK' : `SMOKE FAILED (${failed})`);
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });