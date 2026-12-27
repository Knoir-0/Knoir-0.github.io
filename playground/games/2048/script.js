// ==========================================================================
// Playground Arcade — 2048
// Vanilla JS with persistent tile identities, smooth GPU sliding animations,
// undo history, score popups, high-tier neon styling, and Web Audio chimes.
// ==========================================================================

(function () {
  'use strict';

  var SIZE = 4;
  var MAX_UNDO = 25;
  var HIGH_SCORE_KEY = '2048-high-score';
  var MUTE_KEY = '2048-muted';

  // DOM
  var tilesEl = document.getElementById('tiles');
  var boardEl = document.getElementById('board');
  var scoreBoxEl = document.getElementById('score-box');
  var scoreEl = document.getElementById('score');
  var highScoreEl = document.getElementById('high-score');
  var movesPillEl = document.getElementById('moves-pill');
  var peakPillEl = document.getElementById('peak-pill');
  var undoBtn = document.getElementById('undo-btn');
  var newBtn = document.getElementById('new-btn');
  var muteBtn = document.getElementById('mute-btn');
  var overlayEl = document.getElementById('overlay');
  var overlayTitleEl = document.getElementById('overlay-title');
  var overlayTextEl = document.getElementById('overlay-text');
  var overlayBtn = document.getElementById('overlay-button');
  var overlayUndoBtn = document.getElementById('overlay-undo-btn');

  // State
  var grid = []; // 4x4 of tile objects or null
  var tileNodes = new Map(); // id -> DOM element
  var nextTileId = 1;
  var score = 0;
  var highScore = 0;
  var moves = 0;
  var won = false;
  var state = 'ready'; // 'ready' | 'playing' | 'won' | 'over'
  var undoStack = [];
  var muted = false;
  var cleanupTimers = [];

  // Web Audio
  var audioCtx = null;
  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  function playTone(freq, dur, type, vol, endFreq) {
    var ac = ensureAudio();
    if (!ac) return;
    try {
      var now = ac.currentTime;
      var osc = ac.createOscillator();
      var gain = ac.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
      gain.gain.setValueAtTime(vol || 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } catch (e) { /* ignore */ }
  }

  function sfxSlide() {
    playTone(180, 0.045, 'sine', 0.035, 220);
  }

  function sfxMerge(maxVal) {
    var tier = Math.max(1, Math.round(Math.log2(maxVal)) - 1);
    var freq = 240 * Math.pow(1.12, Math.min(tier, 12));
    playTone(freq, 0.11, 'triangle', 0.1, freq * 1.25);
  }

  function sfxWin() {
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
      setTimeout(function () { playTone(f, 0.2, 'triangle', 0.11); }, i * 80);
    });
  }

  function sfxOver() {
    playTone(220, 0.25, 'sawtooth', 0.08, 110);
  }

  // Storage
  function loadHighScore() {
    try { return parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0; }
    catch (e) { return 0; }
  }

  function saveHighScore(val) {
    try { localStorage.setItem(HIGH_SCORE_KEY, String(val)); } catch (e) { /* ignore */ }
  }

  function loadMute() {
    try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { muted = false; }
    updateMuteUI();
  }

  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
    updateMuteUI();
  }

  function updateMuteUI() {
    muteBtn.classList.toggle('is-muted', muted);
    muteBtn.textContent = muted ? '\u{1F507}' : '\u{1F50A}';
    muteBtn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  }

  // Grid helpers
  function emptyGrid() {
    var g = [];
    for (var r = 0; r < SIZE; r++) g.push([null, null, null, null]);
    return g;
  }

  function createTile(value, r, c, opts) {
    opts = opts || {};
    return {
      id: nextTileId++,
      value: value,
      r: r,
      c: c,
      isNew: !!opts.isNew,
      mergedFrom: opts.mergedFrom || null,
    };
  }

  function tileClassFor(val) {
    if (val > 8192) return 'tile--super';
    return 'tile--' + val;
  }

  function getPeakTile() {
    var peak = 0;
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        if (grid[r][c] && grid[r][c].value > peak) peak = grid[r][c].value;
      }
    }
    return peak;
  }

  function serializeGrid() {
    var out = [];
    for (var r = 0; r < SIZE; r++) {
      var row = [];
      for (var c = 0; c < SIZE; c++) {
        row.push(grid[r][c] ? grid[r][c].value : 0);
      }
      out.push(row);
    }
    return out;
  }

  function pushUndoSnapshot() {
    undoStack.push({
      values: serializeGrid(),
      score: score,
      moves: moves,
      won: won,
    });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }

  function spawnScoreDelta(gained) {
    if (gained <= 0) return;
    var el = document.createElement('span');
    el.className = 'score-delta';
    el.textContent = '+' + gained;
    scoreBoxEl.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 680);
  }

  function updateHud() {
    scoreEl.textContent = String(score);
    highScoreEl.textContent = String(highScore);
    movesPillEl.textContent = 'Moves ' + moves;
    peakPillEl.textContent = 'Peak ' + (getPeakTile() || 2);
    undoBtn.disabled = undoStack.length === 0 || state === 'ready';
  }

  // DOM Rendering with persistent tile nodes
  function clearAllNodes() {
    cleanupTimers.forEach(clearTimeout);
    cleanupTimers = [];
    tileNodes.clear();
    tilesEl.innerHTML = '';
  }

  function buildTileNode(tile, extraClass) {
    var el = document.createElement('div');
    el.className = 'tile ' + tileClassFor(tile.value) + (extraClass ? ' ' + extraClass : '');
    el.style.setProperty('--r', String(tile.r));
    el.style.setProperty('--c', String(tile.c));
    var inner = document.createElement('div');
    inner.className = 'tile-inner';
    inner.textContent = String(tile.value);
    el.appendChild(inner);
    return el;
  }

  function renderFullRebuild() {
    clearAllNodes();
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        var t = grid[r][c];
        if (!t) continue;
        var el = buildTileNode(t, t.isNew ? 'tile--spawn' : '');
        tilesEl.appendChild(el);
        tileNodes.set(t.id, el);
      }
    }
  }

  function renderAnimatedStep(dyingTiles) {
    // 1. Move surviving tiles & dying (merged-source) tiles to their destination coordinates
    var activeIds = new Set();

    dyingTiles.forEach(function (dt) {
      var el = tileNodes.get(dt.id);
      if (!el) return;
      el.classList.add('tile--dying');
      el.style.setProperty('--r', String(dt.toR));
      el.style.setProperty('--c', String(dt.toC));
      var tid = setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
        tileNodes.delete(dt.id);
      }, 130);
      cleanupTimers.push(tid);
    });

    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        var tile = grid[r][c];
        if (!tile) continue;
        activeIds.add(tile.id);
        var existing = tileNodes.get(tile.id);
        if (existing) {
          existing.classList.remove('tile--spawn', 'tile--merge');
          existing.style.setProperty('--r', String(tile.r));
          existing.style.setProperty('--c', String(tile.c));
        } else {
          var cls = tile.mergedFrom ? 'tile--merge' : (tile.isNew ? 'tile--spawn' : '');
          var node = buildTileNode(tile, cls);
          tilesEl.appendChild(node);
          tileNodes.set(tile.id, node);
        }
      }
    }

    // Remove any orphaned nodes not active and not dying
    var dyingIds = new Set(dyingTiles.map(function (d) { return d.id; }));
    tileNodes.forEach(function (node, id) {
      if (!activeIds.has(id) && !dyingIds.has(id)) {
        if (node.parentNode) node.parentNode.removeChild(node);
        tileNodes.delete(id);
      }
    });
  }

  function addRandomTile() {
    var empty = [];
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        if (!grid[r][c]) empty.push({ r: r, c: c });
      }
    }
    if (!empty.length) return null;
    var pick = empty[Math.floor(Math.random() * empty.length)];
    var val = Math.random() < 0.9 ? 2 : 4;
    var tile = createTile(val, pick.r, pick.c, { isNew: true });
    grid[pick.r][pick.c] = tile;
    return tile;
  }

  function canMove() {
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        if (!grid[r][c]) return true;
        var v = grid[r][c].value;
        if (c + 1 < SIZE && grid[r][c + 1] && grid[r][c + 1].value === v) return true;
        if (r + 1 < SIZE && grid[r + 1][c] && grid[r + 1][c].value === v) return true;
      }
    }
    return false;
  }

  // Lifecycle
  function initGame() {
    grid = emptyGrid();
    score = 0;
    moves = 0;
    won = false;
    undoStack = [];
    highScore = loadHighScore();
    addRandomTile();
    addRandomTile();
    renderFullRebuild();
    updateHud();
  }

  function startGame() {
    initGame();
    state = 'playing';
    hideOverlay();
    updateHud();
  }

  function undoMove() {
    if (!undoStack.length) return false;
    var snap = undoStack.pop();
    grid = emptyGrid();
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        var v = snap.values[r][c];
        if (v > 0) grid[r][c] = createTile(v, r, c);
      }
    }
    score = snap.score;
    moves = snap.moves;
    won = snap.won;
    state = 'playing';
    hideOverlay();
    renderFullRebuild();
    updateHud();
    sfxSlide();
    return true;
  }

  // Directional movement preserving tile identities
  function move(dir) {
    if (state !== 'playing') return false;

    var vectors = {
      left:  { dr: 0,  dc: -1 },
      right: { dr: 0,  dc: 1  },
      up:    { dr: -1, dc: 0  },
      down:  { dr: 1,  dc: 0  },
    };
    var vec = vectors[dir];
    if (!vec) return false;

    // Clear per-turn flags
    for (var rr = 0; rr < SIZE; rr++) {
      for (var cc = 0; cc < SIZE; cc++) {
        if (grid[rr][cc]) {
          grid[rr][cc].isNew = false;
          grid[rr][cc].mergedFrom = null;
        }
      }
    }

    // Snapshot BEFORE mutating in case move succeeds
    var preSnap = {
      values: serializeGrid(),
      score: score,
      moves: moves,
      won: won,
    };

    var rows = [0, 1, 2, 3];
    var cols = [0, 1, 2, 3];
    if (vec.dr === 1) rows.reverse();
    if (vec.dc === 1) cols.reverse();

    var moved = false;
    var gained = 0;
    var maxMerged = 0;
    var dyingTiles = [];
    var mergedThisTurn = new Set();

    rows.forEach(function (r) {
      cols.forEach(function (c) {
        var tile = grid[r][c];
        if (!tile) return;

        var nr = r;
        var nc = c;
        while (true) {
          var tr = nr + vec.dr;
          var tc = nc + vec.dc;
          if (tr < 0 || tr >= SIZE || tc < 0 || tc >= SIZE) break;
          if (grid[tr][tc]) break;
          nr = tr;
          nc = tc;
        }

        var nextR = nr + vec.dr;
        var nextC = nc + vec.dc;
        var blocker = (nextR >= 0 && nextR < SIZE && nextC >= 0 && nextC < SIZE)
          ? grid[nextR][nextC]
          : null;

        if (blocker && blocker.value === tile.value && !mergedThisTurn.has(blocker.id)) {
          // Merge tile into blocker's slot
          grid[r][c] = null;
          var mergedVal = tile.value * 2;
          var mergedTile = createTile(mergedVal, nextR, nextC, { mergedFrom: [blocker, tile] });
          grid[nextR][nextC] = mergedTile;
          mergedThisTurn.add(mergedTile.id);
          dyingTiles.push({ id: tile.id, toR: nextR, toC: nextC });
          dyingTiles.push({ id: blocker.id, toR: nextR, toC: nextC });
          moved = true;
          gained += mergedVal;
          if (mergedVal > maxMerged) maxMerged = mergedVal;
        } else if (nr !== r || nc !== c) {
          grid[r][c] = null;
          tile.r = nr;
          tile.c = nc;
          grid[nr][nc] = tile;
          moved = true;
        }
      });
    });

    if (!moved) return false;

    undoStack.push(preSnap);
    if (undoStack.length > MAX_UNDO) undoStack.shift();

    moves++;
    score += gained;
    if (gained > 0) spawnScoreDelta(gained);

    if (score > highScore) {
      highScore = score;
      saveHighScore(highScore);
    }

    addRandomTile();
    renderAnimatedStep(dyingTiles);
    updateHud();

    if (!won && maxMerged >= 2048) {
      won = true;
      state = 'won';
      sfxWin();
      showOverlay(
        '2048!',
        'You forged the golden <strong>2048</strong> tile in <strong>' + moves + '</strong> moves!<br>Score: <strong>' + score + '</strong>',
        'Keep Playing',
        false
      );
      return true;
    }

    if (maxMerged > 0) sfxMerge(maxMerged);
    else sfxSlide();

    if (!canMove()) {
      state = 'over';
      sfxOver();
      showOverlay(
        'Game Over',
        'No more moves left.<br>Score: <strong>' + score + '</strong> &middot; Peak tile: <strong>' + getPeakTile() + '</strong>',
        'Try Again',
        undoStack.length > 0
      );
    }

    return true;
  }

  // Overlays
  function showOverlay(title, html, btnLabel, showUndo) {
    overlayTitleEl.textContent = title;
    overlayTextEl.innerHTML = html;
    overlayBtn.textContent = btnLabel;
    overlayUndoBtn.classList.toggle('hidden', !showUndo);
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  // Resume play after the win overlay. If the winning merge also filled the
  // board (BUG-2048-2), no move can succeed, so show Game Over instead of
  // resuming into a soft-lock.
  function resumeFromWin() {
    if (state !== 'won') return;
    if (!canMove()) {
      state = 'over';
      sfxOver();
      showOverlay(
        'Game Over',
        'No more moves left.<br>Score: <strong>' + score + '</strong> &middot; Peak tile: <strong>' + getPeakTile() + '</strong>',
        'Try Again',
        undoStack.length > 0
      );
      return;
    }
    state = 'playing';
    hideOverlay();
  }

  // ---- Easter egg: 🌈 Rainbow Mode (type R-A-I-N-B-O-W mid-game) ----
  var RAINBOW_MS = 6000;
  var rainbowUntil = 0;
  var rainbowSeq = 0; // bits matched so far
  var rainbowTimer = null;
  var RAINBOW_WORD = 'RAINBOW';

  function sfxRainbow() {
    [392, 493.88, 587.33, 659.25, 783.99, 987.77, 1174.66].forEach(function (f, i) {
      setTimeout(function () { playTone(f, 0.18, 'triangle', 0.09); }, i * 70);
    });
  }

  function spawnConfetti() {
    var emojis = ['\u{1F308}', '\u2728', '\u{1F389}', '\u{1F4AB}', '\u{1F60D}'];
    for (var i = 0; i < 14; i++) {
      (function (i) {
        var el = document.createElement('span');
        el.className = 'rainbow-confetti';
        el.textContent = emojis[i % emojis.length];
        el.style.left = (5 + Math.random() * 90) + '%';
        el.style.animationDelay = (Math.random() * 0.8) + 's';
        el.style.animationDuration = (1.6 + Math.random() * 1.4) + 's';
        document.body.appendChild(el);
        var tid = setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 3400);
        cleanupTimers.push(tid);
      })(i);
    }
  }

  function activateRainbow() {
    rainbowUntil = Date.now() + RAINBOW_MS;
    document.body.classList.add('rainbow-mode');
    spawnConfetti();
    sfxRainbow();
    if (rainbowTimer) clearTimeout(rainbowTimer);
    rainbowTimer = setTimeout(function () {
      rainbowUntil = 0;
      document.body.classList.remove('rainbow-mode');
    }, RAINBOW_MS);
  }

  function rainbowActive() {
    return Date.now() < rainbowUntil;
  }

  function resetRainbow() {
    rainbowSeq = 0;
    rainbowUntil = 0;
    if (rainbowTimer) { clearTimeout(rainbowTimer); rainbowTimer = null; }
    document.body.classList.remove('rainbow-mode');
  }

  // ---- Easter egg: 🐔 Chicken Mode (type C-H-I-C-K-E-N mid-game) ----
  // Turns the board into a poultry farm. Purely cosmetic — no gameplay changes.
  var CHICKEN_MS = 5000;
  var chickenSeq = 0;
  var chickenTimer = null;
  var CHICKEN_WORD = 'CHICKEN';

  function sfxCluck() {
    playTone(700, 0.09, 'square', 0.05, 480);
    setTimeout(function () { playTone(520, 0.1, 'square', 0.045, 340); }, 110);
  }

  function spawnChickens() {
    for (var i = 0; i < 10; i++) {
      (function (i) {
        var el = document.createElement('span');
        el.className = 'chicken-hop';
        el.textContent = i % 3 === 2 ? '\u{1F423}' : '\u{1F414}'; // chicks mix in
        el.style.left = (4 + Math.random() * 88) + '%';
        el.style.animationDelay = (Math.random() * 0.9) + 's';
        el.style.animationDuration = (1.8 + Math.random() * 1.2) + 's';
        el.style.fontSize = (1.2 + Math.random() * 0.9) + 'rem';
        document.body.appendChild(el);
        var tid = setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 3600);
        cleanupTimers.push(tid);
      })(i);
    }
  }

  function activateChicken() {
    document.body.classList.add('chicken-mode');
    spawnChickens();
    sfxCluck();
    if (chickenTimer) clearTimeout(chickenTimer);
    chickenTimer = setTimeout(function () {
      document.body.classList.remove('chicken-mode');
    }, CHICKEN_MS);
  }

  function chickenActive() {
    return document.body.classList.contains('chicken-mode');
  }

  function resetChicken() {
    chickenSeq = 0;
    if (chickenTimer) { clearTimeout(chickenTimer); chickenTimer = null; }
    document.body.classList.remove('chicken-mode');
  }

  // Returns true if the key was consumed as part of the secret word.
  function handleChickenLetter(code) {
    if (!code || !/^Key[A-Z]$/.test(code)) return false;
    var letter = code.charAt(3);
    if (CHICKEN_WORD.charAt(chickenSeq) === letter) {
      chickenSeq++;
      if (chickenSeq === CHICKEN_WORD.length) {
        chickenSeq = 0;
        if (!chickenActive() && state === 'playing') activateChicken();
      }
    } else {
      chickenSeq = letter === 'C' ? 1 : 0;
    }
    return true;
  }

  // Returns true if the key was consumed as part of the secret word.
  function handleRainbowLetter(code) {
    if (!code || !/^Key[A-Z]$/.test(code)) return false;
    var letter = code.charAt(3); // 'KeyR' -> 'R'
    if (RAINBOW_WORD.charAt(rainbowSeq) === letter) {
      rainbowSeq++;
      if (rainbowSeq === RAINBOW_WORD.length) {
        rainbowSeq = 0;
        if (!rainbowActive() && state === 'playing') activateRainbow();
      }
    } else {
      rainbowSeq = letter === 'R' ? 1 : 0;
    }
    return true;
  }

  // Events
  document.addEventListener('keydown', function (e) {
    // Consume letter keys while a secret word is partially typed so they
    // don't also trigger movement / restart fall-through (BUG-2048-1).
    if (/^Key[A-Z]$/.test(e.code) && (rainbowSeq > 0 || chickenSeq > 0)) {
      var consumedRainbow = handleRainbowLetter(e.code);
      var consumedChicken = handleChickenLetter(e.code);
      if (consumedRainbow || consumedChicken) return;
    } else {
      handleRainbowLetter(e.code);
      handleChickenLetter(e.code);
    }
    var key = e.key;
    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      e.preventDefault();
    }

    if (key === 'm' || key === 'M') {
      if (e.repeat) return;
      toggleMute();
      return;
    }

    if (key === 'n' || key === 'N') {
      if (e.repeat) return;
      startGame();
      return;
    }

    if (key === 'z' || key === 'Z' || key === 'Backspace') {
      if (e.repeat) return;
      if (state !== 'ready' && undoStack.length > 0) {
        e.preventDefault();
        undoMove();
      }
      return;
    }

    if (key === 'Enter' || key === ' ') {
      if (state === 'ready' || state === 'over') {
        e.preventDefault();
        startGame();
      } else if (state === 'won') {
        e.preventDefault();
        resumeFromWin();
      }
      return;
    }

    var map = {
      ArrowLeft: 'left',   a: 'left',  A: 'left',
      ArrowRight: 'right', d: 'right', D: 'right',
      ArrowUp: 'up',       w: 'up',    W: 'up',
      ArrowDown: 'down',   s: 'down',  S: 'down',
    };
    if (map[key]) {
      if (state === 'ready') startGame();
      move(map[key]);
    }
  });

  overlayBtn.addEventListener('click', function () {
    if (state === 'won') {
      resumeFromWin();
    } else {
      startGame();
    }
    overlayBtn.blur();
  });

  overlayUndoBtn.addEventListener('click', function () {
    undoMove();
    overlayUndoBtn.blur();
  });

  undoBtn.addEventListener('click', function () {
    undoMove();
    undoBtn.blur();
  });

  newBtn.addEventListener('click', function () {
    startGame();
    newBtn.blur();
  });

  muteBtn.addEventListener('click', function () {
    toggleMute();
    muteBtn.blur();
  });

  // Swipe support
  var touchStart = null;
  boardEl.addEventListener('touchstart', function (e) {
    if (e.touches.length) {
      touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
  }, { passive: true });

  boardEl.addEventListener('touchend', function (e) {
    if (!touchStart || !e.changedTouches.length) return;
    var dx = e.changedTouches[0].clientX - touchStart.x;
    var dy = e.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 28) return;
    if (state === 'ready') startGame();
    if (Math.abs(dx) > Math.abs(dy)) {
      move(dx > 0 ? 'right' : 'left');
    } else {
      move(dy > 0 ? 'down' : 'up');
    }
  }, { passive: true });

  // Test hook
  window.__game2048 = {
    state: function () {
      return {
        state: state,
        score: score,
        highScore: highScore,
        moves: moves,
        peak: getPeakTile(),
        undoCount: undoStack.length,
        grid: serializeGrid(),
        muted: muted,
      };
    },
    start: startGame,
    move: move,
    undo: undoMove,
    toggleMute: toggleMute,
    rainbow: activateRainbow,
    rainbowActive: rainbowActive,
    resetRainbow: resetRainbow,
    chicken: activateChicken,
    chickenActive: chickenActive,
    resetChicken: resetChicken,
    setGrid: function (matrix) {
      grid = emptyGrid();
      for (var r = 0; r < SIZE; r++) {
        for (var c = 0; c < SIZE; c++) {
          var v = matrix[r][c];
          if (v > 0) grid[r][c] = createTile(v, r, c);
        }
      }
      renderFullRebuild();
      updateHud();
    },
  };

  // Boot
  loadMute();
  initGame();
})();