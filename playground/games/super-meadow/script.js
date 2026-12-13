/* ==========================================================================
   Super Meadow — script.js
   A Mario-style side-scroller platformer in vanilla JS + canvas.
   9 handcrafted levels: meadows, caverns, skies, and a castle finale.
   ========================================================================== */
'use strict';

/* --------------------------------------------------------------------------
   Constants
   -------------------------------------------------------------------------- */
const TILE = 32;
const VIEW_W = 960;          // canvas width
const VIEW_H = 480;          // canvas height
const ROWS = 15;             // level height in tiles (15 * 32 = 480)

const GRAVITY = 2200;        // px/s^2
const MOVE_SPEED = 260;      // px/s
const ACCEL = 2400;
const FRICTION = 1900;
const JUMP_VEL = 760;        // px/s (jump height ~ 4 tiles)
const MAX_FALL = 900;
const STOMP_BOUNCE = 420;    // px/s bounce after stomping a goomba

const LEVEL_TIME = 300;      // seconds per level
const START_LIVES = 3;

const COIN_SCORE = 50;
const STOMP_SCORE = 100;
const FLAG_SCORE = 1000;
const TIME_BONUS = 5;        // score per remaining second

/* --------------------------------------------------------------------------
   Level definitions
   Legend:
     #  ground block        B  brick block
     ?  question block      =  platform block
     X  solid stone block   ^  spikes (hazard)
     o  coin                g  goomba (walker)
     s  spiky (unstompable) P  pipe
     F  flag pole base      S  player start
     .  empty
   -------------------------------------------------------------------------- */
const LEVELS = [
  {
    name: 'Sunny Meadows',
    theme: 'meadow',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '..................o.o.o.....................................................',
      '........o.o..............................o..o..o............................',
      '.......=====..............B?B................====...........o.o.............',
      '..........................###.......g.................................F.....',
      '..S..........g............###..........g....g....g..g..g..g.................',
      '..........................###...............................................',
      '############.#########.####################.#######################.########',
      '############.#########.####################.#######################.########',
      '############.#########.####################.#######################.########',
      '############.#########.####################.#######################.########',
      '############.#########.####################.#######################.########',
    ],
  },
  {
    name: 'Goomba Grove',
    theme: 'meadow',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '..........ooo.......................................................oo......',
      '.........=======..........ooo......................B?B...............====...',
      '..................g.......=====.......g............#####....................',
      '........g.....................g....................#############............',
      '..S......g.....g..........g..............g..g......###################g#F#..',
      '################...###################......###############.....##########.#',
      '################...###################......###############.....##########.#',
      '################...###################......###############.....##########.#',
      '################...###################......###############.....##########.#',
      '################...###################......###############.....##########.#',
      '################...###################......###############.....##########.#',
      '################...###################......###############.....##########.#',
    ],
  },
  {
    name: 'Spike Hills',
    theme: 'meadow',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '..............ooo.......................ooo.................................',
      '.............=========.................=========..........B?B...............',
      '..S...................................................................F.....',
      '.......g..........g..........g....................g.....g...................',
      '#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^################',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
    ],
  },
  {
    name: 'Cavern Climb',
    theme: 'cave',
    map: [
      '............................................................................',
      '..S........o................................................................',
      '..####....====.............oo...............................................',
      '..........####...........====.......oo......................................',
      '.........................####......====......oo.............................',
      '.................................o.####.....====.......B?B..................',
      '..........................o....====....................#####................',
      '.........................====...............................................',
      '......................................................................F.....',
      '..............g............g..........g....g..g..g..g..g....................',
      '####################...##################...################################',
      '####################...##################...################################',
      '####################...##################...################################',
      '####################...##################...################################',
      '####################...##################...################################',
    ],
  },
  {
    name: 'Pipe Works',
    theme: 'cave',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '..........ooo.....................................................ooo.......',
      '.........=========...............................................========...',
      '..................................ooo.................................F.....',
      '.....................g............=====.....................................',
      '..S......g...................g..............................................',
      '#######PP#####PP########PP#####PP########PP#####PP########PP#####PP#########',
      '#######PP#####PP########PP#####PP########PP#####PP########PP#####PP#########',
      '#######PP#####PP########PP#####PP########PP#####PP########PP#####PP#########',
      '#######PP#####PP########PP#####PP########PP#####PP########PP#####PP#########',
      '#######PP#####PP########PP#####PP########PP#####PP########PP#####PP#########',
      '#######PP#####PP########PP#####PP########PP#####PP########PP#####PP#########',
      '#######PP#####PP########PP#####PP########PP#####PP########PP#####PP#########',
    ],
  },
  {
    name: 'Sky Gardens',
    theme: 'sky',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '......................................................................F.....',
      '..............o............................o......................====......',
      '.............===.....oo...........====.........oo................B?B........',
      '..S..................====......................====.........................',
      '..................g..........g....................g..........g..............',
      '####################...##################...##################...###########',
      '####################...##################...##################...###########',
    ],
  },
  {
    name: 'Lava Leap',
    theme: 'cave',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '..........ooo.................................................ooo...........',
      '.........=========...........................................========.......',
      '..S...................................................................F.....',
      '.......g..........g..........g..........g..........g..........g.............',
      '#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^################',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
      '#################################################################^^^^^^^^^^^',
    ],
  },
  {
    name: 'Fortress Run',
    theme: 'castle',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '..........ooo.......................ooo.......................ooo...........',
      '.........=========.................=========.................========.......',
      '..S...................................................................F.....',
      '.......s..........s..........s............s.....s..s..s..s..................',
      '#####BB...#####BB...#####BB...#####BB...#####BB...#####BB...#####BB...#####B',
      '#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^',
      '############################################################################',
      '############################################################################',
      '############################################################################',
      '############################################################################',
      '############################################################################',
    ],
  },
  {
    name: 'Castle Keep',
    theme: 'castle',
    map: [
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '............................................................................',
      '..S...................................................................F.....',
      '.......g..........g..........s..........g..........s..........g.............',
      '#####BB...#####BB...#####BB...#####BB...#####BB...#####BB...#####BB...#####B',
      '#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^^^^^#####^',
      '############################################################################',
      '############################################################################',
      '############################################################################',
      '############################################################################',
      '############################################################################',
    ],
  },
];

/* --------------------------------------------------------------------------
   DOM
   -------------------------------------------------------------------------- */
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const scoreEl = document.getElementById('score');
const coinsEl = document.getElementById('coins');
const levelEl = document.getElementById('level');
const highScoreEl = document.getElementById('high-score');
const livesEl = document.getElementById('lives');
const timerEl = document.getElementById('timer');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayText = document.getElementById('overlay-text');
const overlayButton = document.getElementById('overlay-button');

/* --------------------------------------------------------------------------
   Game state
   -------------------------------------------------------------------------- */
const STATE = { MENU: 'menu', PLAYING: 'playing', PAUSED: 'paused', DEAD: 'dead', LEVEL_CLEAR: 'clear', GAME_OVER: 'over', VICTORY: 'victory' };

const game = {
  state: STATE.MENU,
  levelIndex: 0,
  score: 0,
  coins: 0,
  lives: START_LIVES,
  timeLeft: LEVEL_TIME,
  highScore: loadHighScore(),
  cameraX: 0,
  shake: 0,
  deathTimer: 0,
  particles: [],
  floaters: [],
};

let grid = [];            // 2D array of tile chars for current level
let gridW = 0;
let player = null;
let enemies = [];
let items = [];           // coins, question-block pops
let flag = null;          // { x, y (tile), baseY }
let levelTimeAccum = 0;

/* --------------------------------------------------------------------------
   Persistence
   -------------------------------------------------------------------------- */
function loadHighScore() {
  try { return parseInt(localStorage.getItem('super-meadow-highscore') || '0', 10) || 0; }
  catch { return 0; }
}

function saveHighScore() {
  try { localStorage.setItem('super-meadow-highscore', String(game.highScore)); }
  catch { /* ignore */ }
}

/* --------------------------------------------------------------------------
   Input
   -------------------------------------------------------------------------- */
const input = { left: false, right: false, jump: false, jumpPressed: false };

const KEY_MAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'jump', KeyW: 'jump', Space: 'jump',
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyP') {
    if (game.state === STATE.PLAYING) pauseGame();
    else if (game.state === STATE.PAUSED) resumeGame();
    return;
  }
  const act = KEY_MAP[e.code];
  if (!act) return;
  e.preventDefault();
  if (act === 'jump' && !input.jump) input.jumpPressed = true;
  input[act] = true;
});

window.addEventListener('keyup', (e) => {
  const act = KEY_MAP[e.code];
  if (!act) return;
  input[act] = false;
});

// Touch controls
document.querySelectorAll('.touch-btn').forEach((btn) => {
  const act = btn.dataset.act;
  const press = (on) => (e) => {
    e.preventDefault();
    if (act === 'jump') {
      if (on && !input.jump) input.jumpPressed = true;
      input.jump = on;
    } else {
      input[act] = on;
    }
  };
  btn.addEventListener('pointerdown', press(true));
  btn.addEventListener('pointerup', press(false));
  btn.addEventListener('pointercancel', press(false));
  btn.addEventListener('pointerleave', press(false));
});

overlayButton.addEventListener('click', () => {
  if (game.state === STATE.MENU) startNewGame();
  else if (game.state === STATE.LEVEL_CLEAR) nextLevel();
  else if (game.state === STATE.DEAD) respawn();
  else if (game.state === STATE.GAME_OVER || game.state === STATE.VICTORY) startNewGame();
});

/* --------------------------------------------------------------------------
   Level loading
   -------------------------------------------------------------------------- */
function loadLevel(index) {
  const def = LEVELS[index];
  grid = def.map.map((row) => row.split(''));
  gridW = Math.max(...grid.map((r) => r.length));
  // Normalize row widths
  grid = grid.map((row) => {
    while (row.length < gridW) row.push('.');
    return row;
  });

  enemies = [];
  items = [];
  flag = null;
  game.particles = [];
  game.floaters = [];
  game.cameraX = 0;
  game.timeLeft = LEVEL_TIME;
  levelTimeAccum = 0;

  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < gridW; x++) {
      const c = grid[y][x];
      if (c === 'S') {
        player = makePlayer(x * TILE, (y + 1) * TILE - TILE * 2);
        grid[y][x] = '.';
      } else if (c === 'o') {
        items.push({ type: 'coin', x: x * TILE, y: y * TILE, taken: false, anim: Math.random() * Math.PI * 2 });
        grid[y][x] = '.';
      } else if (c === 'g') {
        enemies.push(makeEnemy('goomba', x * TILE, (y + 1) * TILE - TILE));
        grid[y][x] = '.';
      } else if (c === 's') {
        enemies.push(makeEnemy('spiky', x * TILE, (y + 1) * TILE - TILE));
        grid[y][x] = '.';
      } else if (c === 'F') {
        flag = { x: x, y: y };
        grid[y][x] = '.';
      }
    }
  }
}

function makePlayer(px, py) {
  return {
    x: px, y: py, w: 24, h: 30,
    vx: 0, vy: 0,
    onGround: false,
    facing: 1,
    invuln: 0,
    anim: 0,
    dead: false,
  };
}

function makeEnemy(type, px, py) {
  return {
    type,
    x: px, y: py, w: 28, h: 28,
    vx: type === 'goomba' ? -60 : -40,
    speed: type === 'goomba' ? 60 : 40,
    vy: 0,
    alive: true,
    squish: 0,
    anim: Math.random() * Math.PI * 2,
  };
}

/* --------------------------------------------------------------------------
   Tile helpers
   -------------------------------------------------------------------------- */
function tileAt(tx, ty) {
  if (tx < 0 || tx >= gridW) return '#';   // walls at level edges
  if (ty < 0 || ty >= ROWS) return '.';
  return grid[ty][tx];
}

function isSolid(c) {
  return c === '#' || c === 'B' || c === '?' || c === '=' || c === 'X' || c === 'P';
}

function isHazard(c) {
  return c === '^';
}

/* --------------------------------------------------------------------------
   Physics / collision (AABB vs tile grid)
   -------------------------------------------------------------------------- */
function moveEntity(ent, dt) {
  // Horizontal
  ent.x += ent.vx * dt;
  resolveHorizontal(ent);
  // Vertical
  ent.y += ent.vy * dt;
  resolveVertical(ent);
}

function resolveHorizontal(ent) {
  const top = Math.floor(ent.y / TILE);
  const bottom = Math.floor((ent.y + ent.h - 1) / TILE);
  if (ent.vx > 0) {
    const tx = Math.floor((ent.x + ent.w) / TILE);
    for (let ty = top; ty <= bottom; ty++) {
      if (isSolid(tileAt(tx, ty))) {
        ent.x = tx * TILE - ent.w - 0.01;
        ent.vx = 0;
        ent.hitWall = 1;
        return;
      }
    }
  } else if (ent.vx < 0) {
    const tx = Math.floor(ent.x / TILE);
    for (let ty = top; ty <= bottom; ty++) {
      if (isSolid(tileAt(tx, ty))) {
        ent.x = (tx + 1) * TILE + 0.01;
        ent.vx = 0;
        ent.hitWall = -1;
        return;
      }
    }
  }
  ent.hitWall = 0;
}

function resolveVertical(ent) {
  const left = Math.floor(ent.x / TILE);
  const right = Math.floor((ent.x + ent.w - 1) / TILE);
  ent.onGround = false;
  if (ent.vy > 0) {
    const ty = Math.floor((ent.y + ent.h) / TILE);
    for (let tx = left; tx <= right; tx++) {
      if (isSolid(tileAt(tx, ty))) {
        ent.y = ty * TILE - ent.h - 0.01;
        ent.vy = 0;
        ent.onGround = true;
        return;
      }
    }
  } else if (ent.vy < 0) {
    const ty = Math.floor(ent.y / TILE);
    for (let tx = left; tx <= right; tx++) {
      if (isSolid(tileAt(tx, ty))) {
        ent.y = (ty + 1) * TILE + 0.01;
        ent.vy = 0;
        ent.headHit = { tx, ty };
        return;
      }
    }
  }
  ent.headHit = null;
}

function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/* --------------------------------------------------------------------------
   Player update
   -------------------------------------------------------------------------- */
function updatePlayer(dt) {
  const p = player;

  // Horizontal movement
  let target = 0;
  if (input.left) target -= MOVE_SPEED;
  if (input.right) target += MOVE_SPEED;
  if (target !== 0) {
    p.facing = target > 0 ? 1 : -1;
    p.vx += Math.sign(target * MOVE_SPEED - p.vx) * ACCEL * dt;
    if (Math.abs(p.vx) > MOVE_SPEED) p.vx = Math.sign(p.vx) * MOVE_SPEED;
  } else {
    const drop = FRICTION * dt;
    if (Math.abs(p.vx) <= drop) p.vx = 0;
    else p.vx -= Math.sign(p.vx) * drop;
  }

  // Jump (with coyote time + jump buffering for forgiving controls)
  if (p.coyote === undefined) p.coyote = 0;
  if (p.jumpBuffer === undefined) p.jumpBuffer = 0;
  if (input.jumpPressed) p.jumpBuffer = 0.12; else p.jumpBuffer -= dt;
  if (p.onGround) p.coyote = 0.09; else p.coyote -= dt;
  if (p.jumpBuffer > 0 && p.coyote > 0) {
    p.vy = -JUMP_VEL;
    p.coyote = 0;
    p.jumpBuffer = 0;
    spawnDust(p.x + p.w / 2, p.y + p.h);
  }
  input.jumpPressed = false;

  // Variable jump height: release early = shorter hop
  if (!input.jump && p.vy < -JUMP_VEL * 0.45) p.vy = -JUMP_VEL * 0.45;

  // Gravity
  p.vy = Math.min(p.vy + GRAVITY * dt, MAX_FALL);

  moveEntity(p, dt);

  // Head bump on question/brick blocks
  if (p.headHit) {
    bumpBlock(p.headHit.tx, p.headHit.ty);
  }

  // Animation
  if (p.onGround && Math.abs(p.vx) > 20) p.anim += dt * Math.abs(p.vx) * 0.05;
  if (p.onGround) p.airStomps = 0; // stomps must be chained mid-air

  // Invulnerability blink timer
  if (p.invuln > 0) p.invuln -= dt;

  // Hazard tiles (spikes)
  const cx = Math.floor((p.x + p.w / 2) / TILE);
  const cy1 = Math.floor((p.y + p.h / 2) / TILE);
  const cy2 = Math.floor((p.y + p.h - 2) / TILE);
  if (isHazard(tileAt(cx, cy1)) || isHazard(tileAt(cx, cy2))) {
    hurtPlayer();
  }

  // Fell off the world
  if (p.y > ROWS * TILE + 60) {
    killPlayer();
  }

  // Camera follows player
  const targetCam = p.x + p.w / 2 - VIEW_W * 0.4;
  game.cameraX = Math.max(0, Math.min(targetCam, gridW * TILE - VIEW_W));

  // Reached the flag?
  if (flag) {
    const flagPx = flag.x * TILE;
    if (p.x + p.w > flagPx - 8 && p.x < flagPx + TILE) {
      levelClear();
    }
  }
}

function bumpBlock(tx, ty) {
  const c = tileAt(tx, ty);
  if (c === '?') {
    grid[ty][tx] = 'X'; // used block
    game.coins += 1;
    addScore(COIN_SCORE);
    spawnCoinPop(tx * TILE + TILE / 2, ty * TILE);
    addFloater(tx * TILE + TILE / 2, ty * TILE, '+50');
  } else if (c === 'B') {
    // Bricks just jiggle
    game.shake = Math.max(game.shake, 0.08);
  }
}

/* --------------------------------------------------------------------------
   Enemies
   -------------------------------------------------------------------------- */
function updateEnemies(dt) {
  for (const e of enemies) {
    if (!e.alive) {
      if (e.squish > 0) e.squish -= dt;
      continue;
    }
    // Only activate near the camera to save cycles
    if (e.x < game.cameraX - 200 || e.x > game.cameraX + VIEW_W + 300) continue;

    e.vy = Math.min(e.vy + GRAVITY * dt, MAX_FALL);
    e.hitWall = 0;
    moveEntity(e, dt);
    if (e.hitWall) e.vx = -e.hitWall * e.speed; // turn around at walls (resolveHorizontal zeroes vx, so flip by wall side)
    e.anim += dt * 6;

    // Fell off?
    if (e.y > ROWS * TILE + 100) { e.alive = false; continue; }

    // Player collision
    if (!player.dead && overlaps(player, e)) {
      const stomping = player.vy > 0 && (player.y + player.h) - e.y < 16;
      if (stomping && e.type === 'goomba') {
        e.alive = false;
        e.squish = 0.4;
        player.vy = -STOMP_BOUNCE; // bounce
        // Chain bonus: consecutive stomps without touching the ground score 2x, 4x, ...
        const chain = player.airStomps || 0;
        const pts = STOMP_SCORE * Math.pow(2, chain);
        player.airStomps = chain + 1;
        addScore(pts);
        addFloater(e.x + e.w / 2, e.y, `+${pts}${chain > 0 ? ' x' + (chain + 1) : ''}`);
        spawnDust(e.x + e.w / 2, e.y + e.h / 2);
      } else {
        hurtPlayer();
      }
    }
  }
}

/* --------------------------------------------------------------------------
   Items (coins)
   -------------------------------------------------------------------------- */
function updateItems(dt) {
  for (const it of items) {
    if (it.taken) continue;
    it.anim += dt * 5;
    const box = { x: it.x + 6, y: it.y + 4, w: 20, h: 24 };
    if (!player.dead && overlaps(player, box)) {
      it.taken = true;
      game.coins += 1;
      addScore(COIN_SCORE);
      addFloater(it.x + TILE / 2, it.y, '+50');
      spawnSparkle(it.x + TILE / 2, it.y + TILE / 2, '#ffd86b');
    }
  }
}

/* --------------------------------------------------------------------------
   Damage / death / lives
   -------------------------------------------------------------------------- */
function hurtPlayer() {
  if (player.invuln > 0 || player.dead) return;
  killPlayer();
}

function killPlayer() {
  if (player.dead) return;
  player.dead = true;
  player.vy = -500;
  game.lives -= 1;
  game.shake = 0.3;
  renderLives();
  game.deathTimer = 0.7; // handled in the main loop (respects pause)
}

function respawn() {
  hideOverlay();
  game.state = STATE.PLAYING;
  loadLevel(game.levelIndex);
  renderHud();
}

function gameOver() {
  game.state = STATE.GAME_OVER;
  updateHighScore();
  showOverlay(
    'Game Over',
    `Final score: <strong>${game.score}</strong> &middot; Best: <strong>${game.highScore}</strong><br>You reached level ${game.levelIndex + 1} of ${LEVELS.length}.`,
    'Try Again'
  );
}

function levelClear() {
  if (game.state !== STATE.PLAYING) return;
  if (player.dead) return; // don't let a dying player skip a life via flag touch during the 0.7s death animation
  game.state = STATE.LEVEL_CLEAR;
  const bonus = Math.ceil(game.timeLeft) * TIME_BONUS;
  addScore(FLAG_SCORE + bonus);
  updateHighScore();
  spawnSparkle(flag.x * TILE + 16, flag.y * TILE, '#58d858');

  if (game.levelIndex >= LEVELS.length - 1) {
    game.state = STATE.VICTORY;
    showOverlay(
      'You Win!',
      `You conquered all ${LEVELS.length} levels!<br>Final score: <strong>${game.score}</strong> &middot; Best: <strong>${game.highScore}</strong>`,
      'Play Again'
    );
  } else {
    showOverlay(
      `Level ${game.levelIndex + 1} Clear!`,
      `Flag bonus +${FLAG_SCORE} &middot; Time bonus +${bonus}<br>Next up: <strong>${LEVELS[game.levelIndex + 1].name}</strong>`,
      'Next Level'
    );
  }
}

function nextLevel() {
  hideOverlay();
  game.levelIndex += 1;
  loadLevel(game.levelIndex);
  game.state = STATE.PLAYING;
  renderHud();
}

/* --------------------------------------------------------------------------
   Score / HUD
   -------------------------------------------------------------------------- */
function addScore(n) {
  game.score += n;
  if (game.score > game.highScore) {
    game.highScore = game.score;
    saveHighScore();
  }
  renderHud();
}

function updateHighScore() {
  if (game.score > game.highScore) {
    game.highScore = game.score;
    saveHighScore();
  }
}

function renderHud() {
  scoreEl.textContent = game.score;
  coinsEl.textContent = game.coins;
  levelEl.textContent = `${game.levelIndex + 1}/${LEVELS.length}`;
  highScoreEl.textContent = game.highScore;
}

function renderLives() {
  livesEl.innerHTML = '';
  for (let i = 0; i < game.lives; i++) {
    const span = document.createElement('span');
    span.className = 'life';
    span.textContent = '❤';
    livesEl.appendChild(span);
  }
}

function renderTimer() {
  const t = Math.max(0, Math.ceil(game.timeLeft));
  timerEl.textContent = t;
  timerEl.classList.toggle('low', t <= 30);
}

/* --------------------------------------------------------------------------
   Overlay
   -------------------------------------------------------------------------- */
function showOverlay(title, html, buttonLabel) {
  overlayTitle.textContent = title;
  overlayText.innerHTML = html;
  overlayButton.textContent = buttonLabel;
  overlay.classList.remove('hidden');
}

function hideOverlay() {
  overlay.classList.add('hidden');
}

function pauseGame() {
  game.state = STATE.PAUSED;
  showOverlay('Paused', 'Press <strong>P</strong> or the button to resume.', 'Resume');
  overlayButton.onclick = () => { resumeGame(); };
}

function resumeGame() {
  overlayButton.onclick = null;
  hideOverlay();
  game.state = STATE.PLAYING;
}

/* --------------------------------------------------------------------------
   Particles & floaters
   -------------------------------------------------------------------------- */
function spawnDust(x, y) {
  for (let i = 0; i < 5; i++) {
    game.particles.push({
      x, y,
      vx: (Math.random() - 0.5) * 120,
      vy: -Math.random() * 80,
      life: 0.35,
      max: 0.35,
      color: 'rgba(255,255,255,0.8)',
      size: 3,
    });
  }
}

function spawnSparkle(x, y, color) {
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    game.particles.push({
      x, y,
      vx: Math.cos(a) * 140,
      vy: Math.sin(a) * 140,
      life: 0.5,
      max: 0.5,
      color,
      size: 3,
    });
  }
}

function spawnCoinPop(x, y) {
  game.particles.push({
    x, y: y - 4,
    vx: 0, vy: -320,
    life: 0.5, max: 0.5,
    color: '#ffd86b',
    size: 10, coin: true,
  });
}

function addFloater(x, y, text) {
  game.floaters.push({ x, y, text, life: 0.9, max: 0.9 });
}

function updateFx(dt) {
  for (const pt of game.particles) {
    pt.life -= dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    if (!pt.coin) pt.vy += 600 * dt;
  }
  game.particles = game.particles.filter((pt) => pt.life > 0);

  for (const f of game.floaters) {
    f.life -= dt;
    f.y -= 40 * dt;
  }
  game.floaters = game.floaters.filter((f) => f.life > 0);

  if (game.shake > 0) game.shake -= dt;
}

/* --------------------------------------------------------------------------
   Rendering
   -------------------------------------------------------------------------- */
const THEMES = {
  meadow: { skyTop: '#6ec6ff', skyBottom: '#bde8ff', hill: '#3fa34d', hillFar: '#7cc576', ground: '#8a5a2b', groundTop: '#58d858', block: '#b06a30', cloud: 'rgba(255,255,255,0.9)' },
  cave:   { skyTop: '#1a1030', skyBottom: '#2d1b4e', hill: '#241540', hillFar: '#1a1030', ground: '#4a3568', groundTop: '#7a5aa8', block: '#5d4585', cloud: 'rgba(155,107,255,0.15)' },
  sky:    { skyTop: '#3aa7ff', skyBottom: '#a8e4ff', hill: '#ffffff', hillFar: '#d8f2ff', ground: '#c98d4e', groundTop: '#7ce87c', block: '#d8a35e', cloud: 'rgba(255,255,255,0.95)' },
  castle: { skyTop: '#12060a', skyBottom: '#3a0f18', hill: '#241016', hillFar: '#180a0e', ground: '#3d3d4d', groundTop: '#5c5c72', block: '#4d4d61', cloud: 'rgba(255,93,60,0.12)' },
};

function render() {
  const theme = THEMES[LEVELS[game.levelIndex].theme] || THEMES.meadow;
  const cam = game.cameraX;

  ctx.save();
  if (game.shake > 0) {
    ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
  }

  // Sky
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, theme.skyTop);
  grad.addColorStop(1, theme.skyBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  // Parallax hills / clouds
  drawBackdrop(theme, cam);

  // Tiles
  const startX = Math.floor(cam / TILE);
  const endX = Math.min(gridW, startX + Math.ceil(VIEW_W / TILE) + 2);
  for (let ty = 0; ty < ROWS; ty++) {
    for (let tx = startX; tx < endX; tx++) {
      const c = tileAt(tx, ty);
      if (c !== '.') drawTile(c, tx * TILE - cam, ty * TILE, theme);
    }
  }

  // Flag
  if (flag) drawFlag(flag.x * TILE - cam, flag.y * TILE);

  // Items
  for (const it of items) {
    if (it.taken) continue;
    if (it.x < cam - 40 || it.x > cam + VIEW_W + 40) continue;
    drawCoin(it.x - cam + TILE / 2, it.y + TILE / 2 + Math.sin(it.anim) * 3, it.anim);
  }

  // Enemies
  for (const e of enemies) {
    if (e.x < cam - 60 || e.x > cam + VIEW_W + 60) continue;
    if (!e.alive && e.squish <= 0) continue;
    drawEnemy(e);
  }

  // Player
  if (player) drawPlayer();

  // Particles + floaters
  for (const pt of game.particles) {
    ctx.globalAlpha = Math.max(0, pt.life / pt.max);
    ctx.fillStyle = pt.color;
    if (pt.coin) {
      ctx.beginPath();
      ctx.ellipse(pt.x - cam, pt.y, pt.size * 0.6, pt.size, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(pt.x - cam - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
    }
  }
  ctx.globalAlpha = 1;

  ctx.font = 'bold 14px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  for (const f of game.floaters) {
    ctx.globalAlpha = Math.max(0, f.life / f.max);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 3;
    ctx.strokeText(f.text, f.x - cam, f.y);
    ctx.fillText(f.text, f.x - cam, f.y);
  }
  ctx.globalAlpha = 1;

  ctx.restore();
}

function drawBackdrop(theme, cam) {
  // Far hills
  ctx.fillStyle = theme.hillFar;
  for (let i = 0; i < 8; i++) {
    const bx = ((i * 340 - cam * 0.2) % (gridW * TILE) + gridW * TILE) % (gridW * TILE) - 200;
    ctx.beginPath();
    ctx.arc(bx, VIEW_H - 40, 130, Math.PI, 0);
    ctx.fill();
  }
  // Near hills
  ctx.fillStyle = theme.hill;
  for (let i = 0; i < 6; i++) {
    const bx = ((i * 460 + 120 - cam * 0.45) % (gridW * TILE) + gridW * TILE) % (gridW * TILE) - 200;
    ctx.beginPath();
    ctx.arc(bx, VIEW_H - 20, 100, Math.PI, 0);
    ctx.fill();
  }
  // Clouds
  ctx.fillStyle = theme.cloud;
  for (let i = 0; i < 7; i++) {
    const bx = ((i * 380 + 60 - cam * 0.3) % (gridW * TILE) + gridW * TILE) % (gridW * TILE) - 150;
    const by = 50 + (i % 3) * 45;
    ctx.beginPath();
    ctx.arc(bx, by, 22, 0, Math.PI * 2);
    ctx.arc(bx + 24, by + 6, 16, 0, Math.PI * 2);
    ctx.arc(bx - 24, by + 8, 15, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawTile(c, x, y, theme) {
  switch (c) {
    case '#':
      ctx.fillStyle = theme.ground;
      ctx.fillRect(x, y, TILE, TILE);
      ctx.fillStyle = theme.groundTop;
      ctx.fillRect(x, y, TILE, 6);
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      break;
    case 'B':
      ctx.fillStyle = theme.block;
      ctx.fillRect(x, y, TILE, TILE);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      ctx.beginPath();
      ctx.moveTo(x, y + TILE / 2); ctx.lineTo(x + TILE, y + TILE / 2);
      ctx.moveTo(x + TILE / 2, y); ctx.lineTo(x + TILE / 2, y + TILE / 2);
      ctx.moveTo(x + TILE / 4, y + TILE / 2); ctx.lineTo(x + TILE / 4, y + TILE);
      ctx.moveTo(x + (TILE * 3) / 4, y + TILE / 2); ctx.lineTo(x + (TILE * 3) / 4, y + TILE);
      ctx.stroke();
      break;
    case '?':
      ctx.fillStyle = '#e8a33d';
      ctx.fillRect(x, y, TILE, TILE);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('?', x + TILE / 2, y + TILE - 8);
      break;
    case 'X':
      ctx.fillStyle = '#7a6a55';
      ctx.fillRect(x, y, TILE, TILE);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      break;
    case '=':
      ctx.fillStyle = '#d8a35e';
      ctx.fillRect(x, y, TILE, 12);
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.fillRect(x, y + 9, TILE, 3);
      break;
    case 'P':
      ctx.fillStyle = '#2e9e4f';
      ctx.fillRect(x, y, TILE, TILE);
      ctx.fillStyle = '#57c878';
      ctx.fillRect(x + 3, y, 6, TILE);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      break;
    case '^':
      ctx.fillStyle = '#c8c8d8';
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(x + i * 8, y + TILE);
        ctx.lineTo(x + i * 8 + 4, y + 8);
        ctx.lineTo(x + i * 8 + 8, y + TILE);
        ctx.closePath();
        ctx.fill();
      }
      break;
  }
}

function drawFlag(x, y) {
  // Pole
  ctx.fillStyle = '#d8d8e8';
  ctx.fillRect(x + TILE / 2 - 3, y - TILE * 4, 6, TILE * 5);
  ctx.fillStyle = '#ffd86b';
  ctx.beginPath();
  ctx.arc(x + TILE / 2, y - TILE * 4, 7, 0, Math.PI * 2);
  ctx.fill();
  // Flag cloth
  const wave = Math.sin(performance.now() / 300) * 4;
  ctx.fillStyle = '#ff5d8f';
  ctx.beginPath();
  ctx.moveTo(x + TILE / 2 + 3, y - TILE * 4);
  ctx.lineTo(x + TILE / 2 + 3 + 34 + wave, y - TILE * 4 + 12);
  ctx.lineTo(x + TILE / 2 + 3, y - TILE * 4 + 24);
  ctx.closePath();
  ctx.fill();
}

function drawCoin(cx, cy, anim) {
  const squeeze = Math.abs(Math.cos(anim));
  ctx.fillStyle = '#ffd86b';
  ctx.beginPath();
  ctx.ellipse(cx, cy, 9 * Math.max(0.25, squeeze), 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c99a2e';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawEnemy(e) {
  const x = e.x - game.cameraX;
  const y = e.y;
  if (!e.alive) {
    // squished
    ctx.fillStyle = e.type === 'goomba' ? '#8a5a2b' : '#6a6a8a';
    ctx.fillRect(x, y + e.h - 8, e.w, 8);
    return;
  }
  const bob = Math.sin(e.anim) * 2;
  if (e.type === 'goomba') {
    // body
    ctx.fillStyle = '#8a5a2b';
    ctx.beginPath();
    ctx.ellipse(x + e.w / 2, y + e.h / 2 + bob, e.w / 2, e.h / 2 - 2, 0, 0, Math.PI * 2);
    ctx.fill();
    // feet
    ctx.fillStyle = '#5d3a17';
    const step = Math.sin(e.anim * 2) * 3;
    ctx.beginPath();
    ctx.ellipse(x + 7 + step, y + e.h - 3, 6, 4, 0, 0, Math.PI * 2);
    ctx.ellipse(x + e.w - 7 - step, y + e.h - 3, 6, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    // eyes
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(x + 9, y + 10 + bob, 4, 5, 0, 0, Math.PI * 2);
    ctx.ellipse(x + e.w - 9, y + 10 + bob, 4, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(x + 9, y + 12 + bob, 2, 0, Math.PI * 2);
    ctx.arc(x + e.w - 9, y + 12 + bob, 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // spiky
    ctx.fillStyle = '#6a6a8a';
    ctx.beginPath();
    ctx.ellipse(x + e.w / 2, y + e.h / 2 + 2 + bob, e.w / 2, e.h / 2 - 4, 0, 0, Math.PI * 2);
    ctx.fill();
    // spikes
    ctx.fillStyle = '#c8c8d8';
    for (let i = 0; i < 5; i++) {
      const sx = x + 3 + i * 5.5;
      ctx.beginPath();
      ctx.moveTo(sx, y + 10 + bob);
      ctx.lineTo(sx + 2.75, y - 2 + bob);
      ctx.lineTo(sx + 5.5, y + 10 + bob);
      ctx.closePath();
      ctx.fill();
    }
    // eyes
    ctx.fillStyle = '#ff5d5d';
    ctx.beginPath();
    ctx.arc(x + 9, y + 14 + bob, 2.5, 0, Math.PI * 2);
    ctx.arc(x + e.w - 9, y + 14 + bob, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPlayer() {
  const p = player;
  if (p.invuln > 0 && Math.floor(p.invuln * 12) % 2 === 0) return; // blink

  const x = p.x - game.cameraX;
  const y = p.y;
  const run = p.onGround && Math.abs(p.vx) > 20;
  const legSwing = run ? Math.sin(p.anim) * 5 : 0;

  ctx.save();
  ctx.translate(x + p.w / 2, y + p.h / 2);
  ctx.scale(p.facing, 1);
  ctx.translate(-p.w / 2, -p.h / 2);

  // Legs
  ctx.fillStyle = '#2b4c9b';
  ctx.fillRect(3, 20 + Math.max(0, legSwing), 8, 10 - Math.max(0, legSwing));
  ctx.fillRect(13, 20 + Math.max(0, -legSwing), 8, 10 - Math.max(0, -legSwing));

  // Body (overalls)
  ctx.fillStyle = '#3b6cd4';
  ctx.fillRect(2, 12, 20, 12);

  // Arms
  ctx.fillStyle = '#e8433f';
  ctx.fillRect(p.vy < 0 ? 16 : 0, p.vy < 0 ? 2 : 13, 6, 9);

  // Head
  ctx.fillStyle = '#ffcf9e';
  ctx.fillRect(4, 2, 16, 12);

  // Cap
  ctx.fillStyle = '#e8433f';
  ctx.fillRect(2, 0, 20, 5);
  ctx.fillRect(14, 3, 10, 3);

  // Eye
  ctx.fillStyle = '#222';
  ctx.fillRect(14, 6, 3, 4);

  ctx.restore();
}

/* --------------------------------------------------------------------------
   Game flow
   -------------------------------------------------------------------------- */
function startNewGame() {
  game.levelIndex = 0;
  game.score = 0;
  game.coins = 0;
  game.lives = START_LIVES;
  loadLevel(0);
  game.state = STATE.PLAYING;
  hideOverlay();
  renderHud();
  renderLives();
}

/* --------------------------------------------------------------------------
   Main loop
   -------------------------------------------------------------------------- */
let lastTime = performance.now();

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 1 / 20); // clamp for tab-switch
  lastTime = now;

  if (game.state === STATE.PLAYING) {
    updatePlayer(dt);
    updateEnemies(dt);
    updateItems(dt);

    // Level timer
    game.timeLeft -= dt;
    if (game.timeLeft <= 0) {
      game.timeLeft = 0;
      killPlayer();
    }
    renderTimer();
  } else if (game.state === STATE.DEAD && player && player.dead) {
    // Death hop animation
    player.vy = Math.min(player.vy + GRAVITY * dt, MAX_FALL);
    player.y += player.vy * dt;
  }

  // Death resolution timer (runs in all states except pause, so the
  // death hop finishes even if the player pauses mid-air)
  if (game.state !== STATE.PAUSED && game.deathTimer > 0) {
    game.deathTimer -= dt;
    if (game.deathTimer <= 0) {
      game.deathTimer = 0;
      if (game.lives <= 0) {
        gameOver();
      } else {
        game.state = STATE.DEAD;
        showOverlay('Ouch!', `You have ${game.lives} ${game.lives === 1 ? 'life' : 'lives'} left.`, 'Continue');
      }
    }
  }

  updateFx(dt);
  render();
  requestAnimationFrame(frame);
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
loadLevel(0);          // show level 1 behind the start overlay
renderHud();
renderLives();
renderTimer();
requestAnimationFrame(frame);