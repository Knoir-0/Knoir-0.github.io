// Headless browser regression test for BUG-MEADOW-1 (super-meadow):
// keydown handler must ignore OS key repeat, and window blur must
// auto-pause + clear held inputs.
// Usage: node smoke-super-meadow-pause.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8811;
const CDP = 9241;
const PROFILE = '/tmp/super-meadow-pause-smoke-profile';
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
    const key = (code, repeat) => evalJS(
      `window.dispatchEvent(new KeyboardEvent('keydown', { code: ${JSON.stringify(code)}, repeat: ${!!repeat} }))`
    );
    const keyUp = (code) => evalJS(
      `window.dispatchEvent(new KeyboardEvent('keyup', { code: ${JSON.stringify(code)} }))`
    );

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(700);

    // 1. Start the game via test hook
    await evalJS(`window.__meadow.start()`);
    await sleep(250);
    const started = await evalJS(`window.__meadow.state()`);
    check('game starts via __meadow.start()', started && started.state === 'playing');

    // 2. Fresh KeyP pauses and shows the Paused overlay
    await key('KeyP', false);
    await sleep(100);
    const paused = await evalJS(`({
      state: window.__meadow.state().state,
      title: document.getElementById('overlay-title').textContent,
      visible: !document.getElementById('overlay').classList.contains('hidden')
    })`);
    check('fresh KeyP pauses and shows Paused overlay',
      paused && paused.state === 'paused' && paused.title === 'Paused' && paused.visible);

    // 3. repeat KeyP must NOT unpause (BUG-MEADOW-1)
    await key('KeyP', true);
    await key('KeyP', true);
    await key('KeyP', true);
    await sleep(100);
    const afterRepeatP = await evalJS(`window.__meadow.state().state`);
    check('repeat KeyP does not unpause', afterRepeatP === 'paused');

    // 4. repeat Escape must be ignored (BUG-MEADOW-1)
    await key('Escape', true);
    await key('Escape', true);
    await sleep(100);
    const afterRepeatEsc = await evalJS(`window.__meadow.state().state`);
    check('repeat Escape does not unpause', afterRepeatEsc === 'paused');

    // 5. Fresh KeyP resumes
    await key('KeyP', false);
    await sleep(100);
    const resumed = await evalJS(`({
      state: window.__meadow.state().state,
      overlayHidden: document.getElementById('overlay').classList.contains('hidden')
    })`);
    check('fresh KeyP resumes play and hides overlay',
      resumed && resumed.state === 'playing' && resumed.overlayHidden);

    // 6. repeat KeyM must NOT flip mute (BUG-MEADOW-1, same class as BUG-ORBIT-1)
    await key('KeyM', true);
    await key('KeyM', true);
    await key('KeyM', true);
    await key('KeyM', true);
    await key('KeyM', true);
    await sleep(50);
    const muteAfterRepeat = await evalJS(`({
      muted: document.getElementById('mute-btn').classList.contains('muted'),
      stored: localStorage.getItem('super-meadow-muted')
    })`);
    check('repeat KeyM does not toggle mute or re-persist',
      muteAfterRepeat && muteAfterRepeat.muted === false && muteAfterRepeat.stored !== '1');

    // 7. Fresh KeyM still toggles mute + persists (and toggles back)
    await key('KeyM', false);
    await sleep(50);
    const muteOn = await evalJS(`({
      muted: document.getElementById('mute-btn').classList.contains('muted'),
      stored: localStorage.getItem('super-meadow-muted')
    })`);
    check('fresh KeyM toggles mute on and persists', muteOn && muteOn.muted === true && muteOn.stored === '1');
    await key('KeyM', false);
    await sleep(50);
    const muteOff = await evalJS(`localStorage.getItem('super-meadow-muted')`);
    check('fresh KeyM toggles mute back off and persists', muteOff === '0');

    // 8. Held arrow still moves the player (movement is edge-triggered, unaffected by guard)
    const beforeMove = await evalJS(`window.__meadow.player().x`);
    await key('ArrowRight', false);
    await sleep(350);
    const duringMove = await evalJS(`({ x: window.__meadow.player().x, state: window.__meadow.state().state })`);
    await keyUp('ArrowRight');
    check('held ArrowRight still moves the player while playing',
      duringMove && duringMove.state === 'playing' && duringMove.x > beforeMove + 5);

    // 9. blur while playing auto-pauses and clears held inputs (BUG-MEADOW-1)
    await key('ArrowRight', false); // latch a held key (keyup will be skipped, like a real window switch)
    await evalJS(`window.dispatchEvent(new Event('blur'))`);
    await sleep(100);
    const afterBlur = await evalJS(`({
      state: window.__meadow.state().state,
      input: window.__meadow.input(),
      title: document.getElementById('overlay-title').textContent
    })`);
    check('blur while playing auto-pauses with Paused overlay',
      afterBlur && afterBlur.state === 'paused' && afterBlur.title === 'Paused');
    check('blur clears held movement/jump inputs (no latch)',
      afterBlur && afterBlur.input &&
      afterBlur.input.left === false && afterBlur.input.right === false &&
      afterBlur.input.jump === false && afterBlur.input.jumpPressed === false);

    // 10. blur while already paused is a no-op
    await evalJS(`window.dispatchEvent(new Event('blur'))`);
    await sleep(100);
    const stateAfterSecondBlur = await evalJS(`window.__meadow.state().state`);
    check('blur while paused stays paused (no-op)', stateAfterSecondBlur === 'paused');

    // 11. Fresh KeyP after blur-resume restores playing with score intact
    const scoreBefore = (await evalJS(`window.__meadow.state()`)).score;
    await key('KeyP', false);
    await sleep(100);
    const afterResume = await evalJS(`({
      state: window.__meadow.state().state,
      score: window.__meadow.state().score,
      overlayHidden: document.getElementById('overlay').classList.contains('hidden')
    })`);
    check('resume after blur restores playing with score intact',
      afterResume && afterResume.state === 'playing' && afterResume.overlayHidden && afterResume.score === scoreBefore);

    check('zero console/runtime errors', errors.length === 0);
    if (errors.length) console.log('  ERRORS:', errors);

    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    srv.close();
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(PROFILE, { recursive: true, force: true }); break; } catch { await sleep(100); }
    }
  }

  console.log(failures === 0 ? '\nMEADOW PAUSE SMOKE OK' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})();