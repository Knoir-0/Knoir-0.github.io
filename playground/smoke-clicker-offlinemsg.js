// Regression test for BUG-CLICKER-3 (cosmic-clicker):
// loadGame() sets "Welcome back! +X offline stardust" via setSaveStatus(),
// but init() then unconditionally called setSaveStatus('Ready') in the same
// synchronous pass, overwriting the welcome text before the browser ever
// painted it — the offline award still applied, but the feedback was lost.
// Fix: init() now calls setSaveStatus('Ready') BEFORE loadGame(), so the
// offline welcome message set during load is the final status text.
//
// Runs games/cosmic-clicker/script.js headlessly in a vm sandbox with a stub
// DOM that records every setSaveStatus write (no Chrome needed).
// Usage: node smoke-clicker-offlinemsg.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'games/cosmic-clicker/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// --- Minimal DOM stub --------------------------------------------------------
function makeEl() {
  const classes = new Set();
  return {
    textContent: '',
    innerHTML: '',
    disabled: false,
    style: {},
    dataset: {},
    children: [],
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
      contains: (c) => classes.has(c),
    },
    setAttribute: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    appendChild: function (el) { this.children.push(el); },
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  };
}

// Persistent elements per id + record of every save-status write, so we can
// assert the final visible text and the overwrite ordering.
const elsById = new Map();
const statusWrites = [];
const documentStub = {
  readyState: 'complete', // init() runs immediately at script load
  getElementById(id) {
    if (!elsById.has(id)) {
      const el = makeEl();
      if (id === 'save-status-text') {
        let text = '';
        Object.defineProperty(el, 'textContent', {
          get: () => text,
          set: (v) => { text = v; statusWrites.push(v); },
        });
      }
      elsById.set(id, el);
    }
    return elsById.get(id);
  },
  createElement: () => makeEl(),
  addEventListener: () => {},
  body: makeEl(),
};

// --- Controllable clock + a save from 2 hours ago ------------------------------
const fakeNow = 1_000_000_000;
const SAVE = JSON.stringify({
  stardust: 100,
  totalClicks: 10,
  lifetimeStardust: 200,
  prestigeLevel: 0,
  goldenCaught: 0,
  upgrades: [{ id: 'nebula-harvester', count: 5 }], // 2/s × 5 = 10/s production
  savedAt: fakeNow - 2 * 3600 * 1000, // 2h away → 72000 offline stardust
});

const sandbox = {
  document: documentStub,
  localStorage: {
    getItem: () => SAVE,
    setItem: () => {},
    removeItem: () => {},
  },
  setInterval: () => 0,
  clearInterval: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
  console,
  Date: { now: () => fakeNow },
};
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
sandbox.matchMedia = () => ({ matches: false });
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'cosmic-clicker-script.js' });

const statusEl = elsById.get('save-status-text');

// --- 1. Offline stardust is still awarded --------------------------------------
const api = sandbox.window.CosmicAPI;
check('CosmicAPI exposed', !!api && !!api.state);
check('offline stardust awarded (10/s × 7200s = 72000)',
  Math.abs(api.state.stardust - (100 + 72000)) < 1e-6, `stardust=${api.state.stardust}`);

// --- 2. The welcome message is the FINAL visible status text --------------------
check('BUG-CLICKER-3: final save-status text is the offline welcome message',
  /^Welcome back! \+\S+ offline stardust$/.test(statusEl.textContent),
  `final text=${JSON.stringify(statusEl.textContent)}`);
check('welcome message mentions the awarded amount (+72,000 or +72K-style)',
  statusEl.textContent.includes('72'), `text=${JSON.stringify(statusEl.textContent)}`);

// --- 3. 'Ready' is shown first, then overwritten by the welcome message ---------
const readyIdx = statusWrites.indexOf('Ready');
const welcomeIdx = statusWrites.findIndex((t) => t.startsWith('Welcome back!'));
check("'Ready' was written at all", readyIdx !== -1, `writes=${JSON.stringify(statusWrites)}`);
check('BUG-CLICKER-3: welcome message written AFTER "Ready" (not overwritten back)',
  readyIdx !== -1 && welcomeIdx !== -1 && welcomeIdx > readyIdx,
  `readyIdx=${readyIdx}, welcomeIdx=${welcomeIdx}, writes=${JSON.stringify(statusWrites)}`);
check('no "Ready" write occurs after the welcome message',
  welcomeIdx !== -1 && !statusWrites.slice(welcomeIdx).includes('Ready'));

// --- 4. Fresh-save path (no save) still shows 'Ready' ---------------------------
{
  statusWrites.length = 0;
  elsById.delete('save-status-text');
  const sandbox2 = {
    document: documentStub,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    console,
    Date: { now: () => fakeNow },
  };
  sandbox2.window = sandbox2;
  sandbox2.addEventListener = () => {};
  sandbox2.matchMedia = () => ({ matches: false });
  vm.createContext(sandbox2);
  vm.runInContext(src, sandbox2, { filename: 'cosmic-clicker-script.js' });
  const statusEl2 = elsById.get('save-status-text');
  check('fresh save: final status text is "Ready"', statusEl2.textContent === 'Ready',
    `final text=${JSON.stringify(statusEl2.textContent)}`);
}

console.log(failed ? `SMOKE FAIL (${failed}/${passed + failed})` : `SMOKE PASS (${passed}/${passed + failed})`);
process.exit(failed ? 1 : 0);