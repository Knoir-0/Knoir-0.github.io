# Playground Arcade

A multi-page playground website: a game launcher landing page plus browser games built with vanilla HTML, CSS, and JavaScript.

## Structure

Open `index.html` in any modern browser to see the **launcher**, which lists all available games. Currently it features:

- **Cosmic Clicker** — a space-themed idle/clicker game. Click the star, harvest stardust, buy cosmic upgrades, and prestige for permanent multipliers.
- **Snake** — the classic arcade snake game. Eat food, grow long, and chase the high score.
- **Neon Invaders** — a synthwave space shooter with a risk/reward combo-banking mechanic. Defend the grid, chain kills, and bank your multiplier before it decays.
- **2048** — the classic sliding-tile puzzle. Merge matching numbers and reach the 2048 tile.
- **Memory Match** — a neon pair-matching game. Flip cards, find all 8 pairs, and beat your best move count.
- **Breakout** — a canvas brick breaker. Smash every brick across speeding-up levels without dropping the ball.
- **Minesweeper** — the classic 9×9 / 10-mine field. Deduce safe squares from the numbers and flag the mines.
- **Super Meadow** — a retro platformer across 9 themed levels. Run, jump, stomp goombas, chain mid-air stomps for escalating bonuses, and reach the flag before the timer runs out.

## Cosmic Clicker

Open `games/cosmic-clicker/index.html` (or click its card on the launcher). Click the glowing star to earn stardust. Spend stardust on upgrades in the Cosmic Shop to automate production. When you reach 1,000,000 lifetime stardust, you can prestige to reset progress in exchange for a permanent production multiplier.

## Snake

Open `games/snake/index.html` (or click its card on the launcher). Steer with arrow keys or WASD, eat the glowing food to grow, and avoid the walls and your own tail. Each food is worth 10 points and slightly speeds up the game. Press `P` to pause. The high score is saved to localStorage.

## Neon Invaders

Open `games/neon-invaders/index.html` (or click its card on the launcher). Move with arrow keys or A/D, hold Space to fire, and destroy the descending swarm. Every kill raises a combo multiplier (up to ×10) shown on the HUD meter — but the meter decays after 3 seconds without a kill. Press `B` to **bank** the pending combo score safely; dying or letting the meter fully drain loses it. Clearing a wave banks the combo automatically, spawns a faster and tougher swarm, and grants +1 life every third wave. Press `P` to pause. The high score is saved to localStorage.

## 2048

Open `games/2048/index.html` (or click its card on the launcher). Slide tiles with arrow keys or WASD (or swipe on touch devices). Matching tiles merge and add to your score; a new tile spawns after every move. Reach the 2048 tile to win — then keep playing for a higher score. Press `N` for a new game. The high score is saved to localStorage.

## Memory Match

Open `games/memory-match/index.html` (or click its card on the launcher). Click or tap cards to flip them; find all 8 emoji pairs. Mismatched pairs flip back after a moment. The timer starts on your first flip, and your best (fewest) move count is saved to localStorage. Fully keyboard accessible.

## Breakout

Open `games/breakout/index.html` (or click its card on the launcher). Move the paddle with arrow keys, A/D, mouse, or touch. Launch the ball with Space or click. Clearing the brick wall advances to the next level with a faster ball. You have 3 lives; press `P` to pause. The high score is saved to localStorage.

## Minesweeper

Open `games/minesweeper/index.html` (or click its card on the launcher). 9×9 board with 10 mines — your first click is always safe. Left-click to reveal, right-click to flag (long-press or Flag Mode on touch). Clear every safe square to win; your best time is saved to localStorage.

## Super Meadow

Open `games/super-meadow/index.html` (or click its card on the launcher). A retro side-scrolling platformer with 9 themed levels. Move with arrow keys or A/D and jump with Up, W, or Space. Stomp goombas from above for 100 points — consecutive mid-air stomps without touching the ground score 2x, 4x, 8x, and so on, but spiky enemies can't be stomped. Grab coins, hit question blocks, dodge spikes and pits, and reach the flag pole to clear the level. You have 3 lives and 300 seconds per level, with bonus points for every second remaining. The high score is saved to localStorage.

## Comet Catcher

Open `games/comet-catcher/index.html` (or click its card on the launcher). Glide your stardust net with arrow keys, A/D, mouse, or touch. Catch falling stardust motes (1 point) and golden comets (5 points) — every 5 catches in a row raises your combo multiplier, and dropping a mote resets the streak. Avoid red comet shards: they drift toward your net, and each one you touch costs a life. The sky gets busier and faster the longer you survive. The high score is saved to localStorage.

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
    ├── 2048/
    │   ├── index.html          # Game structure and layout
    │   ├── styles.css          # Neon theme, tile colors, touch controls
    │   └── script.js           # Grid logic, merging, swipe input, high score
    ├── memory-match/
    │   ├── index.html          # Game structure and layout
    │   ├── styles.css          # Neon theme, 3D card flip, overlay
    │   └── script.js           # Deck shuffle, pair matching, best score
    ├── breakout/
    │   ├── index.html          # Game structure and layout
    │   ├── styles.css          # Neon theme, glowing canvas, overlay
    │   └── script.js           # Canvas game loop, paddle/ball/brick physics
    ├── minesweeper/
    │   ├── index.html          # Game structure and layout
    │   ├── styles.css          # Neon theme, cell states, number colors
    │   └── script.js           # Mine placement, flood fill, flags, best time
    └── super-meadow/
        ├── index.html          # Game structure and layout
        ├── styles.css          # Retro theme, HUD, overlay, touch controls
        └── script.js           # Platformer physics, levels, enemies, stomp chains, high score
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

The Playground Arcade games and launcher in `playground/` are licensed under the [MIT License](LICENSE). The rest of the website and personal content in this repository are All Rights Reserved (see [../LICENSE](../LICENSE)).
