// Bubble Pop — a bubble-shooter arcade game.
// Aim from the launcher at the bottom, shoot colored bubbles into a
// hex grid, and match 3+ of a color to pop them. Orphans fall for bonus
// points. Every few shots a fresh row pushes down — clear the board to
// level up, but never let a bubble cross the danger line.
(function () {
  'use strict';

  var W = 480;
  var H = 540;
  var R = 20;                    // bubble radius
  var COLS = 11;                 // cells in an unshifted row
  var TOP_Y = 36;                // grid ceiling (bubble centers start at TOP_Y + R)
  var ROW_H = Math.round(2 * R * 0.866); // hex row height (~34)
  var DANGER_Y = 458;            // bubble centers past this line end the run
  var LAUNCH_X = W / 2;
  var LAUNCH_Y = H - 34;
  var SHOT_SPEED = 900;          // px per second
  var MIN_AIM = 0.2;             // radians from horizontal, both sides
  var POP_SCORE = 10;
  var FALL_SCORE = 20;
  var LEVEL_BONUS = 200;
  var SAVE_KEY = 'bubblePopBest_v1';
  var TURN_PARITY = 0.035;       // keyboard aim speed (radians per frame-ish)

  var PALETTE = [
    { name: 'cyan',    fill: '#4de3ff', dark: '#0e6c85' },
    { name: 'pink',    fill: '#ff6bcb', dark: '#8a1f63' },
    { name: 'gold',    fill: '#ffd86b', dark: '#8a6a12' },
    { name: 'mint',    fill: '#7dffb2', dark: '#1f7a45' },
    { name: 'violet',  fill: '#b28bff', dark: '#4d2f8f' },
    { name: 'coral',   fill: '#ff7a6b', dark: '#8f2f24' },
  ];

  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var boardWrap = document.getElementById('board-wrap');
  var scoreEl = document.getElementById('score-value');
  var bestEl = document.getElementById('best-value');
  var levelEl = document.getElementById('level-value');
  var bubblesEl = document.getElementById('bubbles-value');
  var comboEl = document.getElementById('combo-badge');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayButton = document.getElementById('overlay-button');

  var state = {
    score: 0,
    best: 0,
    level: 1,
    phase: 'ready', // ready | playing | over
    overReason: '',
    beatBest: false,
    combo: 0,
    shots: 0,
    shotsPerRow: 8,
    shotsSinceRow: 0,
    grid: [],       // rows of (null | { color: index }) — odd-parity rows are COLS-1 wide
    parity: 0,      // row-index parity offset (flips when a new row pushes in)
    colors: 4,      // number of distinct bubble colors in play
    aim: Math.PI / 2, // radians; PI/2 points straight up
    shot: null,     // { x, y, vx, vy, color } while in flight
    next: 0,        // color index of the next bubble
    current: 0,     // color index loaded in the launcher
    seed: 1234567,
    particles: [],
    shakeT: 0,
    paused: false, // FR11: P/Escape or window blur freezes the run mid-play
    discoT: 0 // > 0 while disco mode (secret) is active
  };

  // ---------------------------------------------------------------- rng
  // Seeded (mulberry32) so board generation is reproducible per level.
  function rng() {
    state.seed |= 0;
    state.seed = (state.seed + 0x6D2B79F5) | 0;
    var t = Math.imul(state.seed ^ (state.seed >>> 15), 1 | state.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // ---------------------------------------------------------------- audio
  var audioCtx = null;
  function beep(freq, dur, type, gain) {
    try {
      if (!audioCtx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var t = audioCtx.currentTime;
      var osc = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      osc.type = type || 'square';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(gain || 0.06, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.1));
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + (dur || 0.1) + 0.02);
    } catch (e) { /* audio is optional */ }
  }

  // ---------------------------------------------------------------- save
  function loadBest() {
    try {
      var v = parseInt(localStorage.getItem(SAVE_KEY) || '0', 10);
      return isFinite(v) && v > 0 ? v : 0;
    } catch (e) { return 0; }
  }

  function saveBest() {
    try { localStorage.setItem(SAVE_KEY, String(state.best)); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- grid
  function rowParity(r) { return (r + state.parity) % 2; }
  function rowLen(r) { return rowParity(r) === 0 ? COLS : COLS - 1; }
  function cellX(r, c) { return R + c * 2 * R + (rowParity(r) === 1 ? R : 0) + R - R; }
  function cellY(r) { return TOP_Y + R + r * ROW_H; }

  function inGrid(r, c) {
    return r >= 0 && r < state.grid.length && c >= 0 && c < rowLen(r);
  }

  function neighbors(r, c) {
    var odd = rowParity(r) === 1;
    var offs = odd
      ? [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]]
      : [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];
    var out = [];
    for (var i = 0; i < offs.length; i++) {
      var nr = r + offs[i][0];
      var nc = c + offs[i][1];
      if (inGrid(nr, nc)) out.push([nr, nc]);
    }
    return out;
  }

  function countBubbles() {
    var n = 0;
    for (var r = 0; r < state.grid.length; r++) {
      for (var c = 0; c < state.grid[r].length; c++) {
        if (state.grid[r][c]) n++;
      }
    }
    return n;
  }

  // ---------------------------------------------------------------- disco mode (secret)
  var DISCO_WORD = ['d', 'i', 's', 'c', 'o'];
  var DISCO_TIME = 6; // seconds
  var discoIdx = 0;

  function discoActive() { return state.discoT > 0; }

  function activateDisco() {
    if (state.discoT > 0) return; // already dancing — no re-trigger
    state.discoT = DISCO_TIME;
    boardWrap.classList.add('disco-mode');
    var cx = LAUNCH_X, cy = LAUNCH_Y - 40;
    for (var i = 0; i < 36; i++) {
      var a = (Math.PI * 2 * i) / 36;
      state.particles.push({
        x: cx, y: cy,
        vx: Math.cos(a) * (90 + Math.random() * 130),
        vy: Math.sin(a) * (90 + Math.random() * 130) - 60,
        life: 1.1,
        color: 'hsl(' + Math.round((i / 36) * 360) + ', 90%, 65%)'
      });
    }
    beep(523, 0.09, 'triangle', 0.06);
    beep(659, 0.11, 'triangle', 0.05);
    beep(784, 0.14, 'triangle', 0.04);
  }

  function discoLetter(key) {
    var k = (key || '').toLowerCase();
    if (k.length !== 1) return;
    if (k === DISCO_WORD[discoIdx]) {
      discoIdx++;
      if (discoIdx === DISCO_WORD.length) { discoIdx = 0; activateDisco(); }
    } else {
      discoIdx = (k === DISCO_WORD[0]) ? 1 : 0;
    }
  }

  function colorsOnBoard() {
    var seen = {};
    for (var r = 0; r < state.grid.length; r++) {
      for (var c = 0; c < state.grid[r].length; c++) {
        var b = state.grid[r][c];
        if (b) seen[b.color] = true;
      }
    }
    return Object.keys(seen).map(Number);
  }

  function makeRow(colorCount, fillChance) {
    var row = [];
    for (var c = 0; c < COLS; c++) row.push(null);
    return { row: row, colorCount: colorCount, fillChance: fillChance };
  }

  // Build a fresh level board: `rows` filled rows using `colorCount` colors.
  function buildBoard(rows, colorCount) {
    state.grid = [];
    state.parity = 0;
    state.colors = colorCount;
    for (var r = 0; r < rows; r++) {
      // Size each row by rowLen(r) so odd-parity rows are COLS-1 wide —
      // a fixed COLS-wide row would leave phantom cells that are never drawn
      // but inflate countBubbles() and can trigger dangerReached()/dropFloaters().
      var row = [];
      for (var c = 0; c < rowLen(r); c++) {
        row.push(rng() < 0.86 ? { color: Math.floor(rng() * colorCount) } : null);
      }
      state.grid.push(row);
    }
    state.current = pickColor();
    state.next = pickColor();
  }

  function pickColor() {
    var on = colorsOnBoard();
    var pool = on.length ? on : [0, 1, 2];
    return pool[Math.floor(rng() * pool.length)];
  }

  // Push a fresh row of bubbles in at the top (shifts everything down).
  function addTopRow() {
    // Flip parity FIRST so rowLen(0) reflects the new top row's width —
    // building an 11-cell row for a 10-cell (odd-parity) row leaves a phantom
    // bubble that is never drawn/collidable but inflates countBubbles().
    state.parity = (state.parity + 1) % 2;
    var row = [];
    var on = colorsOnBoard();
    for (var c = 0; c < rowLen(0); c++) {
      var color = on.length && rng() < 0.7
        ? on[Math.floor(rng() * on.length)]
        : Math.floor(rng() * state.colors);
      row.push({ color: color });
    }
    state.grid.unshift(row);
    state.shakeT = 0.28;
    shakeClass();
    beep(220, 0.12, 'sawtooth', 0.05);
  }

  function dangerReached() {
    for (var r = state.grid.length - 1; r >= 0; r--) {
      var y = cellY(r);
      if (y + R >= DANGER_Y) {
        for (var c = 0; c < state.grid[r].length; c++) {
          if (state.grid[r][c]) return true;
        }
      }
    }
    return false;
  }

  // ---------------------------------------------------------------- popping
  function clusterAt(r, c) {
    var color = state.grid[r][c].color;
    var seen = {};
    var stack = [[r, c]];
    var out = [];
    seen[r + ':' + c] = true;
    while (stack.length) {
      var cur = stack.pop();
      out.push(cur);
      var nb = neighbors(cur[0], cur[1]);
      for (var i = 0; i < nb.length; i++) {
        var key = nb[i][0] + ':' + nb[i][1];
        if (seen[key]) continue;
        var b = state.grid[nb[i][0]][nb[i][1]];
        if (b && b.color === color) {
          seen[key] = true;
          stack.push(nb[i]);
        }
      }
    }
    return out;
  }

  // Bubbles no longer connected to the ceiling fall.
  function dropFloaters() {
    var attached = {};
    var stack = [];
    if (state.grid.length) {
      for (var c = 0; c < rowLen(0); c++) {
        if (state.grid[0][c]) {
          attached['0:' + c] = true;
          stack.push([0, c]);
        }
      }
    }
    while (stack.length) {
      var cur = stack.pop();
      var nb = neighbors(cur[0], cur[1]);
      for (var i = 0; i < nb.length; i++) {
        var key = nb[i][0] + ':' + nb[i][1];
        if (!attached[key] && state.grid[nb[i][0]][nb[i][1]]) {
          attached[key] = true;
          stack.push(nb[i]);
        }
      }
    }
    var dropped = 0;
    for (var r = 0; r < state.grid.length; r++) {
      for (var cc = 0; cc < state.grid[r].length; cc++) {
        if (state.grid[r][cc] && !attached[r + ':' + cc]) {
          spawnParticles(cellX(r, cc), cellY(r), PALETTE[state.grid[r][cc].color].fill, 6);
          state.grid[r][cc] = null;
          dropped++;
        }
      }
    }
    return dropped;
  }

  function comboMult() {
    return 1 + Math.floor(state.combo / 3);
  }

  function showCombo() {
    if (state.combo >= 2) {
      comboEl.textContent = 'COMBO x' + comboMult();
      comboEl.classList.add('active');
    } else {
      comboEl.classList.remove('active');
    }
  }

  function spawnParticles(x, y, color, n) {
    for (var i = 0; i < n; i++) {
      var a = rng() * Math.PI * 2;
      var sp = 60 + rng() * 160;
      state.particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        life: 0.5 + rng() * 0.3,
        color: color
      });
    }
  }

  function shakeClass() {
    boardWrap.classList.remove('shake');
    // force reflow so the animation can replay
    void boardWrap.offsetWidth;
    boardWrap.classList.add('shake');
  }

  // Snap the in-flight bubble into the nearest empty cell, then resolve.
  function landShot() {
    var s = state.shot;
    state.shot = null;
    if (!s) return;

    // Find nearest empty grid cell to the shot position.
    var best = null;
    var bestD = Infinity;
    for (var r = 0; r < state.grid.length; r++) {
      for (var c = 0; c < rowLen(r); c++) {
        if (state.grid[r][c]) continue;
        var dx = cellX(r, c) - s.x;
        var dy = cellY(r) - s.y;
        var d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = [r, c]; }
      }
    }
    // Board fully empty above? extend a row so there is somewhere to land.
    if (!best) {
      // Flip parity FIRST, then size the row by rowLen(0) so the new top row
      // matches the grid geometry (no phantom trailing cell).
      state.parity = (state.parity + 1) % 2;
      var row = [];
      for (var i = 0; i < rowLen(0); i++) row.push(null);
      state.grid.unshift(row);
      // cellX(0, c) = R + c*2R + (parity offset ? R : 0); invert it to snap
      // to the nearest column instead of a fixed (s.x - 2R)/(2R) approximation.
      var off = rowParity(0) === 1 ? R : 0;
      best = [0, Math.round((s.x - R - off) / (2 * R))];
      if (best[1] < 0) best[1] = 0;
      if (best[1] >= rowLen(0)) best[1] = rowLen(0) - 1;
    }

    state.grid[best[0]][best[1]] = { color: s.color };
    state.shots++;
    state.shotsSinceRow++;

    var popped = clusterAt(best[0], best[1]);
    var didPop = false;
    if (popped.length >= 3) {
      didPop = true;
      state.combo++;
      var mult = comboMult();
      for (var p = 0; p < popped.length; p++) {
        var pr = popped[p][0];
        var pc = popped[p][1];
        spawnParticles(cellX(pr, pc), cellY(pr), PALETTE[state.grid[pr][pc].color].fill, 5);
        state.grid[pr][pc] = null;
      }
      state.score += popped.length * POP_SCORE * mult;
      var fell = dropFloaters();
      if (fell > 0) state.score += fell * FALL_SCORE * mult;
      beep(520 + Math.min(state.combo, 12) * 40, 0.09, 'triangle', 0.06);
      if (fell > 0) beep(880, 0.1, 'triangle', 0.05);
    } else {
      state.combo = 0;
      beep(300, 0.05, 'square', 0.03);
    }
    showCombo();

    // Win / lose checks. Win FIRST: if this shot cleared the board, row
    // pressure must not run — addTopRow() would refill the empty board and
    // silently deny the earned level-up (BUG-BUBBLE-2).
    if (countBubbles() === 0) {
      levelCleared();
      return;
    }

    // New row pressure after clearing (only reached with bubbles on board).
    if (state.shotsSinceRow >= state.shotsPerRow) {
      state.shotsSinceRow = 0;
      addTopRow();
    }

    if (dangerReached()) {
      gameOver('line');
      return;
    }

    state.current = state.next;
    state.next = pickColor();
  }

  function levelCleared() {
    state.score += LEVEL_BONUS;
    state.level++;
    state.combo = 0;
    showCombo();
    state.shotsSinceRow = 0;
    state.shotsPerRow = Math.max(4, 8 - Math.floor((state.level - 1) / 2));
    var rows = Math.min(4 + state.level, 8);
    var colorCount = Math.min(3 + Math.ceil(state.level / 2), PALETTE.length);
    state.seed = (state.seed * 1103515245 + 12345) | 0; // fresh-but-deterministic board
    buildBoard(rows, colorCount);
    beep(660, 0.1, 'triangle', 0.06);
    beep(990, 0.14, 'triangle', 0.05);
  }

  // ---------------------------------------------------------------- flow
  function reset() {
    state.score = 0;
    state.level = 1;
    state.overReason = '';
    state.beatBest = false;
    state.combo = 0;
    state.shots = 0;
    state.shotsPerRow = 8;
    state.shotsSinceRow = 0;
    state.aim = Math.PI / 2;
    state.shot = null;
    state.particles = [];
    state.shakeT = 0;
    state.seed = 1234567 + (state.levelAtDeath || 0) * 0; // deterministic per session
    state.grid = [];
    state.parity = 0;
    state.paused = false;
    state.discoT = 0;
    discoIdx = 0;
    boardWrap.classList.remove('disco-mode');
    buildBoard(5, 4);
    showCombo();
  }

  function start() {
    reset();
    state.phase = 'playing';
    overlay.classList.add('hidden');
    beep(440, 0.08, 'triangle', 0.05);
  }

  function gameOver(reason) {
    state.phase = 'over';
    state.discoT = 0; // the party's over
    boardWrap.classList.remove('disco-mode');
    state.overReason = reason;
    state.levelAtDeath = state.level;
    if (state.score > state.best) {
      state.best = state.score;
      state.beatBest = true;
      saveBest();
    }
    overlayTitle.textContent = 'The bubbles won';
    var msg = 'Score ' + state.score + ' · level ' + state.level;
    overlayText.textContent = msg + (state.beatBest ? ' — new best!' : ' · best ' + state.best);
    overlayButton.textContent = 'Pop again';
    overlay.classList.remove('hidden');
    beep(150, 0.3, 'sawtooth', 0.08);
  }

  function fire() {
    if (state.phase !== 'playing' || state.paused || state.shot) return;
    var a = state.aim;
    state.shot = {
      x: LAUNCH_X,
      y: LAUNCH_Y,
      vx: Math.cos(a) * SHOT_SPEED,
      vy: -Math.sin(a) * SHOT_SPEED,
      color: state.current
    };
    beep(420, 0.05, 'square', 0.04);
  }

  // ---------------------------------------------------------------- update
  function stepOnce(dt) {
    if (state.phase !== 'playing') return;
    if (state.paused) return; // FR11: freeze shot flight, particles, discoT, shake
    if (state.discoT > 0) {
      state.discoT -= dt;
      if (state.discoT <= 0) { state.discoT = 0; boardWrap.classList.remove('disco-mode'); }
    }

    if (state.shot) {
      var s = state.shot;
      var steps = Math.max(1, Math.ceil((SHOT_SPEED * dt) / (R / 2)));
      var sdt = dt / steps;
      for (var i = 0; i < steps && state.shot; i++) {
        s.x += s.vx * sdt;
        s.y += s.vy * sdt;
        if (s.x < R) { s.x = R; s.vx = Math.abs(s.vx); }
        if (s.x > W - R) { s.x = W - R; s.vx = -Math.abs(s.vx); }
        if (s.y <= TOP_Y + R) { landShot(); break; }
        // collision with a settled bubble?
        for (var r = 0; r < state.grid.length && state.shot; r++) {
          for (var c = 0; c < rowLen(r); c++) {
            if (!state.grid[r][c]) continue;
            var dx = s.x - cellX(r, c);
            var dy = s.y - cellY(r);
            if (dx * dx + dy * dy < (2 * R - 4) * (2 * R - 4)) {
              landShot();
              break;
            }
          }
        }
      }
    }

    // particles
    for (var p = state.particles.length - 1; p >= 0; p--) {
      var pt = state.particles[p];
      pt.life -= dt;
      if (pt.life <= 0) { state.particles.splice(p, 1); continue; }
      pt.vy += 500 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }

    if (state.shakeT > 0) state.shakeT -= dt;
  }

  // ---------------------------------------------------------------- pause (FR11)
  // Pause keeps phase === 'playing' and flips state.paused so every gate
  // (stepOnce, fire, aim input, frame loop) can freeze the run while all
  // score/best/level/combo/shotsSinceRow state is preserved exactly.
  function pause() {
    if (state.phase !== 'playing' || state.paused) return;
    state.paused = true;
    overlayTitle.textContent = 'Paused';
    overlayText.textContent = 'The bubbles are holding their breath. Press P or Escape to resume.';
    overlayButton.textContent = 'Resume';
    overlay.classList.remove('hidden');
    beep(330, 0.07, 'triangle', 0.04);
  }

  function resume() {
    if (!state.paused) return;
    state.paused = false;
    overlay.classList.add('hidden');
    beep(494, 0.07, 'triangle', 0.04);
  }

  function togglePause() {
    if (state.paused) resume();
    else pause();
  }

  // ---------------------------------------------------------------- render
  function drawBubble(x, y, colorIdx, alpha) {
    var col = PALETTE[colorIdx];
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    var g = ctx.createRadialGradient(x - R * 0.35, y - R * 0.35, R * 0.2, x, y, R);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.25, col.fill);
    g.addColorStop(1, col.dark);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, R - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.clearRect(0, 0, W, H);

    // disco mode: hue-cycle the whole board while it lasts
    if (state.discoT > 0) {
      boardWrap.classList.add('disco-mode');
      ctx.filter = 'hue-rotate(' + Math.round((performance.now() * 0.15) % 360) + 'deg)';
    } else if (ctx.filter) {
      ctx.filter = 'none';
    }

    // danger line
    ctx.strokeStyle = 'rgba(255, 107, 107, 0.55)';
    ctx.setLineDash([8, 8]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, DANGER_Y);
    ctx.lineTo(W, DANGER_Y);
    ctx.stroke();
    ctx.setLineDash([]);

    // grid
    for (var r = 0; r < state.grid.length; r++) {
      for (var c = 0; c < rowLen(r); c++) {
        var b = state.grid[r][c];
        if (b) drawBubble(cellX(r, c), cellY(r), b.color);
      }
    }

    // in-flight bubble
    if (state.shot) drawBubble(state.shot.x, state.shot.y, state.shot.color);

    // particles
    for (var i = 0; i < state.particles.length; i++) {
      var pt = state.particles[i];
      ctx.globalAlpha = Math.max(0, pt.life * 2);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (state.phase === 'playing') {
      // aim guide
      var gx = Math.cos(state.aim);
      var gy = -Math.sin(state.aim);
      ctx.strokeStyle = 'rgba(157, 168, 214, 0.4)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 8]);
      ctx.beginPath();
      ctx.moveTo(LAUNCH_X + gx * (R + 4), LAUNCH_Y + gy * (R + 4));
      ctx.lineTo(LAUNCH_X + gx * 130, LAUNCH_Y + gy * 130);
      ctx.stroke();
      ctx.setLineDash([]);

      // launcher base
      ctx.fillStyle = '#151929';
      ctx.strokeStyle = '#2c3454';
      ctx.beginPath();
      ctx.arc(LAUNCH_X, LAUNCH_Y, R + 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // loaded bubble + next preview
      drawBubble(LAUNCH_X, LAUNCH_Y, state.current);
      drawBubble(LAUNCH_X + R + 26, LAUNCH_Y + 6, state.next, 0.75);
    }

    // HUD
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(Math.max(state.best, state.score));
    levelEl.textContent = String(state.level);
    bubblesEl.textContent = String(countBubbles());
  }

  // ---------------------------------------------------------------- input
  function canvasPoint(ev) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) * (W / rect.width),
      y: (ev.clientY - rect.top) * (H / rect.height)
    };
  }

  function aimAt(pt) {
    var dx = pt.x - LAUNCH_X;
    var dy = LAUNCH_Y - pt.y;
    if (dy <= 0 && Math.abs(dx) < 1) return; // below the launcher: ignore
    var a = Math.atan2(Math.max(dy, 1), dx);
    state.aim = Math.min(Math.PI - MIN_AIM, Math.max(MIN_AIM, a));
  }

  canvas.addEventListener('pointermove', function (ev) {
    if (state.paused) return; // FR11: aim frozen while paused
    aimAt(canvasPoint(ev));
  });
  canvas.addEventListener('pointerdown', function (ev) {
    if (state.paused) return; // FR11: no aiming or firing while paused
    aimAt(canvasPoint(ev));
    fire();
  });

  var keys = {};
  document.addEventListener('keydown', function (e) {
    keys[e.key] = true;
    // FR11: P / Escape toggle pause during play (e.repeat guard avoids flicker).
    if ((e.key === 'p' || e.key === 'P' || e.key === 'Escape') && state.phase === 'playing' && !e.repeat) {
      e.preventDefault();
      togglePause();
      return;
    }
    // While paused every other key is ignored — including Space (no fire,
    // no restart) and the DISCO egg letters (ignore, not consume: the letter
    // buffer is not advanced, so typing 'disco' after resuming still works).
    if (state.paused) return;
    if (e.key === ' ' || e.code === 'Space') {
      e.preventDefault();
      if (state.phase === 'playing') fire();
      else start();
    } else if (state.phase === 'playing') {
      discoLetter(e.key);
    }
  });
  document.addEventListener('keyup', function (e) { keys[e.key] = false; });

  // Un-latch held keys when the window loses focus (BUG-BUBBLE-1): no keyup
  // arrives on window switch, so a held ArrowLeft/ArrowRight would otherwise
  // spin state.aim to its limit indefinitely. FR11: the same handler also
  // auto-pauses a run in progress so the page never plays out unfocused.
  window.addEventListener('blur', function () {
    for (var k in keys) keys[k] = false;
    if (state.phase === 'playing' && !state.paused) pause();
  });

  overlayButton.addEventListener('click', function () {
    if (state.paused) resume();
    else start();
  });

  // ---------------------------------------------------------------- loop
  var last = 0;
  function frame(ts) {
    var dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
    last = ts;

    if (state.phase === 'playing' && !state.paused) {
      if (keys['ArrowLeft']) state.aim = Math.min(Math.PI - MIN_AIM, state.aim + TURN_PARITY);
      if (keys['ArrowRight']) state.aim = Math.max(MIN_AIM, state.aim - TURN_PARITY);
    }

    stepOnce(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- boot
  state.best = loadBest();
  reset();
  state.phase = 'ready';
  overlayTitle.textContent = 'Bubble Pop';
  overlayText.textContent = 'Match 3 or more bubbles of a color to pop them. Clear the board to level up — every few shots a new row pushes in, and the danger line is watching.';
  overlayButton.textContent = 'Start popping';
  render();
  requestAnimationFrame(frame);

  // ---------------------------------------------------------------- test hook
  window.__bubblePop = {
    state: state,
    SAVE_KEY: SAVE_KEY,
    PALETTE: PALETTE,
    COLS: COLS,
    R: R,
    TOP_Y: TOP_Y,
    ROW_H: ROW_H,
    LAUNCH_X: LAUNCH_X,
    LAUNCH_Y: LAUNCH_Y,
    DANGER_Y: DANGER_Y,
    start: start,
    reset: function () { state.levelAtDeath = 0; reset(); },
    pause: pause,
    resume: resume,
    isPaused: function () { return state.paused; },
    fire: fire,
    setAim: function (rad) { state.aim = rad; },
    setShot: function (x, y, vx, vy, color) {
      state.shot = { x: x, y: y, vx: vx, vy: vy, color: color === undefined ? 0 : color };
    },
    place: function (r, c, color) {
      while (state.grid.length <= r) {
        var row = [];
        for (var i = 0; i < COLS; i++) row.push(null);
        state.parity = (state.parity + 1) % 2;
        state.grid.push(row);
      }
      while (state.grid[r].length < rowLen(r)) state.grid[r].push(null);
      state.grid[r][c] = { color: color };
    },
    clearGrid: function () {
      for (var r = 0; r < state.grid.length; r++) {
        for (var c = 0; c < state.grid[r].length; c++) state.grid[r][c] = null;
      }
    },
    setShotsLeft: function (n) { state.shotsPerRow = state.shotsSinceRow + n; },
    disco: activateDisco,
    discoActive: discoActive,
    resetDisco: function () { state.discoT = 0; discoIdx = 0; state.particles = []; boardWrap.classList.remove('disco-mode'); },
    cellX: cellX,
    cellY: cellY,
    rowLen: rowLen,
    countBubbles: countBubbles,
    stepOnce: stepOnce,
    loadBest: loadBest
  };
})();