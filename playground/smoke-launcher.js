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
    check('23 game cards rendered', await evalJs(
      `document.querySelectorAll('.game-card[data-genre]').length`) === 23);
    check('all 23 cards visible at boot', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 23);
    check('all game links intact', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].every(c => c.tagName === 'A' && /^games\\/.+\\/index\\.html$/.test(c.getAttribute('href')))`));
    check('empty state hidden at boot', await evalJs(`document.getElementById('grid-empty').hidden`));

    // 2. Genre chip filter (Classic: snake, breakout, pong, tetris)
    await evalJs(`[...document.querySelectorAll('.filter-chip')].find(c => c.dataset.genre === 'Classic').click()`);
    await sleep(100);
    check('Classic chip shows 4 games', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 4);
    check('Classic chip marked active/pressed', await evalJs(
      `(() => { const c = [...document.querySelectorAll('.filter-chip')].find(x => x.dataset.genre === 'Classic');
         return c.classList.contains('is-active') && c.getAttribute('aria-pressed') === 'true'; })()`));
    check('visible cards are all Classic', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden)
         .every(c => c.dataset.genre === 'Classic')`));
    // Every chip-count badge matches its actual card count (guards against drift)
    check('every chip count matches its cards', await evalJs(
      `[...document.querySelectorAll('.filter-chip')].filter(c => c.dataset.genre !== 'all')
         .every(c => parseInt(c.querySelector('.chip-count').textContent, 10) ===
                     [...document.querySelectorAll('.game-card[data-genre="' + c.dataset.genre + '"]')].length)`));
    await evalJs(`[...document.querySelectorAll('.filter-chip')].find(c => c.dataset.genre === 'Puzzle').click()`);
    await sleep(100);
    check('Puzzle chip shows 3 games', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 3);
    check('Puzzle chip marked active/pressed', await evalJs(
      `(() => { const c = [...document.querySelectorAll('.filter-chip')].find(x => x.dataset.genre === 'Puzzle');
         return c.classList.contains('is-active') && c.getAttribute('aria-pressed') === 'true'; })()`));
    check('visible cards are all Puzzle', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden)
         .every(c => c.dataset.genre === 'Puzzle')`));
    // Retired genre must not linger as a chip
    check('Platformer chip removed', await evalJs(
      `![...document.querySelectorAll('.filter-chip')].some(c => c.dataset.genre === 'Platformer')`));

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
    check('search matches description text (Gravity Well via "slingshot")', await evalJs(
      `(() => { const vis = [...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden);
         const genres = vis.map(c => c.dataset.genre).sort().join(',');
         return vis.length === 1 && genres === 'Physics'; })()`));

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
    check('clearing search restores all 23 cards', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 23);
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

    // 8d. 🦆 Rubber Duck easter egg — type "quack" in the search box
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'quack'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "quack" summons the duck', await evalJs(
      `!!document.querySelector('.duck-rider')`));
    await evalJs(`document.querySelector('.duck-rider').click()`);
    check('clicking the duck quacks', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('Quack'))`));
    check('duck search still filters cards normally', await evalJs(
      `!document.getElementById('grid-empty').hidden &&
       [...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length === 0`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'zzzz'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('typing more does not stack ducks', await evalJs(
      `document.querySelectorAll('.duck-rider').length <= 1`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await evalJs(`(() => { const d = document.querySelector('.duck-rider'); if (d) d.remove(); })()`);
    check('no errors from duck egg', errors.length === 0, errors.join(' | '));

    // 8d2. 🚀 sudo easter egg — type "sudo" and a rocket launches
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'sudo'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "sudo" launches the rocket', await evalJs(
      `!!document.querySelector('.rocket-rider')`));
    check('sudo clears the search box', await evalJs(
      `document.getElementById('game-search').value === ''`));
    check('rocket hook reports launch', await evalJs(
      `window.__launcher.rocket() === true`));
    await evalJs(`document.querySelector('.rocket-rider').click()`);
    check('clicking the rocket reports boosters nominal', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('Boosters'))`));
    check('rocket removed after click', await evalJs(
      `!document.querySelector('.rocket-rider')`));
    check('no errors from sudo egg', errors.length === 0, errors.join(' | '));

    // 8d3. 🐈 cat easter egg — type "cat" and a cat strolls across the page
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'cat'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "cat" summons the cat', await evalJs(
      `!!document.querySelector('.cat-rider')`));
    check('cat hook reports the cat', await evalJs(
      `window.__launcher.cat() === true`));
    check('cat clears the search box', await evalJs(
      `document.getElementById('game-search').value === ''`));
    await evalJs(`(() => {
      document.querySelectorAll('.card-knocked').forEach(c => c.classList.remove('card-knocked'));
      document.querySelector('.cat-rider').click(); })()`);
    check('clicking the cat says meow', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('Meow'))`));
    check('clicking the cat knocks a card over', await evalJs(
      `!!document.querySelector('.game-card.card-knocked')`));
    await evalJs(`(() => { const c = document.querySelector('.cat-rider'); if (c) c.remove(); })()`);
    check('no errors from cat egg', errors.length === 0, errors.join(' | '));

    // 8d4. 🍪 cookie easter egg — type "cookie" and a cookie appears;
    //      three bites and it crumbles to crumbs.
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'cookie'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "cookie" spawns the cookie', await evalJs(
      `!!document.querySelector('.cookie-rider')`));
    check('cookie hook reports the cookie', await evalJs(
      `window.__launcher.cookie() === true`));
    check('cookie clears the search box', await evalJs(
      `document.getElementById('game-search').value === ''`));
    await evalJs(`document.querySelector('.cookie-rider').click()`);
    check('first bite says crunch', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('Crunch'))`));
    check('first bite scatters crumbs', await evalJs(
      `document.querySelectorAll('.cookie-crumb').length > 0`));
    await evalJs(`document.querySelector('.cookie-rider').click()`);
    await evalJs(`document.querySelector('.cookie-rider').click()`);
    check('third bite crumbles the cookie', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('delicious'))`));
    check('crumbled cookie is on its way out', await evalJs(
      `document.querySelector('.cookie-rider').classList.contains('cookie-crumbled')`));
    await sleep(700);
    check('cookie removed after crumbling', await evalJs(
      `!document.querySelector('.cookie-rider')`));
    check('no errors from cookie egg', errors.length === 0, errors.join(' | '));

    // 8d5. 🪄 magic easter egg — type "magic" and a confetti storm rains down
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'magic'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "magic" spawns a confetti storm', await evalJs(
      `!!document.querySelector('.magic-confetti')`));
    check('magic hook reports the storm', await evalJs(
      `window.__launcher.magic() === true`));
    check('storm rains 26 pieces', await evalJs(
      `document.querySelectorAll('.magic-confetti .confetti-piece').length === 26`));
    check('each piece carries random-ish CSS vars', await evalJs(
      `[...document.querySelectorAll('.confetti-piece')].every(p =>
         p.style.getPropertyValue('--left') && p.style.getPropertyValue('--dur') &&
         p.style.getPropertyValue('--color'))`));
    check('magic toast appears', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('wish'))`));
    check('magic clears the search box', await evalJs(
      `document.getElementById('game-search').value === ''`));
    check('magic does not hide any cards', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].every(c => !c.hidden)`));
    await evalJs(`document.querySelector('.magic-confetti').remove()`);
    check('storm layer cleans up', await evalJs(
      `!document.querySelector('.magic-confetti')`));
    check('no errors from magic egg', errors.length === 0, errors.join(' | '));

    // 8d6. 🐶 dog easter egg — a good boy trots by (search "dog")
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'dog'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "dog" spawns a puppy', await evalJs(
      `!!document.querySelector('.dog-rider')`));
    check('dog hook reports the puppy', await evalJs(
      `window.__launcher.dog() === true`));
    check('the puppy trots across the page', await evalJs(
      `(() => { const d = document.querySelector('.dog-rider');
         return d.style.getPropertyValue('--dur').endsWith('s') &&
                getComputedStyle(d).animationName.includes('dogTrot'); })()`));
    check('dog clears the search box', await evalJs(
      `document.getElementById('game-search').value === ''`));
    check('dog does not hide any cards', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].every(c => !c.hidden)`));
    check('petting the dog drops a bone', await evalJs(`(() => {
      const d = document.querySelector('.dog-rider');
      d.click();
      return d.querySelectorAll('.bone-drop').length === 3 &&
             d.querySelector('.bone-drop').style.getPropertyValue('--dx'); })()`));
    check('the dog barks when petted', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('Woof'))`));
    await evalJs(`(() => { window.__launcher.dogTrot();
      return document.querySelectorAll('.dog-rider').length === 1; })()`);
    check('only one dog at a time', await evalJs(
      `document.querySelectorAll('.dog-rider').length === 1`));
    await evalJs(`document.querySelector('.dog-rider').remove()`);
    check('puppy trots off cleanly', await evalJs(
      `!document.querySelector('.dog-rider')`));
    check('no errors from dog egg', errors.length === 0, errors.join(' | '));

    // 8e. 🕳️ xyzzy easter egg — the legendary cave word
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'xyzzy'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "xyzzy" shows 0 cards', await evalJs(
      `[...document.querySelectorAll('.game-card[data-genre]')].filter(c => !c.hidden).length`) === 0);
    check('xyzzy turns the empty state into a hollow voice', await evalJs(
      `window.__launcher.xyzzy() !== null &&
       document.getElementById('grid-empty').textContent.includes('Plugh')`));
    check('empty state gets the xyzzy-voice class', await evalJs(
      `document.getElementById('grid-empty').classList.contains('xyzzy-voice')`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'zzzz'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('typing more restores the plain empty state', await evalJs(
      `!document.getElementById('grid-empty').classList.contains('xyzzy-voice') &&
       document.getElementById('grid-empty').textContent.includes('No games match')`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    check('no errors from xyzzy egg', errors.length === 0, errors.join(' | '));

    // 8f. 🐠 Fish Tank easter egg — "fish" or "tank" turns the search box
    //     into a little aquarium; clear the search and it drains.
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'fish'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "fish" fills the search box with water', await evalJs(
      `window.__launcher.fishTank() &&
       document.getElementById('game-search').classList.contains('toolbar-search--tank')`));
    check('fish tank has 3 fish swimming', await evalJs(
      `document.querySelectorAll('.tank-fish').length === 3`));
    check('fish tank has bubbles rising', await evalJs(
      `document.querySelectorAll('.tank-bubble').length >= 1`));
    check('all fish face their direction of travel', await evalJs(
      `[...document.querySelectorAll('.tank-fish')].every(f => f.style.getPropertyValue('--flip') === '-1')`));
    check('fish tank does not stack on repeat input', await evalJs(`(() => {
      const s = document.getElementById('game-search');
      s.value = 'fish'; s.dispatchEvent(new Event('input', { bubbles: true }));
      return document.querySelectorAll('.tank-fish').length === 3; })()`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'tetris'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('typing a game name drains the tank', await evalJs(
      `!window.__launcher.fishTank() && !document.querySelector('.tank-layer') &&
       document.querySelectorAll('.tank-fish').length === 0`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'tank'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('"tank" also fills the tank', await evalJs(`window.__launcher.fishTank()`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('clearing the search drains the tank', await evalJs(
      `!window.__launcher.fishTank() && !document.querySelector('.tank-layer')`));
    check('no errors from fish tank egg', errors.length === 0, errors.join(' | '));

    // 8g. 🔆 Lights Out easter egg — "lights" flips the arcade dark to one
    //     small nightlight around the search box; ⏻ / Escape / retype flip on.
    check('power switch exists but stays hidden until lights out', await evalJs(
      `!!document.getElementById('lights-switch') &&
       getComputedStyle(document.getElementById('lights-switch')).display === 'none'`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'lights'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "lights" flips the arcade dark', await evalJs(
      `window.__launcher.lightsOut() && document.body.classList.contains('lights-out')`));
    check('nightlight toast appears', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('LIGHTS OUT'))`));
    check('the search box flips itself empty', await evalJs(
      `document.getElementById('game-search').value === ''`));
    check('the nightlight glows around the search box', await evalJs(
      `getComputedStyle(document.querySelector('.toolbar-search')).boxShadow.includes('rgba(255, 214, 120')`));
    check('the rest of the arcade goes dark', await evalJs(
      `['.arcade-nav','.arcade-header','.toolbar-chips','.game-grid','.arcade-footer']
         .every(sel => getComputedStyle(document.querySelector(sel)).filter.includes('brightness'))`));
    check('dimmed regions are inert for keyboard/AT', await evalJs(
      `['.arcade-nav','.arcade-header','.toolbar-chips','.game-grid','.arcade-footer']
         .every(sel => document.querySelector(sel).inert === true)`));
    check('power switch appears in the dark', await evalJs(
      `getComputedStyle(document.getElementById('lights-switch')).display !== 'none'`));
    await evalJs(`document.getElementById('lights-switch').click()`);
    await sleep(50);
    check('clicking the power switch flips the lights back on', await evalJs(
      `!window.__launcher.lightsOut() && !document.body.classList.contains('lights-out')`));
    check('regions un-inert when lights return', await evalJs(
      `['.arcade-nav','.arcade-header','.toolbar-chips','.game-grid','.arcade-footer']
         .every(sel => document.querySelector(sel).inert === false)`));
    check('power switch hides again', await evalJs(
      `getComputedStyle(document.getElementById('lights-switch')).display === 'none'`));
    // Escape flips the lights back on too.
    await evalJs(`window.__launcher.setLights(true)`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(50);
    check('Escape also turns the lights back on', await evalJs(`!document.body.classList.contains('lights-out')`));
    // Typing "lights" again is the switch — it flips the lights back ON.
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'lights'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('typing "lights" flips the arcade dark', await evalJs(`window.__launcher.lightsOut()`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'lights'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('typing "lights" again flips the lights back on', await evalJs(
      `!window.__launcher.lightsOut() && document.getElementById('game-search').value === ''`));
    await evalJs(`window.__launcher.setLights(false)`);
    check('no errors from lights-out egg', errors.length === 0, errors.join(' | '));

    // 8h. 🪩 Disco Floor — type "disco" to start the party
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'disco'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('searching "disco" toggles disco mode', await evalJs(
      `window.__launcher.disco() && document.body.classList.contains('disco-mode')`));
    check('the mirror ball drops in', await evalJs(`!!document.querySelector('.disco-ball')`));
    check('the dance floor shimmers', await evalJs(
      `document.querySelectorAll('.dance-floor .dance-tile').length === 12`));
    check('disco toast appears', await evalJs(
      `[...document.querySelectorAll('.party-toast')].some(t => t.textContent.includes('DISCO MODE'))`));
    check('the search box flips itself empty', await evalJs(
      `document.getElementById('game-search').value === ''`));
    check('disco does not change the card count', await evalJs(
      `document.querySelectorAll('.game-card[data-genre]').length === 23 &&
       ![...document.querySelectorAll('.game-card[data-genre]')].some(c => c.hidden)`));
    // Escape stops the music.
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(50);
    check('Escape stops the disco', await evalJs(
      `!window.__launcher.disco() && !document.querySelector('.disco-ball') && !document.querySelector('.dance-floor')`));
    // Typing "disco" again turns it back on, and a third "disco" switches it off.
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'disco'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('typing "disco" again restarts the party', await evalJs(`window.__launcher.disco()`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'disco'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('typing "disco" a third time switches it off', await evalJs(
      `!window.__launcher.disco() && !document.querySelector('.disco-ball')`));
    // Typing something else while the party rages also ends it.
    await evalJs(`window.__launcher.setDisco(true)`);
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = 'zzz'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(50);
    check('any other typing stops the disco', await evalJs(
      `!window.__launcher.disco() && !document.querySelector('.disco-ball')`));
    await evalJs(`(() => { const s = document.getElementById('game-search');
      s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    check('no errors from disco egg', errors.length === 0, errors.join(' | '));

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