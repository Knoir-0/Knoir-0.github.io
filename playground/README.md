# Playground Arcade

A multi-page playground website: a game launcher landing page plus browser games built with vanilla HTML, CSS, and JavaScript.

## Structure

Open `index.html` in any modern browser to see the **launcher**, which lists all available games. Currently it features:

- **Cosmic Clicker** — a space-themed idle/clicker game. Click the star, harvest stardust, buy cosmic upgrades, and prestige for permanent multipliers.
- **Snake** — the classic arcade snake game. Eat food, grow long, and chase the high score.
- **Neon Invaders** — a synthwave space shooter with a risk/reward combo-banking mechanic. Defend the grid, chain kills, and bank your multiplier before it decays.
- **2048** — the classic sliding-tile puzzle. Merge matching numbers and reach the 2048 tile.
- **2048** — the classic sliding-tile puzzle. Merge matching numbers and reach the 2048 tile.

## Cosmic Clicker

Open `games/cosmic-clicker/index.html` (or click its card on the launcher). Click the glowing star to earn stardust. Spend stardust on upgrades in the Cosmic Shop to automate production. When you reach 1,000,000 lifetime stardust, you can prestige to reset progress in exchange for a permanent production multiplier.

## Snake

Open `games/snake/index.html` (or click its card on the launcher). Steer with arrow keys or WASD, eat the glowing food to grow, and avoid the walls and your own tail. Each food is worth 10 points and slightly speeds up the game. Press `P` to pause. The high score is saved to localStorage.

## Neon Invaders

Open `games/neon-invaders/index.html` (or click its card on the launcher). Move with arrow keys or A/D, hold Space to fire, and destroy the descending swarm. Every kill raises a combo multiplier (up to ×10) shown on the HUD meter — but the meter decays after 3 seconds without a kill. Press `B` to **bank** the pending combo score safely; dying or letting the meter fully drain loses it. Clearing a wave banks the combo automatically, spawns a faster and tougher swarm, and grants +1 life every third wave. Press `P` to pause. The high score is saved to localStorage.

## 2048

Open `games/2048/index.html` (or click its card on the launcher). Slide tiles with arrow keys or WASD (or swipe on touch devices). Matching tiles merge and add to your score; a new tile spawns after every move. Reach the 2048 tile to win — then keep playing for a higher score. Press `N` for a new game. The high score is saved to localStorage.

## Features

- **Clickable star** with glowing pulse animation and floating "+N" feedback
- **6 unique upgrades** with scaling costs and unlock thresholds
- **Auto-production** via passive income upgrades
- **Prestige system** for permanent multipliers
- **Auto-save** to localStorage every 30 seconds and on page unload
- **Offline progress** (capped at 8 hours)
- **Stats tracking**: total clicks, lifetime stardust, clicks per second, prestige level
- **Responsive layout** for desktop and tablet
- **Space-themed UI** with animated starfield background

## Upgrades

| Upgrade | Base Cost | Cost Multiplier | Production/sec | Unlock At |
|---------|-----------|-----------------|----------------|-----------|
| Auto-Clicker | 15 | 1.15x | 0.1 | 0 |
| Stardust Gloves | 100 | 1.5x | +1/click | 50 |
| Nebula Harvester | 500 | 1.18x | 2 | 250 |
| Black Hole | 5,000 | 1.2x | 15 | 2,500 |
| Supernova Reactor | 60,000 | 1.22x | 120 | 30,000 |
| Galactic Core | 1,000,000 | 1.25x | 1,500 | 500,000 |

## Prestige Mechanics

- **Requirement**: 1,000,000 lifetime stardust per prestige level (quadratic scaling: level *n* needs `1M × n²`)
- **Reward**: +25% permanent production multiplier per prestige level
- **What resets**: stardust, total clicks, upgrade counts
- **What persists**: lifetime stardust, prestige level

## File Structure

```
playground/
├── index.html                  # Launcher page (lists all games)
├── launcher.css                # Launcher styles
├── verify.js                   # Sanity checks for pages/scripts
├── README.md                   # This file
└── games/
    ├── cosmic-clicker/
    │   ├── index.html          # Game structure and layout
    │   ├── styles.css          # Space theme, animations, responsive design
    │   ├── script.js           # Game logic, state management, save/load
    │   └── achievements.js     # Achievements module
    ├── snake/
    │   ├── index.html          # Game structure and layout
    │   ├── styles.css          # Retro-neon theme, overlay, touch controls
    │   └── script.js           # Game loop, input handling, high score
    ├── neon-invaders/
    │   ├── index.html          # Game structure and layout
    │   ├── styles.css          # Synthwave theme, HUD, combo meter, touch controls
    │   └── script.js           # Game loop, swarm AI, combo banking, high score
    └── 2048/
        ├── index.html          # Game structure and layout
        ├── styles.css          # Neon theme, tile colors, touch controls
        └── script.js           # Grid logic, merging, swipe input, high score
```

## Adding a New Game

1. Create a folder under `games/` (e.g. `games/my-game/`) with its own `index.html`.
2. Add a `.game-card` link to that page in the root `index.html`.

## Browser Compatibility

Works in all modern browsers that support:
- ES6+ JavaScript
- CSS Grid/Flexbox
- localStorage
- CSS animations and transitions

Tested in Chrome, Firefox, Safari, and Edge.

## License

MIT