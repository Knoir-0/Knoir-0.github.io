// Regression tests for fixed bugs:
//   1. cosmic-clicker: prestige was farmable infinitely (lifetimeStardust never
//      reset, so pending levels stayed > 0 and the button stayed enabled after
//      prestiging). Also covers the "need X more" threshold display.
//   2. minesweeper: in Flag Mode on touch, long-press flagged a cell and the
//      synthetic click fired afterwards toggled the flag straight back off.
//   3. tetris: loadBest() accepted negative/garbage localStorage values. A
//      corrupt 'neonTetrisBest' of "-5" showed -5 in the HUD and, because any
//      score > -5 is true, the first game over overwrote the true best record.
//      Now validated with Number.isFinite && > 0 (falls back to 0).
// Usage: node smoke-bugfixes.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8792;
const RESULTS = [];
const check = (name, ok, extra = '') => RESULTS.push({ name, ok, extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(__dirname, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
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

(async () => {
  const srv = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9223', '--user-data-dir=/tmp/bugfix-smoke-profile',
    '--window-size=1000,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try { targets = await getJson('http://127.0.0.1:9223/json'); break; } catch {}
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
    const goto = async (url) => { await send('Page.navigate', { url }); await sleep(900); };

    await send('Runtime.enable');
    await send('Page.enable');

    // ---- cosmic-clicker: prestige exploit ------------------------------------
    const CC = `http://127.0.0.1:${PORT}/games/cosmic-clicker/index.html`;
    await goto(CC);
    // Inject the save on the *next* document, before the game's init script
    // runs. This dodges the beforeunload autosave, which would otherwise
    // overwrite localStorage with the old (empty) state during the reload.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.confirm = () => true;
      localStorage.setItem('cosmicClickerSave_v1', JSON.stringify({
        stardust: 0, totalClicks: 0, lifetimeStardust: 4000000, prestigeLevel: 0,
        upgrades: [], savedAt: Date.now() }));
    ` });
    // lifetime 4M = 4x REQ -> 2 total levels reachable.
    await evalJs(`location.reload(); true`);
    await sleep(1200);

    const btnText = () => evalJs(`document.getElementById('prestige-button').textContent.trim()`);
    const btnDisabled = () => evalJs(`document.getElementById('prestige-button').disabled`);

    check('prestige offers +2 levels at 4M lifetime', /\+2 levels?/.test(await btnText()), await btnText());

    await evalJs(`document.getElementById('prestige-button').click(); true`);
    await sleep(300);

    // The exploit: button stays enabled (+2 again) because lifetime is kept.
    check('button disabled after prestiging (no infinite farm)', await btnDisabled(), await btnText());
    check('next threshold shown is 5M (9xREQ - 4xREQ)',
      /need 5M|5,000,000|5\.00M/i.test(await btnText()), await btnText());

    // Forcing another prestige click must not grant levels.
    await evalJs(`document.getElementById('prestige-button').click(); true`);
    await sleep(200);
    const lvlText = await evalJs(`document.getElementById('prestige-level').textContent`);
    check('prestige level is exactly 2 after one prestige', /\b2\b/.test(lvlText), `prestige-level="${lvlText}"`);
    check('no JS errors in cosmic-clicker flow', errors.length === 0, errors.join(' | '));

    // ---- minesweeper: touch long-press flag ----------------------------------
    errors.length = 0;
    await goto(`http://127.0.0.1:${PORT}/games/minesweeper/index.html`);
    await evalJs(`document.getElementById('flag-toggle').click(); true`); // flag mode ON

    const cellSel = `document.querySelectorAll('#board .cell')[0]`;
    // touchstart -> 500ms long-press fires -> touchend -> synthetic click
    await evalJs(`(${cellSel}).dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true })); true`);
    await sleep(650);
    const flaggedAfterLongPress = await evalJs(`(${cellSel}).classList.contains('flagged')`);
    check('long-press flags the cell', flaggedAfterLongPress === true);

    await evalJs(`(${cellSel}).dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true })); true`);
    await evalJs(`(${cellSel}).dispatchEvent(new Event('click', { bubbles: true })); true`);
    await sleep(100);

    // The bug: synthetic click toggled the flag back off (net zero).
    const stillFlagged = await evalJs(`(${cellSel}).classList.contains('flagged')`);
    check('flag survives the synthetic post-touch click', stillFlagged === true);
    const hud = await evalJs(`document.getElementById('mines-count').textContent`);
    check('mine HUD decremented exactly once (9 left)', hud === '9', `mines-count="${hud}"`);

    // Suppression must not stick: a subsequent normal click toggles again.
    await evalJs(`(${cellSel}).dispatchEvent(new Event('click', { bubbles: true })); true`);
    await sleep(100);
    const unflagged = await evalJs(`!(${cellSel}).classList.contains('flagged')`);
    check('next regular click still toggles the flag', unflagged === true);
    check('no JS errors in minesweeper flow', errors.length === 0, errors.join(' | '));

    // ---- tetris: best-score validation --------------------------------------
    // Seed a negative corrupt value and assert the HUD clamps it to 0. This is
    // a pure read-only check of loadBest() at boot; it needs no game loop.
    errors.length = 0;
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('neonTetrisBest', '-5');`,
    });
    await goto(`http://127.0.0.1:${PORT}/games/tetris/index.html`);
    const tetrisBest = await evalJs(`document.getElementById('best').textContent.trim()`);
    check('tetris HUD rejects negative best (shows 0, not -5)', tetrisBest === '0', `best="${tetrisBest}"`);
    // A valid positive value must still be honored.
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('neonTetrisBest', '1234');`,
    });
    await goto(`http://127.0.0.1:${PORT}/games/tetris/index.html`);
    const tetrisBestValid = await evalJs(`document.getElementById('best').textContent.trim()`);
    check('tetris HUD keeps a valid positive best (1234)', tetrisBestValid === '1234', `best="${tetrisBestValid}"`);
    check('no JS errors in tetris flow', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of RESULTS) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'BUGFIX SMOKE OK' : `BUGFIX SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('BUGFIX SMOKE ERROR', e); process.exit(1); });