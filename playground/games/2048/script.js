// ==========================================================================
// Playground Arcade — 2048
// Vanilla JS. 4x4 grid, arrow keys / WASD / touch, localStorage high score.
// ==========================================================================

(() => {
  'use strict';

  const SIZE = 4;
  const HIGH_SCORE_KEY = 'playground-2048-high-score';

  // ---- DOM ----
  const boardEl = document.getElementById('board');
  const gridBgEl = document.getElementById('grid-bg');
  const tilesEl = document.getElementById('tiles');
  const scoreEl = document.getElementById('score');
  const highScoreEl = document.getElementById('high-score');
  const overlayEl = document.getElementById('overlay');
  const overlayTitleEl = document.getElementById('overlay-title');
  const overlayTextEl = document.getElementById('overlay-text');
  const overlayButtonEl = document.getElementById('overlay-button');

  // ---- State ----
  /** @type {number[][]} grid of tile values, 0 = empty */
  let grid = [];
  let score = 0;
  let highScore = 0;
  let running = false;
  let won = false; // has the player reached 2048 at least once
  let overlayAction = 'start'; // what the overlay button does

  // ---- Background grid cells ----
  for (let i = 0; i < SIZE * SIZE; i++) {
    const cell = document.createElement('div');
    cell.className = 'grid-cell';
    gridBgEl.appendChild(cell);
  }

  // ---- High score ----
  function loadHighScore() {
    try {
      highScore = parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0;
    } catch {
      highScore = 0;
    }
    highScoreEl.textContent = String(highScore);
  }

  function saveHighScore() {
    try {
      localStorage.setItem(HIGH_SCORE_KEY, String(highScore));
    } catch {
      /* storage unavailable — ignore */
    }
  }

  // ---- Game setup ----
  function newGame() {
    grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
    score = 0;
    won = false;
    scoreEl.textContent = '0';
    spawnTile();
    spawnTile();
    render();
    running = true;
    hideOverlay();
  }

  function spawnTile() {
    const empty = [];
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (grid[r][c] === 0) empty.push([r, c]);
      }
    }
    if (empty.length === 0) return null;
    const [r, c] = empty[Math.floor(Math.random() * empty.length)];
    grid[r][c] = Math.random() < 0.9 ? 2 : 4;
    return [r, c];
  }

  // ---- Movement / merging ----
  /**
   * Slide one row (array of 4) toward index 0.
   * Returns { row, gained, moved }.
   */
  function slideRow(row) {
    const vals = row.filter((v) => v !== 0);
    const out = [];
    let gained = 0;
    for (let i = 0; i < vals.length; i++) {
      if (i + 1 < vals.length && vals[i] === vals[i + 1]) {
        const merged = vals[i] * 2;
        out.push(merged);
        gained += merged;
        i++; // skip the consumed tile
      } else {
        out.push(vals[i]);
      }
    }
    while (out.length < SIZE) out.push(0);
    const moved = out.some((v, i) => v !== row[i]);
    return { row: out, gained, moved };
  }

  /**
   * Move the whole grid in a direction.
   * Returns true if anything moved (a move is legal).
   */
  function move(dir) {
    if (!running) return false;

    // Extract lines in travel order, transform, write back.
    const lines = [];
    for (let i = 0; i < SIZE; i++) {
      const line = [];
      for (let j = 0; j < SIZE; j++) {
        const [r, c] = cellAt(dir, i, j);
        line.push(grid[r][c]);
      }
      lines.push(line);
    }

    let moved = false;
    let gained = 0;
    for (let i = 0; i < SIZE; i++) {
      const { row, gained: g, moved: m } = slideRow(lines[i]);
      if (m) moved = true;
      gained += g;
      for (let j = 0; j < SIZE; j++) {
        const [r, c] = cellAt(dir, i, j);
        grid[r][c] = row[j];
      }
    }

    if (!moved) return false;

    score += gained;
    scoreEl.textContent = String(score);
    if (score > highScore) {
      highScore = score;
      highScoreEl.textContent = String(highScore);
      saveHighScore();
    }

    spawnTile();
    render();

    if (!won && grid.some((row) => row.some((v) => v >= 2048))) {
      won = true;
      running = false; // pause until the player chooses to continue
      endGame('You win!', `You reached <strong>2048</strong> with ${score} points. Keep going for a higher score!`, 'Keep Playing');
      overlayAction = 'continue';
      return true;
    }

    if (!movesAvailable()) {
      endGame('Game Over', `No moves left. Final score: <strong>${score}</strong>.`, 'Try Again');
      overlayAction = 'restart';
    }
    return true;
  }

  /** Map (line i, position j) in direction `dir` to a grid cell. */
  function cellAt(dir, i, j) {
    switch (dir) {
      case 'left':  return [i, j];
      case 'right': return [i, SIZE - 1 - j];
      case 'up':    return [j, i];
      case 'down':  return [SIZE - 1 - j, i];
      default: throw new Error('bad dir: ' + dir);
    }
  }

  function movesAvailable() {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (grid[r][c] === 0) return true;
        const v = grid[r][c];
        if (r + 1 < SIZE && grid[r + 1][c] === v) return true;
        if (c + 1 < SIZE && grid[r][c + 1] === v) return true;
      }
    }
    return false;
  }

  // ---- Rendering ----
  function render() {
    tilesEl.innerHTML = '';
    const cellPx = 100 / SIZE; // percentage-based layout
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const v = grid[r][c];
        if (v === 0) continue;
        const tile = document.createElement('div');
        tile.className = 'tile tile--pop';
        tile.dataset.value = String(v);
        tile.textContent = String(v);
        tile.style.width = `calc(${cellPx}% - var(--cell-gap) * ${(SIZE - 1) / SIZE})`;
        tile.style.height = tile.style.width;
        tile.style.left = `calc(${c * cellPx}% + var(--cell-gap) * ${c / SIZE})`;
        tile.style.top = `calc(${r * cellPx}% + var(--cell-gap) * ${r / SIZE})`;
        tile.style.fontSize = v >= 1024 ? '1.1rem' : v >= 128 ? '1.3rem' : '1.5rem';
        tilesEl.appendChild(tile);
      }
    }
  }

  // ---- Overlay ----
  function showOverlay(title, text, buttonLabel, danger = false) {
    overlayTitleEl.textContent = title;
    overlayTitleEl.classList.toggle('overlay-title--danger', danger);
    overlayTextEl.innerHTML = text;
    overlayButtonEl.textContent = buttonLabel;
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  function endGame(title, text, buttonLabel) {
    running = false;
    showOverlay(title, text, buttonLabel, title === 'Game Over');
  }

  // ---- Input ----
  const KEY_DIRS = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  };

  document.addEventListener('keydown', (e) => {
    if (e.code === 'KeyN') {
      e.preventDefault();
      newGame();
      return;
    }
    const dir = KEY_DIRS[e.code];
    if (!dir) return;
    e.preventDefault();
    if (!running) return;
    move(dir);
  });

  // Touch / click controls
  document.querySelectorAll('.touch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (running) move(btn.dataset.dir);
    });
  });

  // Swipe support on the board
  let touchStart = null;
  boardEl.addEventListener('touchstart', (e) => {
    touchStart = e.touches[0];
  }, { passive: true });

  boardEl.addEventListener('touchend', (e) => {
    if (!touchStart || !running) return;
    const dx = e.changedTouches[0].clientX - touchStart.clientX;
    const dy = e.changedTouches[0].clientY - touchStart.clientY;
    touchStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 30) return;
    if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 'right' : 'left');
    else move(dy > 0 ? 'down' : 'up');
  }, { passive: true });

  // Overlay button: start / restart / continue depending on context
  overlayButtonEl.addEventListener('click', () => {
    if (overlayAction === 'continue') {
      running = true;
      hideOverlay();
    } else {
      newGame();
    }
    overlayButtonEl.blur(); // don't let Space/Enter re-trigger the button mid-game
  });

  // ---- Boot ----
  loadHighScore();
  showOverlay(
    '2048',
    'Use <strong>arrow keys</strong> or <strong>WASD</strong> to slide tiles.<br>Matching tiles merge. Reach <strong>2048</strong> to win!',
    'Start Game',
  );
  overlayAction = 'start';
})();