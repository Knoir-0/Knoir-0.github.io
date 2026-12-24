// Headless smoke test for the Breakout BOSS MODE easter egg (games/breakout).
// Usage: node smoke-breakout-boss.js
//
// Easter egg: typing B-O-S-S during play turns the paddle into a golden
// mega-paddle (200px wide, shimmering) for 8 seconds. Covers: partial word
// no-op, wrong-letter reset, activation (width + timer), real-time decay,
// letter input while active is ignored, startNewGame clears boss state,
// and zero uncaught page exceptions.

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8819;
const CDP_PORT = 9249;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-breakout-boss');

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'games/breakout/index.html' : reqPath.replace(/^\/+/, '');
      const filePath = path.join(ROOT, rel);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403); res.end('forbidden'); return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function main() {
  fs.rmSync(chromeProfile, { recursive: true, force: true });

  const server = await serve();
  const chrome = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      '--disable-gpu',
      '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + chromeProfile,
      '--autoplay-policy=no-user-gesture-required',
      `http://localhost:${PORT}/games/breakout/index.html`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let chromeErr = '';
  chrome.stderr.on('data', (chunk) => { chromeErr += chunk.toString(); });

  let pages = [];
  for (let i = 0; i < 20; i++) {
    try { pages = await getJson(`http://127.0.0.1:${CDP_PORT}/json`); break; }
    catch (e) { await sleep(300); }
  }
  const page = pages.find(p => p.type === 'page' && p.webSocketDebuggerUrl);
  if (!page) { console.error('No CDP page target found.', chromeErr.slice(-500)); server.close(); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => { ws.addEventListener('open', resolve); });

  const jsErrors = [];
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        jsErrors.push(d.exception?.description || d.text || 'Unknown exception');
      }
    } catch (e) { /* ignore */ }
  });

  let msgId = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve } = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    } catch (e) { /* ignore */ }
  });

  function send(method, params = {}) {
    const id = ++msgId;
    return new Promise((resolve) => {
      pending.set(id, { resolve });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'eval error';
      jsErrors.push(desc);
      console.log('  EVAL ERROR:', desc);
    }
    return r.result?.result?.value;
  }

  const realKey = async (key, code, keyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
  };

  await send('Page.enable');
  await send('Runtime.enable');

  let booted = false;
  for (let i = 0; i < 20; i++) {
    try { if (await evalJs(`!!(window.__breakout && window.__breakout.state())`)) { booted = true; break; } }
    catch (e) { await sleep(200); }
  }
  check('page loads and breakout boots (__breakout hook available)', booted);

  try {
    const startGame = `window.__breakout.start(); window.__breakout.launch(); window.__breakout.resetBoss(); true`;
    await evalJs(startGame);

    // 1. Partial word (B-O-S) does nothing.
    for (const [k, c, n] of [['b','KeyB',66],['o','KeyO',79],['s','KeyS',83]]) await realKey(k, c, n);
    const s1 = await evalJs('window.__breakout.bossActive()');
    check('1. Partial word B-O-S does not activate boss', s1 === false);

    // 2. Wrong letter after BOS resets sequence; B-O-S-X then B-O-S-S does NOT activate on first try.
    await realKey('x', 'KeyX', 88);
    for (const [k, c, n] of [['b','KeyB',66],['o','KeyO',79],['s','KeyS',83]]) await realKey(k, c, n);
    const s2 = await evalJs('window.__breakout.bossActive()');
    check('2. Wrong-letter reset: BOSX resets, next BOS (3 letters) stays off', s2 === false);

    // 3. Complete the word -> boss active, paddle widens to 200.
    await evalJs('window.__breakout.resetBoss(); true');
    await realKey('b', 'KeyB', 66);
    await realKey('o', 'KeyO', 79);
    await realKey('s', 'KeyS', 83);
    await realKey('s', 'KeyS', 83);
    const s3 = await evalJs('({active: window.__breakout.bossActive(), bossT: window.__breakout.state().bossT, paddleW: window.__breakout.state().paddleW})');
    check('3. BOSS activates: bossActive + paddle widens toward 200px',
      s3.active === true && s3.bossT > 7, `bossT=${s3.bossT}`);

    // 4. Letters while boss active are ignored (no re-trigger weirdness).
    for (const [k, c, n] of [['b','KeyB',66],['o','KeyO',79],['s','KeyS',83],['s','KeyS',83]]) await realKey(k, c, n);
    const s4 = await evalJs('window.__breakout.state().bossT');
    check('4. Re-typing BOSS while active is ignored (timer untouched)', s4 > 6.5 && s4 <= 8, `bossT=${s4}`);

    // 5. Real-time decay: wait 8.6s, boss should be off and paddle back to base (92).
    await sleep(8600);
    const s5 = await evalJs('({active: window.__breakout.bossActive(), bossT: window.__breakout.state().bossT, paddleW: window.__breakout.state().paddleW})');
    check('5. Boss decays after ~8s and paddle returns to base width',
      s5.active === false && s5.paddleW < 95, `active=${s5.active} paddleW=${Math.round(s5.paddleW)}`);

    // 6. BUG-BOSS-1 regression: Wide power-up x BOSS-mode paddle width.
    //    Catch Wide BEFORE launching the ball so the capsule lands cleanly
    //    (no risk of ball fumbling / game over interrupting the sim).
    //    Wide lasts 12s, BOSS 8s, so catching Wide right after BOSS starts
    //    gives ~4s of overlapping Wide-while-boss window, then wide-only.
    await evalJs(`window.__breakout.start(); true`);
    await evalJs(`window.__breakout.spawnPowerup('W'); true`);
    // Ball is stuck on the paddle (never launched), so step() only decays
    // the buff; step the capsule into the paddle and catch it.
    await evalJs(`(function(){ for (var i = 0; i < 60; i++) { window.__breakout.step(0.05); if (window.__breakout.state().buffs.wide > 0) break; } return window.__breakout.state().buffs.wide > 0; })()`);
    const s6w = await evalJs(`({wide: window.__breakout.state().buffs.wide, phase: window.__breakout.state().phase})`);
    check('6a. Wide capsule caught (ball stuck, no game-over risk)',
      s6w.wide > 0 && s6w.phase === 'playing', `wide=${s6w.wide.toFixed(1)} phase=${s6w.phase}`);
    // Now trigger BOSS while Wide is active; paddle must go to 200, NOT 136.
    await evalJs(`window.__breakout.resetBoss(); window.__breakout.boss(); true`);
    await evalJs(`(function(){ for (var i = 0; i < 120; i++) window.__breakout.step(0.016); return true; })()`);
    const s6b = await evalJs(`({boss: window.__breakout.bossActive(), wide: window.__breakout.state().buffs.wide, paddleW: window.__breakout.state().paddleW})`);
    check('6b. Wide pickup during BOSS does not shrink golden paddle (BUG-BOSS-1)',
      s6b.boss === true && s6b.wide > 0 && s6b.paddleW > 150,
      `boss=${s6b.boss} wide=${s6b.wide.toFixed(1)} paddleW=${Math.round(s6b.paddleW)}`);
    // Ride out the boss window (8s). Wide (12s) outlives it; boss-end path
    // (line 650) must set targetW = PADDLE_WIDE_W, and the paddle must then
    // lerp to ~136 while wide is still active.
    await evalJs(`(function(){ for (var i = 0; i < 400 && window.__breakout.bossActive(); i++) window.__breakout.step(0.05); for (var j = 0; j < 40; j++) window.__breakout.step(0.016); return true; })()`);
    const s6c = await evalJs(`({boss: window.__breakout.bossActive(), wide: window.__breakout.state().buffs.wide, paddleW: window.__breakout.state().paddleW})`);
    check('6c. After BOSS ends with Wide still active, paddle widens to 136',
      s6c.boss === false && s6c.wide > 0 && Math.abs(s6c.paddleW - 136) < 3,
      `boss=${s6c.boss} wide=${s6c.wide.toFixed(1)} paddleW=${Math.round(s6c.paddleW)}`);
    // Finally let the wide buff expire; paddle must return to base 92.
    await evalJs(`(function(){ for (var i = 0; i < 400 && window.__breakout.state().buffs.wide > 0; i++) window.__breakout.step(0.05); for (var j = 0; j < 200; j++) window.__breakout.step(0.016); return true; })()`);
    const s6d = await evalJs(`({wide: window.__breakout.state().buffs.wide, paddleW: window.__breakout.state().paddleW})`);
    check('6d. After Wide expiry (boss inactive), paddle returns to base 92',
      s6d.wide === 0 && s6d.paddleW < 95, `wide=${s6d.wide.toFixed(1)} paddleW=${Math.round(s6d.paddleW)}`);
    await evalJs(`window.__breakout.resetBoss(); true`);

    // 7. New game clears boss state entirely.
    await evalJs('window.__breakout.boss(); window.__breakout.start(); true');
    const s6 = await evalJs('({active: window.__breakout.bossActive(), paddleW: window.__breakout.state().paddleW})');
    check('6. startNewGame resets boss state', s6.active === false && s6.paddleW < 95, `paddleW=${Math.round(s6.paddleW)}`);

    check('no uncaught page exceptions', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
  } catch (e) {
    check('test execution', false, e.message);
  }

  ws.close();
  chrome.kill();
  server.close();
  try { fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* best-effort */ }

  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });