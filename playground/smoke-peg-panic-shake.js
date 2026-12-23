// Headless smoke test for games/peg-panic shake re-trigger (regression: PEG-1).
// Usage: node smoke-peg-panic-shake.js
//
// PEG-1 regression: shake() removed + re-added the 'shake' class via a reflow
// hack, but nothing ever removed the class after the animation finished, so
// only the FIRST bonus-peg hit ever shook the board. The fix adds an
// animationend listener that clears the class, so every bonus hit re-triggers.
// This suite:
//  1. first bonus hit -> shake class present (with the real CSS animation,
//     animationend fires ~0.28s later and removes the class),
//  2. after animationend -> class removed (the bug fix),
//  3. second bonus hit after animationend -> class present again (re-triggers),
//  4. dispatching a synthetic animationend immediately -> class removed (hook
//     works even in environments without a real animation, e.g. jsdom),
//  5. no uncaught page exceptions.

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 8822;
const CDP_PORT = 9252;
const chromeProfile = path.join(ROOT, '.chrome-smoke-profile-peg-panic-shake');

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
    // Helper installed in the page: simulate a bonus-peg collision with the
    // real ball step (dropBall + stepOnce) so shake() runs via its real path.
    await evalJs(`(() => {
      window.__bonusHit = (dx) => {
        const P = window.__pegPanic;
        const peg = P.state.pegs.find(p => p.kind === 'bonus' && !p.hit);
        if (!peg) return { ok: false, reason: 'no bonus peg' };
        P.dropBall(peg.x + (dx || 0), peg.y - 6, 0, 200);
        P.stepOnce(0.016);
        return { ok: true, hit: peg.hit, hasShake: document.getElementById('board-wrap').classList.contains('shake') };
      };
      return true;
    })()`);

    // 1. First bonus hit -> shake class present.
    const h1 = await evalJs(`(() => {
      window.__pegPanic.start();
      return window.__bonusHit(0);
    })()`);
    check('1. First bonus hit: peg hit + shake class applied',
      h1 && h1.ok && h1.hit === true && h1.hasShake === true, JSON.stringify(h1));

    // 2. Real animation (~0.28s) finishes -> animationend removes the class.
    await sleep(500);
    const afterEnd = await evalJs(`document.getElementById('board-wrap').classList.contains('shake')`);
    check('2. After animationend: shake class removed (PEG-1 fix)', afterEnd === false, 'hasShake=' + afterEnd);

    // 3. Second bonus hit -> class re-applied (the original bug made this a no-op).
    const h2 = await evalJs(`window.__bonusHit(0)`);
    check('3. Second bonus hit: shake re-triggers',
      h2 && h2.ok && h2.hit === true && h2.hasShake === true, JSON.stringify(h2));

    // 4. Synthetic animationend (jsdom-style, no real animation) clears the
    //    class immediately, proving the listener itself works.
    const synth = await evalJs(`(() => {
      const wrap = document.getElementById('board-wrap');
      if (!wrap.classList.contains('shake')) {
        // ensure class is on: re-hit or manual add fallback
        wrap.classList.add('shake');
      }
      wrap.dispatchEvent(new Event('animationend', { bubbles: true }));
      return { stillHas: wrap.classList.contains('shake') };
    })()`);
    check('4. animationend listener clears class (synthetic dispatch)',
      synth && synth.stillHas === false, JSON.stringify(synth));

    // 5. Third bonus hit still works after the synthetic clear (end-to-end).
    await sleep(500); // let any pending real animation settle
    const h3 = await evalJs(`window.__bonusHit(0)`);
    check('5. Third bonus hit: shake still re-triggers after synthetic clear',
      h3 && h3.ok && h3.hasShake === true, JSON.stringify(h3));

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