// Playground Arcade — launcher.js
// Compact-grid filtering: genre chips + free-text search.
// Progressive enhancement only — all game cards render without JS.
(function () {
  'use strict';

  var search = document.getElementById('game-search');
  var chips = Array.prototype.slice.call(document.querySelectorAll('.filter-chip'));
  var cards = Array.prototype.slice.call(document.querySelectorAll('.game-card[data-genre]'));
  var empty = document.getElementById('grid-empty');
  if (!search || !cards.length) return;

  var activeGenre = 'all';

  function applyFilter() {
    var q = search.value.trim().toLowerCase();
    var visible = 0;
    cards.forEach(function (card) {
      var genreOk = activeGenre === 'all' || card.getAttribute('data-genre') === activeGenre;
      // Search title, genre, and (hidden) description text.
      var textOk = !q || (card.textContent + ' ' + card.getAttribute('data-genre')).toLowerCase().indexOf(q) !== -1;
      var show = genreOk && textOk;
      card.hidden = !show;
      if (show) visible++;
    });
    if (empty) empty.hidden = visible > 0;
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      activeGenre = chip.getAttribute('data-genre');
      chips.forEach(function (c) {
        var on = c === chip;
        c.classList.toggle('is-active', on);
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      applyFilter();
    });
  });

  search.addEventListener('input', applyFilter);
  search.addEventListener('search', applyFilter); // native clear button in some browsers

  // Press "/" anywhere to jump to search (like a command palette).
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && document.activeElement !== search) {
      e.preventDefault();
      search.focus();
    }
  });

  // ===== 🎲 Surprise Me: pick a random game among the visible ones =====
  function pickRandom(list) {
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  }

  var surpriseBtn = document.getElementById('surprise-me');
  if (surpriseBtn) {
    surpriseBtn.addEventListener('click', function () {
      var visible = cards.filter(function (c) { return !c.hidden; });
      var pick = pickRandom(visible);
      if (!pick) return;
      var art = pick.querySelector('.game-card-art');
      if (art && art.animate) {
        // little dice-roll wiggle before we navigate
        art.animate(
          [{ transform: 'rotate(0deg)' }, { transform: 'rotate(-8deg)' },
           { transform: 'rotate(8deg)' }, { transform: 'rotate(0deg)' }],
          { duration: 320, iterations: 1 }
        );
      }
      setTimeout(function () {
        var go = window.__launcher && window.__launcher.navigate
          ? window.__launcher.navigate
          : function (href) { window.location.href = href; };
        go(pick.getAttribute('href'));
      }, 180);
    });
  }

  // Test hook (harmless in normal use).
  window.__launcher = {
    pickRandom: pickRandom,
    navigate: null, // smoke tests may stub: navigate(href) { ... }
  };

  // ===== Secret: Party Mode =====
  // Enter the Konami code (↑↑↓↓←→←→ B A) and the tiles start dancing.
  // Enter it again (or press Escape) to stop the party.
  var KONAMI = [
    'arrowup', 'arrowup', 'arrowdown', 'arrowdown',
    'arrowleft', 'arrowright', 'arrowleft', 'arrowright', 'b', 'a',
  ];
  var konamiPos = 0;
  var partyTimer = null;
  var footerNote = document.querySelector('.arcade-footer p');
  var footerPlain = footerNote ? footerNote.textContent : '';

  function showPartyToast() {
    var toast = document.createElement('div');
    toast.className = 'party-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = '\u{1F579} PARTY MODE — the tiles are dancing!';
    document.body.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 2600);
  }

  function setParty(on) {
    document.body.classList.toggle('party-mode', on);
    if (footerNote) {
      footerNote.textContent = on
        ? 'You found it. The tiles were dancing all along.'
        : footerPlain;
    }
    if (partyTimer) { clearTimeout(partyTimer); partyTimer = null; }
    if (on) {
      showPartyToast();
      partyTimer = setTimeout(function () { setParty(false); }, 12000);
    }
  }

  // ===== Secret #3: Gravity Flip =====
  // Enter the Konami code while the party is still raging and the tiles
  // stop dancing... and start floating. Physics has left the building.
  var gravityTimer = null;

  function showGravityToast() {
    var toast = document.createElement('div');
    toast.className = 'party-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = '\u{1FA90} GRAVITY MODE — the tiles have left the building!';
    document.body.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 2600);
  }

  function setGravity(on) {
    document.body.classList.toggle('gravity-mode', on);
    if (footerNote) {
      footerNote.textContent = on
        ? 'You found it. Sir Isaac would like a word.'
        : footerPlain;
    }
    if (gravityTimer) { clearTimeout(gravityTimer); gravityTimer = null; }
    if (on) {
      showGravityToast();
      gravityTimer = setTimeout(function () { setGravity(false); }, 12000);
    }
  }

  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.key === 'Escape' &&
        (document.body.classList.contains('party-mode') || document.body.classList.contains('gravity-mode'))) {
      if (document.body.classList.contains('party-mode')) setParty(false);
      if (document.body.classList.contains('gravity-mode')) setGravity(false);
      return;
    }
    var key = e.key.toLowerCase();
    if (key === KONAMI[konamiPos]) {
      konamiPos++;
      if (konamiPos === KONAMI.length) {
        konamiPos = 0;
        if (document.body.classList.contains('party-mode')) {
          // Interrupt the party with a gravity flip.
          setParty(false);
          setGravity(true);
        } else {
          setParty(!document.body.classList.contains('gravity-mode'));
        }
      }
    } else {
      konamiPos = key === KONAMI[0] ? 1 : 0;
    }
  });

  // ===== Secret #2: Title Tap =====
  // Click the big "Playground Arcade" title 5 times (within 3s between clicks)
  // and the title goes full rainbow. Some people just want to watch it shine.
  var titleEl = document.querySelector('.arcade-title');
  if (titleEl) {
    var titleClicks = 0;
    var titleTimer = null;
    var rainbowTimer = null;
    titleEl.addEventListener('click', function () {
      titleClicks++;
      if (titleTimer) clearTimeout(titleTimer);
      titleTimer = setTimeout(function () { titleClicks = 0; }, 3000);
      if (titleClicks < 5) return;
      titleClicks = 0;
      document.body.classList.add('title-rainbow');
      var toast = document.createElement('div');
      toast.className = 'party-toast';
      toast.setAttribute('role', 'status');
      toast.textContent = '\u{1F308} RAINBOW MODE — you clicked a title. Magnificent.';
      document.body.appendChild(toast);
      setTimeout(function () { toast.remove(); }, 2600);
      if (rainbowTimer) clearTimeout(rainbowTimer);
      rainbowTimer = setTimeout(function () {
        document.body.classList.remove('title-rainbow');
      }, 6000);
    });
    // Test hook for smoke-launcher.js
    window.__launcher.titleClicks = function () { return titleClicks; };
    window.__launcher.setGravity = function (on) { setGravity(!!on); };
    window.__launcher.setBodyRainbow = function (on) {
      document.body.classList.toggle('title-rainbow', !!on);
    };
  }

  console.info('%c\u{1F579} psst — try the Konami code on this page.', 'color:#4de3ff');
})();