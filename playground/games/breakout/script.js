/* ==========================================================================
   Breakout — script.js
   Canvas brick breaker. Vanilla JS, no dependencies.
   ========================================================================== */
(function () {
  'use strict';

  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var W = canvas.width;   // 720
  var H = canvas.height;  // 540

  var scoreEl = document.getElementById('score');
  var livesEl = document.getElementById('lives');
  var levelEl = document.getElementById('level');
  var highEl = document.getElementById('high-score');
  var overlayEl = document.getElementById('overlay');
  var overlayTitleEl = document.getElementById('overlay-title');
  var overlayTextEl = document.getElementById('overlay-text');
  var overlayBtn = document.getElementById('overlay-button');

  var HIGH_KEY = 'breakout-high-score';

  var BRICK_COLORS = ['#4de3ff', '#9b6bff', '#ff4dd8', '#ffd86b', '#7ce760'];
  var ROWS = 5;
  var COLS = 10;
  var BRICK_W = 62;
  var BRICK_H = 22;
  var BRICK_GAP = 6;
  var BRICK_TOP = 60;
  var BRICK_LEFT = (W - (COLS * BRICK_W + (COLS - 1) * BRICK_GAP)) / 2;

  var state = 'menu'; // menu | playing | paused | serving (between levels) | over
  var score = 0;
  var lives = 3;
  var level = 1;
  var high = loadHigh();

  var paddle = { w: 110, h: 14, x: W / 2 - 55, y: H - 34, speed: 520 };
  var ball = { x: W / 2, y: H - 50, r: 8, dx: 0, dy: 0, speed: 340, stuck: true };
  var bricks = [];
  var keys = {};
  var lastTime = 0;

  function loadHigh() {
    try { return parseInt(localStorage.getItem(HIGH_KEY), 10) || 0; } catch (e) { return 0; }
  }

  function saveHigh() {
    if (score > high) {
      high = score;
      try { localStorage.setItem(HIGH_KEY, String(high)); } catch (e) { /* ignore */ }
    }
    highEl.textContent = String(high);
  }

  function buildBricks() {
    bricks = [];
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        bricks.push({
          x: BRICK_LEFT + c * (BRICK_W + BRICK_GAP),
          y: BRICK_TOP + r * (BRICK_H + BRICK_GAP),
          alive: true,
          color: BRICK_COLORS[r % BRICK_COLORS.length],
          points: (ROWS - r) * 10
        });
      }
    }
  }

  function resetBall() {
    ball.stuck = true;
    ball.speed = 340 + (level - 1) * 30;
    ball.dx = 0;
    ball.dy = 0;
    ball.x = paddle.x + paddle.w / 2;
    ball.y = paddle.y - ball.r - 1;
  }

  function launchBall() {
    if (!ball.stuck) return;
    ball.stuck = false;
    var angle = (-Math.PI / 2) + (Math.random() * 0.6 - 0.3);
    ball.dx = Math.cos(angle) * ball.speed;
    ball.dy = Math.sin(angle) * ball.speed;
  }

  function newGame() {
    score = 0;
    lives = 3;
    level = 1;
    buildBricks();
    resetBall();
    updateHud();
  }

  function updateHud() {
    scoreEl.textContent = String(score);
    livesEl.textContent = String(lives);
    levelEl.textContent = String(level);
    highEl.textContent = String(high);
  }

  function showOverlay(title, text, btnLabel) {
    overlayTitleEl.textContent = title;
    overlayTextEl.textContent = text;
    overlayBtn.textContent = btnLabel;
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  function gameOver() {
    state = 'over';
    saveHigh();
    showOverlay('Game Over', 'Score: ' + score + '  ·  Best: ' + high, 'Play Again');
  }

  function nextLevel() {
    level++;
    buildBricks();
    resetBall();
    updateHud();
    saveHigh(); // don't lose a record-breaking score if the tab is closed mid-run
    state = 'serving'; // wait on the overlay so the Launch button can't fall through to newGame()
    showOverlay('Level ' + level, 'Ball speed increased. Press Space or click to launch.', 'Launch');
  }

  function loseLife() {
    lives--;
    updateHud();
    if (lives <= 0) {
      gameOver();
    } else {
      resetBall();
    }
  }

  function update(dt) {
    // Paddle movement
    if (keys.ArrowLeft || keys.KeyA) paddle.x -= paddle.speed * dt;
    if (keys.ArrowRight || keys.KeyD) paddle.x += paddle.speed * dt;
    paddle.x = Math.max(0, Math.min(W - paddle.w, paddle.x));

    if (ball.stuck) {
      ball.x = paddle.x + paddle.w / 2;
      ball.y = paddle.y - ball.r - 1;
      return;
    }

    // Substep ball movement so fast balls at high levels can't tunnel through
    // the paddle or bricks; every substep runs the full collision pass.
    var travel = Math.sqrt(ball.dx * ball.dx + ball.dy * ball.dy) * dt;
    var steps = Math.max(1, Math.ceil(travel / ball.r));
    var sdt = dt / steps;
    for (var s = 0; s < steps; s++) {
      ball.x += ball.dx * sdt;
      ball.y += ball.dy * sdt;

      // Walls
      if (ball.x < ball.r) { ball.x = ball.r; ball.dx = Math.abs(ball.dx); }
      if (ball.x > W - ball.r) { ball.x = W - ball.r; ball.dx = -Math.abs(ball.dx); }
      if (ball.y < ball.r) { ball.y = ball.r; ball.dy = Math.abs(ball.dy); }

      // Paddle collision
      if (
        ball.dy > 0 &&
        ball.y + ball.r >= paddle.y &&
        ball.y + ball.r <= paddle.y + paddle.h + 10 &&
        ball.x >= paddle.x - ball.r &&
        ball.x <= paddle.x + paddle.w + ball.r
      ) {
        var hit = (ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2); // -1..1
        var angle = -Math.PI / 2 + hit * (Math.PI / 3);
        var sp = Math.sqrt(ball.dx * ball.dx + ball.dy * ball.dy);
        ball.dx = Math.cos(angle) * sp;
        ball.dy = Math.sin(angle) * sp;
        ball.y = paddle.y - ball.r - 1;
      }

      // Bottom
      if (ball.y > H + ball.r) {
        loseLife();
        return;
      }

      if (state !== 'playing') return; // life was lost — skip brick pass

      // Bricks
      var brokeBrick = false;
      for (var i = 0; i < bricks.length; i++) {
        var b = bricks[i];
        if (!b.alive) continue;
        if (
          ball.x + ball.r > b.x && ball.x - ball.r < b.x + BRICK_W &&
          ball.y + ball.r > b.y && ball.y - ball.r < b.y + BRICK_H
        ) {
          b.alive = false;
          score += b.points;
          updateHud();

          // Bounce off the closest side
          var overlapX = Math.min(ball.x + ball.r - b.x, b.x + BRICK_W - (ball.x - ball.r));
          var overlapY = Math.min(ball.y + ball.r - b.y, b.y + BRICK_H - (ball.y - ball.r));
          if (overlapX < overlapY) ball.dx = -ball.dx;
          else ball.dy = -ball.dy;

          var remaining = bricks.some(function (br) { return br.alive; });
          if (!remaining) nextLevel();
          brokeBrick = true;
          break;
        }
      }
      if (brokeBrick && ball.stuck) break; // level cleared — ball re-stuck for the next serve
    }
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);

    // Bricks
    for (var i = 0; i < bricks.length; i++) {
      var b = bricks[i];
      if (!b.alive) continue;
      ctx.fillStyle = b.color;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(b.x, b.y, BRICK_W, BRICK_H);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.strokeRect(b.x + 0.5, b.y + 0.5, BRICK_W - 1, BRICK_H - 1);
    }

    // Paddle
    var grad = ctx.createLinearGradient(paddle.x, 0, paddle.x + paddle.w, 0);
    grad.addColorStop(0, '#4de3ff');
    grad.addColorStop(1, '#9b6bff');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(paddle.x, paddle.y, paddle.w, paddle.h, 7);
    ctx.fill();

    // Ball
    ctx.fillStyle = '#ffd86b';
    ctx.shadowColor = 'rgba(255, 216, 107, 0.8)';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  function loop(t) {
    var dt = Math.min((t - lastTime) / 1000, 0.033);
    lastTime = t;
    if (state === 'playing' || state === 'serving') update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------
  document.addEventListener('keydown', function (e) {
    keys[e.code] = true;
    if (e.code === 'Space') {
      e.preventDefault();
      if (state === 'serving') {
        state = 'playing';
        hideOverlay();
      }
      if (state === 'playing') launchBall();
    }
    if (e.code === 'KeyP') {
      if (state === 'playing') {
        state = 'paused';
        showOverlay('Paused', 'Take a breath.', 'Resume');
      } else if (state === 'paused') {
        state = 'playing';
        hideOverlay();
      }
    }
  });

  document.addEventListener('keyup', function (e) { keys[e.code] = false; });

  canvas.addEventListener('mousemove', function (e) {
    var rect = canvas.getBoundingClientRect();
    var x = (e.clientX - rect.left) * (W / rect.width);
    paddle.x = Math.max(0, Math.min(W - paddle.w, x - paddle.w / 2));
  });

  canvas.addEventListener('touchmove', function (e) {
    e.preventDefault();
    var rect = canvas.getBoundingClientRect();
    var x = (e.touches[0].clientX - rect.left) * (W / rect.width);
    paddle.x = Math.max(0, Math.min(W - paddle.w, x - paddle.w / 2));
  }, { passive: false });

  canvas.addEventListener('click', function () {
    if (state === 'playing') launchBall();
  });

  overlayBtn.addEventListener('click', function () {
    if (state === 'paused') {
      state = 'playing';
      hideOverlay();
      return;
    }
    if (state === 'serving') {
      // Level-up overlay: resume the current run, don't wipe score/lives
      state = 'playing';
      hideOverlay();
      launchBall();
      return;
    }
    newGame();
    state = 'playing';
    hideOverlay();
  });

  // Boot
  highEl.textContent = String(high);
  buildBricks();
  updateHud();
  requestAnimationFrame(function (t) { lastTime = t; requestAnimationFrame(loop); });
})();