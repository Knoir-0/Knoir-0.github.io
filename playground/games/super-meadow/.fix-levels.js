// Dev tool: normalize Super Meadow level maps to 76x15 and report issues.
const fs = require('fs');
const path = 'games/super-meadow/script.js';
const src = fs.readFileSync(path, 'utf8');
const m = src.match(/const LEVELS = (\[[\s\S]*?\n\];)/);
const LEVELS = eval(m[1].replace(/;$/, ''));
const W = 76, H = 15;

LEVELS.forEach((lv, i) => {
  // ensure S and F
  const flat = lv.map.join('');
  if (!flat.includes('S')) {
    // place S at col 2, one row above the first ground row
    let groundRow = lv.map.findIndex(r => r.includes('#'));
    if (groundRow < 0) groundRow = 10;
    while (lv.map.length < H) lv.map.unshift('.'.repeat(W));
    lv.map.length = H;
    const r = Math.max(0, groundRow - 2);
    let row = lv.map[r].padEnd(W, '.').split('');
    row[2] = 'S';
    lv.map[r] = row.join('');
    console.log(`Level ${i + 1}: added S at row ${r}`);
  }
  if (!flat.includes('F')) {
    // place F on top of the last ground column area
    let groundRow = -1;
    for (let r = H - 1; r >= 0; r--) { if (lv.map[r] && lv.map[r].includes('#')) { groundRow = r; break; } }
    if (groundRow < 0) groundRow = 10;
    while (lv.map.length < H) lv.map.unshift('.'.repeat(W));
    lv.map.length = H;
    const r = groundRow - 1;
    let row = lv.map[r].padEnd(W, '.').split('');
    row[W - 4] = 'F';
    lv.map[r] = row.join('');
    console.log(`Level ${i + 1}: added F at row ${r}, col ${W - 4}`);
  }
  // normalize widths
  lv.map = lv.map.slice(0, H).map(r => r.padEnd(W, '.').slice(0, W));
});

// Rebuild source
let out = 'const LEVELS = ' + JSON.stringify(LEVELS, null, 2).replace(/"(.*)"/g, "'$1'") + ';\n';
// JSON.stringify produces "..." with escaped quotes; convert to single-quoted JS strings
out = 'const LEVELS = [\n' + LEVELS.map(lv => {
  const rows = lv.map.map(r => `      '${r}'`).join(',\n');
  return `  {\n    name: '${lv.name}',\n    theme: '${lv.theme}',\n    map: [\n${rows},\n    ],\n  }`;
}).join(',\n') + ',\n];\n';

const start = src.indexOf('const LEVELS =');
const end = src.indexOf(m[1]) + m[1].length;
const newSrc = src.slice(0, start) + out.trimEnd() + src.slice(end);
fs.writeFileSync(path, newSrc);
console.log('Normalized. Re-checking...');

// Re-validate
const src2 = fs.readFileSync(path, 'utf8');
const m2 = src2.match(/const LEVELS = (\[[\s\S]*?\n\];)/);
const L2 = eval(m2[1].replace(/;$/, ''));
let ok = L2.length >= 9;
L2.forEach((lv, i) => {
  const widths = new Set(lv.map.map(r => r.length));
  if (widths.size !== 1 || [...widths][0] !== W) { console.log('Level', i + 1, 'bad widths', [...widths]); ok = false; }
  if (lv.map.length !== H) { console.log('Level', i + 1, 'bad rows'); ok = false; }
  if (!lv.map.join('').includes('S') || !lv.map.join('').includes('F')) { console.log('Level', i + 1, 'missing S/F'); ok = false; }
});
console.log(ok ? 'ALL OK' : 'STILL BROKEN');
process.exit(ok ? 0 : 1);