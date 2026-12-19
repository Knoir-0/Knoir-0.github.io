// Headless smoke test for the Playground Arcade launcher (compact grid + filters).
// Usage: node smoke-launcher.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8793;
const LAUNCHER_URL = `http://127.0.0.1:${PORT}/index.html`;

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
    '--remote-debugging-port=9223', '--user-data-dir=/tmp/launcher-smoke-profile',
    '--window-size=1100,900', 'about:blank',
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

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: LAUNCHER_URL });
    await sleep(800);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('27 game cards rendered', await evalJs(
      `document.querySelectorAll('.game-card[data-genre]').length`) === 27);
    check('all 27 cards visible at boot', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 27);
    check('all game links intact', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].every(c => c.tagName === 'A' && /^games\\/.+\\/index\\.html$/.test(c.getAttribute('href')))`));
    check('empty state hidden at boot', await evalJs(`document.getElementById('grid-empty').hidden`));

    // 2. Genre chip filter
    await evalJs(`[...document.querySelectorAll('.filter-chip')].find(c => c.dataset.genre === 'Puzzle').click()`);
    await sleep(100);
    check('Puzzle chip shows 4 games', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 4);
    check('Puzzle chip marked active/pressed', await evalJs(
      `(() => { const c = [...document.querySelectorAll('.filter-chip')].find(x => x.dataset.genre === 'Puzzle');
         return c.classList.contains('is-active') && c.getAttribute('aria-pressed') === 'true'; })()`));
    check('visible cards are all Puzzle', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden)
         .every(c => c.dataset.genre === 'Puzzle')`));

    // 3. Search combined with genre
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'mines'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(100);
    check('search "mines" within Puzzle shows 1', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 1);

    // 4. Search across genres (matches hidden description text too)
    await evalJs(`[...document.querySelectorAll('.filter-chip')].find(c => c.dataset.genre === 'all').click()`);
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'slingshot'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(100);
    check('search matches description text (Gravity Well + Gravity Garden via "slingshot")', await evalJs(
      `(() => { const vis = [...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden);
         const genres = vis.map(c => c.dataset.genre).sort().join(',');
         return vis.length === 2 && genres === 'Arcade,Physics'; })()`));

    // 5. No matches -> empty state
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'zzzz'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(100);
    check('no-match search shows 0 cards', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 0);
    check('empty state visible on no match', await evalJs(`!document.getElementById('grid-empty').hidden`));
    check('coming-soon placeholder stays visible', await evalJs(
      `!!document.querySelector('.game-card--soon:not([hidden])')`));

    // 6. Reset
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(100);
    check('clearing search restores all 27 cards', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 27);
    check('empty state hidden again', await evalJs(`document.getElementById('grid-empty').hidden`));

    // 7. "/" shortcut focuses search
    await evalJs(`document.querySelector('.arcade-title').click(); document.body.focus()`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
    await sleep(100);
    check('"/" focuses the search box', await evalJs(`document.activeElement === document.getElementById('game-search')`));

    // 8. Konami code secret: Party Mode easter egg
    const konami = `(() => { ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','b','a']
      .forEach(k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))); })()`;
    await evalJs(konami);
    await sleep(100);
    check('Konami code activates party mode', await evalJs(`document.body.classList.contains('party-mode')`));
    check('party toast appears', await evalJs(`!!document.querySelector('.party-toast')`));
    check('footer message swaps in party mode', await evalJs(
      `document.querySelector('.arcade-footer p').textContent.includes('dancing')`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(100);
    check('Escape exits party mode', await evalJs(`!document.body.classList.contains('party-mode')`));
    check('footer message restored', await evalJs(
      `document.querySelector('.arcade-footer p').textContent.includes('vanilla')`));

    // 8b. 🌈 Title Tap easter egg — click the title 5x for rainbow mode
    await evalJs(`window.__launcher.setBodyRainbow(false)`);
    await evalJs(`(() => { const t = document.querySelector('.arcade-title');
      for (let i = 0; i < 5; i++) t.click(); })()`);
    await sleep(50);
    check('title clicks toggle rainbow mode', await evalJs(
      `document.body.classList.contains('title-rainbow')`));
    check('rainbow toast appears', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('RAINBOW'))`));
    await evalJs(`window.__launcher.setBodyRainbow(false)`);
    check('rainbow mode toggles off', await evalJs(
      `!document.body.classList.contains('title-rainbow')`));

    // 8c. 🪐 Gravity Flip — Konami during party interrupts it
    await evalJs(konami);
    await sleep(50);
    check('second Konami activates party mode', await evalJs(`document.body.classList.contains('party-mode')`));
    await evalJs(konami);
    await sleep(100);
    check('Konami during party flips to gravity mode', await evalJs(
      `document.body.classList.contains('gravity-mode') && !document.body.classList.contains('party-mode')`));
    check('gravity toast appears', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('GRAVITY'))`));
    check('gravity footer message swaps in', await evalJs(
      `document.querySelector('.arcade-footer p').textContent.includes('Isaac')`));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(50);
    check('Escape exits gravity mode', await evalJs(
      `!document.body.classList.contains('gravity-mode')`));
    check('footer restored after gravity mode', await evalJs(
      `document.querySelector('.arcade-footer p').textContent.includes('vanilla')`));
    await evalJs(`window.__launcher.setGravity(false)`);

    // 9. 🎲 Surprise Me button
    check('surprise button exists', await evalJs(`!!document.getElementById('surprise-me')`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'zzzz'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    await evalJs(`document.getElementById('surprise-me').click()`);
    check('surprise button does not navigate with zero visible cards',
      await evalJs(`location.pathname.endsWith('/index.html') && !location.pathname.includes('games/')`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('pickRandom returns null for empty list', await evalJs(
      `window.__launcher.pickRandom([]) === null`));
    check('pickRandom returns a member for a real list', await evalJs(
      `(() => { const picks = new Set();
         for (let i = 0; i < 50; i++) picks.add(window.__launcher.pickRandom(
           [...document.querySelectorAll('.game-card[data-genre]')]));
         return picks.size > 1; })()`));
    // Exercise the real click path with navigation stubbed via the test hook.
    await evalJs(`(() => { window.__nav = null;
      window.__launcher.navigate = function (href) { window.__nav = href; }; })()`);
    await evalJs(`document.getElementById('surprise-me').click()`);
    await sleep(400);
    check('surprise click navigates to a random game href', await evalJs(
      `(() => { const nav = window.__nav;
         return !!nav && /^games\\/.+\\/index\\.html$/.test(nav); })()`));
    await evalJs(`window.__launcher.navigate = null;`);
    check('no errors during surprise flow', errors.length === 0, errors.join(' | '));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'LAUNCHER SMOKE OK' : `LAUNCHER SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });