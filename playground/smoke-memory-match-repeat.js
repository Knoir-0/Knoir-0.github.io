// BUG-MEM-1 regression smoke: memory-match keydown guards vs OS key repeat.
// - Holding 'r' must NOT re-run init() (board/score/matches wiped ~30x/s).
// - Holding 'm' must NOT flip mute ~30x/s (localStorage write per flip).
// Fresh (non-repeat) 'r'/'m' must still work.
// Usage: node smoke-memory-match-repeat.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8823;
const CDP_PORT = 9253;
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
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/memory-match-repeat-profile',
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
    const repeatKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, autoRepeat: true });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };
    const realKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    check('page loads without JS errors', errors.length === 0, errors.join(' | '));

    // Flip two cards to get moves/matches activity for the restart check.
    await evalJs(`window.__memoryMatch.clickCard(window.__memoryMatch.cards().find(c => c.symbol === window.__memoryMatch.cards()[0].symbol && false) ? 0 : 0)`);
    // Simpler: click first card + its known pair via cards() symbols.
    await evalJs(`(function(){
      var cs = window.__memoryMatch.cards();
      var a = cs[0];
      var pair = cs.find(function(c, i){ return i !== 0 && c.symbol === a.symbol; });
      window.__memoryMatch.clickCard(0);
      window.__memoryMatch.clickCard(pair.index);
    })()`);
    await sleep(400);
    var st0 = await evalJs('window.__memoryMatch.state()');
    check('two-card click registers a move', st0.moves >= 1, `moves=${st0.moves}`);

    // 1. Holding R (auto-repeat) must not reset moves/matches.
    for (let i = 0; i < 5; i++) await repeatKey('r', 'KeyR', 82);
    await sleep(200);
    var st1 = await evalJs('window.__memoryMatch.state()');
    check('repeat R does not reset moves', st1.moves === st0.moves, `moves ${st0.moves} -> ${st1.moves}`);
    check('repeat R does not reset matches', st1.matches === st0.matches, `matches ${st0.matches} -> ${st1.matches}`);

    // 2. Holding M (auto-repeat) must not flip mute repeatedly.
    var mutedBefore = await evalJs('window.__memoryMatch.state().muted');
    for (let i = 0; i < 5; i++) await repeatKey('m', 'KeyM', 77);
    await sleep(200);
    var mutedAfter = await evalJs('window.__memoryMatch.state().muted');
    check('repeat M does not change muted state', mutedAfter === mutedBefore, `muted ${mutedBefore} -> ${mutedAfter}`);

    // 3. Fresh M still toggles mute (and persists).
    await realKey('m', 'KeyM', 77);
    await sleep(150);
    var mutedFresh = await evalJs('window.__memoryMatch.state().muted');
    check('fresh M toggles mute', mutedFresh !== mutedBefore, `muted ${mutedBefore} -> ${mutedFresh}`);
    var persisted = await evalJs(`localStorage.getItem('memory-match-muted')`);
    check('fresh M persists mute', persisted === (mutedFresh ? '1' : '0'), `persisted=${persisted}`);
    await realKey('m', 'KeyM', 77); // restore

    // 4. Fresh R still restarts (moves back to 0).
    await realKey('r', 'KeyR', 82);
    await sleep(300);
    var st2 = await evalJs('window.__memoryMatch.state()');
    check('fresh R restarts the game', st2.moves === 0 && st2.matches === 0, `moves=${st2.moves} matches=${st2.matches}`);

    // 5. Repeat guard also covers egg letters: repeat 'p' must not feed PEEKABOO buffer.
    await evalJs(`window.__memoryMatch.restart()`);
    for (let i = 0; i < 12; i++) await repeatKey('p', 'KeyP', 80);
    await sleep(200);
    var st3 = await evalJs('window.__memoryMatch.state()');
    check('repeat P does not trigger peekaboo', st3.peekUsed === false && st3.moves === 0, `peekUsed=${st3.peekUsed}`);

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'MEMORY-MATCH REPEAT SMOKE OK' : `MEMORY-MATCH REPEAT SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });