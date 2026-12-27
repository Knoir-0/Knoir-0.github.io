// Headless smoke test for Neon Slice KATANA MODE easter egg (games/neon-slice).
// Usage: node smoke-neon-slice-katana.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8802;
const CDP = 9232;
const GAME_URL = `http://127.0.0.1:${PORT}/games/neon-slice/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/neon-slice-katana-smoke-profile',
    '--window-size=900,900', 'about:blank',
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
      if (r.result?.exceptionDetails) errors.push(r.result.exceptionDetails.exception?.description || 'eval error');
      return r.result?.result?.value;
    };

    const key = (ch, repeat = false) => evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', {
      key: ${JSON.stringify(ch)}, code: ${JSON.stringify(ch.length === 1 ? 'Key' + ch.toUpperCase() : ch)},
      repeat: ${!!repeat}, bubbles: true, cancelable: true }))`);
    const typeWord = async (w) => { for (const c of w) await key(c, false); };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(600);
    await evalJs(`localStorage.removeItem('neonSliceKatana_v1')`);
    await send('Page.reload');
    await sleep(600);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot clean
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('katana boots off', await evalJs(`window.__neonSlice.katana() === false && window.__neonSlice.state().katana === false`));

    // 2. Typing while not running is ignored
    await typeWord('katana');
    check('katana word ignored when idle', await evalJs(`window.__neonSlice.katana() === false && window.__neonSlice.eggSeq() === 0`));

    // 3. Start round
    await evalJs(`document.getElementById('overlay-button').click()`);
    await sleep(150);
    await evalJs(`window.__neonSlice.freezeSpawns(); window.__neonSlice.clearFruits();`);

    // 4. Partial word, wrong letter reset, k restarts
    await typeWord('kata');
    check('partial word "kata" advances eggSeq to 4 without activating',
      await evalJs(`window.__neonSlice.eggSeq() === 4 && !window.__neonSlice.katana()`));
    await key('x');
    check('wrong letter resets eggSeq to 0', await evalJs(`window.__neonSlice.eggSeq() === 0`));
    await key('k');
    check('"k" restarts eggSeq to 1', await evalJs(`window.__neonSlice.eggSeq() === 1`));
    await key('k');
    check('mid-seq "k" restarts eggSeq to 1', await evalJs(`window.__neonSlice.eggSeq() === 1`));

    // 5. Complete word toggles katana ON + persists
    await typeWord('atana');
    check('completing "katana" enables katana mode',
      await evalJs(`window.__neonSlice.katana() === true && window.__neonSlice.state().katana === true && window.__neonSlice.eggSeq() === 0`));
    check('katana persisted to localStorage',
      await evalJs(`localStorage.getItem('neonSliceKatana_v1') === '1'`));

    // 6. Repeat keydown on final letter does not toggle off
    await typeWord('katan');
    await key('a', true);
    check('OS repeat on final "a" does not toggle katana off',
      await evalJs(`window.__neonSlice.katana() === true`));
    await evalJs(`window.__neonSlice.resetEggSeq()`);

    // 7. 2x fruit points in katana mode
    const s2x = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.clearFruits();
      h.spawnFruitNow(240, 200, 1); // orange (base 1 -> 2 in katana)
      h.slice(140, 200, 340, 200);
      h.spawnFruitNow(240, 240, 0); // watermelon (base 2 -> 4 in katana)
      h.slice(140, 240, 340, 240);
      return h.state().score;
    })()`);
    check('katana mode doubles fruit points (1*2 + 2*2 = 6)', s2x === 6, `score=${s2x}`);

    // 8. Wider blade reach for fruit (distance 32px: hits in katana, misses when off)
    const reachRes = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.clearFruits();
      h.spawnFruitNow(240, 200, 1); // orange r=20: katana reach=38, normal reach=26
      h.slice(140, 168, 340, 168); // 32px above center
      const hitInKatana = h.state().fruits.length === 0;
      h.setKatana(false);
      h.spawnFruitNow(240, 200, 1);
      h.slice(140, 168, 340, 168);
      const missedNormal = h.state().fruits.length === 1;
      h.clearFruits();
      h.setKatana(true);
      return { hitInKatana, missedNormal };
    })()`);
    check('katana widens fruit slice reach without changing normal reach',
      reachRes.hitInKatana && reachRes.missedNormal, JSON.stringify(reachRes));

    // 9. Bomb hitbox is NOT widened in katana mode (bomb r=19, reach=25, dist 30 misses)
    const bombSafe = await evalJs(`(() => {
      const h = window.__neonSlice;
      h.clearFruits();
      const livesBefore = h.state().lives;
      h.spawnBombNow(240, 300);
      h.slice(140, 270, 340, 270); // 30px above bomb center
      const s = h.state();
      h.clearFruits();
      return s.lives === livesBefore && s.bombsHit === 0;
    })()`);
    check('bomb hitbox stays tight (30px near-miss safe in katana)', bombSafe);

    // 10. Pause resilience: partial seq preserved, egg letters ignored while paused, resume finishes toggle off
    await typeWord('kat');
    await key('Escape', false);
    const pausedState = await evalJs(`window.__neonSlice.state().paused`);
    await typeWord('zkatana');
    const whilePaused = await evalJs(`({ katana: window.__neonSlice.katana(), seq: window.__neonSlice.eggSeq() })`);
    await key('Escape', false);
    await typeWord('ana');
    const afterResume = await evalJs(`({ paused: window.__neonSlice.state().paused, katana: window.__neonSlice.katana(), stored: localStorage.getItem('neonSliceKatana_v1') })`);
    check('paused ignores egg letters without losing partial sequence',
      pausedState && whilePaused.katana === true && whilePaused.seq === 3,
      JSON.stringify({ pausedState, whilePaused }));
    check('resuming and finishing "ana" toggles katana OFF + persists "0"',
      !afterResume.paused && afterResume.katana === false && afterResume.stored === '0',
      JSON.stringify(afterResume));

    // 11. Reload persistence check
    await typeWord('katana');
    check('re-enabling katana sets true before reload', await evalJs(`window.__neonSlice.katana() === true`));
    await send('Page.reload');
    await sleep(600);
    check('katana persists across reload', await evalJs(`window.__neonSlice.katana() === true && window.__neonSlice.state().katana === true`));

    // Clean up persistence
    await evalJs(`localStorage.removeItem('neonSliceKatana_v1')`);
    check('no runtime errors', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'NEON SLICE KATANA SMOKE OK' : `NEON SLICE KATANA SMOKE FAILED (${failed})`);
    ws.close();
    if (failed > 0) process.exitCode = 1;
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit();
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });
