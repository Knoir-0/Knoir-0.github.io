/* ==========================================================================
   Memory Match — script.js
   4x4 pair-matching game. Vanilla JS, no dependencies.
   ========================================================================== */
(function () {
  'use strict';

  var EMOJIS = ['\u{1F31F}', '\u{1F680}', '\u{1FA90}', '\u2604\uFE0F', '\u{1F30C}', '\u{1F319}', '\u2728', '\u{1F6F0}\uFE0F'];
  var BEST_KEY = 'memory-match-best';

  var boardEl = document.getElementById('board');
  var movesEl = document.getElementById('moves');
  var matchesEl = document.getElementById('matches');
  var timerEl = document.getElementById('timer');
  var bestEl = document.getElementById('best');
  var overlayEl = document.getElementById('overlay');
  var overlayTextEl = document.getElementById('overlay-text');
  var overlayBestEl = document.getElementById('overlay-best');
  var playAgainBtn = document.getElementById('play-again');

  var first = null;        // first flipped card element
  var lock = false;        // input lock during mismatch reveal
  var moves = 0;
  var matched = 0;
  var seconds = 0;
  var timerId = null;
  var started = false;

  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function formatTime(s) {
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function loadBest() {
    try {
      var v = parseInt(localStorage.getItem(BEST_KEY), 10);
      return isNaN(v) ? null : v;
    } catch (e) { return null; }
  }

  function saveBest(mv) {
    try { localStorage.setItem(BEST_KEY, String(mv)); } catch (e) { /* ignore */ }
  }

  function renderBest() {
    var best = loadBest();
    bestEl.textContent = best === null ? '\u2014' : best + ' moves';
  }

  function startTimer() {
    if (started) return;
    started = true;
    timerId = setInterval(function () {
      seconds++;
      timerEl.textContent = formatTime(seconds);
    }, 1000);
  }

  function stopTimer() {
    if (timerId) { clearInterval(timerId); timerId = null; }
  }

  function updateHud() {
    movesEl.textContent = String(moves);
    matchesEl.textContent = matched / 2 + ' / ' + (EMOJIS.length);
  }

  function onCardClick(card) {
    if (lock) return;
    if (card.classList.contains('flipped') || card.classList.contains('matched')) return;

    startTimer();
    card.classList.add('flipped');

    if (first === null) {
      first = card;
      return;
    }

    // Second card of the pair attempt
    moves++;
    var a = first, b = card;
    first = null;

    if (a.dataset.emoji === b.dataset.emoji) {
      a.classList.add('matched');
      b.classList.add('matched');
      a.classList.remove('flipped');
      b.classList.remove('flipped');
      matched += 2;
      updateHud();
      if (matched === EMOJIS.length * 2) win();
    } else {
      lock = true;
      updateHud();
      setTimeout(function () {
        a.classList.remove('flipped');
        b.classList.remove('flipped');
        lock = false;
      }, 800);
    }
  }

  function win() {
    stopTimer();
    var best = loadBest();
    var isNewBest = best === null || moves < best;
    if (isNewBest) {
      saveBest(moves);
      renderBest();
    }
    overlayTextEl.textContent = 'Cleared in ' + moves + ' moves and ' + formatTime(seconds) + '.';
    overlayBestEl.textContent = isNewBest
      ? '\u{1F3C6} New best!'
      : 'Best: ' + best + ' moves';
    overlayEl.classList.remove('hidden');
    playAgainBtn.focus();
  }

  function buildBoard() {
    boardEl.innerHTML = '';
    var deck = shuffle(EMOJIS.concat(EMOJIS).slice());
    deck.forEach(function (emoji) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'card';
      card.dataset.emoji = emoji;
      card.setAttribute('aria-label', 'Hidden card');
      card.innerHTML =
        '<span class="card-inner">' +
          '<span class="card-face card-back" aria-hidden="true">?</span>' +
          '<span class="card-face card-front" aria-hidden="true">' + emoji + '</span>' +
        '</span>';
      card.addEventListener('click', function () { onCardClick(card); });
      boardEl.appendChild(card);
    });
  }

  function reset() {
    stopTimer();
    first = null;
    lock = false;
    moves = 0;
    matched = 0;
    seconds = 0;
    started = false;
    timerEl.textContent = '0:00';
    updateHud();
    renderBest();
    overlayEl.classList.add('hidden');
    buildBoard();
  }

  playAgainBtn.addEventListener('click', reset);
  reset();
})();