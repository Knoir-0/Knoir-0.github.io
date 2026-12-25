/* ==========================================================================
   Memory Match — script.js
   Multi-size cosmic pair-matching game with streak combos, fast-flip UX,
   one-shot Peek, keyboard grid navigation, star ratings, and Web Audio SFX.
   ========================================================================== */

(function () {
  'use strict';

  var ALL_SYMBOLS = [
    { icon: '🌟', name: 'Star' },
    { icon: '🚀', name: 'Rocket' },
    { icon: '🪐', name: 'Saturn' },
    { icon: '🌙', name: 'Moon' },
    { icon: '☄️', name: 'Comet' },
    { icon: '🛸', name: 'UFO' },
    { icon: '🌌', name: 'Galaxy' },
    { icon: '⚡', name: 'Bolt' },
    { icon: '🔮', name: 'Orb' },
    { icon: '💎', name: 'Gem' },
    { icon: '🌠', name: 'Meteor' },
    { icon: '🛰️', name: 'Probe' },
  ];

  var MODES = {
    '4x4': { pairs: 8,  cols: 4, key: 'memory-match-best' },
    '4x5': { pairs: 10, cols: 5, key: 'memory-match-best-4x5' },
    '6x4': { pairs: 12, cols: 6, key: 'memory-match-best-6x4' },
  };

  var MUTE_KEY = 'memory-match-muted';
  var MISMATCH_DELAY_MS = 700;
  var PEEK_DURATION_MS = 1300;

  // DOM
  var boardEl = document.getElementById('board');
  var movesEl = document.getElementById('moves');
  var timerEl = document.getElementById('timer');
  var streakEl = document.getElementById('streak');
  var bestEl = document.getElementById('best');
  var streakToastEl = document.getElementById('streak-toast');
  var peekBtn = document.getElementById('peek-btn');
  var restartBtn = document.getElementById('restart-btn');
  var muteBtn = document.getElementById('mute-btn');
  var modeBtns = document.querySelectorAll('[data-size]');
  var overlayEl = document.getElementById('victory-overlay');
  var victoryTitleEl = document.getElementById('victory-title');
  var victorySubtitleEl = document.getElementById('victory-subtitle');
  var statsGridEl = document.querySelector('.modal-stats');
  var victoryStarsEl = document.getElementById('victory-stars');
  var finalMovesEl = document.getElementById('final-moves');
  var finalTimeEl = document.getElementById('final-time');
  var finalAccuracyEl = document.getElementById('final-accuracy');
  var finalStreakEl = document.getElementById('final-streak');
  var newBestEl = document.getElementById('new-best');
  var playAgainBtn = document.getElementById('play-again');

  // State
  var modeKey = '4x4';
  var flipped = [];
  var mismatchPair = null;
  var mismatchTimer = null;
  var peekTimer = null;
  var peekUsed = false;
  var isPeeking = false;
  var moves = 0;
  var matches = 0;
  var streak = 0;
  var bestStreak = 0;
  var seconds = 0;
  var timerId = null;
  var won = false;
  var paused = false;
  var timerWasRunning = false;
  var muted = false;
  var cardElements = [];

  // --- Easter egg: 🫣 PEEKABOO ---
  // Type "peekaboo" anytime and the whole board does a surprise Peek,
  // free of charge (no +2 moves cost). Pure delight for keyboard explorers.
  var PEEKABOO_WORD = 'peekaboo';
  var typeBuf = '';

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

  function sfxFlip() {
    playTone(340, 0.05, 'sine', 0.05, 440);
  }

  function sfxMatch(st) {
    var base = 440 * Math.pow(1.08, Math.min(st - 1, 8));
    playTone(base, 0.1, 'triangle', 0.1, base * 1.25);
    setTimeout(function () { playTone(base * 1.5, 0.14, 'triangle', 0.1); }, 70);
  }

  function sfxMismatch() {
    playTone(230, 0.09, 'sawtooth', 0.05, 175);
  }

  function sfxWin() {
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
      setTimeout(function () { playTone(f, 0.2, 'triangle', 0.11); }, i * 85);
    });
  }

  // Helpers
  function shuffle(array) {
    var copy = array.slice();
    for (var i = copy.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function formatTime(totalSeconds) {
    var mins = Math.floor(totalSeconds / 60);
    var secs = totalSeconds % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function loadBest() {
    try {
      var raw = localStorage.getItem(MODES[modeKey].key);
      var parsed = parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function saveBest(moveCount) {
    try { localStorage.setItem(MODES[modeKey].key, String(moveCount)); } catch (e) { /* ignore */ }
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

  function renderBest() {
    var best = loadBest();
    bestEl.textContent = best !== null ? String(best) : '\u2014';
  }

  function updateStreakUI() {
    streakEl.textContent = streak > 0 ? streak + 'x' : '0';
    streakEl.classList.toggle('is-hot', streak >= 2);
  }

  function showStreakToast(st) {
    if (st < 2) return;
    streakToastEl.classList.remove('hidden');
    streakToastEl.textContent = st + 'x Streak!';
    streakToastEl.style.animation = 'none';
    void streakToastEl.offsetWidth;
    streakToastEl.style.animation = '';
  }

  function showPeekabooToast() {
    streakToastEl.textContent = '\u{1F92A} Peekaboo! Free peek!';
    streakToastEl.classList.remove('hidden');
    streakToastEl.style.animation = 'none';
    void streakToastEl.offsetWidth;
    streakToastEl.style.animation = '';
  }

  function startTimer() {
    if (timerId !== null) return;
    timerId = setInterval(function () {
      seconds += 1;
      timerEl.textContent = formatTime(seconds);
    }, 1000);
  }

  function stopTimer() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function clearPendingMismatch() {
    if (mismatchTimer !== null) {
      clearTimeout(mismatchTimer);
      mismatchTimer = null;
    }
    if (mismatchPair) {
      mismatchPair.forEach(function (card) {
        card.classList.remove('flipped', 'mismatch');
        card.setAttribute('aria-label', 'Hidden card');
      });
      mismatchPair = null;
    }
  }

  function createCard(item, index) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card';
    btn.dataset.symbol = item.icon;
    btn.dataset.name = item.name;
    btn.dataset.index = String(index);
    btn.setAttribute('aria-label', 'Hidden card');

    btn.innerHTML =
      '<span class="card-inner">' +
        '<span class="card-face card-back" aria-hidden="true">&#10022;</span>' +
        '<span class="card-face card-front" aria-hidden="true">' + item.icon + '</span>' +
      '</span>';

    btn.addEventListener('click', function () {
      onCardClick(btn);
    });
    return btn;
  }

  function onCardClick(card) {
    if (isPeeking || won || paused) return;
    if (card.classList.contains('matched')) return;

    // Smart fast-flip: clicking a 3rd card closes an open mismatch immediately
    if (mismatchPair) {
      if (mismatchPair.indexOf(card) !== -1) return;
      clearPendingMismatch();
    }

    if (card.classList.contains('flipped')) return;

    startTimer();
    card.classList.add('flipped');
    card.setAttribute('aria-label', card.dataset.name + ' — revealed');
    flipped.push(card);
    sfxFlip();

    if (flipped.length < 2) return;

    moves += 1;
    movesEl.textContent = String(moves);

    var a = flipped[0];
    var b = flipped[1];
    flipped = [];

    if (a.dataset.symbol === b.dataset.symbol) {
      a.classList.remove('flipped');
      b.classList.remove('flipped');
      a.classList.add('matched');
      b.classList.add('matched');
      a.setAttribute('aria-label', a.dataset.name + ' — matched');
      b.setAttribute('aria-label', b.dataset.name + ' — matched');

      matches += 1;
      streak += 1;
      if (streak > bestStreak) bestStreak = streak;
      updateStreakUI();
      showStreakToast(streak);
      sfxMatch(streak);

      if (matches === MODES[modeKey].pairs) {
        onVictory();
      }
    } else {
      streak = 0;
      updateStreakUI();
      a.classList.add('mismatch');
      b.classList.add('mismatch');
      mismatchPair = [a, b];
      sfxMismatch();

      mismatchTimer = setTimeout(function () {
        clearPendingMismatch();
      }, MISMATCH_DELAY_MS);
    }
  }

  function triggerPeek(free) {
    if (peekUsed || isPeeking || won || paused) return;
    var isFree = free === true;
    clearPendingMismatch();
    // Flip back any single uncompleted open card cleanly
    flipped.forEach(function (c) {
      c.classList.remove('flipped');
      c.setAttribute('aria-label', 'Hidden card');
    });
    flipped = [];

    isPeeking = true;
    peekUsed = true; // the peekaboo peek consumes the one-per-game peek, but costs no moves
    if (!isFree) {
      moves += 2;
      movesEl.textContent = String(moves);
    }
    peekBtn.disabled = true; // stays disabled while peeking (and forever if used)
    startTimer();
    sfxFlip();
    if (isFree) showPeekabooToast();

    cardElements.forEach(function (c) {
      if (!c.classList.contains('matched')) c.classList.add('peeking');
    });

    peekTimer = setTimeout(function () {
      cardElements.forEach(function (c) { c.classList.remove('peeking'); });
      isPeeking = false;
      peekTimer = null;
    }, PEEK_DURATION_MS);
  }

  function computeStars(moveCount, pairCount) {
    if (moveCount <= Math.ceil(pairCount * 1.5)) return 3;
    if (moveCount <= Math.ceil(pairCount * 2.1)) return 2;
    return 1;
  }

  // --- Pause (FR8) ---
  // Timer-based pause: stopTimer() freezes the clock entirely. The 700ms
  // mismatchTimer / 1300ms peekTimer are wall-clock and intentionally NOT
  // frozen — pausing is instant, and an in-flight reveal resolving behind
  // the overlay is harmless. blur also clears any pending mismatch pair.
  function pause() {
    if (won || paused) return;
    paused = true;
    timerWasRunning = timerId !== null;
    stopTimer();
    clearPendingMismatch();
    victoryTitleEl.textContent = 'Paused';
    victorySubtitleEl.textContent = 'Take your time — the timer is frozen. Press Escape or P to resume.';
    if (statsGridEl) statsGridEl.classList.add('hidden');
    victoryStarsEl.classList.add('hidden');
    newBestEl.classList.add('hidden');
    playAgainBtn.textContent = 'Resume';
    overlayEl.classList.remove('hidden');
    playAgainBtn.focus();
  }

  function resume() {
    if (!paused) return;
    paused = false;
    victoryTitleEl.textContent = 'Constellation Complete!';
    victorySubtitleEl.textContent = 'All pairs matched across the cosmos.';
    if (statsGridEl) statsGridEl.classList.remove('hidden');
    victoryStarsEl.classList.remove('hidden');
    playAgainBtn.textContent = 'Play Again';
    overlayEl.classList.add('hidden');
    if (!won && timerWasRunning) startTimer();
  }

  function togglePause() {
    if (won) return;
    if (paused) resume();
    else pause();
  }

  function onVictory() {
    won = true;
    paused = false;
    stopTimer();
    peekBtn.disabled = true;
    sfxWin();

    var pairCount = MODES[modeKey].pairs;
    var stars = computeStars(moves, pairCount);
    var starStr = '';
    for (var s = 0; s < 3; s++) starStr += s < stars ? '\u2605' : '\u2606';
    victoryStarsEl.textContent = starStr;

    var accuracy = moves > 0 ? Math.min(100, Math.round((pairCount / moves) * 100)) : 100;
    finalMovesEl.textContent = String(moves);
    finalTimeEl.textContent = formatTime(seconds);
    finalAccuracyEl.textContent = accuracy + '%';
    finalStreakEl.textContent = Math.max(1, bestStreak) + 'x';

    var prevBest = loadBest();
    var isNewBest = prevBest === null || moves < prevBest;
    if (isNewBest) {
      saveBest(moves);
      renderBest();
    }
    newBestEl.classList.toggle('hidden', !isNewBest);

    setTimeout(function () {
      overlayEl.classList.remove('hidden');
      playAgainBtn.focus();
    }, 320);
  }

  function setMode(nextKey) {
    if (!MODES[nextKey] || modeKey === nextKey) return;
    modeKey = nextKey;
    modeBtns.forEach(function (btn) {
      var active = btn.dataset.size === modeKey;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    init();
  }

  function init() {
    stopTimer();
    clearPendingMismatch();
    if (peekTimer !== null) {
      clearTimeout(peekTimer);
      peekTimer = null;
    }

    flipped = [];
    peekUsed = false;
    isPeeking = false;
    moves = 0;
    matches = 0;
    streak = 0;
    bestStreak = 0;
    seconds = 0;
    won = false;
    paused = false;
    timerWasRunning = false;
    typeBuf = '';

    movesEl.textContent = '0';
    timerEl.textContent = '0:00';
    updateStreakUI();
    renderBest();
    peekBtn.disabled = false;
    streakToastEl.classList.add('hidden');
    overlayEl.classList.add('hidden');
    victoryTitleEl.textContent = 'Constellation Complete!';
    victorySubtitleEl.textContent = 'All pairs matched across the cosmos.';
    if (statsGridEl) statsGridEl.classList.remove('hidden');
    victoryStarsEl.classList.remove('hidden');
    playAgainBtn.textContent = 'Play Again';

    var cfg = MODES[modeKey];
    boardEl.className = 'board board--' + modeKey;
    var pool = ALL_SYMBOLS.slice(0, cfg.pairs);
    var deck = shuffle(pool.concat(pool));

    boardEl.innerHTML = '';
    cardElements = [];
    deck.forEach(function (item, idx) {
      var el = createCard(item, idx);
      boardEl.appendChild(el);
      cardElements.push(el);
    });
  }

  // Keyboard navigation + shortcuts
  document.addEventListener('keydown', function (e) {
    if (e.repeat) return; // ignore OS key repeat (BUG-MEM-1)

    // Pause toggle (FR8). Bare 'p' is reserved for the PEEKABOO egg word,
    // so only uppercase P toggles pause; Escape always does. Checked before
    // the letter buffer so it is never consumed by the egg path.
    if (e.key === 'Escape' || e.key === 'P') {
      togglePause();
      return;
    }

    if (e.key === 'm' || e.key === 'M') {
      toggleMute();
      return;
    }
    if (e.key === 'r' || e.key === 'R') {
      init();
      return;
    }

    // While paused, all other keys are inert — egg letters are ignored and
    // NOT consumed (typing 'peekaboo' after resume still works).
    if (paused) return;

    // --- Easter egg: 🫣 PEEKABOO (word tracking) ---
    // Letter keys only, and only while the game is still going.
    if (!won && typeof e.key === 'string' && e.key.length === 1 && /[a-z]/i.test(e.key)) {
      var letter = e.key.toLowerCase();
      typeBuf += letter;
      if (typeBuf.length > PEEKABOO_WORD.length) typeBuf = typeBuf.slice(-PEEKABOO_WORD.length);
      if (typeBuf === PEEKABOO_WORD) {
        typeBuf = '';
        triggerPeek(true);
      }
    }

    // Arrow navigation across cards
    var active = document.activeElement;
    if (active && active.classList && active.classList.contains('card')) {
      var idx = parseInt(active.dataset.index, 10);
      var cols = MODES[modeKey].cols;
      var total = cardElements.length;
      var nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % total;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + total) % total;
      else if (e.key === 'ArrowDown') nextIdx = (idx + cols < total) ? idx + cols : -1;
      else if (e.key === 'ArrowUp') nextIdx = (idx - cols >= 0) ? idx - cols : -1;

      if (nextIdx >= 0) {
        e.preventDefault();
        cardElements[nextIdx].focus();
      }
    }
  });

  modeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      setMode(btn.dataset.size);
      btn.blur();
    });
  });

  peekBtn.addEventListener('click', function () {
    triggerPeek();
    peekBtn.blur();
  });

  restartBtn.addEventListener('click', function () {
    init();
    restartBtn.blur();
  });

  muteBtn.addEventListener('click', function () {
    toggleMute();
    muteBtn.blur();
  });

  // Auto-pause when the window loses focus mid-round (FR8). No-op after win.
  window.addEventListener('blur', function () {
    if (!won && !paused) pause();
  });

  playAgainBtn.addEventListener('click', function () {
    if (paused) resume();
    else init();
    playAgainBtn.blur();
  });

  // Test hook
  window.__memoryMatch = {
    state: function () {
      return {
        mode: modeKey,
        pairs: MODES[modeKey].pairs,
        moves: moves,
        matches: matches,
        streak: streak,
        bestStreak: bestStreak,
        won: won,
        paused: paused,
        peekUsed: peekUsed,
        muted: muted,
        best: loadBest(),
      };
    },
    cards: function () {
      return cardElements.map(function (el, idx) {
        return {
          index: idx,
          symbol: el.dataset.symbol,
          name: el.dataset.name,
          matched: el.classList.contains('matched'),
          flipped: el.classList.contains('flipped'),
        };
      });
    },
    clickCard: function (idx) {
      if (cardElements[idx]) cardElements[idx].click();
    },
    setMode: setMode,
    peek: triggerPeek,
    restart: init,
    pause: pause,
    resume: resume,
    togglePause: togglePause,
    isPaused: function () { return paused; },
    typeBuf: function () { return typeBuf; },
    toggleMute: toggleMute,
  };

  loadMute();
  init();
})();