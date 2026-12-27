// Regression test for BUG-2048-2: winning merge that also fills the board must not
// soft-lock. Before the fix, the win branch in move() returned before the !canMove()
// check, and "Keep Playing" resume set state='playing' on a stuck board with no
// Game Over overlay.
// Usage: node smoke-2048-winlock.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8813;
const CDP = 9243;
const PROFILE = '/tmp/smoke-2048-winlock-profile';

function serve() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const p = path.join(__dirname, cleanUrl === '/' ? 'index.html' : cleanUrl);
      fs.readFile(p, (err, data) => {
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
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${PROFILE}`,
    '--window-size=900,900', 'about:blank',
  ], { stdio: 'ignore' });

  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail) => {
    if (ok) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
  };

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
      if (r.result?.exceptionDetails) {
        const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'eval error';
        errors.push(desc);
        console.log('  EVAL ERROR:', desc);
      }
      return r.result?.result?.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');

    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/2048/index.html` });
    await sleep(600);

    const realKey = async (key, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    };

    // Full board where 'left' merges the only equal pair (1024+1024 -> 2048).
    // After merge + random spawn (2 or 4) into the single empty cell at (0,3),
    // no adjacent equal tiles remain -> board is stuck.
    const STUCK_WIN_GRID = [
      [1024, 1024, 8, 16],
      [32, 64, 128, 256],
      [512, 1024, 32, 64],
      [2, 512, 128, 32],
    ];

    // ==================== Section 1: Enter resume on stuck win ====================
    console.log('\n[1] Winning merge fills the board — resume via Enter must show Game Over');

    const setupEnter = await evalJs(`(() => {
      const g = window.__game2048;
      g.start();
      g.setGrid(${JSON.stringify(STUCK_WIN_GRID)});
      g.move('left');
      return { state: g.state().state, peak: g.state().peak };
    })()`);
    check('1a. Winning move enters "won" state', setupEnter.state === 'won' && setupEnter.peak === 2048, JSON.stringify(setupEnter));

    await realKey('Enter', 'Enter', 13);
    await sleep(100);
    const afterEnter = await evalJs(`(() => {
      const overlay = document.getElementById('overlay');
      const title = document.getElementById('overlay-title');
      const s = window.__game2048.state();
      return { state: s.state, overlayHidden: overlay.classList.contains('hidden'), title: title.textContent };
    })()`);
    check(
      '1b. Enter resume on stuck board shows Game Over (state "over")',
      afterEnter.state === 'over' && !afterEnter.overlayHidden && afterEnter.title === 'Game Over',
      JSON.stringify(afterEnter)
    );

    // ==================== Section 2: overlay button resume on stuck win ====================
    console.log('\n[2] Winning merge fills the board — resume via overlay button must show Game Over');

    await evalJs(`(() => {
      const g = window.__game2048;
      g.start();
      g.setGrid(${JSON.stringify(STUCK_WIN_GRID)});
      g.move('left');
    })()`);
    const btn = await evalJs(`(() => {
      document.getElementById('overlay-button').click();
      const overlay = document.getElementById('overlay');
      const title = document.getElementById('overlay-title');
      const s = window.__game2048.state();
      return { state: s.state, overlayHidden: overlay.classList.contains('hidden'), title: title.textContent };
    })()`);
    check(
      '2a. Button resume on stuck board shows Game Over (state "over")',
      btn.state === 'over' && !btn.overlayHidden && btn.title === 'Game Over',
      JSON.stringify(btn)
    );

    // Game Over offers Try Again; clicking it restarts.
    const restarted = await evalJs(`(() => {
      document.getElementById('overlay-button').click();
      return window.__game2048.state().state;
    })()`);
    check('2b. Game Over overlay restarts the game via button', restarted === 'playing', restarted);

    // ==================== Section 3: normal win still resumes to playing ====================
    console.log('\n[3] Winning merge with room left — resume still goes to "playing" (fix not too broad)');

    const normalWin = await evalJs(`(() => {
      const g = window.__game2048;
      g.start();
      g.setGrid([[1024, 1024, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
      g.move('left');
      const wonState = g.state().state;
      return { wonState };
    })()`);
    await realKey('Enter', 'Enter', 13);
    await sleep(100);
    const afterNormal = await evalJs(`(() => {
      const overlay = document.getElementById('overlay');
      const s = window.__game2048.state();
      return { state: s.state, overlayHidden: overlay.classList.contains('hidden') };
    })()`);
    check(
      '3a. Normal win resumes to "playing" with overlay hidden',
      normalWin.wonState === 'won' && afterNormal.state === 'playing' && afterNormal.overlayHidden,
      JSON.stringify({ normalWin, afterNormal })
    );

    // ==================== Section 4: stuck-but-not-winning board unaffected ====================
    console.log('\n[4] Stuck board without a win still triggers Game Over in move()');

    const stuckNoWin = await evalJs(`(() => {
      const g = window.__game2048;
      g.start();
      // Full board, one adjacent pair to merge (2+2), but the merge fills remaining
      // cells such that after spawn there are no moves. Simplest: use the stuck-win
      // grid minus the 1024 pair -> merge 1024s but keep 2048 threshold unreached is
      // impossible with 1024s, so instead use 512+512 merge.
      g.setGrid([
        [512, 512, 8, 16],
        [32, 64, 128, 256],
        [1024, 512, 32, 64],
        [2, 256, 128, 32],
      ]);
      g.move('left');
      const s = g.state();
      const overlay = document.getElementById('overlay');
      const title = document.getElementById('overlay-title');
      return { state: s.state, overlayHidden: overlay.classList.contains('hidden'), title: title.textContent };
    })()`);
    check(
      '4a. Non-winning stuck merge ends the game immediately',
      stuckNoWin.state === 'over' && !stuckNoWin.overlayHidden && stuckNoWin.title === 'Game Over',
      JSON.stringify(stuckNoWin)
    );

    check('Zero console/page errors', errors.length === 0, errors.join(' | '));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();