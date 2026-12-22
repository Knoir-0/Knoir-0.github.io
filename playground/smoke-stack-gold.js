// Headless smoke test for Neon Stack golden-hour easter egg (games/stack).
// Usage: node smoke-stack-gold.js
//
// Covers: boot + hook, partial word no-op, wrong-letter reset (incl. fresh-G
// restart), full G-O-L-D typing activates golden hour, hook-based activation,
// re-complete while active no-op, real-time expiry, gameplay unaffected while
// gold, reset clears gold state, zero console/page errors.
//
// Launches a local static server on PORT plus a dedicated Chrome on CDP_PORT,
// drives the game via the window.__stack hook and Input.dispatchKeyEvent, and
// fails loudly on console/protocol errors.

const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = __dirname;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT_FILE = process.env.PORT || '8817';
const CDP_PORT_FILE = process.env.CDP_PORT || '9247';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

async function freePort(start) {
  for (let p = start; p < start + 40; p++) {
    const ok = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(p, '127.0.0.1');
    });
    if (ok) return p;
  }
  throw new Error('No free port found');
}

function makeServer(root) {
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent(req.url.split('?')[0]);
    let file;
    if (urlPath === '/' || urlPath === '') file = path.join(root, 'index.html');
    else file = path.join(root, urlPath);
    if (!file.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
}

async function getJSON(url) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('CDP endpoint not ready: ' + url);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const port = await freePort(Number(PORT_FILE));
  const cdpPort = await freePort(Number(CDP_PORT_FILE));
  const server = makeServer(ROOT);
  await new Promise(r => server.listen(port, '127.0.0.1', r));

  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-allow-origins=*', `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${path.join(ROOT, '.chrome-smoke-profile')}`,
    `http://127.0.0.1:${port}/games/stack/index.html`,
  ], { stdio: 'ignore' });

  const problems = [];
  const checks = [];
  let ws = null;
  try {
    const list = await getJSON(`http://127.0.0.1:${cdpPort}/json/list`);
    const page = list.find(t => t.type === 'page' && t.url && t.url.startsWith('http')) ||
                 list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!page) throw new Error('No page target');

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let nextId = 1;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') {
        problems.push('PAGE EXCEPTION: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        problems.push('CONSOLE ERROR: ' + msg.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 200));
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (msg) => msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result));
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (res.exceptionDetails) throw new Error('Eval threw: ' + JSON.stringify(res.exceptionDetails).slice(0, 400));
      return res.result.value;
    };
    const pressKey = async (code, key) => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
      await sleep(40);
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/games/stack/index.html` });
    await sleep(500);

    let hookReady = false;
    for (let i = 0; i < 40; i++) {
      hookReady = await evalJs('!!window.__stack');
      if (hookReady) break;
      await sleep(250);
    }
    checks.push(['__stack hook present', hookReady === true]);

    // --- boot state ---
    const boot = await evalJs('window.__stack.state()');
    checks.push(['boots in ready phase, not gold', boot.phase === 'ready' && boot.height === 0]);
    checks.push(['gold starts inactive', (await evalJs('window.__stack.goldActive()')) === false]);

    // --- start the game (first drop) ---
    await evalJs('window.__stack.drop(); true;');
    const started = await evalJs('window.__stack.state()');
    checks.push(['first drop enters playing phase', started.phase === 'playing' && started.height === 1]);

    // --- partial word is a no-op ---
    await pressKey('KeyG', 'g');
    await pressKey('KeyO', 'o');
    await pressKey('KeyL', 'l');
    checks.push(['partial G-O-L does not activate gold',
      (await evalJs('window.__stack.goldActive()')) === false]);

    // --- wrong letter resets sequence ---
    await pressKey('KeyX', 'x');                    // X breaks G-O-L-X
    checks.push(['wrong letter resets the sequence',
      (await evalJs('window.__stack.goldActive()')) === false]);
    // Replay: after X reset, retype full word and confirm activation works.
    for (const [code, key] of [['KeyG','g'],['KeyO','o'],['KeyL','l'],['KeyD','d']]) await pressKey(code, key);
    checks.push(['full G-O-L-D activates golden hour after a reset',
      (await evalJs('window.__stack.goldActive()')) === true]);

    // --- re-complete while active is a no-op (no crash, still gold) ---
    for (const [code, key] of [['KeyG','g'],['KeyO','o'],['KeyL','l'],['KeyD','d']]) await pressKey(code, key);
    checks.push(['re-completing while active keeps gold on',
      (await evalJs('window.__stack.goldActive()')) === true]);

    // --- gameplay unaffected while gold: a drop still stacks ---
    const beforeDrop = await evalJs('window.__stack.state()');
    await evalJs('window.__stack.drop(); true;');
    const afterDrop = await evalJs('window.__stack.state()');
    checks.push(['drops still stack while gold is active',
      afterDrop.height === beforeDrop.height + 1 && afterDrop.phase === 'playing']);

    // --- reset clears gold state ---
    await evalJs('window.__stack.reset(); true;');
    checks.push(['reset clears gold state',
      (await evalJs('window.__stack.goldActive()')) === false &&
      (await evalJs('window.__stack.state()')).phase === 'ready']);

    // --- hook activation + real expiry (6s window, poll down) ---
    await evalJs('window.__stack.drop(); window.__stack.gold(); true;');
    checks.push(['hook gold() activates golden hour',
      (await evalJs('window.__stack.goldActive()')) === true]);
    await sleep(6500);
    checks.push(['golden hour expires after ~6s',
      (await evalJs('window.__stack.goldActive()')) === false]);

    // --- gold while NOT playing is ignored via typing (ready phase) ---
    await evalJs('window.__stack.reset(); true;');
    for (const [code, key] of [['KeyG','g'],['KeyO','o'],['KeyL','l'],['KeyD','d']]) await pressKey(code, key);
    checks.push(['typing G-O-L-D in ready phase does not activate',
      (await evalJs('window.__stack.goldActive()')) === false]);

    // --- no errors ---
    checks.push(['no console/page errors', problems.length === 0]);
  } finally {
    if (ws) ws.close();
    chrome.kill('SIGKILL');
    server.close();
  }

  let failed = 0;
  for (const [name, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
    if (!ok) failed++;
  }
  for (const p of problems) console.log('PROBLEM: ' + p);
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();