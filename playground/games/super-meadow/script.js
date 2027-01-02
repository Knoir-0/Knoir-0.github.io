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
const STOMP_BOUNCE = 420;      // px/s bounce after stomping a goomba
const STOMP_BOUNCE_HOLD = 650; // px/s higher bounce when holding jump on stomp
const SPRING_VEL = 1050;       // px/s mega bounce from a spring tile
const SPRING_ENEMY_VEL = 720;  // stronger bounce when launched by an enemy

const LEVEL_TIME = 300;        // seconds per level
const START_LIVES = 3;
const START_HEARTS = 2;        // damage buffer before a hit is lethal
const MAX_HEARTS = 4;
const DOUBLE_JUMP_VEL = 680;   // slightly weaker second jump

// 🌙 LUNA MODE easter egg: type L-U-N-A to walk on the moon.
const LUNA_WORD = 'LUNA';
const LUNA_KEY = 'super-meadow-luna';
const LUNA_GRAVITY_MUL = 0.42;    // floaty, but still snappy
const LUNA_MAX_FALL_MUL = 0.5;    // gentle terminal velocity
let lunaMode = false;

const COIN_SCORE = 50;
const COINS_PER_LIFE = 50;     // every 50 coins awards a 1-UP extra life
const STOMP_SCORE = 100;
const FLAG_SCORE = 1000;
const TIME_BONUS = 5;          // score per remaining second
const COMBO_WINDOW = 1.1;      // seconds between coins to keep a combo alive

/* --------------------------------------------------------------------------
   Level definitions
   Legend:
     #  ground block        B  breakable brick (bonus chance inside)
     ?  question block      =  platform block
     X  solid stone block   ^  spikes (hazard)
     o  coin                g  goomba (walker)
     s  spiky (unstompable) P  pipe
     h  hopper (bouncing)   H  heart pickup (+1 heart)
     M  1-UP mushroom       F  flag pole base
     S  player start        .  empty
     k  moving platform     R  spring (mega bounce)
   -------------------------------------------------------------------------- */
const LEVELS = [
  {
    name: 'Sunny Meadows',
    theme: 'meadow',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '......................................o.o.o.o.H.................................................',
      '.....................................===========................................................',
      '...........o.o.o................................................................................',
      '.....................................................o.o.o...................o.o.o..............',
      '.........B?B?B..........o.o..........B?B?B..........=======........B?B......=======......X......',
      '......................o.PP.o............................................................XX......',
      '................PP......PP......................h................PP....PP..............XXX......',
      '..S......g......PP..g...PP......R......g........c.......g..g..g..PP.h..PP....R........XXXX...F..',
      '############################...####################..#######################...#################',
      '############################...####################..#######################...#################',
      '############################...####################..#######################...#################',
      '############################...####################..#######################...#################',
    ],
  },
  {
    name: 'Goomba Grove',
    theme: 'meadow',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '.....................................M..........................................................',
      '...............o.o.o...............=====........................o.o.o.o.H.......................',
      '..............=======.......B?B........................=======.===========.........o.o..........',
      '............................................o.o...................................=====.........',
      '........o.o....................====........=====................................................',
      '.......====.......PP.......................................PP........PP.........................',
      '..................PP....h..................g...............PP...h....PP.......###.......###.....',
      '..S....g....R.....PP.g..g.......g....g.....c......g....g...PP.g....g.PP..R..#####....#######.F..',
      '########################...########################...##########################################',
      '########################...########################...##########################################',
      '########################...########################...##########################################',
      '########################...########################...##########################################',
    ],
  },
  {
    name: 'Spike Hills',
    theme: 'meadow',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '...................................H............................................................',
      '......................B?B........=====...............o.o.o......................................',
      '.....................................................h......................o.o.o...............',
      '..............o.o............................o.o...#######.........B?B..........................',
      '....................#######.................#####..#######.......#######........................',
      '........o.o.........#######.....===....===..c####..#######.......#######...........o.o.......F..',
      '..S...........g.....#######.R...............#####..#######..g....#######..R.................####',
      '#######.....###############.................#####..#######.....#########....................####',
      '#######.^^^.###############.^^^^^^^^^^^^^^^.#####..#######.^^^.#########..^^^^^^............####',
      '################################################################################################',
      '################################################################################################',
    ],
  },
  {
    name: 'Cavern Climb',
    theme: 'cave',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '...................................H............................................................',
      '...................o.o.o.o.......=====..........................................................',
      '..................=========..................................B?B?B..............................',
      '.............====.........................................................o.o.o.................',
      '.........===..............B?B...................c...............................................',
      '..............................................######....g......h......................X......F..',
      '.....===......................................######..........===....................XX....#####',
      '.................................k.......===..######...............k................XXX....#####',
      '...............g..............................######........B?B?B..................XXXX....#####',
      '..S....g..................R...................######...............................XXXX....#####',
      '#############################.......####################.........######################....#####',
      '#############################.......####################.........######################....#####',
    ],
  },
  {
    name: 'Pipe Works',
    theme: 'cave',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '......................................M.........................................................',
      '............................o.o.o...=====.......................................................',
      '..........................B?B?B?B........................................H......................',
      '........................................................................====....................',
      '....................PP......................................PP......................PP..........',
      '.............PP.....PP......................PP..............PP..........PP..........PP..........',
      '.......PP....PP.....PP......................PP.....PP.......PP....PP....PP....PP....PP..........',
      '..S....PP.g..PP..R..PP....s......g..........PP..c..PP...g...PP.h..PP....PP.s..PP....PP....g..F..',
      '###########################...###########################...#########..########..###############',
      '###########################...###########################...#########..########..###############',
      '###########################...###########################...#########..########..###############',
      '###########################...###########################...#########..########..###############',
    ],
  },
  {
    name: 'Sky Gardens',
    theme: 'sky',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '........................................o.o.H.................................o.o.o.............',
      '.......................................=======...............................=======............',
      '....................o.o.o.......................................................................',
      '...................B?B?B........................................B?B.............................',
      '................................................................................................',
      '................................................................................................',
      '...................=====...................c................h................................F..',
      '.............o.o...........k...====R=...########...k...########...k.........=====...====...#####',
      '..S.........=====.......................########.......########.....======.................#####',
      '##########......................................................................................',
      '##########......................................................................................',
      '................................................................................................',
    ],
  },
  {
    name: 'Lava Leap',
    theme: 'cave',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '..............................................................o.o.H.............................',
      '...........................B?B...............................=======............................',
      '...........o.o..................................................................................',
      '...........................................................................................X.F..',
      '............................k...................c........====...........k..........X....XXXX####',
      '..S...............g...................R.......#####.................h........X....XX....XXXX####',
      '########...####...#####............######.....#####..s..#####.....####.......X....XX....XXXX####',
      '########...####...#####............######.....#####.....#####.....####.......X....XX....XXXX####',
      '########^^^####^^^#####^^^^^^^^^^^^######^^^^^#####^^^^^#####^^^^^####^^^^^^^X^^^^XX^^^^XXXX####',
      '################################################################################################',
    ],
  },
  {
    name: 'Fortress Run',
    theme: 'castle',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '...........................................................o.o.H................................',
      '.................o.o.o....................................=======...............................',
      '................=======........................................................o.o.o............',
      '...............BBB?BBB........................................................B?B?B.............',
      '..........XXXX.............XXXX.........................................XXXX....................',
      '..........XXXX.............XXXX.........................................XXXX.................F..',
      '..S....g..XXXX....s........XXXX.....k.........c.....R........h.....s....XXXX....g....g.....XXXXX',
      '###############################...........#################################..#####..############',
      '###############################...........#################################..#####..############',
      '###############################^^^^^^^^^^^#################################^^#####^^############',
      '################################################################################################',
    ],
  },
  {
    name: 'Castle Keep',
    theme: 'castle',
    map: [
      '................................................................................................',
      '................................................................................................',
      '................................................................................................',
      '..............................o.M.o.............................................................',
      '.............................=======............................................................',
      '......................................................................................X.........',
      '............o.o.o.......................................B?B?B........................XX.........',
      '...........=======..................................................................XXX.........',
      '....................................................................................XXXX........',
      '.......PP......................................H.c..................k..............XXXXX.....F..',
      '..S..g.PP..g...h........R..........k...........#####....s.....h............R......XXXXXX..######',
      '#############################.............################..#####........#####....XXXXXX..######',
      '#############################.............################..#####........#####....XXXXXX..######',
      '#############################^^^^^^^^^^^^^################^^#####^^^^^^^^#####^^^^XXXXXX^^######',
      '################################################################################################',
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
const levelSelectEl = document.getElementById('level-select');
const muteBtn = document.getElementById('mute-btn');
const pauseBtn = document.getElementById('pause-btn');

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
  hearts: START_HEARTS,
  timeLeft: LEVEL_TIME,
  highScore: loadHighScore(),
  cameraX: 0,
  shake: 0,
  deathTimer: 0,
  particles: [],
  floaters: [],
  combo: 0,
  comboTimer: 0,
  bestLevel: loadBestLevel(),
  muted: loadMuted(),
  lunaSeq: 0,          // 🌙 LUNA MODE egg typing progress
  checkpoint: null,   // { x, y } respawn point set by touching a checkpoint flag
  banner: null,       // { text, life, max } brief level-intro banner
};

let grid = [];            // 2D array of tile chars for current level
let gridW = 0;
let player = null;
let enemies = [];
let items = [];           // coins, question-block pops, heart/1-UP pickups
let pickups = [];         // hearts and 1-UP mushrooms
let flag = null;          // { x, y (tile), baseY }
let platforms = [];       // moving platforms: { x, y, w, h, baseX, minX, maxX, dir, speed, dx }
let checkpoint = null;    // mid-level respawn { x, y } while flag is on screen
let bumpedBlocks = [];    // { tx, ty, offset, vel } visual bounce for hit ? blocks
let springAnims = [];     // { tx, ty, timer } spring squash/rebound animation
let ambientMotes = [];    // drifting theme particles (embers, cave sparkles, sky pollen)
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

function loadBestLevel() {
  try { return parseInt(localStorage.getItem('super-meadow-bestlevel') || '0', 10) || 0; }
  catch { return 0; }
}

function saveBestLevel() {
  try { localStorage.setItem('super-meadow-bestlevel', String(game.bestLevel)); }
  catch { /* ignore */ }
}

function loadMuted() {
  try { return localStorage.getItem('super-meadow-muted') === '1'; }
  catch { return false; }
}

// 🌙 LUNA MODE persistence (like other eggs, survives reloads)
function loadLuna() {
  try { return localStorage.getItem(LUNA_KEY) === '1'; }
  catch { return false; }
}

function saveLuna() {
  try { localStorage.setItem(LUNA_KEY, lunaMode ? '1' : '0'); }
  catch { /* ignore */ }
}

function lunaActive() {
  return lunaMode;
}

function gravNow() {
  return lunaMode ? GRAVITY * LUNA_GRAVITY_MUL : GRAVITY;
}

function fallCap() {
  return lunaMode ? MAX_FALL * LUNA_MAX_FALL_MUL : MAX_FALL;
}

function saveMuted() {
  try { localStorage.setItem('super-meadow-muted', game.muted ? '1' : '0'); }
  catch { /* ignore */ }
}

function renderMuteBtn() {
  if (!muteBtn) return;
  muteBtn.textContent = game.muted ? '🔇' : '🔊';
  muteBtn.classList.toggle('muted', game.muted);
  if (muteBtn.setAttribute) muteBtn.setAttribute('aria-pressed', game.muted ? 'true' : 'false');
}

function toggleMute() {
  game.muted = !game.muted;
  saveMuted();
  renderMuteBtn();
}

/* --------------------------------------------------------------------------
    Audio (tiny WebAudio synth SFX — no assets needed)
    -------------------------------------------------------------------------- */
let audioCtx = null;

function ensureAudio() {
  if (game.muted) return;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  } catch { audioCtx = null; }
}

function tone(freq, dur, type = 'square', vol = 0.05, slideTo = 0, delay = 0) {
  if (game.muted || !audioCtx) return;
  try {
    const t0 = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo > 0) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  } catch { /* ignore */ }
}

const sfx = {
  jump() { tone(320, 0.14, 'square', 0.04, 560); },
  doubleJump() { tone(440, 0.14, 'square', 0.04, 760); },
  coin(combo = 1) {
    const base = 880 * Math.pow(1.06, Math.min(combo, 8) - 1);
    tone(base, 0.07, 'square', 0.045);
    tone(base * 1.335, 0.12, 'square', 0.045, 0, 0.07);
  },
  stomp() { tone(220, 0.12, 'triangle', 0.07, 90); },
  spring() { tone(180, 0.25, 'square', 0.05, 900); },
  brick() { tone(140, 0.1, 'sawtooth', 0.06, 70); tone(90, 0.12, 'square', 0.05, 50, 0.03); },
  checkpoint() {
    tone(659, 0.09, 'square', 0.045);
    tone(880, 0.16, 'square', 0.045, 0, 0.09);
  },
  hurt() { tone(300, 0.22, 'sawtooth', 0.06, 110); },
  die() {
    tone(494, 0.12, 'square', 0.05);
    tone(370, 0.12, 'square', 0.05, 0, 0.13);
    tone(262, 0.3, 'square', 0.05, 130, 0.26);
  },
  powerup() {
    tone(523, 0.08, 'square', 0.05);
    tone(659, 0.08, 'square', 0.05, 0, 0.08);
    tone(784, 0.14, 'square', 0.05, 0, 0.16);
  },
  clear() {
    tone(523, 0.1, 'square', 0.05);
    tone(659, 0.1, 'square', 0.05, 0, 0.1);
    tone(784, 0.1, 'square', 0.05, 0, 0.2);
    tone(1047, 0.25, 'square', 0.05, 0, 0.3);
  },
};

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
  if (e.repeat) return; // ignore OS key repeat (BUG-MEADOW-1)
  handleLunaKey(e.code);
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (game.state === STATE.PLAYING) pauseGame();
    else if (game.state === STATE.PAUSED) resumeGame();
    return;
  }
  if (e.code === 'KeyM') {
    toggleMute();
    return;
  }
  if ((e.code === 'Enter' || e.code === 'Space') && game.state !== STATE.PLAYING) {
    e.preventDefault();
    ensureAudio();
    handleOverlayAction();
    return;
  }
  ensureAudio();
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

// BUG-MEADOW-1: window blur auto-pauses and clears held inputs so
// switching windows never leaves the run active or keys latched.
window.addEventListener('blur', () => {
  input.left = input.right = input.jump = input.jumpPressed = false;
  if (game.state === STATE.PLAYING) pauseGame();
});

// Touch controls
document.querySelectorAll('.touch-btn').forEach((btn) => {
  const act = btn.dataset.act;
  const press = (on) => (e) => {
    e.preventDefault();
    ensureAudio();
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

function handleOverlayAction() {
  if (game.state === STATE.MENU) startNewGame();
  else if (game.state === STATE.PAUSED) resumeGame();
  else if (game.state === STATE.LEVEL_CLEAR) nextLevel();
  else if (game.state === STATE.DEAD) respawn();
  else if (game.state === STATE.GAME_OVER || game.state === STATE.VICTORY) startNewGame();
}

// 🌙 LUNA MODE egg: type L-U-N-A anywhere to toggle moon gravity.
function handleLunaKey(code) {
  var letter = null;
  if (code === 'KeyL') letter = 'L';
  else if (code === 'KeyU') letter = 'U';
  else if (code === 'KeyN') letter = 'N';
  else if (code === 'KeyA') letter = 'A';
  if (!letter) { game.lunaSeq = 0; return; }
  if (letter === LUNA_WORD[game.lunaSeq]) {
    game.lunaSeq++;
    if (game.lunaSeq >= LUNA_WORD.length) {
      game.lunaSeq = 0;
      toggleLuna();
    }
  } else if (letter === LUNA_WORD[0]) {
    game.lunaSeq = 1; // allow starting over with L
  } else {
    game.lunaSeq = 0;
  }
}

function toggleLuna() {
  lunaMode = !lunaMode;
  saveLuna();
  if (player && !player.dead) {
    player.vy = Math.min(player.vy, lunaMode ? -300 : player.vy); // little celebratory hop
  }
  ensureAudio();
  sfx.powerup();
  game.banner = {
    text: lunaMode ? '🌙 LUNA MODE — low gravity!' : '🌙 Luna mode off',
    life: 2.2,
    max: 2.2,
  };
}

overlayButton.addEventListener('click', () => {
  ensureAudio();
  handleOverlayAction();
});

if (muteBtn) {
  muteBtn.addEventListener('click', () => {
    toggleMute();
    if (!game.muted) ensureAudio();
  });
}

if (pauseBtn) {
  pauseBtn.addEventListener('click', () => {
    if (game.state === STATE.PLAYING) pauseGame();
    else if (game.state === STATE.PAUSED) resumeGame();
  });
}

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
  pickups = [];
  platforms = [];
  bumpedBlocks = [];
  springAnims = [];
  flag = null;
  checkpoint = null;
  game.particles = [];
  game.floaters = [];
  game.combo = 0;
  game.comboTimer = 0;
  game.cameraX = 0;
  game.timeLeft = LEVEL_TIME;
  levelTimeAccum = 0;
  seedAmbientMotes(def.theme);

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
      } else if (c === 'h') {
        enemies.push(makeEnemy('hopper', x * TILE, (y + 1) * TILE - TILE));
        grid[y][x] = '.';
      } else if (c === 'H') {
        pickups.push({ type: 'heart', x: x * TILE, y: y * TILE, taken: false, anim: Math.random() * Math.PI * 2 });
        grid[y][x] = '.';
      } else if (c === 'M') {
        pickups.push({ type: 'life', x: x * TILE, y: y * TILE, taken: false, anim: Math.random() * Math.PI * 2 });
        grid[y][x] = '.';
      } else if (c === 'F') {
        flag = { x: x, y: y };
        grid[y][x] = '.';
      } else if (c === 'k') {
        // Moving platform: patrols 2 tiles each way at this tile's height
        platforms.push({
          x: x * TILE, y: y * TILE + 8,
          w: TILE * 2, h: 14,
          baseX: x * TILE,
          minX: (x - 2) * TILE, maxX: (x + 2) * TILE + TILE - TILE * 2,
          dir: 1, speed: 60, dx: 0,
        });
        grid[y][x] = '.';
      } else if (c === 'c') {
        // Checkpoint flag stays in the grid (drawn by drawTile)
        checkpoint = { x, y };
      }
    }
  }
  game.checkpoint = null;
  game.banner = { text: `${index + 1}. ${def.name}`, life: 2.2, max: 2.2 };
}

function makePlayer(px, py) {
  return {
    x: px, y: py, w: 24, h: 30,
    vx: 0, vy: 0,
    onGround: false,
    wasOnGround: false,
    facing: 1,
    invuln: 0,
    anim: 0,
    dead: false,
    airJumps: 1,       // double jump available while airborne
    jumpCut: false,    // variable-jump cut only applies to the current jump
    scaleX: 1,
    scaleY: 1,
    skidTimer: 0,
  };
}

function makeEnemy(type, px, py) {
  return {
    type,
    x: px, y: py, w: 28, h: 28,
    vx: type === 'goomba' ? -60 : type === 'hopper' ? -55 : -40,
    speed: type === 'goomba' ? 60 : type === 'hopper' ? 55 : 40,
    vy: 0,
    alive: true,
    squish: 0,
    anim: Math.random() * Math.PI * 2,
    hopTimer: 0.4 + Math.random() * 0.5, // hoppers launch on this cycle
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
  return c === '#' || c === 'B' || c === '?' || c === '=' || c === 'X' || c === 'P' || c === 'R';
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

function springBounce(ent) {
  // The tile the entity just landed on determines the launch
  const ty = Math.floor((ent.y + ent.h + 1) / TILE);
  const left = Math.floor(ent.x / TILE);
  const right = Math.floor((ent.x + ent.w - 1) / TILE);
  for (let tx = left; tx <= right; tx++) {
    if (tileAt(tx, ty) === 'R') {
      const isPlayer = ent === player;
      ent.vy = -(isPlayer ? SPRING_VEL : SPRING_ENEMY_VEL);
      if (isPlayer) {
        ent.jumpCut = true;          // spring launch ignores variable-jump cut
        ent.airJumps = 1;            // spring restores the double jump
        ent.scaleX = 0.78;
        ent.scaleY = 1.28;
        game.shake = Math.max(game.shake, 0.06);
      }
      springAnims.push({ tx, ty, timer: 0.28 });
      spawnDust(ent.x + ent.w / 2, ent.y + ent.h);
      sfx.spring();
      return;
    }
  }
}

function updatePlatforms(dt) {
  for (const pl of platforms) {
    pl.x += pl.dir * pl.speed * dt;
    if (pl.x <= pl.minX) { pl.x = pl.minX; pl.dir = 1; }
    else if (pl.x >= pl.maxX) { pl.x = pl.maxX; pl.dir = -1; }
    pl.dx = pl.dir * pl.speed * dt;
  }
}

// One-way top collision: entities land on platforms from above; riders are carried.
function platformCollide(ent, dt) {
  for (const pl of platforms) {
    const prevBottom = ent.y + ent.h - ent.vy * dt;
    if (ent.vy >= 0 && ent.x + ent.w > pl.x + 2 && ent.x < pl.x + pl.w - 2 &&
        prevBottom <= pl.y + 6 && ent.y + ent.h >= pl.y) {
      ent.y = pl.y - ent.h;
      ent.vy = 0;
      ent.onGround = true;
      ent.x += pl.dx; // ride along
      return pl;
    }
  }
  return null;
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
        springBounce(ent);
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
  if (p.dead) return; // death hop is handled by the main loop

  // Horizontal movement
  let target = 0;
  if (input.left) target -= MOVE_SPEED;
  if (input.right) target += MOVE_SPEED;
  if (target !== 0) {
    // Skid dust when reversing at speed on ground
    if (p.onGround && Math.sign(target) !== Math.sign(p.vx) && Math.abs(p.vx) > 130) {
      p.skidTimer -= dt;
      if (p.skidTimer <= 0) {
        spawnDust(p.x + p.w / 2, p.y + p.h);
        p.skidTimer = 0.08;
      }
    }
    p.facing = target > 0 ? 1 : -1;
    const diff = target - p.vx;
    const step = ACCEL * dt;
    if (Math.abs(diff) <= step) p.vx = target;
    else p.vx += Math.sign(diff) * step;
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
  if (p.onGround) { p.coyote = 0.09; p.airJumps = 1; } else p.coyote -= dt;
  if (p.jumpBuffer > 0) {
    if (p.coyote > 0) {
      p.vy = -JUMP_VEL;
      p.coyote = 0;
      p.jumpBuffer = 0;
      p.jumpCut = false;
      p.scaleX = 0.82;
      p.scaleY = 1.22;
      spawnDust(p.x + p.w / 2, p.y + p.h);
      sfx.jump();
    } else if (p.airJumps > 0 && p.vy > -JUMP_VEL * 0.9) {
      // Double jump: one extra mid-air hop (refilled on landing / stomps)
      p.vy = -DOUBLE_JUMP_VEL;
      p.airJumps -= 1;
      p.jumpBuffer = 0;
      p.jumpCut = false;
      p.scaleX = 0.8;
      p.scaleY = 1.24;
      spawnSparkle(p.x + p.w / 2, p.y + p.h, '#9ad7ff');
      sfx.doubleJump();
    }
  }
  input.jumpPressed = false;

  // Variable jump height: release early = shorter hop
  if (!input.jump && !p.jumpCut && p.vy < -JUMP_VEL * 0.45) {
    p.vy = -JUMP_VEL * 0.45;
    p.jumpCut = true;
  }

  // Gravity
  const prevVy = p.vy;
  const wasOnGround = p.onGround;
  p.vy = Math.min(p.vy + gravNow() * dt, fallCap());

  moveEntity(p, dt);
  platformCollide(p, dt);

  // Landing squash & dust
  if (p.onGround && !wasOnGround && prevVy > 180) {
    p.scaleX = 1.24;
    p.scaleY = 0.78;
    spawnDust(p.x + p.w / 2, p.y + p.h);
  }
  p.wasOnGround = p.onGround;

  // Smooth squash-and-stretch recovery
  const ease = Math.min(1, dt * 14);
  p.scaleX += (1 - p.scaleX) * ease;
  p.scaleY += (1 - p.scaleY) * ease;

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

  // Smooth camera with subtle facing look-ahead
  const lookAhead = p.facing * 42;
  const targetCam = Math.max(0, Math.min(p.x + p.w / 2 + lookAhead - VIEW_W * 0.4, gridW * TILE - VIEW_W));
  game.cameraX += (targetCam - game.cameraX) * Math.min(1, dt * 10);

  // Touching a checkpoint flag sets the mid-level respawn point (once)
  if (checkpoint && !game.checkpoint &&
      p.x + p.w > checkpoint.x * TILE - 4 && p.x < (checkpoint.x + 1) * TILE + 4) {
    game.checkpoint = { x: checkpoint.x, y: checkpoint.y };
    addFloater(checkpoint.x * TILE + TILE / 2, (checkpoint.y - 0.5) * TILE, 'Checkpoint!');
    spawnSparkle(checkpoint.x * TILE + TILE / 2, checkpoint.y * TILE, '#58d8ff');
    sfx.checkpoint();
  }

  // Reached the flag?
  if (flag) {
    const flagPx = flag.x * TILE;
    if (p.x + p.w > flagPx - 8 && p.x < flagPx + TILE) {
      levelClear();
    }
  }
}

function awardCoin(fx, fy) {
  game.coins += 1;
  game.combo += 1;
  game.comboTimer = COMBO_WINDOW;
  const pts = COIN_SCORE * Math.min(game.combo, 8);
  addScore(pts);
  addFloater(fx, fy, `+${pts}${game.combo > 1 ? ` x${Math.min(game.combo, 8)}` : ''}`);
  sfx.coin(game.combo);
  if (game.coins > 0 && game.coins % COINS_PER_LIFE === 0) {
    game.lives += 1;
    renderLives();
    addFloater(fx, fy - 18, '1-UP!');
    spawnSparkle(fx, fy, '#58d858');
    sfx.powerup();
  }
}

function knockEnemiesAbove(tx, ty) {
  const bx1 = tx * TILE - 4;
  const bx2 = (tx + 1) * TILE + 4;
  const topY = ty * TILE;
  for (const e of enemies) {
    if (!e.alive) continue;
    const onTileX = e.x + e.w > bx1 && e.x < bx2;
    const onTileY = Math.abs((e.y + e.h) - topY) <= 10;
    if (onTileX && onTileY) {
      e.alive = false;
      e.squish = 0.4;
      addScore(STOMP_SCORE);
      addFloater(e.x + e.w / 2, e.y, `+${STOMP_SCORE}`);
      spawnDust(e.x + e.w / 2, e.y + e.h / 2);
      sfx.stomp();
    }
  }
}

function bumpBlock(tx, ty) {
  const c = tileAt(tx, ty);
  if (c === '?') {
    grid[ty][tx] = 'X'; // used block
    bumpedBlocks.push({ tx, ty, offset: -8, vel: 55 });
    knockEnemiesAbove(tx, ty);
    spawnCoinPop(tx * TILE + TILE / 2, ty * TILE);
    awardCoin(tx * TILE + TILE / 2, ty * TILE);
  } else if (c === 'B') {
    // Bricks shatter when head-bumped from below; side hits just jiggle them
    grid[ty][tx] = '.';
    knockEnemiesAbove(tx, ty);
    addScore(10);
    game.shake = Math.max(game.shake, 0.1);
    spawnBrickDebris(tx * TILE + TILE / 2, ty * TILE + TILE / 2);
    sfx.brick();
    const roll = Math.random();
    if (roll < 0.1) {
      pickups.push({ type: 'life', x: tx * TILE, y: ty * TILE - TILE, taken: false, anim: 0 });
    } else if (roll < 0.35) {
      pickups.push({ type: 'heart', x: tx * TILE, y: ty * TILE - TILE, taken: false, anim: 0 });
    } else if (roll < 0.75) {
      items.push({ type: 'coin', x: tx * TILE, y: ty * TILE - TILE, taken: false, anim: 0 });
    }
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

    e.vy = Math.min(e.vy + gravNow() * dt, fallCap());
    e.hitWall = 0;
    moveEntity(e, dt);
    if (e.hitWall) e.vx = -e.hitWall * e.speed; // turn around at walls (resolveHorizontal zeroes vx, so flip by wall side)
    e.anim += dt * 6;

    // Hoppers launch on a timer while grounded
    if (e.type === 'hopper' && e.onGround) {
      e.hopTimer -= dt;
      if (e.hopTimer <= 0) {
        e.vy = -620;
        e.hopTimer = 0.9 + Math.random() * 0.7;
      }
    }

    // Fell off?
    if (e.y > ROWS * TILE + 100) { e.alive = false; continue; }

    // Player collision
    if (!player.dead && overlaps(player, e)) {
      const stomping = player.vy > 0 && (player.y + player.h) - e.y < 16;
      if (stomping && e.type !== 'spiky') {
        e.alive = false;
        e.squish = 0.4;
        player.vy = -(input.jump ? STOMP_BOUNCE_HOLD : STOMP_BOUNCE); // hold jump for higher bounce
        player.jumpCut = false;
        player.airJumps = 1;       // stomps refill the double jump
        player.scaleX = 0.84;
        player.scaleY = 1.2;
        // Chain bonus: consecutive stomps without touching the ground score 2x, 4x, ...
        const chain = player.airStomps || 0;
        const pts = STOMP_SCORE * Math.pow(2, chain);
        player.airStomps = chain + 1;
        addScore(pts);
        addFloater(e.x + e.w / 2, e.y, `+${pts}${chain > 0 ? ' x' + (chain + 1) : ''}`);
        spawnDust(e.x + e.w / 2, e.y + e.h / 2);
        sfx.stomp();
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
  // Coin combo: chaining pickups within COMBO_WINDOW multiplies coin value
  if (game.comboTimer > 0) {
    game.comboTimer -= dt;
    if (game.comboTimer <= 0) game.combo = 0;
  }
  for (const it of items) {
    if (it.taken) continue;
    it.anim += dt * 5;
    const box = { x: it.x + 6, y: it.y + 4, w: 20, h: 24 };
    if (!player.dead && overlaps(player, box)) {
      it.taken = true;
      spawnSparkle(it.x + TILE / 2, it.y + TILE / 2, '#ffd86b');
      awardCoin(it.x + TILE / 2, it.y);
    }
  }

  // Pickups: hearts restore a heart, mushrooms grant an extra life
  for (const pk of pickups) {
    if (pk.taken) continue;
    pk.anim += dt * 4;
    const box = { x: pk.x + 4, y: pk.y + 4, w: 24, h: 24 };
    if (!player.dead && overlaps(player, box)) {
      pk.taken = true;
      if (pk.type === 'heart') {
        if (game.hearts < MAX_HEARTS) {
          game.hearts += 1;
          addFloater(pk.x + TILE / 2, pk.y, '+1 ♥');
        } else {
          addScore(200);
          addFloater(pk.x + TILE / 2, pk.y, '+200');
        }
        renderLives();
        spawnSparkle(pk.x + TILE / 2, pk.y + TILE / 2, '#ff6b8d');
        sfx.powerup();
      } else {
        game.lives += 1;
        renderLives();
        addFloater(pk.x + TILE / 2, pk.y, '1-UP!');
        spawnSparkle(pk.x + TILE / 2, pk.y + TILE / 2, '#58d858');
        sfx.powerup();
      }
    }
  }
}

/* --------------------------------------------------------------------------
   Damage / death / lives
   -------------------------------------------------------------------------- */
function hurtPlayer() {
  if (player.invuln > 0 || player.dead) return;
  if (game.hearts > 0) {
    // Hearted hit: knock back, brief invulnerability, keep playing
    game.hearts -= 1;
    player.invuln = 1.6;
    player.vy = -380;
    player.vx = (player.facing || 1) * -220;
    game.shake = 0.25;
    renderLives();
    spawnSparkle(player.x + player.w / 2, player.y + player.h / 2, '#ff6b8d');
    addFloater(player.x + player.w / 2, player.y, '-1 heart');
    sfx.hurt();
    return;
  }
  killPlayer();
}

function killPlayer() {
  if (player.dead) return;
  player.dead = true;
  player.vy = -500;
  game.lives -= 1;
  game.shake = 0.3;
  game.combo = 0;
  game.comboTimer = 0;
  renderLives();
  sfx.die();
  game.deathTimer = 0.7; // handled in the main loop (respects pause)
}

function respawn() {
  hideOverlay();
  game.state = STATE.PLAYING;
  game.hearts = START_HEARTS; // hearts refill on respawn (lives do not)
  const savedCp = game.checkpoint;
  loadLevel(game.levelIndex);
  // Resume from the level's checkpoint flag if one was touched
  if (savedCp) {
    game.checkpoint = savedCp;
    player.x = savedCp.x * TILE + 4;
    player.y = savedCp.y * TILE - player.h + 2;
    player.vx = 0;
    player.vy = 0;
    game.cameraX = Math.max(0, Math.min(player.x + player.w / 2 - VIEW_W * 0.4, gridW * TILE - VIEW_W));
  }
  renderHud();
  renderLives();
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
  sfx.clear();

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
  // Track the furthest level reached (persisted)
  if (game.levelIndex + 1 > game.bestLevel) {
    game.bestLevel = game.levelIndex + 1;
    saveBestLevel();
  }
}

function nextLevel() {
  hideOverlay();
  game.levelIndex += 1;
  game.hearts = START_HEARTS; // fresh hearts each level
  loadLevel(game.levelIndex);
  game.state = STATE.PLAYING;
  renderHud();
  renderLives();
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
  // Heart buffer: filled hearts = hits you can take, hollow = spent
  for (let i = 0; i < MAX_HEARTS; i++) {
    const span = document.createElement('span');
    const filled = i < game.hearts;
    span.className = 'heart' + (filled ? '' : ' heart--spent');
    span.textContent = filled ? '♥' : '♡';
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
function renderLevelSelect() {
  if (!levelSelectEl) return;
  levelSelectEl.innerHTML = '';
  const show = game.state === STATE.MENU || game.state === STATE.GAME_OVER ||
               game.state === STATE.VICTORY || game.state === STATE.PAUSED;
  levelSelectEl.classList.toggle('hidden', !show);
  if (!show) return;
  LEVELS.forEach((lvl, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const cleared = idx < game.bestLevel;
    const current = idx === game.levelIndex && game.state !== STATE.MENU;
    btn.className = 'level-btn' + (cleared ? ' level-btn--cleared' : '') + (current ? ' level-btn--current' : '');
    btn.textContent = `${idx + 1}. ${lvl.name}${cleared ? ' ★' : ''}`;
    btn.addEventListener('click', () => {
      ensureAudio();
      startLevel(idx);
    });
    levelSelectEl.appendChild(btn);
  });
}

function showOverlay(title, html, buttonLabel) {
  overlayTitle.textContent = title;
  overlayText.innerHTML = html;
  overlayButton.textContent = buttonLabel;
  renderLevelSelect();
  overlay.classList.remove('hidden');
}

function hideOverlay() {
  overlay.classList.add('hidden');
}

function pauseGame() {
  game.state = STATE.PAUSED;
  showOverlay('Paused', 'Press <strong>P</strong> / <strong>Esc</strong> or click Resume to continue.', 'Resume');
}

function resumeGame() {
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

function spawnBrickDebris(x, y) {
  const dirs = [
    { vx: -130, vy: -320 },
    { vx: 130, vy: -320 },
    { vx: -70, vy: -220 },
    { vx: 70, vy: -220 },
  ];
  for (const d of dirs) {
    game.particles.push({
      x, y,
      vx: d.vx + (Math.random() - 0.5) * 40,
      vy: d.vy,
      life: 0.65,
      max: 0.65,
      color: '#b06a30',
      size: 7,
      debris: true,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 14,
    });
  }
}

function seedAmbientMotes(theme) {
  ambientMotes = [];
  const count = theme === 'castle' ? 28 : theme === 'cave' ? 24 : 18;
  for (let i = 0; i < count; i++) {
    ambientMotes.push({
      x: Math.random() * VIEW_W,
      y: Math.random() * VIEW_H,
      r: 1.2 + Math.random() * 2.2,
      vx: theme === 'castle' ? (Math.random() - 0.5) * 18 : -8 - Math.random() * 14,
      vy: theme === 'castle' ? -25 - Math.random() * 35 : (Math.random() - 0.5) * 10,
      phase: Math.random() * Math.PI * 2,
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
    if (!pt.coin) pt.vy += (pt.debris ? 950 : 600) * dt;
    if (pt.debris) pt.rot += pt.vrot * dt;
  }
  game.particles = game.particles.filter((pt) => pt.life > 0);

  for (const f of game.floaters) {
    f.life -= dt;
    f.y -= 40 * dt;
  }
  game.floaters = game.floaters.filter((f) => f.life > 0);

  for (const b of bumpedBlocks) {
    b.offset += b.vel * dt;
    b.vel += 280 * dt;
    if (b.offset >= 0) b.offset = 0;
  }
  bumpedBlocks = bumpedBlocks.filter((b) => b.offset < 0);

  for (const sp of springAnims) sp.timer -= dt;
  springAnims = springAnims.filter((sp) => sp.timer > 0);

  for (const m of ambientMotes) {
    m.x = (m.x + m.vx * dt + VIEW_W) % VIEW_W;
    m.y = (m.y + m.vy * dt + VIEW_H) % VIEW_H;
    m.phase += dt * 3;
  }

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
      if (c !== '.') {
        let bumpY = 0;
        for (const b of bumpedBlocks) {
          if (b.tx === tx && b.ty === ty) { bumpY = b.offset; break; }
        }
        drawTile(c, tx * TILE - cam, ty * TILE + bumpY, theme, tx, ty);
      }
    }
  }

  // Flag
  if (flag) drawFlag(flag.x * TILE - cam, flag.y * TILE);

  // Moving platforms
  for (const pl of platforms) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(pl.x - cam + 3, pl.y + 4, pl.w, pl.h);
    ctx.fillStyle = '#e8a33d';
    ctx.fillRect(pl.x - cam, pl.y, pl.w, pl.h);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(pl.x - cam, pl.y, pl.w, 4);
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.strokeRect(pl.x - cam + 0.5, pl.y + 0.5, pl.w - 1, pl.h - 1);
  }

  // Items
  for (const it of items) {
    if (it.taken) continue;
    if (it.x < cam - 40 || it.x > cam + VIEW_W + 40) continue;
    drawCoin(it.x - cam + TILE / 2, it.y + TILE / 2 + Math.sin(it.anim) * 3, it.anim);
  }

  // Pickups (hearts, 1-UP mushrooms)
  for (const pk of pickups) {
    if (pk.taken) continue;
    if (pk.x < cam - 40 || pk.x > cam + VIEW_W + 40) continue;
    drawPickup(pk);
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
    } else if (pt.debris) {
      ctx.save();
      ctx.translate(pt.x - cam, pt.y);
      ctx.rotate(pt.rot);
      ctx.fillRect(-pt.size / 2, -pt.size / 2, pt.size, pt.size * 0.75);
      ctx.restore();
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

  // In-canvas HUD: level progress bar + active coin combo badge
  if (game.state === STATE.PLAYING && player && flag) {
    drawCanvasHud();
  }

  // Level intro banner
  if (game.banner) {
    const a = Math.max(0, Math.min(1, (game.banner.max - game.banner.life) / 0.3, game.banner.life / 0.5));
    ctx.globalAlpha = a;
    ctx.font = 'bold 34px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 5;
    ctx.strokeText(game.banner.text, VIEW_W / 2, 110);
    ctx.fillText(game.banner.text, VIEW_W / 2, 110);
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

function drawCanvasHud() {
  // Subtle level progress track at top-center
  const barW = 200;
  const barH = 6;
  const barX = (VIEW_W - barW) / 2;
  const barY = 14;
  const totalPx = Math.max(1, flag.x * TILE);
  const pct = Math.max(0, Math.min(1, player.x / totalPx));

  ctx.fillStyle = 'rgba(5, 6, 15, 0.45)';
  ctx.fillRect(barX - 4, barY - 4, barW + 8, barH + 8);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(barX, barY, barW, barH);
  ctx.fillStyle = '#58d858';
  ctx.fillRect(barX, barY, barW * pct, barH);

  // Checkpoint marker on progress bar
  if (checkpoint) {
    const cpPct = Math.max(0, Math.min(1, (checkpoint.x * TILE) / totalPx));
    ctx.fillStyle = game.checkpoint ? '#58d858' : '#ffd86b';
    ctx.fillRect(barX + barW * cpPct - 2, barY - 3, 4, barH + 6);
  }
  // Goal flag dot
  ctx.fillStyle = '#ff5d8f';
  ctx.fillRect(barX + barW - 2, barY - 3, 4, barH + 6);

  // Player dot
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(barX + barW * pct, barY + barH / 2, 4.5, 0, Math.PI * 2);
  ctx.fill();

  // Active coin combo pill (top-left)
  if (game.combo >= 2 && game.comboTimer > 0) {
    const mult = Math.min(game.combo, 8);
    const ratio = Math.max(0, Math.min(1, game.comboTimer / COMBO_WINDOW));
    ctx.fillStyle = 'rgba(5, 6, 15, 0.65)';
    ctx.fillRect(14, 12, 108, 30);
    ctx.strokeStyle = 'rgba(255, 216, 107, 0.65)';
    ctx.strokeRect(14.5, 12.5, 107, 29);
    ctx.fillStyle = '#ffd86b';
    ctx.font = 'bold 13px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`COMBO x${mult}`, 22, 28);
    ctx.fillStyle = 'rgba(255, 216, 107, 0.25)';
    ctx.fillRect(22, 34, 92, 4);
    ctx.fillStyle = '#ffd86b';
    ctx.fillRect(22, 34, 92 * ratio, 4);
  }
}

function drawBackdrop(theme, cam) {
  const themeName = LEVELS[game.levelIndex].theme || 'meadow';

  // Sun in meadow & sky themes
  if (themeName === 'meadow' || themeName === 'sky') {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 232, 130, 0.22)';
    ctx.beginPath();
    ctx.arc(VIEW_W - 110, 74, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.arc(VIEW_W - 110, 74, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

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

  // Castle lava ambient glow along bottom
  if (themeName === 'castle') {
    const glow = ctx.createLinearGradient(0, VIEW_H - 90, 0, VIEW_H);
    glow.addColorStop(0, 'rgba(255, 70, 30, 0)');
    glow.addColorStop(1, 'rgba(255, 70, 30, 0.22)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, VIEW_H - 90, VIEW_W, 90);
  }

  // Ambient drifting motes (embers / cave crystals / pollen)
  const moteColor = themeName === 'castle' ? '#ff7b3a'
    : themeName === 'cave' ? '#b388ff'
    : 'rgba(255, 255, 230, 0.85)';
  ctx.fillStyle = moteColor;
  for (const m of ambientMotes) {
    ctx.globalAlpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(m.phase));
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawTile(c, x, y, theme, tx, ty) {
  switch (c) {
    case '#':
      ctx.fillStyle = theme.ground;
      ctx.fillRect(x, y, TILE, TILE);
      if (tileAt(tx, ty - 1) !== '#') {
        ctx.fillStyle = theme.groundTop;
        ctx.fillRect(x, y, TILE, 6);
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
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
    case '?': {
      const shimmer = 0.5 + 0.5 * Math.sin(performance.now() / 240);
      ctx.fillStyle = '#e8a33d';
      ctx.fillRect(x, y, TILE, TILE);
      ctx.fillStyle = `rgba(255, 240, 160, ${0.15 + shimmer * 0.25})`;
      ctx.fillRect(x + 2, y + 2, TILE - 4, 8);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('?', x + TILE / 2, y + TILE - 8);
      break;
    }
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
    case 'P': {
      const isTop = tileAt(tx, ty - 1) !== 'P';
      ctx.fillStyle = '#2e9e4f';
      ctx.fillRect(x, y, TILE, TILE);
      ctx.fillStyle = '#57c878';
      ctx.fillRect(x + 3, y, 6, TILE);
      if (isTop) {
        ctx.fillStyle = '#38b85e';
        ctx.fillRect(x - 2, y, TILE + 4, 10);
        ctx.fillStyle = '#74e095';
        ctx.fillRect(x + 2, y + 1, 7, 8);
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.strokeRect(x - 1.5, y + 0.5, TILE + 3, 9);
      } else {
        ctx.strokeStyle = 'rgba(0,0,0,0.3)';
        ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      }
      break;
    }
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
    case 'R': {
      // Spring: coil base + bouncy top plate with squash/rebound animation
      let compress = 0;
      for (const sp of springAnims) {
        if (sp.tx === tx && sp.ty === ty) {
          compress = Math.sin((sp.timer / 0.28) * Math.PI) * 6;
          break;
        }
      }
      ctx.fillStyle = '#8a8aa0';
      ctx.fillRect(x + 6, y + 16 + compress * 0.5, 20, 4);
      ctx.fillRect(x + 6, y + 24, 20, 4);
      ctx.strokeStyle = '#c8c8d8';
      ctx.beginPath();
      ctx.moveTo(x + 8, y + 20 + compress * 0.5); ctx.lineTo(x + 24, y + 24);
      ctx.moveTo(x + 24, y + 20 + compress * 0.5); ctx.lineTo(x + 8, y + 24);
      ctx.stroke();
      ctx.fillStyle = '#ff5d5d';
      ctx.fillRect(x + 2, y + 8 + compress, 28, 8);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fillRect(x + 2, y + 8 + compress, 28, 3);
      break;
    }
    case 'c': {
      // Checkpoint flag: grey until touched, green once active
      const on = !!(game.checkpoint && game.checkpoint.x === tx && game.checkpoint.y === ty);
      ctx.fillStyle = '#d8d8e8';
      ctx.fillRect(x + TILE / 2 - 2, y - TILE * 2, 4, TILE * 3);
      ctx.fillStyle = on ? '#58d858' : '#9aa0b8';
      const wave = Math.sin(performance.now() / 250) * 3;
      ctx.beginPath();
      ctx.moveTo(x + TILE / 2 + 2, y - TILE * 2);
      ctx.lineTo(x + TILE / 2 + 2 + 24 + wave, y - TILE * 2 + 9);
      ctx.lineTo(x + TILE / 2 + 2, y - TILE * 2 + 18);
      ctx.closePath();
      ctx.fill();
      if (on) {
        ctx.fillStyle = '#ffd86b';
        ctx.beginPath();
        ctx.arc(x + TILE / 2, y - TILE * 2, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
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
    ctx.fillStyle = e.type === 'spiky' ? '#6a6a8a' : e.type === 'hopper' ? '#3aa66a' : '#8a5a2b';
    ctx.fillRect(x, y + e.h - 8, e.w, 8);
    return;
  }
  const bob = Math.sin(e.anim) * 2;
  if (e.type === 'hopper') {
    // springy green blob that stretches while airborne
    const stretch = e.onGround ? 1 : 1.25;
    const squash = e.onGround ? 1 : 0.8;
    const cy = y + e.h / 2 + bob;
    ctx.fillStyle = '#3aa66a';
    ctx.beginPath();
    ctx.ellipse(x + e.w / 2, cy, (e.w / 2) * squash, (e.h / 2 - 2) * stretch, 0, 0, Math.PI * 2);
    ctx.fill();
    // belly
    ctx.fillStyle = '#7fd8a8';
    ctx.beginPath();
    ctx.ellipse(x + e.w / 2, cy + 4, (e.w / 2) * 0.55 * squash, (e.h / 2 - 6) * stretch, 0, 0, Math.PI * 2);
    ctx.fill();
    // eyes
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(x + 9, y + 9 + bob, 4, 5, 0, 0, Math.PI * 2);
    ctx.ellipse(x + e.w - 9, y + 9 + bob, 4, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(x + 9, y + 11 + bob, 2, 0, Math.PI * 2);
    ctx.arc(x + e.w - 9, y + 11 + bob, 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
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

function drawPickup(pk) {
  const x = pk.x - game.cameraX;
  const y = pk.y + Math.sin(pk.anim) * 3;
  if (pk.type === 'heart') {
    // pink heart
    const s = 1 + Math.sin(pk.anim * 1.5) * 0.06;
    ctx.save();
    ctx.translate(x + TILE / 2, y + TILE / 2);
    ctx.scale(s, s);
    ctx.fillStyle = '#ff6b8d';
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.bezierCurveTo(-14, -2, -8, -14, 0, -6);
    ctx.bezierCurveTo(8, -14, 14, -2, 0, 10);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.ellipse(-4, -5, 2.5, 1.8, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // 1-UP mushroom: red cap with white spots, cream stem
    ctx.fillStyle = '#f3e6c8';
    ctx.fillRect(x + 10, y + 16, 12, 10);
    ctx.fillStyle = '#e8433f';
    ctx.beginPath();
    ctx.ellipse(x + TILE / 2, y + 16, 14, 12, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x + 10, y + 11, 3, 0, Math.PI * 2);
    ctx.arc(x + 22, y + 12, 2.5, 0, Math.PI * 2);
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
  ctx.translate(x + p.w / 2, y + p.h);
  ctx.scale(p.facing * (p.scaleX || 1), p.scaleY || 1);
  ctx.translate(-p.w / 2, -p.h);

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
function startLevel(index) {
  const clamped = Math.max(0, Math.min(LEVELS.length - 1, index));
  game.levelIndex = clamped;
  game.score = 0;
  game.coins = 0;
  game.lives = START_LIVES;
  game.hearts = START_HEARTS;
  game.combo = 0;
  game.comboTimer = 0;
  game.bestLevel = Math.max(game.bestLevel, clamped + 1);
  saveBestLevel();
  loadLevel(clamped);
  game.state = STATE.PLAYING;
  hideOverlay();
  renderHud();
  renderLives();
  renderTimer();
}

function startNewGame() {
  startLevel(0);
}

/* --------------------------------------------------------------------------
   Main loop
   -------------------------------------------------------------------------- */
let lastTime = performance.now();

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 1 / 20); // clamp for tab-switch
  lastTime = now;

  if (game.state === STATE.PLAYING) {
    updatePlatforms(dt);
    if (player && player.dead) {
      // Death hop: the dying player arcs off-screen while the world waits
      player.vy = Math.min(player.vy + gravNow() * dt, fallCap());
      player.y += player.vy * dt;
    } else {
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
    }
  } else if (game.state === STATE.DEAD && player && player.dead) {
    // Death hop animation
    player.vy = Math.min(player.vy + gravNow() * dt, fallCap());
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
  if (game.banner) {
    game.banner.life -= dt;
    if (game.banner.life <= 0) game.banner = null;
  }
  render();
  requestAnimationFrame(frame);
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
lunaMode = loadLuna();
loadLevel(0);          // show level 1 behind the start overlay
renderHud();
renderLives();
renderTimer();
renderMuteBtn();
renderLevelSelect();
requestAnimationFrame(frame);

/* --------------------------------------------------------------------------
   Test hooks
   -------------------------------------------------------------------------- */
window.__meadow = {
  state: function () {
    return {
      state: game.state, levelIndex: game.levelIndex, score: game.score,
      lives: game.lives, hearts: game.hearts, coins: game.coins,
      luna: lunaMode, banner: game.banner ? game.banner.text : null,
    };
  },
  start: startNewGame,
  loadLevel: startLevel,
  luna: lunaActive,
  setLuna: function (on) {
    if (lunaMode !== !!on) toggleLuna();
    return lunaMode;
  },
  grav: gravNow,
  player: function () {
    return player ? { x: player.x, y: player.y, vy: player.vy, onGround: player.onGround, dead: player.dead } : null;
  },
  input: function () {
    return { left: input.left, right: input.right, jump: input.jump, jumpPressed: input.jumpPressed };
  },
  floaters: function () {
    return game.floaters;
  },
  pickups: function () {
    return pickups;
  },
};