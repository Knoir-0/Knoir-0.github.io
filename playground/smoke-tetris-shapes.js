// Regression test: every SHAPES rotation state must be 4-connected (BFS).
// Guards BUG-TETRIS-1 (disconnected cell in S-piece state 3).
const fs = require('fs');
const src = fs.readFileSync('games/tetris/script.js', 'utf8');
const m = src.match(/var SHAPES = \{[\s\S]*?\n  \};/);
if (!m) { console.log('SHAPES FAIL: not found'); process.exit(1); }
const SHAPES = eval('(' + m[0].replace('var SHAPES = ', '').replace(/;$/, '') + ')');

let ok = true;
for (const t in SHAPES) {
  SHAPES[t].forEach((st, i) => {
    const set = new Set(st.map(c => c.join(',')));
    const q = [st[0]];
    const seen = new Set([st[0].join(',')]);
    while (q.length) {
      const [x, y] = q.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = (x + dx) + ',' + (y + dy);
        if (set.has(k) && !seen.has(k)) { seen.add(k); q.push([x + dx, y + dy]); }
      }
    }
    if (seen.size !== 4) { ok = false; console.log('DISCONNECTED', t, 'state', i); }
  });
}
console.log(ok ? 'TETRIS SHAPES SMOKE OK' : 'TETRIS SHAPES SMOKE FAIL');
process.exit(ok ? 0 : 1);