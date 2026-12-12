// Checks that every game linked from the launcher exists and is well-formed.
const fs = require('fs');
const launcher = fs.readFileSync('index.html', 'utf8');
const links = [...launcher.matchAll(/href="games\/([^/"]+)\/index\.html"/g)].map((m) => m[1]);
if (!links.length) { console.error('No game links found in launcher'); process.exit(1); }
let failed = 0;
for (const game of links) {
  for (const f of ['index.html', 'styles.css', 'script.js']) {
    const p = `games/${game}/${f}`;
    if (!fs.existsSync(p)) { console.error(`MISSING ${p}`); failed++; continue; }
    if (f === 'script.js') {
      try { new Function(fs.readFileSync(p, 'utf8')); }
      catch (e) { console.error(`SYNTAX ERROR ${p}: ${e.message}`); failed++; }
    }
    if (f === 'index.html') {
      const html = fs.readFileSync(p, 'utf8');
      if (!html.includes('../../index.html')) { console.error(`MISSING back link in ${p}`); failed++; }
      if (!html.includes('styles.css') || !html.includes('script.js')) { console.error(`MISSING asset refs in ${p}`); failed++; }
    }
  }
  console.log(`OK  ${game}`);
}
console.log(failed === 0 ? `ALL ${links.length} GAMES OK` : `FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);