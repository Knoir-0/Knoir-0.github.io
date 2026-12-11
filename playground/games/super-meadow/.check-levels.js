// Dev check: validate Super Meadow level maps (not part of the game).
const fs = require('fs');
const src = fs.readFileSync('games/super-meadow/script.js', 'utf8');
const m = src.match(/const LEVELS = (\[[\s\S]*?\n\];)/);
if (!m) { console.error('LEVELS not found'); process.exit(1); }
const LEVELS = eval(m[1].replace(/;$/, ''));
console.log('Level count:', LEVELS.length);
let ok = LEVELS.length >= 9;
LEVELS.forEach((lv, i) => {
  const widths = new Set(lv.map.map(r => r.length));
  const hasS = lv.map.some(r => r.includes('S'));
  const hasF = lv.map.some(r => r.includes('F'));
  if (widths.size !== 1) { console.log('Level', i + 1, lv.name, 'ragged widths:', [...widths]); ok = false; }
  if (!hasS) { console.log('Level', i + 1, 'missing S'); ok = false; }
  if (!hasF) { console.log('Level', i + 1, 'missing F'); ok = false; }
  if (lv.map.length !== 15) { console.log('Level', i + 1, 'rows:', lv.map.length); ok = false; }
  const w = [...widths][0];
  if (w !== 76) { console.log('Level', i + 1, 'width', w, '(expected 76)'); ok = false; }
});
console.log(ok ? 'All levels OK' : 'PROBLEMS FOUND');
process.exit(ok ? 0 : 1);