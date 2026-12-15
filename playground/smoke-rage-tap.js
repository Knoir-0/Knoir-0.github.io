// Headless smoke test for Rage Tap (games/rage-tap).
// Usage: node smoke-rage-tap.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8800;
const CDP = 9230;
const GAME_URL = `http://127.0.0.1:${PORT}/games/rage-tap/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/rage-tap-smoke-profile',
    '--window-size=900,800', 'about:blank',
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
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__rageTap`));
    check('overlay visible at boot', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('HUD shows 45s, score 0', await evalJs(
      `document.getElementById('time').textContent === '45' &&
       document.getElementById('score').textContent === '0'`));
    check('back link intact', await evalJs(
      `!!document.querySelector('a.back-link[href="../../index.html"]')`));

    // 2. Start via button
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(300);
    check('overlay hides on start', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('game is running', await evalJs(`window.__rageTap.state().running === true`));

    // 3. Clock ticks
    await sleep(1200);
    check('clock ticks down from 45', await evalJs(`(() => {
      const t = window.__rageTap.state().timeLeft;
      return t <= 45 && t >= 42; })()`));

    // 4. Deterministic hit: pin the orb, freeze its idle panic, tap dead-center.
    await evalJs(`(() => {
      window.__rageTap.setDecoyTimer(999);
      window.__rageTap.clearDecoys();
      window.__rageTap.setOrb(240, 180);
      window.__rageTap.tap(240, 180);
    })()`);
    let s = await evalJs(`window.__rageTap.state()`);
    check('hit scores 1, streak 1, hits counted', s.score === 1 && s.streak === 1 && s.hits === 1 && s.clicks === 1);
    await sleep(150); // let the orb actually move after the hit impulse
    check('orb fled after being hit', await evalJs(`(() => {
      const o = window.__rageTap.state().orb;
      return Math.hypot(o.x - 240, o.y - 180) > 5; })()`));
    check('taunt reacted to hit', await evalJs(`document.getElementById('taunt').textContent !== 'ready?'`));

    // 5. Deterministic fake decoy penalty
    await evalJs(`(() => {
      window.__rageTap.setOrb(60, 60);
      window.__rageTap.clearDecoys();
      window.__rageTap.spawnDecoyNow(300, 250);
      window.__rageTap.tap(300, 250);
    })()`);
    s = await evalJs(`window.__rageTap.state()`);
    check('fake decoy click costs 3 (floor 0) and resets streak', s.score === 0 && s.streak === 0);
    check('fake taunt shown', /fake|tricked|giggle|oops|checked/i.test(await evalJs(`document.getElementById('taunt').textContent`)));

    // 6. Score builds again via a real hit
    await evalJs(`(() => {
      window.__rageTap.setOrb(240, 180);
      window.__rageTap.tap(240, 180);
    })()`);
    s = await evalJs(`window.__rageTap.state()`);
    check('second hit scores +1', s.score === 1 && s.hits === 2);

    // 7. Miss counts clicks but not hits
    await evalJs(`(() => {
      window.__rageTap.setOrb(60, 60);
      window.__rageTap.tap(440, 330); // far corner — pure miss
    })()`);
    s = await evalJs(`window.__rageTap.state()`);
    check('miss increments clicks only', s.clicks === 4 && s.hits === 2, JSON.stringify({ clicks: s.clicks, hits: s.hits }));

    // 8. Orb shrinks as hits accumulate (frustration meter)
    await sleep(120); // let update() recompute the radius
    const rNow = await evalJs(`window.__rageTap.state().orb.r`);
    check('orb radius shrank with hits (22 -> ~21.5)', rNow > 21 && rNow < 22, 'r=' + rNow);

    // 9. End of round
    await evalJs(`window.__rageTap.setTimeLeft(0.05)`);
    await sleep(400);
    check('round ends when clock hits zero', await evalJs(`window.__rageTap.state().running === false`));
    check('game-over overlay appears', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('best saved to localStorage', await evalJs(
      `(() => { const b = parseInt(localStorage.getItem('rageTapBest_v1') || '0', 10);
         return b >= 1; })()`));
    check('best pill reflects saved best', await evalJs(
      `document.getElementById('best').textContent === localStorage.getItem('rageTapBest_v1')`));
    check('overlay reports accuracy', await evalJs(
      `document.getElementById('overlay-text').textContent.includes('accuracy') &&
       document.getElementById('overlay-text').textContent.includes('(2/4 taps)')`));

    // 10. Restart from overlay
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(200);
    check('play again restarts a fresh round', await evalJs(
      `(() => { const s = window.__rageTap.state();
         return s.running && s.score === 0 && s.timeLeft > 43 && s.clicks === 0; })()`));
    await evalJs(`window.__rageTap.reset()`);
    check('reset stops the game and restores HUD', await evalJs(
      `(() => { const s = window.__rageTap.state();
         return !s.running && s.score === 0 && document.getElementById('time').textContent === '45'; })()`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'RAGE TAP SMOKE OK' : `RAGE TAP SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });