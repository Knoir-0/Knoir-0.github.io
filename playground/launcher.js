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
})();