/**
 * smoke-memory-match-pause.js — FR8 pause + auto-pause on blur smoke test.
 *
 * Verifies:
 *  1. Escape / uppercase P toggles pause (overlay shows Paused / Resume).
 *  2. Timer frozen while paused; moves/streak preserved exactly.
 *  3. Card clicks + peek ignored while paused.
 *  4. Egg letters typed while paused are ignored and NOT consumed
 *     (typing 'peekaboo' after resume still fires the free peek).
 *  5. blur auto-pauses mid-round; blur after win is a no-op.
 *  6. Overlay Resume button resumes; pause before first flip doesn't start clock.
 *  7. init()/restart clears paused + restores victory overlay copy.
 *  8. No page errors.
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8824;
const CDP_PORT = 9254;
const ROOT = __dirname;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p === '/') p = '/index.html';
      const f = path.join(ROOT, p);
      fs.readFile(f, (err, data) => {
        if (err) { res.writeHead(404); res.end('nf'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    srv.listen(PORT, () => resolve(srv));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        console.error('PAGE ERROR:', JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
        this.pageError = true;
      }
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval threw: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }
  async key(k, code, vk) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  }
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  const cdp = new CDP(ws);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  return cdp;
}

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok - ' + name); }
  else { failed++; console.error('  FAIL - ' + name); }
}

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--user-data-dir=/tmp/memory-match-pause-profile', '--window-size=900,700', 'about:blank'
  ], { stdio: 'ignore' });
  const cleanup = () => { try { chrome.kill(); } catch {} srv.close(); };

  try {
    let list = null;
    for (let i = 0; i < 40 && !list; i++) {
      await sleep(250);
      try { list = await new Promise((res, rej) => http.get(`http://127.0.0.1:${CDP_PORT}/json/list`, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => res(JSON.parse(d))); }).on('error', rej)); } catch {}
    }
    if (!list) throw new Error('Chrome DevTools endpoint never came up');
    const page = list.find((t) => t.type === 'page');
    const cdp = await connect(page.webSocketDebuggerUrl);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/memory-match/index.html` });
    await sleep(700);

    // ---- Setup: start the round with one card flip (starts the timer) ----
    check('hook present', await cdp.eval(`typeof __memoryMatch.pause === 'function' && typeof __memoryMatch.isPaused === 'function'`));
    check('not paused initially', await cdp.eval(`!__memoryMatch.isPaused()`));
    await cdp.eval(`__memoryMatch.clickCard(0)`);
    await sleep(1300);
    check('one card flipped, round active', (await cdp.eval(`__memoryMatch.state().won`)) === false);
    const sec1 = await cdp.eval(`parseInt(document.getElementById('timer').textContent.split(':')[1], 10)`);
    check('clock ticking (seconds > 0)', sec1 > 0);

    // ---- 1. Escape pauses ----
    await cdp.key('Escape', 'Escape', 27);
    await sleep(80);
    check('Escape pauses', await cdp.eval(`__memoryMatch.isPaused()`));
    check('state().paused true', (await cdp.eval(`__memoryMatch.state().paused`)) === true);
    check('overlay title is Paused', (await cdp.eval(`document.getElementById('victory-title').textContent`)) === 'Paused');
    check('overlay button says Resume', (await cdp.eval(`document.getElementById('play-again').textContent`)) === 'Resume');
    check('overlay visible', await cdp.eval(`!document.getElementById('victory-overlay').classList.contains('hidden')`));
    check('stats grid hidden while paused', await cdp.eval(`document.querySelector('.modal-stats').classList.contains('hidden')`));

    // ---- 2. Timer frozen while paused ----
    const before = await cdp.eval(`JSON.stringify(__memoryMatch.state())`);
    await sleep(1600);
    const sec2 = await cdp.eval(`parseInt(document.getElementById('timer').textContent.split(':')[1], 10)`);
    check('seconds frozen while paused', sec2 === sec1);
    check('moves/streak preserved while paused', (await cdp.eval(`JSON.stringify(__memoryMatch.state())`)) === before);

    // ---- 3. Card clicks + peek ignored while paused ----
    await cdp.eval(`__memoryMatch.clickCard(1)`);
    await cdp.eval(`__memoryMatch.peek()`);
    await sleep(80);
    check('card click ignored while paused', await cdp.eval(`!document.querySelectorAll('.card')[1].classList.contains('flipped')`));
    check('peek ignored while paused', await cdp.eval(`!__memoryMatch.state().peekUsed`));

    // ---- 4. Egg letters ignored (not consumed) while paused ----
    for (const ch of ['p', 'e', 'e', 'k']) {
      const up = ch.toUpperCase();
      await cdp.key(ch, 'Key' + up, up.charCodeAt(0));
    }
    await sleep(60);
    check('egg buffer empty while paused (lowercase p not pause)', await cdp.eval(`__memoryMatch.typeBuf().length`) === 0);
    check('still paused after egg letters', await cdp.eval(`__memoryMatch.isPaused()`));

    // ---- Escape resumes ----
    await cdp.key('Escape', 'Escape', 27);
    await sleep(80);
    check('Escape resumes', await cdp.eval(`!__memoryMatch.isPaused()`));
    check('overlay hidden after resume', await cdp.eval(`document.getElementById('victory-overlay').classList.contains('hidden')`));
    check('title restored', (await cdp.eval(`document.getElementById('victory-title').textContent`)) === 'Constellation Complete!');
    check('stats grid restored', await cdp.eval(`!document.querySelector('.modal-stats').classList.contains('hidden')`));

    // ---- Timer resumes ticking ----
    await sleep(1300);
    const sec3 = await cdp.eval(`parseInt(document.getElementById('timer').textContent.split(':')[1], 10)`);
    check('clock ticking again after resume', sec3 > sec2);

    // ---- Uppercase P toggles pause + Resume button works ----
    await cdp.key('P', 'KeyP', 80);
    await sleep(80);
    check('uppercase P pauses', await cdp.eval(`__memoryMatch.isPaused()`));
    await cdp.eval(`document.getElementById('play-again').click()`);
    await sleep(80);
    check('Resume button resumes', await cdp.eval(`!__memoryMatch.isPaused()`));
    check('button label restored', (await cdp.eval(`document.getElementById('play-again').textContent`)) === 'Play Again');

    // ---- Egg works after resume (letters not lost semantics) ----
    for (const ch of ['p', 'e', 'e', 'k', 'a', 'b', 'o', 'o']) {
      const up = ch.toUpperCase();
      await cdp.key(ch, 'Key' + up, up.charCodeAt(0));
    }
    await sleep(80);
    check('peekaboo egg fires after resume (free peek used)', (await cdp.eval(`__memoryMatch.state().peekUsed`)) === true);

    // ---- 5. blur auto-pauses mid-round ----
    await cdp.eval(`window.dispatchEvent(new Event('blur'))`);
    await sleep(80);
    check('blur auto-pauses mid-round', await cdp.eval(`__memoryMatch.isPaused()`));

    // ---- 7. restart clears paused + restores copy ----
    await cdp.eval(`__memoryMatch.restart()`);
    await sleep(80);
    check('restart clears paused', await cdp.eval(`!__memoryMatch.isPaused()`));
    check('restart hides overlay', await cdp.eval(`document.getElementById('victory-overlay').classList.contains('hidden')`));
    check('restart resets clock', (await cdp.eval(`document.getElementById('timer').textContent`)) === '0:00');

    // ---- 6. pause before first flip does not start the clock ----
    await cdp.key('Escape', 'Escape', 27);
    await sleep(60);
    check('pause before first flip works', await cdp.eval(`__memoryMatch.isPaused()`));
    await cdp.key('Escape', 'Escape', 27);
    await sleep(1400);
    check('clock stays at 0:00 (no flip before pause)', (await cdp.eval(`document.getElementById('timer').textContent`)) === '0:00');

    // ---- Win the round, then blur + P are no-ops ----
    await cdp.eval(`
      (function () {
        var seen = {};
        __memoryMatch.cards().forEach(function (c) { (seen[c.symbol] = seen[c.symbol] || []).push(c.index); });
        Object.keys(seen).forEach(function (s) {
          __memoryMatch.clickCard(seen[s][0]);
          __memoryMatch.clickCard(seen[s][1]);
        });
      })()
    `);
    await sleep(600);
    check('round won', (await cdp.eval(`__memoryMatch.state().won`)) === true);
    await cdp.eval(`window.dispatchEvent(new Event('blur'))`);
    await sleep(80);
    check('blur after win is a no-op', await cdp.eval(`!__memoryMatch.isPaused()`));
    await cdp.key('Escape', 'Escape', 27);
    await sleep(80);
    check('Escape after win is a no-op', await cdp.eval(`!__memoryMatch.isPaused()`));
    check('victory overlay shown', await cdp.eval(`!document.getElementById('victory-overlay').classList.contains('hidden')`));

    check('no page errors', !cdp.pageError);

    console.log(`\n${passed} passed, ${failed} failed`);
    cleanup();
    process.exit(failed ? 1 : 0);
  } catch (e) {
    console.error('SMOKE ERROR:', e.message);
    cleanup();
    process.exit(1);
  }
})();