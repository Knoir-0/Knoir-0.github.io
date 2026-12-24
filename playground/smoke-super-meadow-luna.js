// Headless smoke test for the 🌙 LUNA MODE easter egg in games/super-meadow.
// Type "LUNA" during play -> moon gravity (floaty jumps, gentle falls), persists across reloads.
// Usage: node smoke-super-meadow-luna.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8831;
const CDP_PORT = 9262;
const GAME_URL = `http://127.0.0.1:${PORT}/games/super-meadow/index.html`;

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
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/super-meadow-luna-profile',
    '--window-size=1000,800', 'about:blank',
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
    await sleep(900);

    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exists', await evalJs(`!!window.__meadow && typeof window.__meadow.state === 'function'`));

    // 1. Luna off at boot (fresh profile)
    check('luna mode off at boot', await evalJs(`window.__meadow.luna() === false`));

    // 2. Start a game
    await evalJs(`window.__meadow.start();`);
    await sleep(200);
    check('game is playing', await evalJs(`window.__meadow.state().state === 'playing'`));

    // 3. Partial word does nothing
    await typeWord('LUN');
    check('partial word "LUN" does not trigger luna', await evalJs(`window.__meadow.luna() === false`));

    // 4. Wrong letter mid-word resets progress: LUNB resets at B, so trailing
    //    "AN" must NOT fire, and the full word must work again afterwards.
    await typeWord('LUNB');
    await typeKey('A');
    await typeKey('N');
    check('wrong letter resets the sequence (LUNB+A+N inert)', await evalJs(`window.__meadow.luna() === false`));

    // 5. Full word toggles LUNA MODE on
    await typeWord('LUNA');
    check('full "LUNA" triggers luna mode after reset', await evalJs(`window.__meadow.luna() === true`));
    check('luna banner shown', await evalJs(`/LUNA MODE/.test(window.__meadow.state().banner || '')`));
    check('gravity lowered in luna mode', await evalJs(`Math.abs(window.__meadow.grav() - 2200 * 0.42) < 1`));

    // 6. Physics are actually floaty: jump under luna and sample terminal fall speed
    const normalJumpSample = await evalJs(`(async () => {
      function sample() {
        return new Promise((resolve) => {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
          const t0 = performance.now();
          function tick() {
            const p = window.__meadow.player();
            if (p && !p.onGround && p.vy > 0 && performance.now() - t0 > 500) { resolve(p.vy); return; }
            if (performance.now() - t0 > 2500) { resolve(-999); return; }
            requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
      }
      return await sample();
    })()`);
    check('luna fall speed capped gentle (vy <= 450 during fall)', normalJumpSample > 0 && normalJumpSample <= 450, 'vy=' + normalJumpSample);

    // 7. Toggle back off restores gravity
    await typeWord('LUNA');
    check('re-typing LUNA toggles luna off', await evalJs(`window.__meadow.luna() === false && window.__meadow.grav() === 2200`));

    // 8. Persistence: turn on, reload, still on
    await typeWord('LUNA');
    check('luna on before reload', await evalJs(`window.__meadow.luna() === true`));
    await send('Page.navigate', { url: GAME_URL });
    await sleep(900);
    check('luna persists across reload (localStorage)', await evalJs(`window.__meadow.luna() === true`));
    check('persisted luna uses lowered gravity', await evalJs(`Math.abs(window.__meadow.grav() - 2200 * 0.42) < 1`));

    // 9. setLuna hook keeps state consistent
    await evalJs(`window.__meadow.setLuna(false);`);
    check('setLuna(false) turns luna off', await evalJs(`window.__meadow.luna() === false && window.__meadow.grav() === 2200`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'SUPER-MEADOW LUNA SMOKE OK' : `SUPER-MEADOW LUNA SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });