/* ==========================================================================
   Minesweeper — script.js
   9x9 beginner board, 10 mines. Vanilla JS, no dependencies.
   ========================================================================== */
(function () {
  'use strict';

  var SIZE = 9;
  var MINES = 10;
  var BEST_KEY = 'minesweeper-best-time';

  var boardEl = document.getElementById('board');
  var minesCountEl = document.getElementById('mines-count');
  var timerEl = document.getElementById('timer');
  var bestEl = document.getElementById('best-time');
  var flagToggleBtn = document.getElementById('flag-toggle');
  var newGameBtn = document.getElementById('new-game');
  var overlayEl = document.getElementById('overlay');
  var overlayEmojiEl = document.getElementById('overlay-emoji');
  var overlayTitleEl = document.getElementById('overlay-title');
  var overlayTextEl = document.getElementById('overlay-text');
  var overlayBestEl = document.getElementById('overlay-best');
  var playAgainBtn = document.getElementById('play-again');

  var cells = [];        // { el, mine, revealed, flagged, adjacent }
  var placed = false;    // mines placed after first reveal
  var over = false;
  var flags = 0;
  var revealedCount = 0;
  var seconds = 0;
  var timerId = null;
  var flagMode = false;
  var pressTimer = null; // long-press for touch flagging
  var longPressFired = false; // suppresses the synthetic click after a long-press flag
  var zenT = 0;             // 🧘 ZEN MODE timer (easter egg: type "zen")
  var zenIdx = 0;           // progress through the word "zen"

  function neighbors(i) {
    var r = Math.floor(i / SIZE), c = i % SIZE;
    var out = [];
    for (var dr = -1; dr <= 1; dr++) {
      for (var dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        var nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) out.push(nr * SIZE + nc);
      }
    }
    return out;
  }

  function placeMines(safeIndex) {
    var excluded = neighbors(safeIndex).concat([safeIndex]);
    var pool = [];
    for (var i = 0; i < SIZE * SIZE; i++) {
      if (excluded.indexOf(i) === -1) pool.push(i);
    }
    // Fisher-Yates partial shuffle
    for (var j = 0; j < MINES; j++) {
      var k = j + Math.floor(Math.random() * (pool.length - j));
      var t = pool[j]; pool[j] = pool[k]; pool[k] = t;
      cells[pool[j]].mine = true;
    }
    for (var m = 0; m < cells.length; m++) {
      if (cells[m].mine) continue;
      var count = 0;
      var ns = neighbors(m);
      for (var n = 0; n < ns.length; n++) if (cells[ns[n]].mine) count++;
      cells[m].adjacent = count;
    }
    placed = true;
  }

  function startTimer() {
    if (timerId) return;
    timerId = setInterval(function () {
      // BUG-MINE-3: only count time once mines are placed (i.e. after the
      // first reveal). The zen easter egg can start this timer pre-reveal to
      // drive its countdown; without this guard that idle time inflates the
      // game clock and can be saved as a bogus best time.
      if (placed) seconds = Math.min(seconds + 1, 999);
      timerEl.textContent = pad3(seconds);
      if (zenT > 0) {
        zenT -= 1;
        if (zenT <= 0) stopZen();
      }
    }, 1000);
  }

  // --- Easter egg: 🧘 ZEN MODE ---
  // Type "zen" mid-game and mines bloom into flowers for 15 seconds.
  var ZEN_DURATION = 15;
  var ZEN_WORD = ['z', 'e', 'n'];
  var ZEN_FLOWERS = ['\u{1F338}', '\u{1F33C}', '\u{1F337}', '\u{1F33B}', '\u{1F339}'];

  function zenActive() { return zenT > 0; }

  function floweryEmblem() {
    return ZEN_FLOWERS[Math.floor(Math.random() * ZEN_FLOWERS.length)];
  }

  function activateZen() {
    zenT = ZEN_DURATION;
    if (!timerId) startTimer(); // timer drives the zen countdown
    document.body.classList.add('zen-mode');
  }

  function stopZen() {
    zenT = 0;
    document.body.classList.remove('zen-mode');
    // If zen was armed before the first reveal, activateZen() started the
    // game clock early (to drive the countdown). Stop it again here so the
    // timer doesn't keep running before any mines are placed — otherwise it
    // would inflate the eventual best time and never stop until reset.
    // (The zen-expiry tick routes through stopZen too, so an expiry that
    // happens pre-reveal cleans up as well.)
    if (!placed) stopTimer();
  }

  function handleZenLetter(key) {
    if (typeof key !== 'string' || key.length !== 1 || !/^[a-z]$/.test(key)) return;
    if (key === ZEN_WORD[zenIdx]) {
      zenIdx += 1;
      if (zenIdx === ZEN_WORD.length) {
        zenIdx = 0;
        if (!zenActive() && !over) activateZen();
      }
    } else {
      zenIdx = key === ZEN_WORD[0] ? 1 : 0;
    }
  }

  document.addEventListener('keydown', function (e) {
    var t = e.target;
    var tag = t && t.tagName ? t.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
    if (e.key && e.key.length === 1) handleZenLetter(e.key.toLowerCase());
  });

  function stopTimer() {
    if (timerId) { clearInterval(timerId); timerId = null; }
  }

  function pad3(n) { return (n < 10 ? '00' : n < 100 ? '0' : '') + n; }

  function loadBest() {
    try {
      var v = parseInt(localStorage.getItem(BEST_KEY), 10);
      // Only accept a plausible record (the timer caps at 999, and a time
      // below 0 is impossible). Anything else is treated as no record so a
      // corrupt value can't permanently block the high score.
      return Number.isFinite(v) && v >= 0 && v <= 999 ? v : null;
    } catch (e) { return null; }
  }

  function renderBest() {
    var best = loadBest();
    bestEl.textContent = best === null ? '\u2014' : best + 's';
  }

  function updateMinesHud() {
    minesCountEl.textContent = String(MINES - flags);
  }

  function reveal(i) {
    var cell = cells[i];
    if (cell.revealed || cell.flagged || over) return;

    if (!placed) {
      placeMines(i);
      startTimer();
    }

    cell.revealed = true;
    cell.el.classList.add('revealed');
    revealedCount++;

    if (cell.mine) {
      if (zenT > 0) {
        // ZEN MODE: the mine blooms into a flower instead of exploding.
        // Undo the revealedCount bump above so the win check (which counts
        // only safe cells) stays exact — otherwise every bloomed mine
        // permanently inflates the count and the board can never be won.
        revealedCount--;
        cell.revealed = true;
        cell.el.classList.add('revealed', 'zen-pop');
        cell.el.textContent = floweryEmblem();
        return;
      }
      hitMine(i);
      return;
    }

    if (cell.adjacent > 0) {
      cell.el.textContent = String(cell.adjacent);
      cell.el.classList.add('n' + cell.adjacent);
    } else {
      var ns = neighbors(i);
      for (var n = 0; n < ns.length; n++) reveal(ns[n]);
    }

    if (revealedCount === SIZE * SIZE - MINES) win();
  }

  function toggleFlag(i) {
    var cell = cells[i];
    if (cell.revealed || over) return;
    cell.flagged = !cell.flagged;
    cell.el.classList.toggle('flagged', cell.flagged);
    cell.el.textContent = cell.flagged ? '\u{1F6A9}' : '';
    flags += cell.flagged ? 1 : -1;
    updateMinesHud();
  }

  // Chord (classic QoL): on a revealed number whose flagged neighbors equal
  // its value, reveal all remaining unflagged neighbors at once. Wrong flags
  // naturally explode through reveal() -> hitMine().
  function chord(i) {
    var cell = cells[i];
    if (!cell.revealed || over || cell.adjacent === 0) return;
    var ns = neighbors(i);
    var flagged = 0;
    for (var n = 0; n < ns.length; n++) if (cells[ns[n]].flagged) flagged++;
    if (flagged !== cell.adjacent) return;
    for (var n2 = 0; n2 < ns.length; n2++) {
      if (!cells[ns[n2]].flagged) reveal(ns[n2]);
      if (over) return; // stopped early if a chorded cell was a mine
    }
  }

  function hitMine(hitIndex) {
    over = true;
    stopTimer();
    cells[hitIndex].el.classList.add('mine-hit');
    for (var i = 0; i < cells.length; i++) {
      if (cells[i].mine && i !== hitIndex) {
        cells[i].el.classList.add('revealed', 'mine');
        cells[i].el.textContent = '\u{1F4A3}';
      }
    }
    overlayEmojiEl.textContent = '\u{1F4A5}';
    overlayTitleEl.textContent = 'Boom!';
    overlayTextEl.textContent = 'You hit a mine after ' + seconds + 's.';
    overlayBestEl.textContent = '';
    overlayEl.classList.remove('hidden');
    playAgainBtn.focus();
  }

  function win() {
    over = true;
    stopTimer();
    // Auto-flag remaining mines
    for (var i = 0; i < cells.length; i++) {
      if (cells[i].mine && !cells[i].flagged) {
        cells[i].flagged = true;
        cells[i].el.classList.add('flagged');
        cells[i].el.textContent = '\u{1F6A9}';
      }
    }
    flags = MINES;
    updateMinesHud();

    var best = loadBest();
    var isNewBest = best === null || seconds < best;
    if (isNewBest) {
      try { localStorage.setItem(BEST_KEY, String(seconds)); } catch (e) { /* ignore */ }
      renderBest();
    }
    overlayEmojiEl.textContent = '\u{1F3C6}';
    overlayTitleEl.textContent = 'Field Cleared!';
    overlayTextEl.textContent = 'Swept in ' + seconds + ' seconds.';
    overlayBestEl.textContent = isNewBest ? '\u2B50 New best time!' : 'Best: ' + best + 's';
    overlayEl.classList.remove('hidden');
    playAgainBtn.focus();
  }

  function buildBoard() {
    boardEl.innerHTML = '';
    cells = [];
    for (var i = 0; i < SIZE * SIZE; i++) {
      (function (idx) {
        var el = document.createElement('button');
        el.type = 'button';
        el.className = 'cell';
        el.setAttribute('aria-label', 'Hidden cell ' + (idx + 1));

        el.addEventListener('click', function () {
          // Swallow the synthetic click browsers fire after a touch that
          // already triggered a long-press flag, otherwise the flag
          // toggles twice and cancels itself out.
          if (longPressFired) { longPressFired = false; return; }
          if (flagMode) toggleFlag(idx);
          else if (cells[idx].revealed && cells[idx].adjacent > 0) chord(idx); // double-tap on touch
          else reveal(idx);
        });

        el.addEventListener('dblclick', function () { chord(idx); });
        el.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          // Some Android browsers fire contextmenu right after a long-press
          // flag; without this guard the flag toggles twice and cancels out.
          if (longPressFired) { longPressFired = false; return; }
          toggleFlag(idx);
        });

        // Long-press to flag on touch devices
        el.addEventListener('touchstart', function () {
          longPressFired = false;
          pressTimer = setTimeout(function () {
            pressTimer = null;
            longPressFired = true;
            toggleFlag(idx);
          }, 500);
        }, { passive: true });
        el.addEventListener('touchend', function () {
          if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
        });
        el.addEventListener('touchmove', function () {
          if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
          // If the long-press flag already fired but the finger then drags
          // away, the browser suppresses the synthetic click — so clear the
          // guard here, otherwise it stays stale and silently swallows the
          // user's next click on any cell. (Deliberately NOT reset on
          // touchend: the synthetic click fires after touchend and still
          // needs to be swallowed.)
          longPressFired = false;
        });
        // A cancelled touch (call, notification, gesture takeover) must also
        // abort the long-press flag, otherwise the timer fires on a cell the
        // user never actually pressed.
        el.addEventListener('touchcancel', function () {
          if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
          longPressFired = false;
        });

        boardEl.appendChild(el);
        cells.push({ el: el, mine: false, revealed: false, flagged: false, adjacent: 0 });
      })(i);
    }
  }

  function reset() {
    stopTimer();
    // Kill any pending long-press flag timer before the board is rebuilt,
    // otherwise it fires against the fresh cells array and flags a random
    // cell on the new game.
    if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
    longPressFired = false;
    placed = false;
    over = false;
    flags = 0;
    revealedCount = 0;
    seconds = 0;
    zenIdx = 0;
    stopZen();
    timerEl.textContent = '000';
    updateMinesHud();
    renderBest();
    overlayEl.classList.add('hidden');
    buildBoard();
  }

  flagToggleBtn.addEventListener('click', function () {
    flagMode = !flagMode;
    flagToggleBtn.setAttribute('aria-pressed', String(flagMode));
  });

  newGameBtn.addEventListener('click', reset);
  playAgainBtn.addEventListener('click', reset);

  // Test hooks for headless smoke tests.
  window.__minesweeper = {
    state: function () {
      return {
        over: over,
        placed: placed,
        zen: zenT,
        flags: flags,
        revealedCount: revealedCount,
        cells: cells.map(function (c) { return { mine: c.mine, revealed: c.revealed, flagged: c.flagged, adjacent: c.adjacent }; }),
      };
    },
    reveal: reveal,
    toggleFlag: toggleFlag,
    chord: chord,
    zen: function () { zenT = 0; activateZen(); },
    zenActive: zenActive,
    resetZen: stopZen,
    // Place mines on a known board (bypasses the first-click safe zone) so
    // tests can build deterministic setups.
    placeKnownBoard: function (mineSet) {
      for (var i = 0; i < cells.length; i++) {
        cells[i].mine = mineSet.indexOf(i) !== -1;
        cells[i].adjacent = 0;
      }
      for (var m = 0; m < cells.length; m++) {
        if (cells[m].mine) continue;
        var ns = neighbors(m);
        for (var n = 0; n < ns.length; n++) if (cells[ns[n]].mine) cells[m].adjacent++;
      }
      placed = true;
      for (var k = 0; k < cells.length; k++) {
        cells[k].el.classList.remove('revealed', 'flagged', 'mine', 'mine-hit');
        cells[k].el.textContent = '';
      }
    },
    reset: reset,
  };

  reset();
})();