// Regression test for BUG-CYCLES-1: the shield-clash first ring (maxR 72, '#ff5b73')
// must be centered on the crash cell using ny for the Y coordinate, not nx.
// Before the fix the call read spawnRing((nx+0.5)*CELL, (nx+0.5)*CELL, 72, ...) and
// the ring rendered at the wrong Y during a mutual derezz.
// Usage: node smoke-cycles-clashring.js
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, 'games/neon-cycles/script.js'), 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// Locate the shield-clash block by its unique comment.
const clashStart = src.indexOf('// Shield-vs-shield clash: both cycles derezz');
check('shield-clash block exists', clashStart !== -1);

if (clashStart !== -1) {
  const block = src.slice(clashStart, clashStart + 600);

  // The first ring (maxR 72, pink) must use ny for Y.
  const ring72 = /spawnRing\(\s*\(nx \+ 0\.5\) \* CELL,\s*\(ny \+ 0\.5\) \* CELL,\s*72,\s*'#ff5b73'\s*\)/;
  check('first clash ring (72, #ff5b73) uses ny for Y', ring72.test(block),
    'expected spawnRing((nx+0.5)*CELL, (ny+0.5)*CELL, 72, ...); got nx for Y or pattern missing');

  // Guard against the exact buggy form.
  const buggy = /spawnRing\(\s*\(nx \+ 0\.5\) \* CELL,\s*\(nx \+ 0\.5\) \* CELL,\s*72/;
  check('buggy nx-for-Y form is absent', !buggy.test(block));

  // The second ring (46, cyan) should still be correct.
  const ring46 = /spawnRing\(\s*\(nx \+ 0\.5\) \* CELL,\s*\(ny \+ 0\.5\) \* CELL,\s*46,\s*'#38f6ff'\s*\)/;
  check('second clash ring (46, #38f6ff) still uses ny for Y', ring46.test(block));

  // Sanity: the fixed line is syntactically balanced in the block (quick heuristic).
  const opens = (block.match(/\(/g) || []).length;
  const closes = (block.match(/\)/g) || []).length;
  check('parentheses balanced in clash block', opens === closes, `${opens} vs ${closes}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);