// Headless smoke test for Jelly Jump (games/jelly-jump).
// Usage: node smoke-jelly-jump.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8806;
const CDP = 9236;
const GAME_URL = `http://127.0.0.1:${PORT}/games/jelly-jump/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/jelly-jump-smoke-profile',
    '--window-size=700,900', 'about:blank',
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
        const d = msg.params.exceptionDetails;
        errors.push((d.exception && d.exception.description) || d.text);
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
        const d = r.result.exceptionDetails;
        errors.push((d.exception && d.exception.description) || 'eval error: ' + (d.text || ''));
      }
      return r.result?.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(900);

    // Fresh profile guarantee: stale localStorage would break "new best" assertions.
    await evalJs(`localStorage.clear(); if (window.__jellyJump) window.__jellyJump.state.best = 0;`);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok: !!ok, extra });

    // Helper: deterministic steps until a condition holds (or give up).
    const stepUntil = async (condExpr, maxSteps = 600) => evalJs(`(() => {
      const J = window.__jellyJump;
      for (let i = 0; i < ${maxSteps}; i++) {
        J.stepOnce(0.02);
        if (${condExpr}) return i;
      }
      return -1;
    })()`);

    // ---------------------------------------------------------------- boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook exposed', await evalJs(`!!window.__jellyJump`));
    check('overlay visible at boot', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden')`));
    check('overlay title is "Jelly Jump"', await evalJs(
      `document.getElementById('overlay-title').textContent === 'Jelly Jump'`));
    check('back link points to hub', await evalJs(
      `document.querySelector('.back-link').getAttribute('href').indexOf('../../index.html') === 0`));
    check('HUD starts at score 0 / 0m', await evalJs(
      `document.getElementById('score-value').textContent === '0' &&
       document.getElementById('height-value').textContent === '0m'`));
    check('initial tower has platforms', await evalJs(
      `window.__jellyJump.state.platforms.length > 0`));
    check('phase starts ready', await evalJs(`window.__jellyJump.state.phase === 'ready'`));

    // ---------------------------------------------------------------- start
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(100);
    check('start button begins the game', await evalJs(
      `window.__jellyJump.state.phase === 'playing' &&
       document.getElementById('overlay').classList.contains('hidden')`));

    // ---------------------------------------------------------------- (a) bounce off the start platform
    await evalJs(`window.__jellyJump.start()`);
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms(); J.addPlatform(210, 470, 'normal'); J.setPlayer(240, 400, 0, 0); J.setSteer(0); })()`);
    const bounced = await stepUntil(`window.__jellyJump.playerXY().y < 380`);
    check('player falls and bounces on a platform', bounced >= 0 &&
      (await evalJs(`window.__jellyJump.state.player.vy < 0`)));

    // ---------------------------------------------------------------- (b) camera scroll + height score
    await evalJs(`window.__jellyJump.start()`);
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms(); J.setPlayer(240, 400, 0, -1500); J.setSteer(0);
      J.state.bonus = 0; })()`);
    await stepUntil(`window.__jellyJump.state.scroll > 120`);
    check('climbing scrolls the world', await evalJs(`window.__jellyJump.state.scroll > 120`));
    check('height HUD updates (12m+)', await evalJs(
      `window.__jellyJump.heightM() >= 12 &&
       document.getElementById('height-value').textContent === window.__jellyJump.heightM() + 'm'`));
    await evalJs(`window.__jellyJump.state.bonus = 0`);
    check('score = height*10 + bonus', await evalJs(
      `window.__jellyJump.score() === window.__jellyJump.heightM() * 10`));

    // ---------------------------------------------------------------- (c) wall wrap
    await evalJs(`window.__jellyJump.start()`);
    await evalJs(`(() => { const J = window.__jellyJump; J.setPlayer(0, 300, -300, 0); })()`);
    await evalJs(`(() => { const J = window.__jellyJump;
      for (let i = 0; i < 6; i++) J.stepOnce(0.02); })()`);
    check('player wraps through the walls', await evalJs(`window.__jellyJump.playerXY().x > 400`));

    // ---------------------------------------------------------------- (d) spring launch
    await evalJs(`window.__jellyJump.start()`);
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms();
      const p = J.addPlatform(210, 470, 'normal'); p.spring = true;
      J.setPlayer(240, 470 - 14 - 20, 0, 300); J.setSteer(0); })()`);
    const springed = await stepUntil(`window.__jellyJump.state.player.vy < -1000`);
    check('spring launches the player hard', springed >= 0);

    // ---------------------------------------------------------------- (e) jetpack pickup
    await evalJs(`window.__jellyJump.start()`);
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms(); J.setPlayer(240, 300, 0, 0); J.addPickup(240, 300); })()`);
    await evalJs(`window.__jellyJump.stepOnce(0.02)`);
    check('jetpack pickup ignites', await evalJs(`window.__jellyJump.state.jetTime > 0`));
    check('jetpack grants +25 bonus', await evalJs(`window.__jellyJump.state.bonus === 25`));
    const jetClimb = await stepUntil(`window.__jellyJump.state.scroll > 200`);
    check('jetpack climbs fast (scrolls the world)', jetClimb >= 0);

    // ---------------------------------------------------------------- (f) crumble platform breaks
    await evalJs(`window.__jellyJump.start()`);
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms(); J.addPlatform(210, 470, 'crumble');
      J.setPlayer(240, 470 - 14 - 20, 0, 300); J.setSteer(0); })()`);
    const crumbled = await stepUntil(`window.__jellyJump.state.platforms.some(p => p.broken)`);
    check('crumble pad breaks under the player', crumbled >= 0);

    // ---------------------------------------------------------------- (g) falling ends the run + best saved
    await evalJs(`(() => { const J = window.__jellyJump; J.start();
      J.clearPlatforms(); J.setScroll(300); J.state.bonus = 0;
      J.state.best = 0; localStorage.clear();
      J.setPlayer(240, 560, 0, 100); J.setSteer(0); })()`);
    await stepUntil(`window.__jellyJump.state.phase === 'over'`);
    check('falling off the bottom ends the run', await evalJs(
      `window.__jellyJump.state.phase === 'over' && window.__jellyJump.state.overReason === 'fall'`));
    check('game-over overlay shows "Splat."', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent === 'Splat.'`));
    check('new best is saved to localStorage (30m -> 300)', await evalJs(
      `window.__jellyJump.loadBest() === 300 &&
       localStorage.getItem(window.__jellyJump.SAVE_KEY) === '300'`));
    check('overlay text celebrates the new best', await evalJs(
      `document.getElementById('overlay-text').textContent.indexOf('new best') !== -1`));

    // ---------------------------------------------------------------- restart
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    check('restart returns fresh state', await evalJs(
      `window.__jellyJump.state.phase === 'playing' &&
       window.__jellyJump.state.scroll === 0 &&
       window.__jellyJump.state.bonus === 0 &&
       window.__jellyJump.state.platforms.length > 0`));
    check('best persists across restart', await evalJs(`window.__jellyJump.state.best === 300`));

    // ---------------------------------------------------------------- (h) gem pickup banks stars
    await evalJs(`window.__jellyJump.start()`);
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms(); J.setPlayer(240, 300, 0, 0);
      J.addPickup(240, 300, 'gem'); J.state.bonus = 0; J.state.stars = 0; })()`);
    await evalJs(`window.__jellyJump.stepOnce(0.02)`);
    check('gem grants +15 bonus and +1 star', await evalJs(
      `window.__jellyJump.state.bonus === 15 && window.__jellyJump.state.stars === 1`));
    check('gem HUD pill updates', await evalJs(
      `document.getElementById('stars-value').textContent === '1'`));
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms(); J.setScroll(0); J.setPlayer(240, 560, 0, 100); J.setSteer(0); })()`);
    await stepUntil(`window.__jellyJump.state.phase === 'over'`);
    check('gems are banked to persistent star total on game over', await evalJs(
      `Number(localStorage.getItem(window.__jellyJump.STAR_KEY)) >= 1`));

    // ---------------------------------------------------------------- (i) pause + resume
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    await evalJs(`(() => { const J = window.__jellyJump;
      J.clearPlatforms(); J.setPlayer(240, 300, 0, 0); J.setSteer(0); J.pause(); })()`);
    const frozen = await evalJs(`(() => { const J = window.__jellyJump;
      const y0 = J.playerXY().y; J.stepOnce(0.05); J.stepOnce(0.05);
      return Math.abs(J.playerXY().y - y0) < 0.001; })()`);
    check('pause freezes the world', frozen && await evalJs(
      `window.__jellyJump.state.paused === true && window.__jellyJump.state.phase === 'ready'`));
    check('pause shows overlay with Resume', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent === 'Paused'`));
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(50);
    check('resume returns to playing', await evalJs(
      `window.__jellyJump.state.phase === 'playing' && window.__jellyJump.state.paused === false`));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'JELLY JUMP SMOKE OK' : `JELLY JUMP SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });