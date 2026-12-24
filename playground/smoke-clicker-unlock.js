// Regression test for BUG-CLICKER-1 (cosmic-clicker):
// Newly-unlocked shop upgrades must appear as soon as lifetimeStardust
// crosses their unlockAt threshold (via gameTick -> updateShopAffordability),
// without needing a purchase or reload.
// Usage: node smoke-clicker-unlock.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8799;
const RESULTS = [];
const check = (name, ok, extra = '') => RESULTS.push({ name, ok, extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    http.createServer((req, res) => {
      const p = path.join(__dirname, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
      require('fs').readFile(p, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'text/plain' });
        res.end(data);
      });
    }).listen(PORT, () => resolve());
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

(async () => {
  await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9229', '--user-data-dir=/tmp/clicker-unlock-profile',
    '--window-size=1000,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson('http://127.0.0.1:9229/json'); break; } catch {}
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
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/games/cosmic-clicker/index.html` });
    await sleep(1500);

    // 1. Clean slate: stardust-gloves (unlockAt 50) hidden at lifetime 0
    await evalJs(`(function(){
      window.CosmicAPI.state.lifetimeStardust = 0;
      window.CosmicAPI.state.stardust = 0;
      window.CosmicAPI.state.upgrades.forEach(u => u.count = 0);
      document.querySelector('[data-upgrade="stardust-gloves"]').style.display = 'none';
      document.querySelector('[data-upgrade="nebula-harvester"]').style.display = 'none';
    })()`);
    check('locked card starts hidden',
      (await evalJs(`document.querySelector('[data-upgrade="stardust-gloves"]').style.display`)) === 'none');

    // 2. Cross the unlock threshold passively; gameTick should reveal it
    await evalJs(`(function(){
      window.CosmicAPI.state.lifetimeStardust = 51;
      window.CosmicAPI.state.stardust = 100;
    })()`);
    await sleep(400); // > TICK_INTERVAL_MS (100)
    const glovesDisplay = await evalJs(`document.querySelector('[data-upgrade="stardust-gloves"]').style.display`);
    check('stardust-gloves visible after passive unlock', glovesDisplay === '', `display=${JSON.stringify(glovesDisplay)}`);

    // 3. Card is rendered with name/cost (not just an empty visible button)
    check('unlocked card rendered with content',
      (await evalJs(`document.querySelector('[data-upgrade="stardust-gloves"]').textContent.includes('Gloves')`)) === true);
    check('unlocked card enabled when affordable',
      (await evalJs(`document.querySelector('[data-upgrade="stardust-gloves"]').disabled`)) === false);

    // 4. Higher tier (250) still hidden at lifetime 51
    check('nebula-harvester still hidden below its threshold',
      (await evalJs(`document.querySelector('[data-upgrade="nebula-harvester"]').style.display`)) === 'none');

    // 5. Crossing 250 passively also reveals it
    await evalJs(`window.CosmicAPI.state.lifetimeStardust = 300;`);
    await sleep(400);
    check('nebula-harvester visible after passive unlock',
      (await evalJs(`document.querySelector('[data-upgrade="nebula-harvester"]').style.display`)) === '');

    // 6. No page errors during the whole run
    check('zero page errors', errors.length === 0, errors.slice(0, 2).join(' | '));

    let failed = 0;
    for (const r of RESULTS) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed ? `SMOKE FAIL (${failed}/${RESULTS.length})` : `SMOKE PASS (${RESULTS.length}/${RESULTS.length})`);
    ws.close();
  } finally {
    chrome.kill();
  }
  process.exit(RESULTS.every((r) => r.ok) ? 0 : 1);
})();