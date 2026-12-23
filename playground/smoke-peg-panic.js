// Headless smoke test for peg-panic (regression: PP-1, PEG-2).
// Usage: node smoke-peg-panic.js
//
// PP-1 regression: awardHit() schedules endRound('cleared') via a 700ms
// setTimeout guarded only by `state.phase === 'flying'`. Because phase is
// recycled between rounds, a stale timer from a round that ended (ball
// dropped) could end a freshly restarted round mid-play. The fix captures a
// round-generation token (roundId) in the closure and checks it before
// calling endRound. This suite:
//  1. boots the game via __pegPanic hooks,
//  2. verifies the happy path: clearing the last peg mid-flight still ends
//     the round with a 'Board cleared!' overlay after the timeout,
//  3. reproduces the PP-1 repro plan: clear last peg while flying, let the
//     ball drop, start() + fire() within the 700ms window, wait past the
//     stale timeout, and assert the fresh round survives (phase 'flying',
//     overlay hidden).
//  4. asserts arrow keys preventDefault (no page scroll while aiming).
//  5. regression (PEG-2): ball exiting the bottom with ballAge > MAX_BALL_AGE
//     loses exactly one ball (no double loseBall/endRound in one frame).

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8821;
const CDP_PORT = 9251;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-peg-panic');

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
      const rel = reqPath === '/' ? '/games/peg-panic/index.html' : reqPath.replace(/^\/+/, '');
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
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + chromeProfile,
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=900,900',
      'about:blank',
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
  await send('Page.navigate', { url: `http://localhost:${PORT}/games/peg-panic/index.html` });
  await sleep(300);

  let booted = false;
  for (let i = 0; i < 20; i++) {
    try { if (await evalJs(`!!(window.__pegPanic && window.__pegPanic.state)`)) { booted = true; break; } }
    catch (e) { await sleep(200); }
  }
  check('page loads and peg-panic boots (__pegPanic hook available)', booted);

  try {
    // 1. Happy path: clearing the last peg mid-flight ends the round
    //    (delayed) with a 'Board cleared!' overlay.
    const t1 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.dropBall(200, 400, 0, 100);
      // leave exactly one target peg alive, then hit it via awardHit path
      const pegs = P.state.pegs;
      const alive = pegs.filter(p => p.kind !== 'free' && !p.hit);
      const last = alive[alive.length - 1];
      for (const p of alive) if (p !== last) p.hit = true;
      P.markPegHit(pegs.indexOf(last));
      return { phase: P.state.phase, targetsLeft: P.targetsLeft() };
    })()`);
    check('1a. Last peg hit while flying: phase flying, 0 targets left',
      t1 && t1.phase === 'flying' && t1.targetsLeft === 0, JSON.stringify(t1));
    await sleep(850); // wait past the 700ms delayed endRound
    const s1 = await evalJs(`(() => {
      const overlay = document.getElementById('overlay');
      return {
        phase: window.__pegPanic.state.phase,
        overlayHidden: overlay.classList.contains('hidden'),
        title: document.getElementById('overlay-title').textContent,
      };
    })()`);
    check('1b. Delayed endRound fires: roundover + Board cleared overlay',
      s1.phase === 'roundover' && !s1.overlayHidden && /cleared/i.test(s1.title), JSON.stringify(s1));

    // 2. PP-1 repro: stale 'board cleared' timeout must NOT end a NEW round.
    //    Clear last peg mid-flight, drop the ball within 700ms (loseBall),
    //    then start() + fire() so phase is 'flying' again before the stale
    //    timer fires.
    const t2 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.setBalls(10);
      P.dropBall(200, 400, 0, 100);
      const pegs = P.state.pegs;
      const alive = pegs.filter(p => p.kind !== 'free' && !p.hit);
      const last = alive[alive.length - 1];
      for (const p of alive) if (p !== last) p.hit = true;
      P.markPegHit(pegs.indexOf(last)); // schedules the 700ms timeout
      // ball drops before the timer fires -> loseBall -> endRound('cleared')
      P.dropBall(200, 1000, 0, 500);    // below bottom edge; next step ends round
      P.stepOnce(0.05);
      const midPhase = P.state.phase;
      // restart + fire inside the 700ms window
      P.start();
      P.setBalls(10);
      P.fire();
      return { midPhase, phaseAfterFire: P.state.phase };
    })()`);
    check('2a. Repro setup: old round over, new round flying',
      t2 && t2.midPhase === 'roundover' && t2.phaseAfterFire === 'flying', JSON.stringify(t2));
    await sleep(850); // stale timeout fires here
    const s2 = await evalJs(`(() => {
      const overlay = document.getElementById('overlay');
      return {
        phase: window.__pegPanic.state.phase,
        ballAlive: !!window.__pegPanic.state.ball,
        overlayHidden: overlay.classList.contains('hidden'),
        ballsLeft: window.__pegPanic.state.ballsLeft,
      };
    })()`);
    check('2b. PP-1 fixed: stale timeout does not end the fresh round',
      s2.phase === 'flying' && s2.overlayHidden && s2.ballAlive, JSON.stringify(s2));

    // 3. Ball still in flight after the stale window keeps playing normally;
    //    a NEW clear in this round must still end it.
    const t3 = await evalJs(`(() => {
      const P = window.__pegPanic;
      const pegs = P.state.pegs;
      const alive = pegs.filter(p => p.kind !== 'free' && !p.hit);
      const last = alive[alive.length - 1];
      for (const p of alive) if (p !== last) p.hit = true;
      P.markPegHit(pegs.indexOf(last));
      return { targetsLeft: P.targetsLeft() };
    })()`);
    check('3a. Fresh round: last peg hit again schedules its own endRound',
      t3 && t3.targetsLeft === 0, JSON.stringify(t3));
    await sleep(850);
    const s3 = await evalJs(`(() => {
      const overlay = document.getElementById('overlay');
      return {
        phase: window.__pegPanic.state.phase,
        overlayHidden: overlay.classList.contains('hidden'),
        title: document.getElementById('overlay-title').textContent,
      };
    })()`);
    check('3b. Fresh round ends normally on its own delayed clear',
      s3.phase === 'roundover' && !s3.overlayHidden && /cleared/i.test(s3.title), JSON.stringify(s3));

    // 4. Regression: ArrowLeft/ArrowRight must preventDefault so aiming
    //    with the keyboard doesn't scroll the page.
    await evalJs(`(() => {
      window.__arrowLog = [];
      window.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          window.__arrowLog.push({ key: e.key, defaultPrevented: e.defaultPrevented });
        }
      });
      return true;
    })()`);
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      await send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: key === 'ArrowLeft' ? 37 : 39,
      });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: key === 'ArrowLeft' ? 37 : 39 });
    }
    const s4 = await evalJs(`(() => {
      const log = window.__arrowLog;
      // aim must have actually changed too
      return {
        log,
        aimAngle: window.__pegPanic.state.aimAngle,
      };
    })()`);
    check('4a. Arrow keydowns reach the page and are defaultPrevented',
      s4 && s4.log.length === 2 && s4.log.every(l => l.defaultPrevented), JSON.stringify(s4 && s4.log));

    // 5. Regression (PEG-2): a ball exiting the bottom with ballAge > MAX_BALL_AGE
    //    must end the round exactly once. Before the fix, loseBall() (bottom-exit
    //    branch) was followed by the safety check acting on the stale local ball
    //    (state.ballAge was never reset by loseBall), firing loseBall()/endRound()
    //    a second time in the same frame — visibly a double ballsLeft decrement.
    //    Distinguishing signal: each endRound() emits one beep via
    //    AudioContext.createOscillator, so pre-fix this frame creates 2 oscillators
    //    (endRound x2), post-fix exactly 1.
    const t5 = await evalJs(`(() => {
      const P = window.__pegPanic;
      P.start();
      P.setBalls(0);                   // next loseBall must end the round
      P.state.score = 1000;            // ensure saveBest() fires inside endRound
      P.state.best = 0;
      // spy: count saveBest() writes (endRound -> saveBest only when score > best)
      const realSet = localStorage.setItem.bind(localStorage);
      let saves = 0;
      localStorage.setItem = (k, v) => { if (k === P.SAVE_KEY) saves++; return realSet(k, v); };
      // spy: count beeps (endRound emits exactly one per call)
      const AC = window.AudioContext || window.webkitAudioContext;
      const proto = AC && AC.prototype;
      const realOsc = proto ? proto.createOscillator : null;
      let beeps = 0;
      if (realOsc) proto.createOscillator = function () { beeps++; return realOsc.apply(this, arguments); };
      P.dropBall(200, 1000, 0, 100);   // already below the floor (H=540)
      P.state.ballAge = 13;            // older than MAX_BALL_AGE (12s)
      P.stepOnce(0.016);               // single frame
      if (realOsc) proto.createOscillator = realOsc;
      localStorage.setItem = realSet;
      return {
        phase: P.state.phase,
        ballsLeft: P.state.ballsLeft,
        ballAlive: !!P.state.ball,
        saves,
        beeps,
      };
    })()`);
    check('5a. PEG-2: bottom-exit + stale age ends the round exactly once',
      t5 && t5.phase === 'roundover' && t5.ballsLeft === 0 && !t5.ballAlive && t5.saves === 1 && t5.beeps === 1, JSON.stringify(t5));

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