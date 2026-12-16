// Dev check: validate Super Meadow level maps (not part of the game).
const fs = require('fs');
const src = fs.readFileSync('games/super-meadow/script.js', 'utf8');
const m = src.match(/const LEVELS = (\[[\s\S]*?\n\];)/);
if (!m) { console.error('LEVELS not found'); process.exit(1); }
const LEVELS = eval(m[1].replace(/;$/, ''));
const isSolid = (c) => c === '#' || c === 'B' || c === '?' || c === '=' || c === 'X' || c === 'P' || c === 'R';
console.log('Level count:', LEVELS.length);
let ok = LEVELS.length >= 9;
LEVELS.forEach((lv, i) => {
  const widths = new Set(lv.map.map(r => r.length));
  const hasS = lv.map.some(r => r.includes('S'));
  const hasF = lv.map.some(r => r.includes('F'));
  const hasC = lv.map.some(r => r.includes('c'));
  if (widths.size !== 1) { console.log('Level', i + 1, lv.name, 'ragged widths:', [...widths]); ok = false; }
  if (!hasS) { console.log('Level', i + 1, 'missing S'); ok = false; }
  if (!hasF) { console.log('Level', i + 1, 'missing F'); ok = false; }
  if (!hasC) { console.log('Level', i + 1, 'missing c'); ok = false; }
  if (lv.map.length !== 15) { console.log('Level', i + 1, 'rows:', lv.map.length); ok = false; }
  const w = [...widths][0];
  if (w < 76 || w > 140) { console.log('Level', i + 1, 'width', w, '(expected 76..140)'); ok = false; }
  for (let y = 0; y < lv.map.length; y++) {
    for (let x = 0; x < lv.map[y].length; x++) {
      const ch = lv.map[y][x];
      if ((ch === 'S' || ch === 'c' || ch === 'F') && (!lv.map[y + 1] || !isSolid(lv.map[y + 1][x]))) {
        console.log(`Level ${i + 1} (${lv.name}): '${ch}' at (${x},${y}) not above solid ground (below='${lv.map[y + 1] ? lv.map[y + 1][x] : 'OOB'}')`);
        ok = false;
      }
      if (ch === 'k') {
        for (let dx = -2; dx <= 2; dx++) {
          const t = lv.map[y][x + dx];
          if (dx !== 0 && isSolid(t)) {
            console.log(`Level ${i + 1} (${lv.name}): moving platform 'k' at (${x},${y}) clips solid '${t}' at col ${x + dx}`);
            ok = false;
          }
        }
      }
    }
  }
});
console.log(ok ? 'All levels OK' : 'PROBLEMS FOUND');
process.exit(ok ? 0 : 1);