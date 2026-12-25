// Headless regression smoke test for Gravity Well using Chromium via CDP.
// Regression target: reset() crashed on `planets.length` inside tooCloseToPlanet
// because makePlanet() ran before `planets` was assigned, so clicking Launch
// did nothing and the render loop never started.
// Usage: node smoke-gravity-well.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8792;
const GAME_URL = `http://127.0.0.1:${PORT}/games/gravity-well/index.html`;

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
    '--remote-debugging-port=9223', '--user-data-dir=/tmp/gw-smoke-profile',
    '--window-size=1000,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson('http://127.0.0.1:9223/json'); break; } catch {}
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
    await sleep(1200);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot without JS errors (regression: reset() crashed at load, killing the rAF loop)
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('canvas present', await evalJs(`!!document.getElementById('gw-canvas')`));
    check('start overlay visible at boot', await evalJs(`!document.getElementById('gw-start-overlay').classList.contains('gw-hidden')`));
    check('canvas has been drawn to (render loop alive)', await evalJs(`(() => {
      const c = document.getElementById('gw-canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, Math.min(c.height, 10)).data;
      for (let i = 0; i < d.length; i += 4) { if (d[i] !== 10 || d[i+1] !== 10 || d[i+2] !== 26) return true; }
      return false;
    })()`));

    // 2. Launch button starts the game (the reported bug: clicking Launch did nothing)
    await evalJs(`document.getElementById('gw-start-btn').click()`);
    await sleep(300);
    check('no JS errors when clicking Launch', errors.length === 0, errors.join(' | '));
    check('start overlay hides after Launch', await evalJs(`document.getElementById('gw-start-overlay').classList.contains('gw-hidden')`));

    // 3. Game is actually running: timer counts down
    const t0 = await evalJs(`parseInt(document.getElementById('gw-timer').textContent, 10)`);
    await sleep(1600);
    const t1 = await evalJs(`parseInt(document.getElementById('gw-timer').textContent, 10)`);
    check('timer counts down after launch', t0 === 60 && t1 < t0, `t0=${t0} t1=${t1}`);

    // 4. Thrust input works without errors (hold pointer on canvas briefly)
    await evalJs(`(() => {
      const c = document.getElementById('gw-canvas');
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    await sleep(400);
    check('no runtime errors during play', errors.length === 0, errors.join(' | '));

    // 5. GW-1 regression: window blur while thrusting must clear pointerDown,
    //    otherwise the ship keeps thrusting toward the stale pointer after resume.
    await evalJs(`(() => {
      const c = document.getElementById('gw-canvas');
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + 20 }));
    })()`);
    check('pointerDown true while holding pointer', await evalJs(`window.__gravityWell.pointerDown() === true`));
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('blur pauses the game', await evalJs(`window.__gravityWell.paused() === true`));
    check('blur clears pointerDown (GW-1)', await evalJs(`window.__gravityWell.pointerDown() === false`));
    await evalJs(`window.dispatchEvent(new Event('focus'))`);
    check('focus resumes the game', await evalJs(`window.__gravityWell.paused() === false`));
    check('pointerDown stays cleared after resume', await evalJs(`window.__gravityWell.pointerDown() === false`));
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    await evalJs(`window.dispatchEvent(new Event('focus'))`);

    // 6. GW-2 regression: P / Escape toggles a manual key-pause that sticks
    //    around until pressed again (blur/focus must NOT auto-resume it).
    await evalJs(`window.__gravityWell.pressKey('p')`);
    check('P key pauses the game (GW-2)', await evalJs(`window.__gravityWell.paused() === true`));
    check('P key pause is a key-pause', await evalJs(`window.__gravityWell.pausedBy() === 'key'`));
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    await evalJs(`window.dispatchEvent(new Event('focus'))`);
    check('key-pause survives blur/focus (GW-2)', await evalJs(`window.__gravityWell.paused() === true`));
    await evalJs(`window.__gravityWell.pressKey('Escape')`);
    check('Escape resumes from key-pause (GW-2)', await evalJs(`window.__gravityWell.paused() === false`));
    check('pausedBy cleared after resume (GW-2)', await evalJs(`window.__gravityWell.pausedBy() === null`));
    await evalJs(`window.__gravityWell.pressKey('p')`);
    check('P toggles pause on again', await evalJs(`window.__gravityWell.paused() === true`));
    await evalJs(`window.__gravityWell.pressKey('r')`);
    check('restart while paused clears paused (GW-2 nit)', await evalJs(`window.__gravityWell.paused() === false && window.__gravityWell.state() === 'playing'`));

    // 7. FR5 regression: stardust inside HOOVER_R (95px) gets vacuumed toward
    //    the ship (dead-constant bug: HOOVER_R was declared but never used).
    await evalJs(`(() => {
      window.__gravityWell.setShip(450, 300);
      window.__gravityWell.setDust([{ x: 510, y: 300, tw: 0 }]); // 60px away: inside HOOVER_R, outside pickup
    })()`);
    await sleep(400);
    const d1 = await evalJs(`(() => {
      const s = window.__gravityWell.getShip();
      const m = window.__gravityWell.getDust()[0];
      return Math.hypot(m.x - s.x, m.y - s.y);
    })()`);
    check('mote inside HOOVER_R drifts toward ship (FR5)', d1 < 50, `dist=${d1.toFixed(1)}`);
    // Mote outside HOOVER_R must NOT be vacuumed (only ship drift allowed).
    await evalJs(`(() => {
      window.__gravityWell.setShip(450, 300);
      window.__gravityWell.setDust([{ x: 620, y: 300, tw: 0 }]); // 170px away: outside HOOVER_R
    })()`);
    const farBefore = await evalJs(`(() => {
      const s = window.__gravityWell.getShip();
      const m = window.__gravityWell.getDust()[0];
      return Math.hypot(m.x - s.x, m.y - s.y);
    })()`);
    await sleep(400);
    const farAfter = await evalJs(`(() => {
      const s = window.__gravityWell.getShip();
      const m = window.__gravityWell.getDust()[0];
      return Math.hypot(m.x - s.x, m.y - s.y);
    })()`);
    check('mote outside HOOVER_R is not vacuumed (FR5)', Math.abs(farAfter - farBefore) < 25, `before=${farBefore.toFixed(1)} after=${farAfter.toFixed(1)}`);
    check('no runtime errors from vacuum logic', errors.length === 0, errors.join(' | '));

    // 8. BUG-GW-1 regression: keydown handler must ignore OS key repeat.
    //    Holding P/Escape flips pause ~30x/s; holding R wipes the run ~30x/s.
    await evalJs(`window.__gravityWell.pressKey('r')`); // fresh restart into a clean run
    await sleep(1300); // let the timer tick below 60 so a repeat-R reset is observable
    check('timer below 60 before repeat checks', await evalJs(`parseInt(document.getElementById('gw-timer').textContent, 10) < 60`));
    const tBeforeRep = await evalJs(`document.getElementById('gw-timer').textContent`);
    const sBeforeRep = await evalJs(`document.getElementById('gw-score').textContent`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', repeat: true }))`);
    check('repeat P does not pause (BUG-GW-1)', await evalJs(`window.__gravityWell.paused() === false`));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true }))`);
    check('repeat Escape does not pause (BUG-GW-1)', await evalJs(`window.__gravityWell.paused() === false`));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', repeat: true }))`);
    await sleep(150);
    const tAfterRep = await evalJs(`document.getElementById('gw-timer').textContent`);
    const sAfterRep = await evalJs(`document.getElementById('gw-score').textContent`);
    check('repeat R does not reset timer (BUG-GW-1)', tAfterRep === tBeforeRep, `before=${tBeforeRep} after=${tAfterRep}`);
    check('repeat R does not reset score (BUG-GW-1)', sAfterRep === sBeforeRep, `before=${sBeforeRep} after=${sAfterRep}`);
    check('game still playing after repeat keys (BUG-GW-1)', await evalJs(`window.__gravityWell.state() === 'playing' && window.__gravityWell.paused() === false`));
    // Fresh (non-repeat) keys must still work after the guard.
    await evalJs(`window.__gravityWell.pressKey('p')`);
    check('fresh P still pauses (BUG-GW-1)', await evalJs(`window.__gravityWell.paused() === true && window.__gravityWell.pausedBy() === 'key'`));
    await evalJs(`window.__gravityWell.pressKey('Escape')`);
    check('fresh Escape still resumes (BUG-GW-1)', await evalJs(`window.__gravityWell.paused() === false`));
    await evalJs(`window.__gravityWell.pressKey('r')`);
    await sleep(150); // let the HUD DOM sync after restart
    check('fresh R still restarts (BUG-GW-1)', await evalJs(`parseInt(document.getElementById('gw-timer').textContent, 10) >= 59 && window.__gravityWell.state() === 'playing'`));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'GW SMOKE OK' : `GW SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('GW SMOKE ERROR', e); process.exit(1); });