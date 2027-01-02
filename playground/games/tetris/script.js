// Neon Tetris — vanilla JS canvas.
// 10x20 board, 7-bag randomizer, ghost piece, simple wall kicks,
// levels every 10 lines, best score in localStorage.
(function () {
  'use strict';

  var COLS = 10;
  var ROWS = 20;
  var CELL = 30;
  var BEST_KEY = 'neonTetrisBest';

  var COLORS = {
    I: '#22d3ee',
    J: '#60a5fa',
    L: '#fb923c',
    O: '#facc15',
    S: '#4ade80',
    T: '#c084fc',
    Z: '#f87171'
  };

  // Rotation states as [x, y] offsets within a 4x4 box, precomputed.
  var SHAPES = {
    I: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[2, 0], [2, 1], [2, 2], [2, 3]],
        [[0, 2], [1, 2], [2, 2], [3, 2]], [[1, 0], [1, 1], [1, 2], [1, 3]]],
    J: [[[0, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [1, 2]],
        [[0, 1], [1, 1], [2, 1], [2, 2]], [[1, 0], [1, 1], [0, 2], [1, 2]]],
    L: [[[2, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [1, 2], [2, 2]],
        [[0, 1], [1, 1], [2, 1], [0, 2]], [[0, 0], [1, 0], [1, 1], [1, 2]]],
    O: [[[1, 0], [2, 0], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [2, 1]],
        [[1, 0], [2, 0], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [2, 1]]],
    S: [[[1, 0], [2, 0], [0, 1], [1, 1]], [[1, 0], [1, 1], [2, 1], [2, 2]],
        [[1, 1], [2, 1], [0, 2], [1, 2]], [[1, 0], [0, 1], [1, 1], [0, 2]]],
    T: [[[1, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [2, 1], [1, 2]],
        [[0, 1], [1, 1], [2, 1], [1, 2]], [[1, 0], [1, 1], [0, 2], [1, 2]]],
    Z: [[[0, 0], [1, 0], [1, 1], [2, 1]], [[2, 0], [1, 1], [1, 2], [2, 1]],
        [[0, 1], [1, 1], [2, 1], [1, 2]], [[1, 0], [1, 1], [0, 2], [1, 2]]]
  };
  var TYPES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];

  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayButton = document.getElementById('overlay-button');
  var scoreEl = document.getElementById('score');
  var bestEl = document.getElementById('best');
  var linesEl = document.getElementById('lines');
  var levelEl = document.getElementById('level');

  var board, piece, nextType, holdType, canHold;
  var score, lines, level, best;
  var state = 'idle'; // idle | playing | paused | over
  var dropTimer = 0;
  var lastTime = 0;
  var rafId = null;
  var bag = [];

  // 👻 Ghost Mode easter egg: type G-H-O-S-T during play.
  var GHOST_WORD = ['KeyG', 'KeyH', 'KeyO', 'KeyS', 'KeyT'];
  var GHOST_DURATION = 5; // seconds
  var ghostT = 0;
  var ghostSeq = [];
  var ghostDone = false;

  function loadBest() {
    try {
      var v = parseInt(localStorage.getItem(BEST_KEY), 10);
      return (Number.isFinite(v) && v > 0) ? v : 0;
    } catch (e) { return 0; }
  }
  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) { /* private mode */ }
  }

  function refillBag() {
    bag = TYPES.slice();
    for (var i = bag.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = bag[i]; bag[i] = bag[j]; bag[j] = t;
    }
  }
  function nextFromBag() {
    if (!bag.length) refillBag();
    return bag.pop();
  }

  function makePiece(type) {
    return { type: type, rot: 0, x: 3, y: type === 'I' ? -1 : 0 };
  }

  function cellsOf(p, rot, ox, oy) {
    var cells = SHAPES[p.type][((rot % 4) + 4) % 4];
    var out = [];
    for (var i = 0; i < cells.length; i++) {
      out.push([p.x + (ox || 0) + cells[i][0], (oy === undefined ? p.y : p.y + oy) + cells[i][1]]);
    }
    return out;
  }

  function collides(p, rot, dx, dy) {
    var cells = cellsOf(p, rot, dx, dy);
    for (var i = 0; i < cells.length; i++) {
      var x = cells[i][0], y = cells[i][1];
      if (x < 0 || x >= COLS || y >= ROWS) return true;
      if (y >= 0 && board[y][x]) return true;
    }
    return false;
  }

  function spawn() {
    piece = makePiece(nextType);
    nextType = nextFromBag();
    canHold = true;
    if (collides(piece, piece.rot, 0, 0)) gameOver();
  }

  function tryMove(dx, dy) {
    if (!collides(piece, piece.rot, dx, dy)) {
      piece.x += dx;
      piece.y += dy;
      return true;
    }
    return false;
  }

  function tryRotate(dir) {
    var nr = (piece.rot + dir + 4) % 4;
    var kicks = [0, -1, 1, -2, 2];
    for (var k = 0; k < kicks.length; k++) {
      if (!collides(piece, nr, kicks[k], 0)) {
        piece.rot = nr;
        piece.x += kicks[k];
        return true;
      }
    }
    return false;
  }

  function ghostY() {
    var dy = 0;
    while (!collides(piece, piece.rot, 0, dy + 1)) dy++;
    return piece.y + dy;
  }

  function hold() {
    if (!canHold) return;
    canHold = false;
    if (!holdType) {
      holdType = piece.type;
      spawn();
      canHold = false; // spawn() re-enables hold; one hold per piece
    } else {
      var swap = holdType;
      holdType = piece.type;
      piece = makePiece(swap);
      if (collides(piece, piece.rot, 0, 0)) gameOver();
    }
  }

  function dropInterval() {
    // Seconds per gravity step, tightening with level.
    return Math.max(0.06, 0.8 * Math.pow(0.85, level - 1));
  }

  function gameOver() {
    state = 'over';
    if (score > best) { best = score; saveBest(best); }
    updateHud();
    showOverlay('Game Over', 'Score ' + score + ' · ' + lines + ' lines. The grid claims another stack.', 'Play Again');
  }

  function updateHud() {
    scoreEl.textContent = String(score);
    bestEl.textContent = String(best);
    linesEl.textContent = String(lines);
    levelEl.textContent = String(level);
  }

  function showOverlay(title, text, btnLabel) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayButton.textContent = btnLabel;
    overlay.classList.remove('hidden');
  }
  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  function startGame() {
    board = [];
    for (var y = 0; y < ROWS; y++) {
      var row = [];
      for (var x = 0; x < COLS; x++) row.push(null);
      board.push(row);
    }
    score = 0; lines = 0; level = 1; dropTimer = 0;
    best = loadBest();
    bag = [];
    ghostT = 0;
    ghostSeq = [];
    nextType = nextFromBag();
    holdType = null;
    spawn();
    updateHud();
    state = 'playing';
    hideOverlay();
  }

  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      showOverlay('Paused', 'Take a breath. The tower will wait.', 'Resume');
    } else if (state === 'paused') {
      state = 'playing';
      hideOverlay();
    }
  }

  function scoreMul() {
    return ghostT > 0 ? 2 : 1;
  }

  function handleGhostLetter(code) {
    if (!/^Key[A-Z]$/.test(code)) return;
    if (state !== 'playing') return; // ignored, not consumed (FR14)
    if (ghostT > 0) { ghostSeq = []; return; }
    var expect = GHOST_WORD[ghostSeq.length];
    if (code === expect) {
      ghostSeq.push(code);
      if (ghostSeq.length === GHOST_WORD.length) activateGhost();
    } else {
      ghostSeq = [];
      if (code === GHOST_WORD[0]) ghostSeq.push(code);
    }
  }

  function activateGhost() {
    ghostT = GHOST_DURATION;
    ghostDone = true;
    ghostSeq = [];
  }

  function lockPiece() {
    var cells = cellsOf(piece, piece.rot, 0, 0);
    for (var i = 0; i < cells.length; i++) {
      var x = cells[i][0], y = cells[i][1];
      if (y < 0) { gameOver(); return; }
      board[y][x] = piece.type;
    }
    clearLines();
    spawn();
  }

  function clearLines() {
    var cleared = 0;
    for (var y = ROWS - 1; y >= 0; y--) {
      var full = true;
      for (var x = 0; x < COLS; x++) {
        if (!board[y][x]) { full = false; break; }
      }
      if (full) {
        board.splice(y, 1);
        var row = [];
        for (var i = 0; i < COLS; i++) row.push(null);
        board.unshift(row);
        cleared++;
        y++; // re-check same index after shift
      }
    }
    if (cleared > 0) {
      var points = [0, 100, 300, 500, 800][cleared] * level * scoreMul();
      score += points;
      lines += cleared;
      level = Math.floor(lines / 10) + 1;
      updateHud();
    }
  }

  function hardDrop() {
    var dy = 0;
    while (!collides(piece, piece.rot, 0, dy + 1)) dy++;
    piece.y += dy;
    score += dy * 2 * scoreMul();
    updateHud();
    lockPiece();
  }

  // ---------- Rendering ----------

  function drawCell(x, y, color, ghost) {
    var px = x * CELL, py = y * CELL;
    if (y < 0) return;
    if (ghost) {
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.35;
      ctx.strokeRect(px + 2.5, py + 2.5, CELL - 5, CELL - 5);
      ctx.globalAlpha = 1;
      return;
    }
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillRect(px + 2, py + 2, CELL - 4, CELL - 4);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(px + 2, py + 2, CELL - 4, 5);
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Grid lines
    ctx.strokeStyle = 'rgba(42, 49, 83, 0.5)';
    ctx.lineWidth = 1;
    for (var gx = 1; gx < COLS; gx++) {
      ctx.beginPath();
      ctx.moveTo(gx * CELL + 0.5, 0);
      ctx.lineTo(gx * CELL + 0.5, canvas.height);
      ctx.stroke();
    }
    for (var gy = 1; gy < ROWS; gy++) {
      ctx.beginPath();
      ctx.moveTo(0, gy * CELL + 0.5);
      ctx.lineTo(canvas.width, gy * CELL + 0.5);
      ctx.stroke();
    }

    // Locked cells
    for (var y = 0; y < ROWS; y++) {
      for (var x = 0; x < COLS; x++) {
        if (board[y][x]) drawCell(x, y, COLORS[board[y][x]], false);
      }
    }

    if (piece) {
      var ghosting = ghostT > 0;
      if (!ghosting) {
        // Landing-spot outline (hidden while ghosting — the whole piece floats).
        var gy = ghostY();
        var ghostPiece = { type: piece.type, rot: piece.rot, x: piece.x, y: gy };
        var gCells = cellsOf(ghostPiece, ghostPiece.rot, 0, 0);
        for (var i = 0; i < gCells.length; i++) drawCell(gCells[i][0], gCells[i][1], COLORS[piece.type], true);
      }
      var pCells = cellsOf(piece, piece.rot, 0, 0);
      if (ghosting) {
        // 👻 Ghost Mode: translucent, hue-cycling piece.
        var hue = (Date.now() / 8) % 360;
        var color = 'hsl(' + hue + ', 90%, 65%)';
        for (var j = 0; j < pCells.length; j++) {
          var px = pCells[j][0] * CELL, py = pCells[j][1] * CELL;
          if (py < 0) continue;
          ctx.globalAlpha = 0.45;
          ctx.fillStyle = color;
          ctx.shadowColor = color;
          ctx.shadowBlur = 14;
          ctx.fillRect(px + 2, py + 2, CELL - 4, CELL - 4);
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 1;
        }
      } else {
        for (var k = 0; k < pCells.length; k++) drawCell(pCells[k][0], pCells[k][1], COLORS[piece.type], false);
      }
    }

    if (ghostT > 0 && ghostT > GHOST_DURATION - 1) {
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.shadowColor = '#a78bfa';
      ctx.shadowBlur = 12;
      ctx.fillText('👻 GHOST MODE!', canvas.width / 2, canvas.height / 2);
      ctx.shadowBlur = 0;
    }
  }

  // ---------- Loop ----------

  function tick(ts) {
    rafId = requestAnimationFrame(tick);
    if (!lastTime) lastTime = ts;
    var dt = Math.min(0.1, (ts - lastTime) / 1000);
    lastTime = ts;

    if (state === 'playing') {
      if (ghostT > 0) ghostT = Math.max(0, ghostT - dt);
      dropTimer += dt;
      if (dropTimer >= dropInterval()) {
        dropTimer = 0;
        if (!tryMove(0, 1)) lockPiece();
      }
    }
    render();
  }

  // ---------- Input ----------

  var KEY_ACTIONS = {
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
    ArrowDown: 'down', KeyS: 'down',
    ArrowUp: 'rotate', KeyX: 'rotate',
    KeyZ: 'rotateBack',
    Space: 'drop',
    KeyC: 'hold',
    KeyP: 'pause', Escape: 'pause'
  };

  document.addEventListener('keydown', function (e) {
    handleGhostLetter(e.code);
    var act = KEY_ACTIONS[e.code];
    if (!act) return;
    e.preventDefault();
    if (act === 'pause') {
      // ignore OS key repeat (BUG-TETRIS-2): holding P/Escape must not flicker pause
      if (!e.repeat && (state === 'playing' || state === 'paused')) togglePause();
      return;
    }
    // FR14: while paused, gameplay keys are ignored (movement gated here);
    // egg letters were already ignored-not-consumed while paused by
    // handleGhostLetter's state check, so typing 'ghost' after resume still works.
    if (state !== 'playing') return;
    if (act === 'left') tryMove(-1, 0);
    else if (act === 'right') tryMove(1, 0);
    else if (act === 'down' && tryMove(0, 1)) { score += scoreMul(); updateHud(); }
    else if (act === 'rotate') tryRotate(1);
    else if (act === 'rotateBack') tryRotate(-1);
    else if (act === 'drop') {
      // ignore OS key repeat (BUG-TETRIS-2): holding Space must not hard-drop ~30x/s
      if (e.repeat) return;
      hardDrop();
    }
    else if (act === 'hold') hold();
  });

  var TOUCH_ACTIONS = { left: 'left', right: 'right', rotate: 'rotate', down: 'down', drop: 'drop', hold: 'hold' };
  var touchBtns = document.querySelectorAll('.touch-btn');
  for (var b = 0; b < touchBtns.length; b++) {
    (function (btn) {
      btn.addEventListener('click', function () {
        var act = TOUCH_ACTIONS[btn.getAttribute('data-act')];
        if (state !== 'playing' || !act) return;
        if (act === 'left') tryMove(-1, 0);
        else if (act === 'right') tryMove(1, 0);
        else if (act === 'down' && tryMove(0, 1)) { score += scoreMul(); updateHud(); }
        else if (act === 'rotate') tryRotate(1);
        else if (act === 'drop') hardDrop();
        else if (act === 'hold') hold();
      });
    })(touchBtns[b]);
  }

  // ---------- Auto-pause on blur / tab hide (FR14) ----------

  window.addEventListener('blur', function () {
    if (state === 'playing') togglePause();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'playing') togglePause();
  });

    overlayButton.addEventListener('click', function () {
    // BUG-TETRIS-3: drop focus after activation, otherwise a later Enter keypress
    // re-fires native button activation (click) mid-game — e.g. startGame() wipes a live run.
    overlayButton.blur();
    if (state === 'paused') togglePause();
    else startGame();
  });

  // ---------- Test hooks ----------

  window.__tetris = {
    state: function () {
      return { state: state, score: score, lines: lines, ghostT: ghostT, ghostDone: ghostDone };
    },
    start: startGame,
    piece: function () { return { x: piece.x, y: piece.y, rot: piece.rot, shape: piece.shape }; },
    ghost: activateGhost,
    ghostActive: function () { return ghostT > 0; },
    resetGhost: function () { ghostT = 0; ghostSeq = []; ghostDone = false; },
    eggSeq: function () { return ghostSeq.slice(); },
    togglePause: togglePause,
    hold: hold,
    canHold: function () { return canHold; },
    heldPiece: function () { return holdType; }
  };

  // ---------- Boot ----------

  best = loadBest();
  updateHud();
  board = [];
  for (var by = 0; by < ROWS; by++) {
    var brow = [];
    for (var bx = 0; bx < COLS; bx++) brow.push(null);
    board.push(brow);
  }
  rafId = requestAnimationFrame(tick);
})();