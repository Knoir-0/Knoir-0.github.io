(function () {
  const WIDTH = 720;
  const HEIGHT = 540;
  const PADDLE_W = 12;
  const PADDLE_H = 90;
  const PADDLE_X_LEFT = 20;
  const PADDLE_X_RIGHT = 700;
  const BALL_R = 6;
  const BASE_SPEED = 5;
  const SPEED_STEP = 0.25;
  const MAX_SPEED = 11;
  const WIN_SCORE = 7;
  const SERVE_DELAY = 0.8; // seconds
  const PLAYER_KEY_SPEED = 420; // px per second
  const AI_BASE_SPEED = 4.5;
  const DT_CLAMP = 0.05; // clamp delta time (seconds)

  const board = document.getElementById('board');
  const overlay = document.getElementById('overlay');
  const overlayButton = document.getElementById('overlay-button');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const scorePlayerEl = document.getElementById('score-player');
  const scoreAiEl = document.getElementById('score-ai');
  const rallyEl = document.getElementById('rally');

  if (!board || !overlay || !overlayButton) {
    return;
  }

  const ctx = board.getContext('2d');
  const pressedKeys = new Set();

  const state = {
    running: false,
    paused: false,
    gameOver: false,
    playerY: HEIGHT / 2 - PADDLE_H / 2,
    aiY: HEIGHT / 2 - PADDLE_H / 2,
    aiError: 0,
    ball: { x: WIDTH / 2, y: HEIGHT / 2, vx: 0, vy: 0, speed: BASE_SPEED },
    serveTimer: 0,
    serveDir: 1, // 1 = toward AI (right), -1 = toward player (left)
    scorePlayer: 0,
    scoreAi: 0,
    rally: 0,
    flash: 0, // flash timer after a point
    flashSide: 0,
    trail: [], // neon ball trail: [{x, y, life}]
    discoT: 0 // 🕺 disco mode timer (easter egg: type "disco")
  };

  const TRAIL_LIFE = 0.35; // seconds a trail point stays visible
  const TRAIL_MAX = 40; // hard cap on trail points

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function resetBall() {
    state.ball.x = WIDTH / 2;
    state.ball.y = HEIGHT / 2;
    state.ball.vx = 0;
    state.ball.vy = 0;
    state.ball.speed = BASE_SPEED;
    state.trail.length = 0;
  }

  function launchBall() {
    const angle = (Math.random() * 0.6 - 0.3) * Math.PI; // spread of serve angles
    state.ball.speed = BASE_SPEED;
    state.ball.vx = Math.cos(angle) * state.ball.speed * state.serveDir;
    state.ball.vy = Math.sin(angle) * state.ball.speed;
  }

  function updateHud() {
    if (scorePlayerEl) scorePlayerEl.textContent = String(state.scorePlayer);
    if (scoreAiEl) scoreAiEl.textContent = String(state.scoreAi);
    if (rallyEl) rallyEl.textContent = String(state.rally);
  }

  function showOverlay(title, text, buttonLabel) {
    if (overlayTitle) overlayTitle.textContent = title;
    if (overlayText) overlayText.textContent = text;
    overlayButton.textContent = buttonLabel;
    overlay.classList.remove('hidden');
  }

  // --- Easter egg: 🕺 DISCO MODE ---
  // Type "disco" during play to turn the arena rainbow for a few seconds.
  const DISCO_DURATION = 5;
  const DISCO_WORD = ['d', 'i', 's', 'c', 'o'];
  let discoIdx = 0;

  function activateDisco() {
    state.discoT = DISCO_DURATION;
  }

  function handleDiscoLetter(key) {
    if (typeof key !== 'string' || key.length !== 1 || !/^[a-z]$/.test(key)) return;
    if (key === DISCO_WORD[discoIdx]) {
      discoIdx += 1;
      if (discoIdx === DISCO_WORD.length) {
        discoIdx = 0;
        activateDisco();
      }
    } else {
      discoIdx = key === DISCO_WORD[0] ? 1 : 0;
    }
  }

  // --- Pause (FR6) ---
  // Pause is a flag layered on top of the running state: the simulation is
  // frozen while paused, but scores, rally, serve countdown, paddle and ball
  // positions are preserved exactly. Pausing is only allowed mid-game.
  function pause() {
    if (!state.running || state.paused) return;
    state.paused = true;
    pressedKeys.clear();
    showOverlay('Paused', 'Take a breath. The neon waits for no one.', 'Resume');
  }

  function resume() {
    if (!state.paused) return;
    state.paused = false;
    overlay.classList.add('hidden');
  }

  function togglePause() {
    if (!state.running) return;
    if (state.paused) resume();
    else pause();
  }

  function startGame() {
    state.running = true;
    state.paused = false;
    state.gameOver = false;
    state.scorePlayer = 0;
    state.scoreAi = 0;
    state.rally = 0;
    state.playerY = HEIGHT / 2 - PADDLE_H / 2;
    state.aiY = HEIGHT / 2 - PADDLE_H / 2;
    state.serveTimer = SERVE_DELAY;
    state.serveDir = Math.random() < 0.5 ? 1 : -1;
    state.flash = 0;
    state.discoT = 0;
    discoIdx = 0;
    resetBall();
    updateHud();
    overlay.classList.add('hidden');
  }

  function endGame(playerWon) {
    state.running = false;
    state.gameOver = true;
    showOverlay(
      playerWon ? 'You Win!' : 'AI Wins!',
      playerWon
        ? 'You out-rallied the machine. Neon glory is yours.'
        : 'The AI edged that one out. Run it back?',
      'Play Again'
    );
  }

  function scorePoint(side) {
    if (side === 'player') {
      state.scorePlayer += 1;
      state.flashSide = 1;
    } else {
      state.scoreAi += 1;
      state.flashSide = -1;
    }
    state.flash = 0.3;
    state.rally = 0;
    state.serveDir = side === 'player' ? 1 : -1; // serve toward the loser
    state.serveTimer = SERVE_DELAY;
    resetBall();
    updateHud();
    if (state.scorePlayer >= WIN_SCORE) endGame(true);
    else if (state.scoreAi >= WIN_SCORE) endGame(false);
  }

  // --- Input ---
  function movePaddleFromPointer(clientY) {
    const rect = board.getBoundingClientRect();
    if (rect.height === 0) return;
    const y = (clientY - rect.top) * (HEIGHT / rect.height);
    state.playerY = clamp(y - PADDLE_H / 2, 0, HEIGHT - PADDLE_H);
  }

  board.addEventListener('mousemove', function (e) {
    if (state.running && !state.paused) movePaddleFromPointer(e.clientY);
  });

  board.addEventListener('touchmove', function (e) {
    if (!state.running || state.paused) return;
    if (e.touches.length > 0) movePaddleFromPointer(e.touches[0].clientY);
    e.preventDefault();
  }, { passive: false });

  board.addEventListener('touchstart', function (e) {
    if (!state.running || state.paused) return;
    if (e.touches.length > 0) movePaddleFromPointer(e.touches[0].clientY);
    e.preventDefault();
  }, { passive: false });

  function normalizeKey(e) {
    // Single characters are lowercased so Shift/caps-lock can't desync
    // keydown/keyup pairs (fixes the stuck-key bug).
    return e.key.length === 1 ? e.key.toLowerCase() : e.key;
  }

  window.addEventListener('keydown', function (e) {
    const key = normalizeKey(e);
    // Pause toggle: P or Escape. The e.repeat guard stops an OS key-repeat
    // from rapid-fire toggling pause on/off while the key is held.
    if (key === 'p' || key === 'Escape') {
      if (!e.repeat && state.running) {
        togglePause();
        e.preventDefault();
      }
      return;
    }
    if (state.paused) {
      // Paused: swallow all gameplay input except Space, which resumes.
      if (key === ' ' || key === 'Spacebar') {
        resume();
        e.preventDefault();
      }
      return;
    }
    if (state.running && state.discoT <= 0) handleDiscoLetter(key);
    if (key === ' ' || key === 'Spacebar') {
      if (!overlay.classList.contains('hidden')) {
        startGame();
        e.preventDefault();
        return;
      }
    }
    if (key === 'w' || key === 's' || key === 'ArrowUp' || key === 'ArrowDown') {
      pressedKeys.add(key);
      if (key === 'ArrowUp' || key === 'ArrowDown') e.preventDefault();
    }
  });

  window.addEventListener('keyup', function (e) {
    pressedKeys.delete(normalizeKey(e));
  });

  // Alt-tab / window switch while holding a key must not leave it stuck.
  // Losing focus also auto-pauses the game (FR6) so the ball never drifts
  // off while the player is away.
  window.addEventListener('blur', function () {
    pressedKeys.clear();
    pause();
  });

  // Hidden tab (e.g. browser tab switch without blur) also auto-pauses.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      pressedKeys.clear();
      pause();
    }
  });

  overlayButton.addEventListener('click', function () {
    if (state.paused) {
      resume();
    } else {
      startGame();
    }
  });

  function handleKeyboard(dt) {
    let dy = 0;
    if (pressedKeys.has('w') || pressedKeys.has('ArrowUp')) dy -= 1;
    if (pressedKeys.has('s') || pressedKeys.has('ArrowDown')) dy += 1;
    if (dy !== 0) {
      state.playerY = clamp(state.playerY + dy * PLAYER_KEY_SPEED * dt, 0, HEIGHT - PADDLE_H);
    }
  }

  // --- AI ---
  function updateAi(dt) {
    const ramp = Math.min(state.rally * 0.06, 1.2);
    const maxSpeed = AI_BASE_SPEED + ramp;
    const ball = state.ball;
    let target;

    if (ball.vx < 0) {
      // ball moving away from AI: drift toward center
      target = HEIGHT / 2 - PADDLE_H / 2;
    } else {
      target = ball.y - PADDLE_H / 2 + state.aiError;
    }

    const desired = clamp(target, 0, HEIGHT - PADDLE_H);
    const delta = desired - state.aiY;
    // Scale by elapsed time so the AI moves at the same px/second on any
    // refresh rate (no per-frame cap — that made it half-speed at 30fps).
    const step = Math.sign(delta) * Math.min(Math.abs(delta), maxSpeed * dt * 60);
    state.aiY = clamp(state.aiY + step, 0, HEIGHT - PADDLE_H);
  }

  // --- Physics ---
  function paddleCollision(paddleX, isPlayerPaddle) {
    const ball = state.ball;
    const paddleY = isPlayerPaddle ? state.playerY : state.aiY;

    if (ball.y + BALL_R < paddleY || ball.y - BALL_R > paddleY + PADDLE_H) return false;

    if (isPlayerPaddle) {
      if (ball.vx >= 0) return false;
      if (ball.x - BALL_R > paddleX + PADDLE_W || ball.x < paddleX) return false;
      ball.x = paddleX + PADDLE_W + BALL_R;
    } else {
      if (ball.vx <= 0) return false;
      if (ball.x + BALL_R < paddleX || ball.x > paddleX + PADDLE_W) return false;
      ball.x = paddleX - BALL_R;
    }

    // bounce angle from hit offset
    const paddleCenter = paddleY + PADDLE_H / 2;
    const offset = clamp((ball.y - paddleCenter) / (PADDLE_H / 2), -1, 1);
    const maxAngle = Math.PI / 3.2; // ~56deg
    const angle = offset * maxAngle;
    ball.speed = Math.min(ball.speed + SPEED_STEP, MAX_SPEED);
    const dir = isPlayerPaddle ? 1 : -1;
    ball.vx = Math.cos(angle) * ball.speed * dir;
    ball.vy = Math.sin(angle) * ball.speed;

    state.rally += 1;
    updateHud();

    if (!isPlayerPaddle) {
      // fresh error target for AI next intercept
      state.aiError = (Math.random() * 2 - 1) * 26;
    }
    return true;
  }

  function updateBall(dt) {
    const ball = state.ball;

    if (state.serveTimer > 0) {
      state.serveTimer -= dt;
      if (state.serveTimer <= 0) launchBall();
      return;
    }

    // Neon trail: record the current position, then decay old points.
    state.trail.push({ x: ball.x, y: ball.y, life: TRAIL_LIFE });
    if (state.trail.length > TRAIL_MAX) state.trail.shift();
    for (const t of state.trail) t.life -= dt;
    state.trail = state.trail.filter((t) => t.life > 0);

    // Substep integration so the ball can never tunnel through a paddle:
    // each substep moves the ball at most MAX_SUBSTEP px, which is well
    // inside the paddle's collision window (paddle window is
    // PADDLE_W + 2*BALL_R = 24px wide). The step must be capped in PIXELS
    // (speed * step), not merely in frames — capping only the frame delta
    // let the ball jump up to ~11px per substep at MAX_SPEED and skip the
    // window entirely at the clamped worst-case frame rate (bug PO1).
    let remaining = dt * 60;
    const MAX_SUBSTEP = 4; // max px of travel per substep
    while (remaining > 0) {
      const speed = Math.hypot(ball.vx, ball.vy) || 1;
      const step = Math.min(remaining, MAX_SUBSTEP / speed);
      remaining -= step;

      ball.x += ball.vx * step;
      ball.y += ball.vy * step;

      if (ball.y - BALL_R <= 0) {
        ball.y = BALL_R;
        ball.vy = Math.abs(ball.vy);
      } else if (ball.y + BALL_R >= HEIGHT) {
        ball.y = HEIGHT - BALL_R;
        ball.vy = -Math.abs(ball.vy);
      }

      paddleCollision(PADDLE_X_LEFT, true);
      paddleCollision(PADDLE_X_RIGHT, false);

      if (ball.x + BALL_R < 0) {
        scorePoint('ai');
        return;
      }
      if (ball.x - BALL_R > WIDTH) {
        scorePoint('player');
        return;
      }
    }
  }

  // --- Rendering ---
  function draw() {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    const disco = state.discoT > 0;
    const hue = (performance.now() / 8) % 360;

    // background (rainbow-cycling while disco mode is lit)
    ctx.fillStyle = disco ? `hsl(${hue}, 55%, 13%)` : '#0d1122';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // point flash
    if (state.flash > 0) {
      ctx.fillStyle = state.flashSide === 1
        ? 'rgba(34, 211, 238, 0.10)'
        : 'rgba(244, 114, 182, 0.10)';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }

    // big translucent score digits
    ctx.save();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = '#e8ecff';
    ctx.font = 'bold 120px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(String(state.scorePlayer), WIDTH * 0.25, 30);
    ctx.fillText(String(state.scoreAi), WIDTH * 0.75, 30);
    ctx.restore();

    // dashed center line
    ctx.save();
    ctx.strokeStyle = disco ? `hsl(${(hue + 120) % 360}, 80%, 60%)` : 'rgba(139, 147, 184, 0.5)';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 14]);
    ctx.beginPath();
    ctx.moveTo(WIDTH / 2, 0);
    ctx.lineTo(WIDTH / 2, HEIGHT);
    ctx.stroke();
    ctx.restore();

    // player paddle (glow cyan; rainbow in disco mode)
    ctx.save();
    ctx.shadowColor = disco ? `hsl(${hue}, 90%, 60%)` : '#22d3ee';
    ctx.shadowBlur = 18;
    ctx.fillStyle = disco ? `hsl(${hue}, 90%, 60%)` : '#22d3ee';
    ctx.fillRect(PADDLE_X_LEFT, state.playerY, PADDLE_W, PADDLE_H);
    ctx.restore();

    // AI paddle (glow pink; rainbow-shifted in disco mode)
    ctx.save();
    ctx.shadowColor = disco ? `hsl(${(hue + 200) % 360}, 90%, 60%)` : '#f472b6';
    ctx.shadowBlur = 18;
    ctx.fillStyle = disco ? `hsl(${(hue + 200) % 360}, 90%, 60%)` : '#f472b6';
    ctx.fillRect(PADDLE_X_RIGHT, state.aiY, PADDLE_W, PADDLE_H);
    ctx.restore();

    // neon ball trail (fading afterimages behind the ball)
    if (state.trail.length > 0) {
      ctx.save();
      ctx.fillStyle = '#e8ecff';
      for (const t of state.trail) {
        ctx.globalAlpha = Math.max(t.life, 0) / TRAIL_LIFE * 0.3;
        ctx.beginPath();
        ctx.arc(t.x, t.y, BALL_R * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // ball
    ctx.save();
    ctx.shadowColor = '#e8ecff';
    ctx.shadowBlur = 22;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(state.ball.x, state.ball.y, BALL_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // serve countdown hint
    if (state.running && state.serveTimer > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(232, 236, 255, 0.6)';
      ctx.font = '16px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Get ready...', WIDTH / 2, HEIGHT - 24);
      ctx.restore();
    }

    // 🕺 disco banner for the first second of disco mode
    if (disco && state.discoT > DISCO_DURATION - 1) {
      ctx.save();
      ctx.fillStyle = `hsl(${hue}, 90%, 65%)`;
      ctx.font = 'bold 34px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🕺 DISCO MODE!', WIDTH / 2, HEIGHT / 2 - 60);
      ctx.restore();
    }
  }

  // --- Main loop ---
  let lastTime = 0;

  function loop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    let dt = (timestamp - lastTime) / 1000;
    lastTime = timestamp;
    dt = clamp(dt, 0, DT_CLAMP);

    if (state.running && !state.paused) {
      handleKeyboard(dt);
      updateBall(dt);
      updateAi(dt);
      if (state.flash > 0) state.flash -= dt;
      if (state.discoT > 0) state.discoT -= dt;
    }

    draw();
    window.requestAnimationFrame(loop);
  }

  // ---------- Test hook (used by smoke-pong.js) ----------
  window.__pong = {
    state: state,
    startGame: startGame,
    pause: pause,
    resume: resume,
    isPaused: function () { return state.paused; },
    setPaddleY: function (y) { state.playerY = y; },
    setBall: function (x, y, vx, vy) {
      state.serveTimer = 0;
      state.ball.x = x;
      state.ball.y = y;
      state.ball.vx = vx;
      state.ball.vy = vy;
      state.ball.speed = Math.hypot(vx, vy);
    },
    step: function (dt) {
      updateBall(dt);
    },
    disco: activateDisco,
    discoActive: function () { return state.discoT > 0; }
  };

  // ---------- Boot ----------
  function init() {
    updateHud();
    draw();
    window.requestAnimationFrame(loop);
  }

  init();
})();
