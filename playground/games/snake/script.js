/* ==========================================================================
   Playground Arcade — Snake
   Classic grid-based snake: eat food, grow, avoid walls and yourself.
   ========================================================================== */

(function () {
  'use strict';

  // ----- Configuration -----------------------------------------------------
  var GRID_SIZE = 24;              // cells per side
  var BASE_TICK_MS = 140;          // starting tick interval
  var MIN_TICK_MS = 70;            // fastest tick interval
  var SPEEDUP_PER_FOOD = 2;        // ms shaved off per food eaten
  var HIGH_SCORE_KEY = 'snake-high-score';

  var DIRECTIONS = {
    up:    { x: 0, y: -1 },
    down:  { x: 0, y: 1 },
    left:  { x: -1, y: 0 },
    right: { x: 1, y: 0 }
  };

  var KEY_MAP = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right',
    W: 'up', S: 'down', A: 'left', D: 'right'
  };

  // ----- DOM ----------------------------------------------------------------
  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var scoreEl = document.getElementById('score');
  var highScoreEl = document.getElementById('high-score');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayButton = document.getElementById('overlay-button');

  // ----- State ---------------------------------------------------------------
  var state = 'idle'; // 'idle' | 'running' | 'paused' | 'gameover'
  var snake = [];
  var direction = DIRECTIONS.right;
  var pendingDirection = DIRECTIONS.right;
  var food = { x: 0, y: 0 };
  var score = 0;
  var highScore = loadHighScore();
  var tickMs = BASE_TICK_MS;
  var timerId = null;

  highScoreEl.textContent = String(highScore);

  // ----- Persistence -----------------------------------------------------------
  function loadHighScore() {
    try {
      return parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0;
    } catch (e) {
      return 0;
    }
  }

  function saveHighScore() {
    try {
      localStorage.setItem(HIGH_SCORE_KEY, String(highScore));
    } catch (e) { /* storage unavailable — ignore */ }
  }

  // ----- Game setup --------------------------------------------------------------
  function resetGame() {
    var mid = Math.floor(GRID_SIZE / 2);
    snake = [
      { x: mid - 1, y: mid },
      { x: mid - 2, y: mid },
      { x: mid - 3, y: mid }
    ];
    direction = DIRECTIONS.right;
    pendingDirection = DIRECTIONS.right;
    score = 0;
    tickMs = BASE_TICK_MS;
    scoreEl.textContent = '0';
    spawnFood();
  }

  function spawnFood() {
    var occupied = {};
    for (var i = 0; i < snake.length; i++) {
      occupied[snake[i].x + ',' + snake[i].y] = true;
    }
    var free = [];
    for (var x = 0; x < GRID_SIZE; x++) {
      for (var y = 0; y < GRID_SIZE; y++) {
        if (!occupied[x + ',' + y]) free.push({ x: x, y: y });
      }
    }
    if (free.length === 0) {
      winGame();
      return;
    }
    food = free[Math.floor(Math.random() * free.length)];
  }

  // ----- Game loop ------------------------------------------------------------------
  function startGame() {
    resetGame();
    state = 'running';
    hideOverlay();
    scheduleTick();
    draw();
  }

  function scheduleTick() {
    clearInterval(timerId);
    timerId = setInterval(step, tickMs);
  }

  function step() {
    direction = pendingDirection;

    var head = snake[0];
    var next = { x: head.x + direction.x, y: head.y + direction.y };

    // Wall collision
    if (next.x < 0 || next.y < 0 || next.x >= GRID_SIZE || next.y >= GRID_SIZE) {
      return gameOver();
    }

    // Self collision (tail cell is fine unless we just ate)
    var willEat = next.x === food.x && next.y === food.y;
    var checkLength = willEat ? snake.length : snake.length - 1;
    for (var i = 0; i < checkLength; i++) {
      if (snake[i].x === next.x && snake[i].y === next.y) {
        return gameOver();
      }
    }

    snake.unshift(next);

    if (willEat) {
      score += 10;
      scoreEl.textContent = String(score);
      tickMs = Math.max(MIN_TICK_MS, tickMs - SPEEDUP_PER_FOOD);
      scheduleTick();
      spawnFood();
    } else {
      snake.pop();
    }

    draw();
  }

  function gameOver() {
    state = 'gameover';
    clearInterval(timerId);

    var isNewBest = score > highScore;
    if (isNewBest) {
      highScore = score;
      highScoreEl.textContent = String(highScore);
      saveHighScore();
    }

    draw();
    showOverlay(
      'Game Over',
      isNewBest
        ? 'New high score: <strong>' + score + '</strong>! 🎉'
        : 'Score: <strong>' + score + '</strong> &middot; Best: <strong>' + highScore + '</strong>',
      'Play Again',
      true
    );
  }

  function winGame() {
    state = 'gameover';
    clearInterval(timerId);
    showOverlay(
      'You Win!',
      'The board is completely full. Score: <strong>' + score + '</strong>',
      'Play Again',
      false
    );
  }

  function togglePause() {
    if (state === 'running') {
      state = 'paused';
      clearInterval(timerId);
      showOverlay('Paused', 'Take a breath. The snake waits for no one.', 'Resume', false);
    } else if (state === 'paused') {
      state = 'running';
      hideOverlay();
      scheduleTick();
    }
  }

  // ----- Overlay ---------------------------------------------------------------------
  function showOverlay(title, html, buttonLabel, danger) {
    overlayTitle.textContent = title;
    overlayTitle.classList.toggle('overlay-title--danger', !!danger);
    overlayText.innerHTML = html;
    overlayButton.textContent = buttonLabel;
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  // ----- Input -------------------------------------------------------------------------
  function setDirection(name) {
    var next = DIRECTIONS[name];
    if (!next) return;
    // Ignore direct reversal (compare against the direction the snake will
    // actually move this tick, so two quick keypresses can't cause a 180° turn)
    if (next.x === -pendingDirection.x && next.y === -pendingDirection.y) return;
    pendingDirection = next;
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'p' || e.key === 'P') {
      togglePause();
      return;
    }
    if (e.key === ' ' || e.key === 'Enter') {
      if (state === 'idle' || state === 'gameover') {
        e.preventDefault();
        startGame();
      }
      return;
    }
    var name = KEY_MAP[e.key];
    if (!name) return;
    e.preventDefault();
    if (state === 'running') {
      setDirection(name);
    }
  });

  overlayButton.addEventListener('click', function () {
    if (state === 'paused') {
      togglePause();
    } else {
      startGame();
    }
  });

  // Touch controls
  var touchButtons = document.querySelectorAll('.touch-btn');
  for (var i = 0; i < touchButtons.length; i++) {
    touchButtons[i].addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (state === 'running') {
        setDirection(this.getAttribute('data-dir'));
      }
    });
  }

  // Pause when the tab loses focus
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'running') {
      togglePause();
    }
  });

  // ----- Rendering ------------------------------------------------------------------------
  function cellSize() {
    return canvas.width / GRID_SIZE;
  }

  function draw() {
    var size = cellSize();

    // Background with subtle checkerboard
    for (var x = 0; x < GRID_SIZE; x++) {
      for (var y = 0; y < GRID_SIZE; y++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#0b0e21' : '#0d1128';
        ctx.fillRect(x * size, y * size, size, size);
      }
    }

    // Food (glowing apple)
    var fx = food.x * size + size / 2;
    var fy = food.y * size + size / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(255, 93, 122, 0.9)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#ff5d7a';
    ctx.beginPath();
    ctx.arc(fx, fy, size * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Snake
    for (var i = snake.length - 1; i >= 0; i--) {
      var seg = snake[i];
      var isHead = i === 0;
      ctx.save();
      if (isHead) {
        ctx.shadowColor = 'rgba(77, 255, 136, 0.8)';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#b6ffd2';
      } else {
        // Fade the tail toward the background
        var t = i / snake.length;
        var g = Math.round(255 - t * 120);
        ctx.fillStyle = 'rgb(60, ' + g + ', 110)';
      }
      var pad = isHead ? 1 : 2;
      roundRect(seg.x * size + pad, seg.y * size + pad, size - pad * 2, size - pad * 2, 4);
      ctx.fill();
      ctx.restore();
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Initial paint behind the start overlay
  resetGame();
  draw();
})();