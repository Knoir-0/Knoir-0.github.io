// FR6 pause smoke test for Neon Pong (games/pong).
// Covers: P/Escape toggle, frozen ball/score/rally/serveTimer while paused,
// blur auto-pause (with key-clear), resume restores exact state, pointer and
// keyboard input ignored while paused, overlay shows/hides, paused-aware
// overlay button + Space resume, e.repeat guard, startGame clears paused,
// game-over flow unaffected, DISCO egg letters ignored (not consumed) while
// paused.
// Usage: node smoke-pong-pause.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8810;
const CDP = 9267;
const GAME_URL = `http://127.0.0.1:${PORT}/games/pong/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/pong-pause-smoke-profile',
    '--window-size=760,900', 'about:blank',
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

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok: !!ok, extra });
    const key = (type, k, repeat = false) => evalJs(
      `window.dispatchEvent(new KeyboardEvent('${type}', { key: ${JSON.stringify(k)}, repeat: ${repeat}, bubbles: true, cancelable: true }))`);

    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('pause hooks exposed', await evalJs(
      `typeof window.__pong.pause === 'function' &&
       typeof window.__pong.resume === 'function' &&
       typeof window.__pong.isPaused === 'function'`));

    // ---------------------------------------------------------------- P toggle
    await evalJs(`window.__pong.startGame()`);
    check('1. startGame() leaves game unpaused', await evalJs(`window.__pong.isPaused() === false`));

    await key('keydown', 'p');
    await key('keyup', 'p');
    check('2. P pauses during play', await evalJs(`window.__pong.isPaused() === true`));
    check('3. game stays running while paused (paused is a flag, not a state change)',
      await evalJs(`window.__pong.state.running === true`));
    check('4. overlay visible with "Paused" title and "Resume" button', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent === 'Paused' &&
       document.getElementById('overlay-button').textContent === 'Resume'`));

    // ------------------------------------------------------------ freeze checks
    await evalJs(`window.__pong.setBall(360, 270, 3, 1.5)`);
    await sleep(50);
    const snap = await evalJs(`JSON.stringify({
      x: window.__pong.state.ball.x, y: window.__pong.state.ball.y,
      scoreP: window.__pong.state.scorePlayer, scoreA: window.__pong.state.scoreAi,
      rally: window.__pong.state.rally, serveTimer: window.__pong.state.serveTimer,
      aiY: window.__pong.state.aiY })`);
    await sleep(350);
    const snap2 = await evalJs(`JSON.stringify({
      x: window.__pong.state.ball.x, y: window.__pong.state.ball.y,
      scoreP: window.__pong.state.scorePlayer, scoreA: window.__pong.state.scoreAi,
      rally: window.__pong.state.rally, serveTimer: window.__pong.state.serveTimer,
      aiY: window.__pong.state.aiY })`);
    check('5. ball frozen while paused', snap === snap2, `${snap} -> ${snap2}`);

    await evalJs(`window.__pong.state.scorePlayer = 3; window.__pong.state.scoreAi = 2; window.__pong.state.rally = 5;`);
    await sleep(150);
    check('6. score and rally preserved across pause', await evalJs(
      `window.__pong.state.scorePlayer === 3 && window.__pong.state.scoreAi === 2 && window.__pong.state.rally === 5`));

    // --------------------------------------------------- serveTimer frozen
    await evalJs(`window.__pong.startGame()`); // resets scores + serveTimer = SERVE_DELAY
    await key('keydown', 'p');
    await key('keyup', 'p');
    const st1 = await evalJs(`window.__pong.state.serveTimer`);
    await sleep(300);
    const st2 = await evalJs(`window.__pong.state.serveTimer`);
    check('7. serve countdown frozen while paused', st1 > 0 && st1 === st2, `${st1} -> ${st2}`);

    // ----------------------------------------------------- input ignored
    const py1 = await evalJs(`window.__pong.state.playerY`);
    await evalJs(`document.getElementById('board').dispatchEvent(new MouseEvent('mousemove', { clientY: 60, bubbles: true }))`);
    await key('keydown', 'w');
    await sleep(200);
    await key('keyup', 'w');
    const py2 = await evalJs(`window.__pong.state.playerY`);
    check('8. pointer + keyboard input ignored while paused', py1 === py2, `${py1} -> ${py2}`);

    // ------------------------------------------------- DISCO letters ignored
    for (const k of ['d', 'i', 's', 'c', 'o']) { await key('keydown', k); await key('keyup', k); }
    check('9. DISCO egg letters ignored while paused (not consumed)',
      await evalJs(`window.__pong.discoActive() === false`));

    // ---------------------------------------------------- e.repeat guard
    await key('keydown', 'p', true);
    await key('keyup', 'p', true);
    check('10. held P (e.repeat) does not re-toggle', await evalJs(`window.__pong.isPaused() === true`));

    // ----------------------------------------------------- Escape resume
    await key('keydown', 'Escape');
    await key('keyup', 'Escape');
    check('11. Escape resumes', await evalJs(`window.__pong.isPaused() === false`));
    check('12. overlay hidden after resume', await evalJs(
      `document.getElementById('overlay').classList.contains('hidden')`));

    // ------------------------------------------------- blur auto-pause
    await evalJs(`window.__pong.state.serveTimer = 5; window.__pong.state.ball.vx = 4;`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    check('13. blur auto-pauses during play', await evalJs(`window.__pong.isPaused() === true`));
    check('14. blur pause shows Paused overlay', await evalJs(
      `!document.getElementById('overlay').classList.contains('hidden') &&
       document.getElementById('overlay-title').textContent === 'Paused'`));

    // ------------------------------------- paused-aware overlay button
    const scoreBefore = await evalJs(`window.__pong.state.scorePlayer`);
    await evalJs(`document.getElementById('overlay-button').click()`);
    check('15. overlay button resumes (not restart) when paused', await evalJs(
      `window.__pong.isPaused() === false &&
       document.getElementById('overlay').classList.contains('hidden') &&
       window.__pong.state.scorePlayer === ${scoreBefore}`));

    // -------------------------------------------- Space resumes when paused
    await key('keydown', 'p');
    await key('keyup', 'p');
    await evalJs(`window.__pong.state.scorePlayer = 4;`);
    await key('keydown', ' ');
    await key('keyup', ' ');
    check('16. Space resumes when paused (does not restart)', await evalJs(
      `window.__pong.isPaused() === false && window.__pong.state.scorePlayer === 4`));

    // ------------------------------------------------ startGame clears paused
    await key('keydown', 'p');
    await key('keyup', 'p');
    await evalJs(`window.__pong.startGame()`);
    check('17. startGame() clears paused', await evalJs(
      `window.__pong.isPaused() === false &&
       document.getElementById('overlay').classList.contains('hidden')`));

    // -------------------------------------------------- programmatic pause()
    check('18. pause()/resume() hooks work during play', await evalJs(`(
      window.__pong.pause(), window.__pong.isPaused() === true &&
      (window.__pong.resume(), window.__pong.isPaused() === false)
    )`));

    // ---------------------------------------------------- game-over flow
    await evalJs(`window.__pong.state.scoreAi = 6; window.__pong.state.serveTimer = 0;`);
    await evalJs(`window.__pong.setBall(-30, 270, -2, 0)`); // ball exits left -> AI scores
    await sleep(300);
    check('19. game over still triggers while unpaused', await evalJs(
      `window.__pong.state.gameOver === true && window.__pong.state.running === false`));
    check('20. game-over overlay shown, pause ignored after game over', await evalJs(`(
      document.getElementById('overlay-title').textContent === 'AI Wins!' &&
      (window.__pong.pause(), window.__pong.isPaused() === false)
    )`));

    // ------------------------------------------------------------ summary
    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra && !r.ok ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    if (failed > 0) {
      console.log(`\nPONG PAUSE SMOKE FAILED (${failed}/${results.length})`);
      process.exitCode = 1;
    } else {
      console.log(`\nPONG PAUSE SMOKE OK (${results.length} checks)`);
    }
  } catch (e) {
    console.error('SMOKE ERROR:', e);
    process.exitCode = 1;
  } finally {
    try { chrome.kill(); } catch {}
    try { srv.close(); } catch {}
  }
})();