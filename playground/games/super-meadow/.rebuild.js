// Dev tool: rebuild the LEVELS block in script.js with clean, validated maps.
// Each map is exactly 76 cols x 15 rows.
const fs = require('fs');
const path = 'games/super-meadow/script.js';
const W = 76, H = 15;

function row(s) {
  if (s.length !== W) throw new Error(`row width ${s.length}: "${s}"`);
  return s;
}
const dots = (n) => '.'.repeat(n);

// Build a row by painting characters at columns onto a dot background.
function paint(pairs) {
  const a = new Array(W).fill('.');
  for (const [start, len, ch] of pairs) {
    for (let i = 0; i < len; i++) {
      const c = start + i;
      if (c < 0 || c >= W) throw new Error(`col ${c} out of range`);
      a[c] = ch;
    }
  }
  return row(a.join(''));
}

// Ground row with optional holes [start, width].
function ground(holes = []) {
  let s = '#'.repeat(W);
  for (const [start, w] of holes) s = s.slice(0, start) + '.'.repeat(w) + s.slice(start + w);
  return row(s);
}

const levels = [];

// ---- Level 1: Sunny Meadows ----
{
  const g = ground([[12, 1], [22, 1], [43, 1], [67, 1]]);
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[18, 1, 'o'], [20, 1, 'o'], [22, 1, 'o']]),
    paint([[8, 1, 'o'], [10, 1, 'o'], [41, 1, 'o'], [44, 1, 'o'], [47, 1, 'o']]),
    paint([[7, 5, '='], [26, 1, 'B'], [27, 1, '?'], [28, 1, 'B'], [45, 4, '='], [60, 1, 'o'], [62, 1, 'o']]),
    paint([[26, 3, '#'], [36, 1, 'g'], [70, 1, 'F']]),
    paint([[2, 1, 'S'], [13, 1, 'g'], [26, 3, '#'], [39, 1, 'g'], [44, 1, 'g'], [49, 1, 'g'], [52, 1, 'g'], [55, 1, 'g'], [58, 1, 'g']]),
    paint([[26, 3, '#']]),
    row(g), row(g), row(g), row(g), row(g),
  ];
  levels.push({ name: 'Sunny Meadows', theme: 'meadow', map: m });
}

// ---- Level 2: Goomba Grove ----
{
  const g = ground([[16, 3], [38, 6], [59, 5], [74, 1]]);
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[10, 3, 'o'], [68, 2, 'o']]),
    paint([[9, 7, '='], [26, 3, 'o'], [51, 1, 'B'], [52, 1, '?'], [53, 1, 'B'], [69, 4, '=']]),
    paint([[18, 1, 'g'], [26, 5, '='], [38, 1, 'g'], [51, 5, '#']]),
    paint([[8, 1, 'g'], [30, 1, 'g'], [51, 13, '#']]),
    paint([[2, 1, 'S'], [9, 1, 'g'], [15, 1, 'g'], [26, 1, 'g'], [41, 1, 'g'], [44, 1, 'g'], [51, 23, '#'], [70, 1, 'g'], [72, 1, 'F']]),
    row(g), row(g), row(g), row(g), row(g), row(g), row(g),
  ];
  levels.push({ name: 'Goomba Grove', theme: 'meadow', map: m });
}

// ---- Level 3: Spike Hills ----
{
  // Row 8: ground with spike pits; rows 9-14: solid, with a spike-filled pit on the right.
  let r8 = '';
  for (let x = 0; x < 65; x++) r8 += x % 10 < 5 ? '#' : '^';
  r8 += '#'.repeat(11);
  const spikeRow = row('#'.repeat(65) + '^'.repeat(11));
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[14, 3, 'o'], [40, 3, 'o']]),
    paint([[13, 9, '='], [39, 9, '='], [58, 1, 'B'], [59, 1, '?'], [60, 1, 'B']]),
    paint([[2, 1, 'S'], [70, 1, 'F']]),
    paint([[7, 1, 'g'], [18, 1, 'g'], [29, 1, 'g'], [50, 1, 'g'], [56, 1, 'g']]),
    row(r8),
    spikeRow, spikeRow, spikeRow, spikeRow, spikeRow, spikeRow,
  ];
  levels.push({ name: 'Spike Hills', theme: 'meadow', map: m });
}

// ---- Level 4: Cavern Climb ----
{
  const g = ground([[20, 3], [41, 3]]);
  const m = [
    row(dots(W)),
    paint([[2, 1, 'S'], [11, 1, 'o']]),
    paint([[2, 4, '#'], [10, 4, '='], [27, 2, 'o']]),
    paint([[10, 4, '#'], [25, 4, '='], [36, 2, 'o']]),
    paint([[25, 4, '#'], [35, 4, '='], [45, 2, 'o']]),
    paint([[33, 1, 'o'], [35, 4, '#'], [44, 4, '='], [55, 1, 'B'], [56, 1, '?'], [57, 1, 'B']]),
    paint([[26, 1, 'o'], [31, 4, '='], [55, 5, '#']]),
    paint([[25, 4, '=']]),
    paint([[70, 1, 'F']]),
    paint([[14, 1, 'g'], [27, 1, 'g'], [38, 1, 'g'], [43, 1, 'g'], [46, 1, 'g'], [49, 1, 'g'], [52, 1, 'g'], [55, 1, 'g']]),
    row(g), row(g), row(g), row(g), row(g),
  ];
  levels.push({ name: 'Cavern Climb', theme: 'cave', map: m });
}

// ---- Level 5: Pipe Works ----
{
  // Pipes are 2-wide solid columns from row 8 down.
  const pipeCols = [7, 14, 24, 31, 41, 48, 58, 65];
  let pipeRow = '#'.repeat(W);
  for (const c of pipeCols) {
    pipeRow = pipeRow.slice(0, c) + 'PP' + pipeRow.slice(c + 2);
  }
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[10, 3, 'o'], [66, 3, 'o']]),
    paint([[9, 9, '='], [65, 8, '=']]),
    paint([[34, 3, 'o'], [70, 1, 'F']]),
    paint([[21, 1, 'g'], [34, 5, '=']]),
    paint([[2, 1, 'S'], [9, 1, 'g'], [29, 1, 'g']]),
    row(pipeRow),
    row(pipeRow), row(pipeRow), row(pipeRow), row(pipeRow), row(pipeRow), row(pipeRow),
  ];
  levels.push({ name: 'Pipe Works', theme: 'cave', map: m });
}

// ---- Level 6: Sky Gardens ----
{
  const g = ground([[20, 3], [41, 3], [62, 3]]);
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[70, 1, 'F']]),
    paint([[14, 1, 'o'], [43, 1, 'o'], [66, 4, '=']]),
    paint([[13, 3, '='], [21, 2, 'o'], [34, 4, '='], [47, 2, 'o'], [65, 1, 'B'], [66, 1, '?'], [67, 1, 'B']]),
    paint([[2, 1, 'S'], [21, 4, '='], [47, 4, '=']]),
    paint([[18, 1, 'g'], [29, 1, 'g'], [50, 1, 'g'], [61, 1, 'g']]),
    row(g), row(g),
  ];
  levels.push({ name: 'Sky Gardens', theme: 'sky', map: m });
}

// ---- Level 7: Lava Leap ----
{
  // Row 9: ground with spike pits; rows 10-14: solid with spike pits below.
  let r9 = '';
  for (let x = 0; x < 65; x++) r9 += x % 10 < 5 ? '#' : '^';
  r9 += '#'.repeat(11);
  const spikeRow = row('#'.repeat(65) + '^'.repeat(11));
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[10, 3, 'o'], [62, 3, 'o']]),
    paint([[9, 9, '='], [61, 8, '=']]),
    paint([[2, 1, 'S'], [70, 1, 'F']]),
    paint([[7, 1, 'g'], [18, 1, 'g'], [29, 1, 'g'], [40, 1, 'g'], [51, 1, 'g'], [62, 1, 'g']]),
    row(r9),
    spikeRow, spikeRow, spikeRow, spikeRow, spikeRow,
  ];
  levels.push({ name: 'Lava Leap', theme: 'cave', map: m });
}

// ---- Level 8: Fortress Run ----
{
  // Row 8: bricks with gaps; row 9: spikes under gaps; rows 10-14 solid.
  let r8 = '', r9 = '';
  for (let x = 0; x < W; x++) {
    const seg = x % 10;
    if (seg < 5) { r8 += '#'; r9 += '#'; }
    else if (seg < 7) { r8 += 'B'; r9 += '^'; }
    else { r8 += '.'; r9 += '^'; }
  }
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[10, 3, 'o'], [36, 3, 'o'], [62, 3, 'o']]),
    paint([[9, 9, '='], [35, 9, '='], [61, 8, '=']]),
    paint([[2, 1, 'S'], [70, 1, 'F']]),
    paint([[7, 1, 's'], [18, 1, 's'], [29, 1, 's'], [42, 1, 's'], [48, 1, 's'], [51, 1, 's'], [54, 1, 's'], [57, 1, 's']]),
    row(r8),
    row(r9),
    row('#'.repeat(W)), row('#'.repeat(W)), row('#'.repeat(W)), row('#'.repeat(W)), row('#'.repeat(W)),
  ];
  levels.push({ name: 'Fortress Run', theme: 'castle', map: m });
}

// ---- Level 9: Castle Keep ----
{
  let r8 = '', r9 = '';
  for (let x = 0; x < W; x++) {
    const seg = x % 10;
    if (seg < 5) { r8 += '#'; r9 += '#'; }
    else if (seg < 7) { r8 += 'B'; r9 += '^'; }
    else { r8 += '.'; r9 += '^'; }
  }
  const m = [
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    row(dots(W)),
    paint([[2, 1, 'S'], [70, 1, 'F']]),
    paint([[7, 1, 'g'], [18, 1, 'g'], [29, 1, 's'], [40, 1, 'g'], [51, 1, 's'], [62, 1, 'g']]),
    row(r8),
    row(r9),
    row('#'.repeat(W)), row('#'.repeat(W)), row('#'.repeat(W)), row('#'.repeat(W)), row('#'.repeat(W)),
  ];
  levels.push({ name: 'Castle Keep', theme: 'castle', map: m });
}

// ---- Validate ----
let ok = levels.length === 9;
levels.forEach((lv, i) => {
  if (lv.map.length !== H) { console.log(`Level ${i + 1}: ${lv.map.length} rows`); ok = false; }
  lv.map.forEach((r, ri) => { if (r.length !== W) { console.log(`Level ${i + 1} row ${ri}: width ${r.length}`); ok = false; } });
  const flat = lv.map.join('');
  if (!flat.includes('S')) { console.log(`Level ${i + 1}: no S`); ok = false; }
  if (!flat.includes('F')) { console.log(`Level ${i + 1}: no F`); ok = false; }
});
if (!ok) { console.error('VALIDATION FAILED'); process.exit(1); }

// ---- Splice into script.js ----
const src = fs.readFileSync(path, 'utf8');
const m = src.match(/const LEVELS = \[[\s\S]*?\n\];/);
if (!m) { console.error('LEVELS block not found'); process.exit(1); }

const block = 'const LEVELS = [\n' + levels.map((lv) => {
  const rows = lv.map.map((r) => `      '${r}'`).join(',\n');
  return `  {\n    name: '${lv.name}',\n    theme: '${lv.theme}',\n    map: [\n${rows},\n    ],\n  }`;
}).join(',\n') + ',\n];';

fs.writeFileSync(path, src.slice(0, m.index) + block + src.slice(m.index + m[0].length));
console.log('LEVELS rebuilt and validated: 9 levels, 76x15 each.');