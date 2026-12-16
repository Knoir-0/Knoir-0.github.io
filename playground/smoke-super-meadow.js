// Headless browser smoke test for Super Meadow (games/super-meadow).
// Usage: node smoke-super-meadow.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8809;
const CDP = 9239;
const PROFILE = '/tmp/super-meadow-smoke-profile';
const GAME_URL = `http://127.0.0.1:${PORT}/games/super-meadow/index.html`;

function serve() {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = req.url.split('?')[0];
      if (urlPath === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      const p = path.join(__dirname, urlPath === '/' ? 'index.html' : urlPath);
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
    '--window-size=1100,800', 'about:blank',
  ], { stdio: 'ignore' });

  let failures = 0;
  const check = (name, cond) => {
    if (cond) console.log('  ok -', name);
    else { console.log('  FAIL -', name); failures++; }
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
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails.text);
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push(msg.params.entry.text);
      }
    };
    await new Promise((r) => (ws.onopen = r));
    const send = (method, params = {}) => new Promise((resolve) => {
      const myId = ++id;
      pending.set(myId, resolve);
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
    const evalJS = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (res.result && res.result.exceptionDetails) {
        errors.push(res.result.exceptionDetails.text);
        return undefined;
      }
      return res.result && res.result.result ? res.result.result.value : undefined;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    // 1. Canvas & initial menu
    const boot = await evalJS(`(() => {
      const c = document.getElementById('board');
      const ctx = c.getContext('2d');
      const px = ctx.getImageData(480, 240, 1, 1).data;
      const lvlBtns = document.querySelectorAll('#level-select .level-btn').length;
      const overlayVisible = !document.getElementById('overlay').classList.contains('hidden');
      return { w: c.width, h: c.height, nonBlack: px[0] + px[1] + px[2] > 0, lvlBtns, overlayVisible };
    })()`);
    check('canvas is 960x480 and rendered', boot && boot.w === 960 && boot.h === 480 && boot.nonBlack);
    check('start overlay visible with 9 level-select buttons', boot && boot.overlayVisible && boot.lvlBtns === 9);

    // 2. Start Game via button
    await evalJS(`document.getElementById('overlay-button').click()`);
    await sleep(250);
    const playing1 = await evalJS(`({
      overlayHidden: document.getElementById('overlay').classList.contains('hidden'),
      levelText: document.getElementById('level').textContent,
      timerBefore: parseInt(document.getElementById('timer').textContent, 10)
    })`);
    check('Start Game hides overlay and starts level 1/9', playing1 && playing1.overlayHidden && playing1.levelText === '1/9');

    // 3. Move right + jump
    await evalJS(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    })()`);
    await sleep(300);
    await evalJS(`(() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight' }));
    })()`);

    // 4. Pause via Escape & resume via button
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }))`);
    await sleep(150);
    const paused = await evalJS(`({
      title: document.getElementById('overlay-title').textContent,
      visible: !document.getElementById('overlay').classList.contains('hidden'),
      lvlBtns: document.querySelectorAll('#level-select .level-btn').length
    })`);
    check('Escape pauses game and shows level select', paused && paused.visible && paused.title === 'Paused' && paused.lvlBtns === 9);

    // 5. Jump directly to Level 4 (Cavern Climb) from pause overlay level select
    await evalJS(`document.querySelectorAll('#level-select .level-btn')[3].click()`);
    await sleep(250);
    const lvl4 = await evalJS(`({
      levelText: document.getElementById('level').textContent,
      overlayHidden: document.getElementById('overlay').classList.contains('hidden')
    })`);
    check('level select jumps to Level 4/9 and resumes play', lvl4 && lvl4.levelText === '4/9' && lvl4.overlayHidden);

    // 6. Mute toggle button & M key + persistence
    const muteRes = await evalJS(`(() => {
      const btn = document.getElementById('mute-btn');
      const before = btn.classList.contains('muted');
      btn.click();
      const afterClick = btn.classList.contains('muted');
      const stored = localStorage.getItem('super-meadow-muted');
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }));
      const afterKey = btn.classList.contains('muted');
      return { before, afterClick, stored, afterKey };
    })()`);
    check('mute button and M key toggle and persist muted state',
      muteRes && muteRes.before === false && muteRes.afterClick === true && muteRes.stored === '1' && muteRes.afterKey === false);

    // 7. Pause button opens pause, Level 9 (Castle Keep) loads cleanly
    await evalJS(`document.getElementById('pause-btn').click()`);
    await sleep(100);
    await evalJS(`document.querySelectorAll('#level-select .level-btn')[8].click()`);
    await sleep(300);
    const lvl9 = await evalJS(`({
      levelText: document.getElementById('level').textContent,
      overlayHidden: document.getElementById('overlay').classList.contains('hidden')
    })`);
    check('pause button + level select loads Level 9/9 (Castle Keep)', lvl9 && lvl9.levelText === '9/9' && lvl9.overlayHidden);

    check('zero console/runtime errors', errors.length === 0);
    if (errors.length) console.log('  ERRORS:', errors);

    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    srv.close();
    fs.rmSync(PROFILE, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nALL SUPER MEADOW BROWSER SMOKE CHECKS PASSED' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})();