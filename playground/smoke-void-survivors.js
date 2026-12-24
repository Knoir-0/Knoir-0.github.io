// Headless smoke test for Void Survivors (games/void-survivors).
// Usage: node smoke-void-survivors.js
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const PORT = 8796;
const CDP = 9226;
const URL_ = `http://127.0.0.1:${PORT}/games/void-survivors/index.html`;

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
    `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/void-smoke-profile',
    '--window-size=1100,900', 'about:blank',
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

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: URL_ });
    await sleep(600);
    // Clear any best score persisted by a previous run, then reload fresh.
    await evalJs(`localStorage.removeItem('voidSurvivorsBest_v1')`);
    await send('Page.navigate', { url: URL_ });
    await sleep(800);

    const results = [];
    const check = (name, ok, extra = '') => results.push({ name, ok, extra });

    // 1. Boot
    check('page loads without JS errors', errors.length === 0, errors.join(' | '));
    check('test hook present', await evalJs(`!!window.__voidSurvivors`));
    let s = await evalJs(`window.__voidSurvivors.state()`);
    check('boots in ready mode', s.mode === 'ready' && s.hp === s.maxHp && s.score === 0, JSON.stringify(s));

    // 2. Keyboard start
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }))`);
    await sleep(100);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('key press starts the game', s.mode === 'playing');
    check('hint hidden after start', await evalJs(`document.getElementById('hint').classList.contains('hidden')`));

    // 3. Spawn a chaser right on top of the player region and let auto-fire kill it.
    await evalJs(`(() => { for (let i = 0; i < 6; i++) window.__voidSurvivors.spawn('chaser'); })()`);
    let killed = false;
    for (let i = 0; i < 100; i++) {
      s = await evalJs(`window.__voidSurvivors.state()`);
      if (s.kills >= 1) { killed = true; break; }
      if (s.mode !== 'playing') break;
      // Keep a fresh stream of targets in case some drift off.
      if (i % 20 === 19) await evalJs(`window.__voidSurvivors.spawn('chaser')`);
      await sleep(50);
    }
    check('auto-fire kills a spawned enemy', killed, JSON.stringify(s));
    check('score increases on kill', s.score > 0, `score=${s.score}`);
    check('gems dropped', s.gems >= 1 || s.xp > 0 || s.level > 1, `gems=${s.gems} xp=${s.xp}`);

    // 4. Dash via Space
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }))`);
    await sleep(80);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('Space triggers dash (cooldown running)', s.dashCd > 0, `dashCd=${s.dashCd}`);

    // 4b. Blur clears latched keys (regression: held key + alt-tab drift).
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }))`);
    await evalJs(`window.dispatchEvent(new Event('blur'))`);
    await sleep(80);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('blur pauses the game', s.mode === 'paused', JSON.stringify({ mode: s.mode }));
    check('blur clears latched keys', (await evalJs(`window.__voidSurvivors.keysPressed()`)).length === 0,
      JSON.stringify(await evalJs(`window.__voidSurvivors.keysPressed()`)));
    await evalJs(`window.__voidSurvivors.resume()`);
    await sleep(80);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('resume returns to playing', s.mode === 'playing', JSON.stringify({ mode: s.mode }));

    // 4c. Repeat keydowns while paused must not re-latch keys (drift on resume).
    await evalJs(`window.__voidSurvivors.pause()`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }))`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, repeat: true }))`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))`);
    check('repeat keydown while paused does not re-latch keys', (await evalJs(`window.__voidSurvivors.keysPressed()`)).length === 0,
      JSON.stringify(await evalJs(`window.__voidSurvivors.keysPressed()`)));
    await evalJs(`window.__voidSurvivors.resume()`);
    await sleep(80);

    // 4d. BUG-VOID-1: OS key-repeat must not re-toggle pause (holding P flickered pause on/off ~30/s).
    await evalJs(`window.__voidSurvivors.pause()`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }))`);
    await sleep(50);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('fresh KeyP unpauses (BUG-VOID-1)', s.mode === 'playing', JSON.stringify({ mode: s.mode }));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }))`);
    await sleep(50);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('fresh KeyP pauses again', s.mode === 'paused', JSON.stringify({ mode: s.mode }));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true, repeat: true }))`);
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true, repeat: true }))`);
    await sleep(50);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('repeat KeyP does NOT unpause while paused (BUG-VOID-1)', s.mode === 'paused', JSON.stringify({ mode: s.mode }));
    await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'escape', bubbles: true, repeat: true }))`);
    await sleep(50);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('repeat Escape does NOT unpause while paused (BUG-VOID-1)', s.mode === 'paused', JSON.stringify({ mode: s.mode }));
    await evalJs(`window.__voidSurvivors.resume()`);
    await sleep(80);

    // 5. Level up flow: grant XP, pick an upgrade.
    const before = await evalJs(`window.__voidSurvivors.state()`);
    await evalJs(`window.__voidSurvivors.addXp(${before.xpNeed})`);
    await sleep(120);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('enough XP triggers level-up mode', s.mode === 'levelup' && s.level === before.level + 1, JSON.stringify({ mode: s.mode, level: s.level }));
    check('level-up overlay visible with 3 choices', await evalJs(
      `!document.getElementById('levelup-overlay').classList.contains('hidden') &&
       document.querySelectorAll('#upgrade-choices .upgrade-btn').length === 3`));
    const snapStats = (st) => ({ fireRate: st.fireRate, dmg: st.dmg, shots: st.shots, speed: st.speed, pierce: st.pierce, magnet: st.magnet, hp: st.hp, maxHp: st.maxHp, crit: st.crit, dashCdMax: st.dashCdMax });
    const statsBefore = snapStats(s);
    await evalJs(`window.__voidSurvivors.chooseUpgrade(0)`);
    await sleep(100);
    s = await evalJs(`window.__voidSurvivors.state()`);
    const statsAfter = snapStats(s);
    check('upgrade applies and returns to playing', s.mode === 'playing' && JSON.stringify(statsBefore) !== JSON.stringify(statsAfter),
      `${JSON.stringify(statsBefore)} -> ${JSON.stringify(statsAfter)}`);
    check('level-up overlay hidden after pick', await evalJs(`document.getElementById('levelup-overlay').classList.contains('hidden')`));

    // 6. Death + best score persistence + play again.
    const scoreAtDeath = (await evalJs(`window.__voidSurvivors.state()`)).score;
    await evalJs(`window.__voidSurvivors.hurt(99999)`);
    await sleep(150);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('lethal damage ends the game', s.mode === 'over' && s.hp === 0, JSON.stringify({ mode: s.mode, hp: s.hp }));
    check('game-over overlay appears', await evalJs(`!document.getElementById('overlay').classList.contains('hidden')`));
    check('best persisted to localStorage', await evalJs(`localStorage.getItem('voidSurvivorsBest_v1')`) === String(scoreAtDeath),
      `stored=${await evalJs(`localStorage.getItem('voidSurvivorsBest_v1')`)} expected=${scoreAtDeath}`);
    check('HUD best matches final score', await evalJs(`document.getElementById('best').textContent`) === String(scoreAtDeath));

    await evalJs(`document.getElementById('play-again').click()`);
    await sleep(150);
    s = await evalJs(`window.__voidSurvivors.state()`);
    check('play again resets to ready', s.mode === 'ready' && s.score === 0 && s.hp === s.maxHp, JSON.stringify(s));
    check('overlay hidden after reset', await evalJs(`document.getElementById('overlay').classList.contains('hidden')`));
    check('best still remembered after reset', await evalJs(`document.getElementById('best').textContent`) === String(scoreAtDeath));

    check('no runtime errors after interaction', errors.length === 0, errors.join(' | '));

    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`);
      if (!r.ok) failed++;
    }
    console.log(failed === 0 ? 'VOID SMOKE OK' : `VOID SMOKE FAILED (${failed})`);
    ws.close();
  } finally {
    chrome.kill();
    srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });