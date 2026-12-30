/**
 * Deterministic VM smoke & regression test for Pulse Bastion.
 * Runs in pure Node.js (no browser binary required) and verifies:
 *  - Map Power Nodes (Overclock tiles on all 3 maps & stat boosts)
 *  - 5th Turret: Nova Mortar (key 5, parabolic AoE splash, damageDealt tracking)
 *  - New Enemies: Splitter (splits into 3 swarms), Nanite Medic (heal aura), Dreadnought Boss Aura
 *  - Next-Wave Intel strip (W1, Boss W4, Splitter W5, Medic W6, Endless)
 *  - 3x Speed cycling (1x -> 2x -> 3x -> 1x + turbo class)
 *  - Endless Overdrive Mode (Victory -> Continue Endless -> Wave 13+ & persistence)
 *  - OVERDRIVE Easter Egg (hyper-fire +25% DMG, 2x score, glow class, clean 12s expiry)
 *  - Bug fixes: BUG-BASTION-1 (Space on focused button / click blur), BUG-BASTION-2 (Change Map clears board)
 */
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync('games/pulse-bastion/index.html', 'utf8');
const scriptCode = fs.readFileSync('games/pulse-bastion/script.js', 'utf8');

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...c) => c.forEach((x) => set.add(x)),
    remove: (...c) => c.forEach((x) => set.delete(x)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return !!force;
    },
    contains: (c) => set.has(c),
  };
}

function makeEl(id, tag = 'DIV', dataset = {}, classes = []) {
  const listeners = {};
  const attrs = {};
  const el = {
    id,
    tagName: tag.toUpperCase(),
    dataset: { ...dataset },
    classList: makeClassList(classes),
    textContent: '',
    innerHTML: '',
    disabled: false,
    blurred: 0,
    style: {},
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] ?? null,
    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
    dispatch: (ev, e = {}) => {
      (listeners[ev] || []).forEach((fn) => fn(e));
    },
    blur: () => { el.blurred += 1; },
    closest: (sel) => {
      const wantBtn = sel.includes('button') && el.tagName === 'BUTTON';
      const wantA = sel.includes('a') && el.tagName === 'A';
      return (wantBtn || wantA) ? el : null;
    },
    querySelector: (sel) => {
      if (sel === '.pill-sub') return el._sub || (el._sub = makeEl('', 'SPAN'));
      return null;
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 768, height: 480 }),
  };
  return el;
}

const noop = () => {};
const ctxStub = new Proxy({}, {
  get: (_t, prop) => {
    const fns = new Set([
      'setLineDash', 'save', 'restore', 'translate', 'rotate',
      'fillRect', 'strokeRect', 'beginPath', 'closePath',
      'moveTo', 'lineTo', 'arc', 'ellipse', 'roundRect',
      'fill', 'stroke', 'fillText',
    ]);
    return fns.has(prop) ? noop : undefined;
  },
  set: () => true,
});

const byId = {
  'board-wrap': makeEl('board-wrap', 'DIV'),
  'board': Object.assign(makeEl('board', 'CANVAS'), { getContext: () => ctxStub }),
  'credits-value': makeEl('credits-value', 'SPAN'),
  'lives-value': makeEl('lives-value', 'SPAN'),
  'wave-value': makeEl('wave-value', 'SPAN'),
  'score-value': makeEl('score-value', 'SPAN'),
  'best-value': makeEl('best-value', 'SPAN'),
  'speed-btn': makeEl('speed-btn', 'BUTTON'),
  'auto-btn': makeEl('auto-btn', 'BUTTON'),
  'pause-btn': makeEl('pause-btn', 'BUTTON'),
  'mute-btn': makeEl('mute-btn', 'BUTTON'),
  'overlay': makeEl('overlay', 'DIV'),
  'overlay-title': makeEl('overlay-title', 'H2'),
  'overlay-text': makeEl('overlay-text', 'P'),
  'overlay-meta': makeEl('overlay-meta', 'DIV'),
  'overlay-button': makeEl('overlay-button', 'BUTTON'),
  'overlay-secondary': makeEl('overlay-secondary', 'BUTTON'),
  'setup-selectors': makeEl('setup-selectors', 'DIV'),
  'banner-toast': makeEl('banner-toast', 'DIV'),
  'inspector-idle': makeEl('inspector-idle', 'DIV'),
  'inspector-hint': makeEl('inspector-hint', 'SPAN'),
  'inspector-selected': makeEl('inspector-selected', 'DIV'),
  'sel-title': makeEl('sel-title', 'SPAN'),
  'sel-stats': makeEl('sel-stats', 'SPAN'),
  'target-btn': makeEl('target-btn', 'BUTTON'),
  'upgrade-btn': makeEl('upgrade-btn', 'BUTTON'),
  'sell-btn': makeEl('sell-btn', 'BUTTON'),
  'deselect-btn': makeEl('deselect-btn', 'BUTTON'),
  'wave-btn': makeEl('wave-btn', 'BUTTON'),
  'wave-btn-label': makeEl('wave-btn-label', 'SPAN'),
  'wave-btn-sub': makeEl('wave-btn-sub', 'SPAN'),
  'wave-intel-label': makeEl('wave-intel-label', 'SPAN'),
  'wave-intel-chips': makeEl('wave-intel-chips', 'DIV'),
};

const mapPills = ['switchback', 'helix', 'citadel'].map((m) => makeEl('', 'BUTTON', { map: m }));
const diffPills = ['chill', 'normal', 'hard'].map((d) => makeEl('', 'BUTTON', { diff: d }));
const turretCards = ['pulse', 'frost', 'rail', 'tesla', 'mortar'].map((t) => makeEl('', 'BUTTON', { turret: t }));

for (const id of Object.keys(byId)) {
  assert(html.includes(`id="${id}"`), `index.html missing id="${id}"`);
}
assert(html.includes('data-turret="mortar"'), 'index.html missing Nova Mortar card');

const storage = new Map();
const winListeners = {};
const docListeners = {};

const sandbox = {
  console,
  Math,
  Date,
  Map,
  Set,
  Number,
  String,
  Array,
  Object,
  JSON,
  parseInt,
  setTimeout,
  clearTimeout,
  requestAnimationFrame: () => 1,
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  },
  document: {
    hidden: false,
    getElementById: (id) => byId[id] || null,
    querySelectorAll: (sel) => {
      if (sel.includes('map-pills') || sel === '.map-pill') return mapPills;
      if (sel.includes('diff-pills') || sel === '.diff-pill') return diffPills;
      if (sel === '.turret-card') return turretCards;
      return [];
    },
    addEventListener: (ev, fn) => { (docListeners[ev] ||= []).push(fn); },
  },
  window: {
    addEventListener: (ev, fn) => { (winListeners[ev] ||= []).push(fn); },
  },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(scriptCode, sandbox);

const api = sandbox.window.__pulseBastion;
assert(api, 'window.__pulseBastion not exposed');

function sendKey(key, target = null) {
  const ev = { key, repeat: false, target, preventDefault: noop };
  (winListeners.keydown || []).forEach((fn) => fn(ev));
}

// 1. Map Power Nodes on all 3 maps
for (const m of ['switchback', 'helix', 'citadel']) {
  api.selectMap(m);
  const nodes = api.powerNodes();
  assert.strictEqual(nodes.length, 4, `${m} should have 4 power nodes`);
  for (const n of nodes) {
    assert(api.canBuildAt(n.col, n.row), `${m} power node (${n.col},${n.row}) must be buildable`);
  }
}

// 2. Power Node stat boosts + Inspector badge
api.selectMap('switchback');
api.selectDifficulty('normal');
api.startGame();
api.setCredits(2000);

const nodes = api.powerNodes();
const dmgNode = nodes.find((n) => n.kind === 'dmg');
const rateNode = nodes.find((n) => n.kind === 'rate');
const rngNode = nodes.find((n) => n.kind === 'range');
assert(dmgNode && rateNode && rngNode, 'switchback must have dmg, rate, range nodes');

const tNormal = api.placeTurret('pulse', 3, 2);
const tDmg = api.placeTurret('pulse', dmgNode.col, dmgNode.row);
const tRate = api.placeTurret('pulse', rateNode.col, rateNode.row);
const tRng = api.placeTurret('pulse', rngNode.col, rngNode.row);
const list1 = api.turrets();
const sNormal = list1.find((t) => t.id === tNormal.id);
const sDmg = list1.find((t) => t.id === tDmg.id);
const sRate = list1.find((t) => t.id === tRate.id);
const sRng = list1.find((t) => t.id === tRng.id);
assert.strictEqual(sDmg.damage, Math.round(sNormal.damage * 1.25), 'DMG node +25%');
assert(sRate.fireRate > sNormal.fireRate * 1.2, 'SPD node +25%');
assert.strictEqual(sRng.range, Math.round(sNormal.range * 1.2), 'RNG node +20%');
assert(byId['sel-title'].textContent.includes('RNG'), 'Inspector shows power node badge');

// 3. Key '5' selects Nova Mortar + parabolic AoE splash + damageDealt tracking
api.startGame();
api.setCredits(1000);
sendKey('5');
assert.strictEqual(api.state().activeTool, 'mortar', 'Key 5 selects Nova Mortar');
const mortar = api.placeTurret('mortar', 4, 2);
assert(mortar, 'Nova Mortar placed');
assert.strictEqual(api.state().credits, 870, 'Nova Mortar costs 130');
api.spawnTestEnemy('scout', 1, { startDist: 170 });
api.spawnTestEnemy('scout', 1, { startDist: 190 });
api.spawnTestEnemy('scout', 1, { startDist: 210 });
api.step(1.8);
const mortarAfter = api.turrets()[0];
assert(mortarAfter.damageDealt > 0, `Nova Mortar tracks damageDealt, got ${mortarAfter.damageDealt}`);
assert(api.enemies().length < 3, 'Nova Mortar splash damages/kills clustered scouts');
assert(byId['sel-stats'].textContent.includes('Dealt'), 'Inspector shows Dealt damage stat');

// 4. Splitter spawns 3 Swarm drones on death
api.startGame();
api.setCredits(1000);
api.placeTurret('rail', 3, 2);
api.upgradeSelected();
api.upgradeSelected();
api.spawnTestEnemy('splitter', 1, { startDist: 140 });
assert.strictEqual(api.enemies().length, 1);
api.step(0.1);
const swarms = api.enemies().filter((e) => e.type === 'swarm');
assert.strictEqual(swarms.length, 3, `Splitter spawns 3 swarms on death, got ${swarms.length}`);

// 5. Nanite Medic heals injured allies
api.startGame();
api.spawnTestEnemy('medic', 5, { startDist: 160 });
const injured = api.spawnTestEnemy('heavy', 5, { startDist: 170 });
injured.hp = Math.round(injured.maxHp * 0.4);
const hpBefore = injured.hp;
api.step(2.6);
assert(injured.hp > hpBefore, `Medic heals injured ally (${hpBefore} -> ${injured.hp})`);

// 6. Dreadnought Boss Aura shields nearby allies
api.startGame();
api.spawnTestEnemy('boss', 4, { startDist: 120, suppressBossWarn: true });
const ally = api.spawnTestEnemy('trooper', 4, { startDist: 135 });
assert.strictEqual(ally.shield, 0);
api.step(4.2);
assert(ally.shield > 0, `Boss Aegis aura grants shield to nearby ally, got ${ally.shield}`);

// 7. Wave Intel accuracy (W1 Scouts, W4 Boss, W5 Splitter, W6 Medic)
api.startGame();
assert(byId['wave-intel-label'].textContent.includes('W1'), 'Wave intel shows W1');
assert(byId['wave-intel-chips'].innerHTML.includes('Scout'), 'W1 intel mentions Scout');
api.setWave(3);
assert(byId['wave-intel-label'].classList.contains('is-boss'), 'W4 intel flags boss');
assert(byId['wave-intel-chips'].innerHTML.includes('Dreadnought'), 'W4 intel mentions Dreadnought');
api.setWave(4);
assert(byId['wave-intel-chips'].innerHTML.includes('Splitter'), 'W5 intel mentions Splitter');
api.setWave(5);
assert(byId['wave-intel-chips'].innerHTML.includes('Medic'), 'W6 intel mentions Medic');

// 8. 3x Speed cycling
api.startGame();
assert.strictEqual(api.state().speed, 1);
api.toggleSpeed();
assert.strictEqual(api.state().speed, 2);
assert(byId['speed-btn'].classList.contains('is-active'));
api.toggleSpeed();
assert.strictEqual(api.state().speed, 3);
assert.strictEqual(byId['speed-btn'].textContent, '3×');
assert(byId['speed-btn'].classList.contains('is-turbo'));
api.toggleSpeed();
assert.strictEqual(api.state().speed, 1);

// 9. Endless Mode transition & persistence
api.startGame();
api.setWave(11);
api.sendWave();
api.clearEnemies();
api.step(0.1);
assert.strictEqual(api.state().phase, 'victory', 'Clearing W12 reaches victory');
assert(!byId['overlay-secondary'].classList.contains('is-hidden'), 'Continue Endless button visible');
assert(byId['overlay-secondary'].textContent.includes('Endless'), 'Secondary button says Endless');
byId['overlay-secondary'].dispatch('click', { detail: 1 });
assert.strictEqual(api.state().phase, 'playing', 'Endless resumes playing');
assert.strictEqual(api.state().endless, true, 'endless flag active');
assert(api.canSendWave(), 'Can send wave 13 in endless');
api.sendWave();
assert.strictEqual(api.state().wave, 13, 'Wave 13 started in endless');
api.clearEnemies();
api.step(0.1);
assert.strictEqual(api.state().bestEndless, 13, 'bestEndless updated to 13');
assert.strictEqual(storage.get('pulseBastionEndless_v1'), '13', 'bestEndless persisted');

// 10. Easter Egg (OVERDRIVE)
api.startGame();
api.setCredits(1000);
api.placeTurret('pulse', 3, 2);
const baseStats = api.turrets()[0];
for (const ch of 'overdrive') {
  sendKey(ch);
}
assert(api.state().overdriveTimer > 11.5, 'OVERDRIVE easter egg activates 12s timer');
assert(byId['board-wrap'].classList.contains('is-overdrive'), 'board-wrap gets is-overdrive glow');
const odStats = api.turrets()[0];
assert(odStats.fireRate > baseStats.fireRate * 1.6, 'OVERDRIVE boosts fireRate +75%');
assert(odStats.damage > baseStats.damage, 'OVERDRIVE boosts damage +25%');
api.step(12.2);
assert.strictEqual(api.state().overdriveTimer, 0, 'OVERDRIVE expires after 12s');
assert(!byId['board-wrap'].classList.contains('is-overdrive'), 'is-overdrive class removed after expiry');

// 11. BUG-BASTION-1: Space while button is focused does NOT sendWave, and pointer click blurs button
api.startGame();
const beforeBlur = byId['speed-btn'].blurred;
byId['speed-btn'].dispatch('click', { detail: 1 });
assert.strictEqual(byId['speed-btn'].blurred, beforeBlur + 1, 'BUG-BASTION-1: pointer click blurs HUD button');
assert.strictEqual(api.state().wave, 0);
sendKey(' ', byId['speed-btn']);
assert.strictEqual(api.state().wave, 0, 'BUG-BASTION-1: Space on focused button must not trigger sendWave');
sendKey(' ', null);
assert.strictEqual(api.state().wave, 1, 'Space on canvas/body triggers sendWave normally');

// 12. BUG-BASTION-2: Pause -> Change Map clears old turrets/enemies behind title screen
api.startGame();
api.placeTurret('pulse', 3, 2);
api.sendWave();
api.step(0.5);
assert(api.turrets().length === 1 && api.enemies().length > 0);
api.togglePause();
assert.strictEqual(api.state().phase, 'paused');
byId['overlay-secondary'].dispatch('click', { detail: 1 });
assert.strictEqual(api.state().phase, 'title', 'BUG-BASTION-2: returned to title');
assert.strictEqual(api.turrets().length, 0, 'BUG-BASTION-2: old turrets cleared');
assert.strictEqual(api.enemies().length, 0, 'BUG-BASTION-2: old enemies cleared');
assert.strictEqual(api.state().wave, 0, 'BUG-BASTION-2: wave reset to 0');

console.log('ALL 12 PULSE BASTION VERIFICATION SUITES PASSED!');
