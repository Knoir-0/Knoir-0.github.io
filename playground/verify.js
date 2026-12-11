const fs = require('fs');
const html = fs.readFileSync('games/cosmic-clicker/index.html', 'utf8');
const js = fs.readFileSync('games/cosmic-clicker/script.js', 'utf8');
const css = fs.readFileSync('games/cosmic-clicker/styles.css', 'utf8');
const launcherHtml = fs.readFileSync('index.html', 'utf8');
const launcherCss = fs.readFileSync('launcher.css', 'utf8');

// Launcher page checks
if (!launcherHtml.includes('games/cosmic-clicker/index.html')) {
  console.error('Launcher does not link to Cosmic Clicker');
  process.exit(1);
}
if (!launcherCss.includes('.game-card')) {
  console.error('Missing launcher CSS classes');
  process.exit(1);
}
if (!html.includes('back-link') || !html.includes('../../index.html')) {
  console.error('Game page missing back link to launcher');
  process.exit(1);
}

const requiredIds = ['star-button', 'stardust-count', 'stardust-per-second', 'total-clicks', 'lifetime-stardust', 'clicks-per-second', 'prestige-level', 'prestige-button', 'save-status-text', 'shop'];
const missing = requiredIds.filter(id => !html.includes('id="' + id + '"'));
if (missing.length) { console.error('Missing IDs:', missing); process.exit(1); }

const upgradeIds = ['auto-clicker', 'stardust-gloves', 'nebula-harvester', 'black-hole', 'supernova-reactor', 'galactic-core'];
const missingUpgrades = upgradeIds.filter(id => !js.includes("id: '" + id + "'"));
if (missingUpgrades.length) { console.error('Missing upgrades:', missingUpgrades); process.exit(1); }

const requiredClasses = ['.game-container', '.clickable-star', '.sidebar', '.shop-panel', '.stats-panel', '.prestige-button', '.save-indicator', '.float-text'];
const missingClasses = requiredClasses.filter(c => !css.includes(c));
if (missingClasses.length) { console.error('Missing CSS classes:', missingClasses); process.exit(1); }

try {
  new Function(js);
} catch (e) {
  console.error('JS syntax error:', e.message);
  process.exit(1);
}

console.log('All checks passed!');
console.log('HTML: ' + html.length + ' bytes');
console.log('CSS: ' + css.length + ' bytes');
console.log('JS: ' + js.length + ' bytes');