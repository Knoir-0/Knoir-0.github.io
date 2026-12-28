// Headless smoke & regression test for the unified Gravity Well (games/gravity-well).
// Covers Endless Survival & 60s Rush modes, pull planets, push repulsors,
// asteroid grazes/collisions, stardust HOOVER_R vacuum, toroidal wrapping,
// dual keyboard/pointer controls, pause/blur/repeat guards, and audio mute.
// Usage: node smoke-gravity-well.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8792;
const CDP = 9223;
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
  require('fs').rmSync('/tmp/gw-smoke-profile', { recursive: true, force: true });
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/gw-smoke-profile',
    '--window-size=1000,900', 'about:blank',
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
    await sleep(900);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('canvas present', await evalJs(`!!document.getElementById('gw-canvas')`));
    check('back link intact', await evalJs(`!!document.querySelector('a.back-link[href="../../index.html"]')`));
    check('start overlay visible at boot', await evalJs(`!document.getElementById('gw-start-overlay').classList.contains('gw-hidden')`));
    check('default mode is endless', await evalJs(`window.__gravityWell.mode() === 'endless'`));
    check('starter field alive (pull + push wells, astros, dust)', await evalJs(`(() => {
      const h = window.__gravityWell;
      const ws = h.getWells();
      return ws.some(w => w.kind === 'pull') && ws.some(w => w.kind === 'push') &&
             h.getAstros().length >= 3 && h.getDust().length >= 20;
    })()`));
    check('canvas has been drawn to (render loop alive)', await evalJs(`(() => {
      const c = document.getElementById('gw-canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, Math.min(c.height, 10)).data;
      for (let i = 0; i < d.length; i += 4) { if (d[i] !== 10 || d[i+1] !== 10 || d[i+2] !== 26) return true; }
      return false;
    })()`));

    // 2. Mode switcher toggles between Endless and 60s Rush
    await evalJs(`document.querySelector('#gw-start-overlay .gw-mode-btn[data-mode="rush"]').click()`);
    check('clicking 60s Rush switches mode to rush', await evalJs(
      `window.__gravityWell.mode() === 'rush' && document.getElementById('gw-timer').textContent === '60'`));

    // 3. Launch in 60s Rush mode & timer countdown
    await evalJs(`document.getElementById('gw-start-btn').click()`);
    await sleep(200);
    check('start overlay hides after Launch', await evalJs(`document.getElementById('gw-start-overlay').classList.contains('gw-hidden')`));
    check('state is playing', await evalJs(`window.__gravityWell.state() === 'playing'`));
    const rushTick = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.setShield(999); h.clearWells(); h.clearAstros();
      const t0 = h.time();
      for (let i = 0; i < 70; i++) h.stepOnce(0.016);
      return { t0, t1: h.time() };
    })()`);
    check('Rush timer counts down', rushTick.t1 < rushTick.t0 - 1.0, JSON.stringify(rushTick));

    // 4. Rush mode ends cleanly when clock hits 0 and saves Rush best
    const rushEnd = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.setMode('rush');
      h.start();
      h.setShield(999); h.clearWells(); h.clearAstros();
      h.setShip(450, 300);
      h.setDust([{ x: 452, y: 300, tw: 0 }]); // immediate pickup -> +10
      h.stepOnce(0.016);
      h.setTimeLeft(0.01);
      h.stepOnce(0.02);
      return {
        state: h.state(),
        title: document.getElementById('gw-over-title').textContent,
        score: h.score(),
        stored: localStorage.getItem(h.BEST_KEYS.rush)
      };
    })()`);
    check('Rush ends on timeout & saves Rush best',
      rushEnd.state === 'over' && rushEnd.title === "Time's Up!" && rushEnd.score >= 10 && Number(rushEnd.stored) >= 10,
      JSON.stringify(rushEnd));

    // 5. Switch to Endless Survival: survival score ticks up & separate best score
    const endlessTick = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.setMode('endless');
      h.start();
      h.setShield(999); h.clearWells(); h.clearAstros(); h.setDust([]);
      const before = h.score();
      for (let i = 0; i < 125; i++) h.stepOnce(0.016); // ~2s -> ~10 pts
      return { before, after: h.score(), t: h.time(), bestEndless: h.best() };
    })()`);
    check('Endless survival score ticks up (~5/s) with separate best',
      endlessTick.after >= 8 && endlessTick.after <= 15 && endlessTick.t > 1.8 && endlessTick.bestEndless === 0,
      JSON.stringify(endlessTick));

    // 6. Pull planet pulls ship inward & deadly core kills when unshielded
    const pullTest = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.start();
      h.setShield(999); h.clearWells(); h.clearAstros(); h.setDust([]);
      h.setWell(450, 300, 'pull', 30);
      h.setShip(550, 300, 0, 0);
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      const pulledX = h.getShip().x;
      h.setShield(0);
      h.setShip(465, 300, 0, 0); // inside r + SHIP_R (38)
      h.stepOnce(0.016);
      return { pulledX, stateAfterHit: h.state() };
    })()`);
    check('pull planet tugs ship inward and kills on core contact',
      pullTest.pulledX < 544 && pullTest.stateAfterHit === 'dying', JSON.stringify(pullTest));

    // 7. Coral push repulsor shoves ship away & bounces instead of killing on core contact
    const pushTest = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.start();
      h.setShield(0); h.clearWells(); h.clearAstros(); h.setDust([]);
      h.setWell(450, 300, 'push', 22);
      h.setShip(550, 300, 0, 0);
      for (let i = 0; i < 30; i++) h.stepOnce(0.016);
      const pushedX = h.getShip().x;
      h.setShip(460, 300, -50, 0); // inside repulsor core (r + SHIP_R = 30)
      h.stepOnce(0.016);
      return { pushedX, stateAfterCore: h.state(), vx: h.getShip().vx, xAfterCore: h.getShip().x };
    })()`);
    check('push repulsor shoves ship away and bounces safely on core contact',
      pushTest.pushedX > 555 && pushTest.stateAfterCore === 'playing' && pushTest.vx > 150 && pushTest.xAfterCore > 478,
      JSON.stringify(pushTest));

    // 8. Asteroid graze pays combo bonus & asteroid collision kills when unshielded
    const astroTest = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.start();
      h.setShield(999); h.clearWells(); h.clearAstros(); h.setDust([]);
      h.setShip(450, 300, 0, 0);
      h.setAstro(495, 300, 14, 0, 0); // 45px away: outside hit (22), inside graze (52)
      const before = h.score();
      h.stepOnce(0.016);
      const afterFirst = h.score();
      const combo1 = h.grazeCombo();
      h.setAstro(450, 345, 14, 0, 0); // second asteroid -> x2 combo (+30)
      h.stepOnce(0.016);
      const afterSecond = h.score();
      const combo2 = h.grazeCombo();
      h.setShield(0);
      h.setAstro(462, 300, 16, 0, 0); // inside hit radius (24)
      h.stepOnce(0.016);
      return { before, afterFirst, combo1, afterSecond, combo2, stateAfterHit: h.state() };
    })()`);
    check('asteroid graze pays escalating combo bonus and direct hit kills',
      astroTest.afterFirst >= astroTest.before + 15 &&
      astroTest.combo1 === 1 &&
      astroTest.afterSecond >= astroTest.afterFirst + 30 &&
      astroTest.combo2 === 2 &&
      astroTest.stateAfterHit === 'dying',
      JSON.stringify(astroTest));

    // 9. Toroidal wrap-around edges
    const wrapTest = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.start();
      h.setShield(999); h.clearWells(); h.clearAstros(); h.setDust([]);
      h.setShip(4, 300, -320, 0);
      for (let i = 0; i < 15; i++) h.stepOnce(0.016);
      return { x: h.getShip().x };
    })()`);
    check('ship wraps seamlessly across left wall', wrapTest.x > 700, JSON.stringify(wrapTest));

    // 10. FR5 regression: stardust inside HOOVER_R (95px) is vacuumed; outside is not
    const hooverTest = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.start();
      h.setShield(999); h.clearWells(); h.clearAstros();
      h.setShip(450, 300, 0, 0);
      h.setDust([{ x: 510, y: 300, tw: 0 }]); // 60px away: inside HOOVER_R
      for (let i = 0; i < 20; i++) h.stepOnce(0.016);
      const s1 = h.getShip(), m1 = h.getDust()[0];
      const nearDist = Math.hypot(m1.x - s1.x, m1.y - s1.y);

      h.setShip(450, 300, 0, 0);
      h.setDust([{ x: 620, y: 300, tw: 0 }]); // 170px away: outside HOOVER_R
      for (let i = 0; i < 20; i++) h.stepOnce(0.016);
      const s2 = h.getShip(), m2 = h.getDust()[0];
      const farDist = Math.hypot(m2.x - s2.x, m2.y - s2.y);
      return { nearDist, farDist };
    })()`);
    check('stardust inside HOOVER_R drifts toward ship (FR5)', hooverTest.nearDist < 50, JSON.stringify(hooverTest));
    check('stardust outside HOOVER_R is not vacuumed (FR5)', Math.abs(hooverTest.farDist - 170) < 1, JSON.stringify(hooverTest));

    // 11. Keyboard thrust + pointer thrust + blur clears BOTH & auto-pauses (GW-1)
    await evalJs(`window.__gravityWell.start(); window.__gravityWell.setShield(999);`);
    await evalJs(`(() => {
      const c = document.getElementById('gw-canvas');
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + 20 }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
    })()`);
    check('pointer and keyboard inputs register simultaneously', await evalJs(
      `window.__gravityWell.pointerDown() === true && window.__gravityWell.input().right === true`));
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('blur pauses and clears pointer + keyboard inputs (GW-1)', await evalJs(
      `window.__gravityWell.paused() === true && window.__gravityWell.pointerDown() === false && window.__gravityWell.input().right === false`));
    await evalJs(`window.dispatchEvent(new Event('focus'))`);
    check('focus auto-resumes blur-pause', await evalJs(`window.__gravityWell.paused() === false`));

    // 12. Key-pause (P/Esc) survives blur/focus; R restarts from pause (GW-2)
    await evalJs(`window.__gravityWell.pressKey('p')`);
    check('P key pauses with pausedBy=key (GW-2)', await evalJs(
      `window.__gravityWell.paused() === true && window.__gravityWell.pausedBy() === 'key'`));
    await evalJs(`window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'));`);
    check('key-pause survives blur/focus (GW-2)', await evalJs(`window.__gravityWell.paused() === true`));
    await evalJs(`window.__gravityWell.pressKey('Escape')`);
    check('Escape resumes from key-pause (GW-2)', await evalJs(
      `window.__gravityWell.paused() === false && window.__gravityWell.pausedBy() === null`));
    await evalJs(`window.__gravityWell.pressKey('p')`);
    await evalJs(`window.__gravityWell.pressKey('r')`);
    check('R restarts cleanly from key-pause (GW-2)', await evalJs(
      `window.__gravityWell.paused() === false && window.__gravityWell.state() === 'playing'`));

    // 13. Repeat guards (BUG-GW-1 / BUG-ORBIT-1 / BUG-ORBIT-2)
    const repeatRes = await evalJs(`(() => {
      const h = window.__gravityWell;
      h.setMode('rush');
      h.start();
      h.setTimeLeft(42);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', repeat: true }));
      const pAfterRep = h.paused();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', repeat: true }));
      const tAfterRep = h.time();
      const arrowEv = new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', repeat: true, cancelable: true });
      window.dispatchEvent(arrowEv);
      return { pAfterRep, tAfterRep, arrowPrevented: arrowEv.defaultPrevented };
    })()`);
    check('repeat P/R ignored while repeat Arrow still prevents default scroll',
      repeatRes.pAfterRep === false && repeatRes.tAfterRep <= 42.1 && repeatRes.arrowPrevented === true,
      JSON.stringify(repeatRes));

    // 14. Audio mute toggle (M key + persistence)
    const muteRes = await evalJs(`(() => {
      const h = window.__gravityWell;
      const before = h.isMuted();
      h.pressKey('m');
      const after1 = h.isMuted();
      const stored1 = localStorage.getItem('gravityWellMuted_v1');
      h.pressKey('m');
      const after2 = h.isMuted();
      return { before, after1, stored1, after2 };
    })()`);
    check('M toggles audio mute and persists to localStorage',
      muteRes.before === false && muteRes.after1 === true && muteRes.stored1 === '1' && muteRes.after2 === false,
      JSON.stringify(muteRes));

    check('zero runtime errors throughout entire suite', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'GW SMOKE OK' : `GW SMOKE FAILED (${failed})`);
    ws.close();
    if (failed > 0) process.exitCode = 1;
  } finally {
    chrome.kill();
    srv.close();
  }
})().catch((e) => { console.error('GW SMOKE ERROR', e); process.exit(1); });
