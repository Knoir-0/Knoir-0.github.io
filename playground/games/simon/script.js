// Synth Echo — Simon-style sequence memory with Web Audio tones.
// Watch the pads flash, then repeat the melody. Each round adds a note
// and the tempo climbs. Best round in localStorage.
(function () {
  'use strict';

  var BEST_KEY = 'synthEchoBest';
  // Pentatonic-ish chord per pad (Hz): A3, C4, E4, A4 — always consonant.
  var FREQS = [220.0, 261.63, 329.63, 440.0];
  var START_INTERVAL = 620; // ms between flashes at round 1
  var MIN_INTERVAL = 240;

  var pads = [];
  var padEls = document.querySelectorAll('.pad');
  for (var p = 0; p < padEls.length; p++) pads.push(padEls[p]);

  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayText = document.getElementById('overlay-text');
  var overlayButton = document.getElementById('overlay-button');
  var scoreEl = document.getElementById('score');
  var bestEl = document.getElementById('best');
  var statusEl = document.getElementById('status');

  var state = 'idle'; // idle | showing | input | over
  var sequence = [];
  var inputPos = 0;
  var best = 0;
  var timers = [];

  var audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }

  function playTone(pad, ms, wrong) {
    ensureAudio();
    if (!audioCtx) return;
    var t = audioCtx.currentTime;
    var dur = ms / 1000;
    var osc = audioCtx.createOscillator();
    var gain = audioCtx.createGain();
    osc.type = wrong ? 'sawtooth' : 'sine';
    osc.frequency.value = wrong ? FREQS[pad] / 2 : FREQS[pad];
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  function loadBest() {
    try { return parseInt(localStorage.getItem(BEST_KEY), 10) || 0; } catch (e) { return 0; }
  }
  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) { /* private mode */ }
  }

  function later(fn, ms) {
    timers.push(setTimeout(fn, ms));
  }
  function clearTimers() {
    for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers = [];
  }

  function intervalFor(round) {
    return Math.max(MIN_INTERVAL, START_INTERVAL - (round - 1) * 28);
  }

  function lightPad(pad, ms, wrong) {
    pads[pad].classList.add(wrong ? 'wrong' : 'lit');
    playTone(pad, ms, wrong);
    later(function () {
      pads[pad].classList.remove('lit');
      pads[pad].classList.remove('wrong');
    }, ms);
  }

  function setStatus(text) {
    statusEl.textContent = text;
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

  function playSequence() {
    state = 'showing';
    setStatus('Watch');
    var interval = intervalFor(sequence.length);
    var flash = Math.min(380, interval - 120);
    sequence.forEach(function (pad, i) {
      later(function () { lightPad(pad, flash); }, 500 + i * interval);
    });
    later(function () {
      state = 'input';
      inputPos = 0;
      setStatus('Repeat');
    }, 500 + sequence.length * interval);
  }

  function nextRound() {
    sequence.push(Math.floor(Math.random() * 4));
    scoreEl.textContent = String(sequence.length);
    playSequence();
  }

  function startGame() {
    clearTimers();
    sequence = [];
    inputPos = 0;
    scoreEl.textContent = '0';
    hideOverlay();
    nextRound();
  }

  function gameOver(wrongPad) {
    state = 'over';
    setStatus('Over');
    lightPad(wrongPad, 500, true);
    var round = sequence.length;
    if (round > best) { best = round; saveBest(best); }
    bestEl.textContent = String(best);
    later(function () {
      showOverlay('Echo Lost', 'You matched ' + round + ' round' + (round === 1 ? '' : 's') +
        (round >= best && round > 0 ? ' — new best!' : '. Best: ' + best), 'Try Again');
    }, 700);
  }

  function pressPad(pad) {
    if (state !== 'input') return;
    if (pad === sequence[inputPos]) {
      lightPad(pad, 180);
      inputPos++;
      if (inputPos === sequence.length) {
        state = 'showing'; // lock input during the bonus beat
        setStatus('Nice');
        later(nextRound, 650);
      }
    } else {
      clearTimers();
      gameOver(pad);
    }
  }

  // ---------- Input ----------

  pads.forEach(function (el) {
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      pressPad(parseInt(el.getAttribute('data-pad'), 10));
    });
  });

  var KEY_TO_PAD = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 };
  document.addEventListener('keydown', function (e) {
    var pad = KEY_TO_PAD[e.code];
    if (pad === undefined) return;
    e.preventDefault();
    pressPad(pad);
  });

  overlayButton.addEventListener('click', function () {
    ensureAudio();
    startGame();
  });

  // ---------- Boot ----------

  best = loadBest();
  bestEl.textContent = String(best);
  setStatus('Ready');
})();