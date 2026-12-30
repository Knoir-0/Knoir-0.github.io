// Regression test for BUG-VOID-2 (games/void-survivors): the global keydown
// handler must preventDefault Space / arrow / WASD keys in EVERY mode, not just
// `playing` and `ready`. In `over` mode Space restarts the game, so before the
// fix a reflexive Space press both restarted and scrolled the page.
// Source-level check (no Chrome required in this environment).
// Usage: node smoke-void-space-scroll.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.join(__dirname, 'games/void-survivors/script.js');
const src = fs.readFileSync(file, 'utf8');

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

check('script.js parses', (() => {
  try { new vm.Script(src, { filename: 'script.js' }); return true; }
  catch (e) { check('parse detail', false, e.message); return false; }
})());

// Isolate the keydown handler body.
const start = src.indexOf("document.addEventListener('keydown'");
check('keydown handler exists', start !== -1);

let body = '';
if (start !== -1) {
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { body = src.slice(open, i + 1); break; } }
  }
}

if (body) {
  // The movement-key branch must call preventDefault unconditionally.
  const moveBranch = body.indexOf('MOVE_KEYS[k] || k === \' \' || k === \'shift\'');
  check('movement/space/shift branch present', moveBranch !== -1);

  if (moveBranch !== -1) {
    const branch = body.slice(moveBranch, moveBranch + 400);
    const blockEnd = branch.indexOf('\n    }');
    const inner = branch.slice(0, blockEnd === -1 ? branch.length : blockEnd);

    // Exact buggy form must be gone: preventDefault gated on mode.
    const buggy = /if \(mode === 'playing' \|\| mode === 'ready'\) e\.preventDefault\(\)/;
    check('mode-gated preventDefault form is absent (BUG-VOID-2)', !buggy.test(inner), inner);

    // And a bare, unconditional preventDefault must be present.
    check('preventDefault is unconditional in the movement branch',
      /e\.preventDefault\(\);/.test(inner) && !/if \([^)]*mode[^)]*\)\s*e\.preventDefault/.test(inner), inner);
  }

  // Space must still restart the game in `over` mode (behaviour preserved).
  check('Space still restarts in over mode', /mode === 'over' && \(k === ' ' \|\| k === 'enter'\)/.test(body));
  // Dash still on Space/Shift while playing.
  check('Space/Shift still dashes while playing', /mode === 'playing' && \(k === ' ' \|\| k === 'shift'\)\)\s*tryDash\(\)/.test(body));
  // Pause toggle repeat guard (BUG-VOID-1) untouched.
  check('pause toggle still guarded against key-repeat (BUG-VOID-1)', /!\s*e\.repeat\s*&&\s*\(k === 'p' \|\| k === 'escape'\)/.test(body));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);