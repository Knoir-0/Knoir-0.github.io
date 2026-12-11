const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync('games/super-meadow/script.js', 'utf8');
const ctxStub = new Proxy({}, { get(t, p) { if (p === 'createLinearGradient') return () => ({ addColorStop() {} }); return typeof p === 'string' ? () => {} : undefined; }, set() { return true; } });
const canvasStub = { getContext: () => ctxStub, width: 960, height: 480 };
const elStub = () => ({ textContent: '', innerHTML: '', classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, appendChild() {}, dataset: {} });
const sandbox = { console, performance: { now: () => Date.now() }, requestAnimationFrame: () => {}, setTimeout: (fn) => { fn(); return 0; }, localStorage: { getItem: () => null, setItem() {} }, document: { getElementById: (id) => (id === 'board' ? canvasStub : elStub()), querySelectorAll: () => [], createElement: () => elStub() }, window: { addEventListener() {} } };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src + '\n;globalThis.__test = { game, LEVELS, input, loadLevel, updatePlayer, updateEnemies, updateItems, tileAt, isSolid, startNewGame, respawn, STATE, TILE, get player() { return player; }, get enemies() { return enemies; } };', sandbox);
const T = sandbox.__test;
T.startNewGame();
T.input.right = true;
const dt = 1 / 60;
let n = 0;
for (let i = 0; i < 60 * 30; i++) {
  const p = T.player;
  const aheadX = Math.floor((p.x + p.w + 6) / T.TILE);
  const footY = Math.floor((p.y + p.h + 4) / T.TILE);
  const wallAhead = T.isSolid(T.tileAt(aheadX, footY - 1));
  const gapAhead = !T.isSolid(T.tileAt(aheadX, footY)) || !T.isSolid(T.tileAt(aheadX + 1, footY));
  const enemyAhead = (T.enemies || []).some((e) => e.alive !== false && e.x > p.x && e.x - p.x < 64 && Math.abs(e.y - p.y) < 40);
  const bodyY = Math.floor((p.y + p.h / 2) / T.TILE);
  const frontX = Math.floor((p.x + p.w + 2) / T.TILE);
  const blocked = T.isSolid(T.tileAt(frontX, bodyY));
  const stepAhead = T.isSolid(T.tileAt(aheadX, footY - 1)) || T.isSolid(T.tileAt(aheadX, footY - 2));
  if ((wallAhead || gapAhead || enemyAhead || blocked || stepAhead) && p.onGround) { T.input.jumpPressed = true; T.input.jump = true; }
  else if (p.vy >= 0) T.input.jump = false;
  if (p.x > 740 && n++ % 2 === 0) console.log(`x=${p.x.toFixed(1)} y=${p.y.toFixed(1)} vx=${p.vx.toFixed(0)} vy=${p.vy.toFixed(0)} g=${p.onGround} hw=${p.hitWall} j=${T.input.jump} aX=${aheadX} fY=${footY} wA=${wallAhead} gA=${gapAhead} eA=${enemyAhead} bl=${blocked} st=${T.isSolid(T.tileAt(aheadX, footY - 2))} stt=${T.game.state}`);
  T.updatePlayer(dt);
  T.updateEnemies(dt);
  T.updateItems(dt);
  if (T.game.state !== T.STATE.PLAYING) { console.log('STATE ->', T.game.state, 'x=', p.x.toFixed(1)); break; }
}