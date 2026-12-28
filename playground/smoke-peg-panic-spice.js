// Headless smoke test for games/peg-panic gameplay spice pack.
// Usage: node smoke-peg-panic-spice.js
//
// Covers:
//  1. board composition: 2 bomb pegs + 3 swaying bonus pegs (baseX/amp fields)
//  2. bonus-peg sway: x drifts with game time, bounded by amplitude
//  3. pause freezes the sway clock (FR9 interaction)
//  4. bomb detonation via the real collision path (dropBall + stepOnce):
//     bomb hit, nearby pegs cleared, score awarded, BLAST! float
//  5. chain detonation: a bomb inside another bomb's blast goes up too
//  6. precision aiming (P): 0.06 rad steps normally, 0.015 rad when on
//  7. blast-radius guide (B) toggles and renders without errors
//  8. Escape toggles flight pause (no-op while not flying)
//  9. 'p' is inert (and not consumed) while paused, per FR9 convention
// 10. no uncaught page exceptions

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8823;
const CDP_PORT = 9253;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-peg-panic-spice');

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
      const rel = reqPath === '/' ? 'games/peg-panic/index.html' : reqPath.replace(/^\/+/, '');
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
      `http://localhost:${PORT}/games/peg-panic/index.html`,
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

  await send('Page.enable');
  await send('Runtime.enable');

  let booted = false;
  for (let i = 0; i < 20; i++) {
    try { if (await evalJs(`!!(window.__pegPanic && window.__pegPanic.state)`)) { booted = true; break; } }
    catch (e) { await sleep(200); }
  }
  check('page loads and peg-panic boots (__pegPanic hook available)', booted);

  try {
    // 1. Board composition.
    const s1 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      const bombs = P.state.pegs.filter(p => p.kind === 'bomb');
      const bonus = P.state.pegs.filter(p => p.kind === 'bonus');
      return {
        bombs: bombs.length,
        bonus: bonus.length,
        swayFields: bonus.every(p => typeof p.baseX === 'number' && p.amp > 0 && p.speed > 0),
      };
    })()`);
    check('1. Board has 2 bombs + 3 swaying bonus pegs',
      s1 && s1.bombs === 2 && s1.bonus === 3 && s1.swayFields === true, JSON.stringify(s1));

    // 2. Sway: x tracks baseX + sin(time*speed+phase)*amp, bounded by amp.
    const s2 = await evalJs(`(() => {
      const P = window.__pegPanic;
      const snap = (t) => {
        P.setTime(t);
        P.stepOnce(0);
        return P.state.pegs.filter(p => p.kind === 'bonus')
          .map(p => ({ x: p.x, baseX: p.baseX, amp: p.amp }));
      };
      const a = snap(0);
      const b = snap(3); // half a period+ later: positions must differ
      const moved = a.some((p, i) => Math.abs(p.x - b[i].x) > 5);
      const bounded = b.every(p => Math.abs(p.x - p.baseX) <= p.amp + 0.001);
      return { moved, bounded };
    })()`);
    check('2. Bonus pegs sway with game time, bounded by amplitude',
      s2 && s2.moved === true && s2.bounded === true, JSON.stringify(s2));

    // 3. Pause freezes the sway clock.
    const s3 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.dropBall(240, 300, 0, 100);
      P.pause();
      P.stepOnce(0); // settle sway at the frozen clock so x is current
      const before = P.state.time;
      const xBefore = P.state.pegs.find(p => p.kind === 'bonus').x;
      P.stepOnce(0.5); // paused: effects clock must not advance
      const after = P.state.time;
      const xAfter = P.state.pegs.find(p => p.kind === 'bonus').x;
      P.resume();
      return { frozenTime: before === after, frozenX: xBefore === xAfter };
    })()`);
    check('3. Pause freezes bonus-peg sway', s3 && s3.frozenTime && s3.frozenX, JSON.stringify(s3));

    // 4. Bomb detonation via the real collision path.
    const s4 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.setTime(0); P.stepOnce(0);
      const bomb = P.state.pegs.find(p => p.kind === 'bomb');
      const before = P.state.score;
      P.dropBall(bomb.x, bomb.y - 8, 0, 300);
      P.stepOnce(0.016);
      const cleared = P.state.pegs.filter(p => p.hit && p.kind !== 'free').length;
      const blastFloat = P.state.floats.some(f => /BLAST/.test(f.text));
      return {
        bombHit: bomb.hit,
        cleared,
        gained: P.state.score - before,
        blastFloat,
      };
    })()`);
    check('4. Bomb hit clears nearby pegs, scores, shows BLAST! float',
      s4 && s4.bombHit === true && s4.cleared >= 4 && s4.gained >= 55 && s4.blastFloat === true,
      JSON.stringify(s4));

    // 5. Chain detonation: move bomb 2 inside bomb 1's blast, hit bomb 1.
    const s5 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      const bombs = P.state.pegs.filter(p => p.kind === 'bomb');
      bombs[1].x = bombs[0].x + 40; // force overlap so the blast chains
      bombs[1].y = bombs[0].y;
      P.dropBall(bombs[0].x, bombs[0].y - 8, 0, 300);
      P.stepOnce(0.016);
      return { bothHit: bombs.every(b => b.hit) };
    })()`);
    check('5. Bombs inside a blast chain-detonate', s5 && s5.bothHit === true, JSON.stringify(s5));

    // 6. Precision aiming.
    const s6 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.setPrecision(false);
      P.setAim(Math.PI / 2);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
      const normal = Math.PI / 2 + 0.06 - P.state.aimAngle; // ~0
      P.setAim(Math.PI / 2);
      P.setPrecision(true);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
      const fine = Math.PI / 2 + 0.015 - P.state.aimAngle;
      P.setPrecision(false);
      return { normal: Math.abs(normal) < 1e-9, fine: Math.abs(fine) < 1e-9 };
    })()`);
    check('6. P precision: 0.06 rad steps normally, 0.015 rad when on',
      s6 && s6.normal && s6.fine, JSON.stringify(s6));

    // 7. Blast guide toggles and renders.
    const s7 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.setBlastGuide(true);
      P.stepOnce(0.016); // draw runs with guide on
      const on = P.state.blastGuide;
      P.setBlastGuide(false);
      return { on };
    })()`);
    check('7. B blast-radius guide toggles and renders cleanly', s7 && s7.on === true, JSON.stringify(s7));

    // 8. Escape toggles flight pause; no-op while not flying.
    const s8 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start(); // aiming, not flying
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      const idlePause = P.isPaused();
      P.dropBall(240, 300, 0, 100);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      const flyPause = P.isPaused();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true }));
      const resumed = !P.isPaused();
      return { idlePause, flyPause, resumed };
    })()`);
    check('8. Escape pauses mid-flight, no-op otherwise, Space resumes',
      s8 && s8.idlePause === false && s8.flyPause === true && s8.resumed === true, JSON.stringify(s8));

    // 9. FR9 convention: 'p' is inert and not consumed while paused.
    const s9 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.dropBall(240, 300, 0, 100);
      P.pause();
      P.setPrecision(false);
      const ev = new KeyboardEvent('keydown', { key: 'p', cancelable: true });
      window.dispatchEvent(ev);
      const r = { precisionUnchanged: P.state.precision === false, notConsumed: !ev.defaultPrevented, stillPaused: P.isPaused() };
      P.resume();
      return r;
    })()`);
    check('9. "p" inert + unconsumed while paused (FR9)',
      s9 && s9.precisionUnchanged && s9.notConsumed && s9.stillPaused, JSON.stringify(s9));

    check('10. no uncaught page exceptions', jsErrors.length === 0, jsErrors.join(' | ').slice(0, 300));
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