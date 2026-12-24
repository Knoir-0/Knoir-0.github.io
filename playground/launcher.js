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

  // ===== Secret #4: The Rubber Duck =====
  // Type "quack" into the search box and a duck paddles across the page.
  // Click the duck as many times as you like — it always quacks back.
  function summonDuck() {
    if (document.querySelector('.duck-rider')) return;
    var duck = document.createElement('div');
    duck.className = 'duck-rider';
    duck.setAttribute('role', 'img');
    duck.setAttribute('aria-label', 'rubber duck');
    duck.textContent = '\uD83E\uDD86';
    document.body.appendChild(duck);
    duck.addEventListener('animationend', function () { duck.remove(); });
    duck.addEventListener('click', function () {
      var toast = document.createElement('div');
      toast.className = 'party-toast';
      toast.setAttribute('role', 'status');
      toast.textContent = '\uD83E\uDD86 Quack.';
      document.body.appendChild(toast);
      setTimeout(function () { toast.remove(); }, 1600);
    });
    // Test hook (harmless in normal use).
    window.__launcher.duck = function () { return !!document.querySelector('.duck-rider'); };
  }
  function maybeSummonDuck() {
    if (search && search.value.trim().toLowerCase() === 'quack') summonDuck();
  }
  if (search) {
    search.addEventListener('input', maybeSummonDuck);
    search.addEventListener('search', maybeSummonDuck); // native clear button in some browsers
  }

  // ===== Secret #9: sudo — launch the rocket 🚀 =====
  // Type "sudo" into the search box (with great power comes great
  // responsibility) and a rocket blasts off from the bottom of the page.
  // Click it for a status report. The search box stays out of the way.
  var rocketLaunches = 0;
  function launchRocket() {
    var rocket = document.createElement('div');
    rocket.className = 'rocket-rider';
    rocket.setAttribute('role', 'button');
    rocket.setAttribute('aria-label', 'rocket');
    rocket.textContent = '\uD83D\uDE80';
    var dur = 2600 + Math.random() * 900;
    rocket.style.setProperty('--dur', dur.toFixed(2) + 'ms');
    rocket.addEventListener('animationend', function () { rocket.remove(); });
    rocket.addEventListener('click', function () {
      lightsOutToast('\uD83D\uDE80 Boosters: nominal.');
      rocket.remove();
    });
    document.body.appendChild(rocket);
    rocketLaunches++;
  }
  function maybeLaunchRocket() {
    if (search && search.value.trim().toLowerCase() === 'sudo') {
      launchRocket();
      search.value = ''; // liftoff clears the pad
      applyFilter();
    }
  }
  if (search) {
    search.addEventListener('input', maybeLaunchRocket);
    // Test hook (harmless in normal use).
    window.__launcher.rocket = function () { return !!document.querySelector('.rocket-rider'); };
    window.__launcher.launchRocket = launchRocket;
  }

  // ===== Secret #10: cat — let the cat in 🐈 =====
  // Type "cat" into the search box and a cat strolls across the page. It
  // knocks one game card over along the way (they were asking for it).
  // Click the cat for a status report. The card rights itself eventually.
  function maybeCat() {
    if (!search || search.value.trim().toLowerCase() !== 'cat') return;
    if (document.querySelector('.cat-rider')) return; // one cat at a time
    search.value = ''; // the cat does not read search results
    applyFilter();
    catWalk();
  }

  function catWalk() {
    var cat = document.createElement('div');
    cat.className = 'cat-rider';
    cat.setAttribute('role', 'button');
    cat.setAttribute('aria-label', 'cat');
    cat.textContent = '\uD83D\uDC08';
    var dur = 5.2 + Math.random() * 1.6;
    cat.style.setProperty('--dur', dur.toFixed(2) + 's');

    cat.addEventListener('click', function () {
      lightsOutToast('\uD83D\uDC3E Meow.');
      knockCardOver();
    });

    // Mid-stroll, the cat swipes at a card. Cats must cause chaos.
    setTimeout(function () {
      if (document.contains(cat)) knockCardOver();
    }, Math.round(dur * 450));

    cat.addEventListener('animationend', function () { cat.remove(); });
    // Safety net: if reduced-motion kills the animation (no animationend),
    // the cat still leaves the page.
    setTimeout(function () { cat.remove(); }, Math.round(dur * 1000) + 600);
    document.body.appendChild(cat);
  }

  function knockCardOver() {
    var visible = cards.filter(function (c) { return !c.hidden; });
    var target = pickRandom(visible);
    if (!target) return;
    target.classList.remove('card-knocked');
    void target.offsetWidth; // restart the animation
    target.classList.add('card-knocked');
    setTimeout(function () { target.classList.remove('card-knocked'); }, 1400);
    lightsOutToast('\uD83D\uDC3E The card was asking for it.');
  }

  if (search) {
    search.addEventListener('input', maybeCat);
    // Test hooks (harmless in normal use).
    window.__launcher.cat = function () { return !!document.querySelector('.cat-rider'); };
    window.__launcher.catWalk = catWalk;
  }

  // ===== Secret #11: cookie — take a bite 🍪 =====
  // Type "cookie" into the search box and a fresh cookie appears. Click it
  // to take a bite (crumbs fly). Three bites and it crumbles to dust.
  var COOKIE_NIBBLES = [
    '\uD83C\uDF6A Crunch.',
    '\uD83C\uDF6A Nom nom.',
    '\uD83C\uDF6A Almost gone...',
  ];

  function maybeCookie() {
    if (!search || search.value.trim().toLowerCase() !== 'cookie') return;
    if (document.querySelector('.cookie-rider')) return; // one cookie at a time
    search.value = ''; // the cookie is not a search query
    applyFilter();
    cookieSpawn();
  }

  function cookieSpawn() {
    var cookie = document.createElement('div');
    cookie.className = 'cookie-rider';
    cookie.setAttribute('role', 'button');
    cookie.setAttribute('aria-label', 'cookie');
    cookie.textContent = '\uD83C\uDF6A';
    var bites = 0;

    function scatterCrumbs() {
      for (var i = 0; i < 4; i++) {
        var crumb = document.createElement('span');
        crumb.className = 'cookie-crumb';
        crumb.style.setProperty('--dx', (Math.random() * 80 - 40).toFixed(0) + 'px');
        crumb.style.setProperty('--dy', (-(Math.random() * 50 + 10)).toFixed(0) + 'px');
        cookie.appendChild(crumb);
        (function (el) { setTimeout(function () { el.remove(); }, 750); })(crumb);
      }
    }

    function crumble() {
      cookie.classList.add('cookie-crumbled');
      lightsOutToast('\uD83C\uDF6A It was delicious.');
      setTimeout(function () { cookie.remove(); }, 600);
    }

    cookie.addEventListener('click', function () {
      if (bites >= 3) return;
      bites++;
      scatterCrumbs();
      cookie.style.transform = 'translateX(-50%) scale(' + (1 - bites * 0.22).toFixed(2) + ')';
      if (bites >= 3) { crumble(); return; }
      lightsOutToast(COOKIE_NIBBLES[bites - 1]);
    });

    // Safety net: the cookie only stays fresh for so long.
    setTimeout(function () { if (document.contains(cookie)) cookie.remove(); }, 12000);

    document.body.appendChild(cookie);
  }

  if (search) {
    search.addEventListener('input', maybeCookie);
    // Test hooks (harmless in normal use).
    window.__launcher.cookie = function () { return !!document.querySelector('.cookie-rider'); };
    window.__launcher.cookieSpawn = cookieSpawn;
  }

  // ===== Secret #12: magic — make it rain confetti 🪄 =====
  // Type "magic" into the search box and a storm of confetti falls from the
  // top of the page. The wand does not filter games; it just celebrates.
  var CONFETTI_COLORS = ['#ff6bcb', '#4de3ff', '#ffe066', '#7af25c', '#b48bff', '#ff9f5f'];

  function confettiStorm() {
    // Respect reduced motion: a quiet sparkle instead of a storm.
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      lightsOutToast('\u2728 Poof. (The confetti sat this one out.)');
      return;
    }
    var layer = document.createElement('div');
    layer.className = 'magic-confetti';
    layer.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 26; i++) {
      var piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.setProperty('--left', (Math.random() * 100).toFixed(1) + 'vw');
      piece.style.setProperty('--dur', (1.8 + Math.random() * 1.4).toFixed(2) + 's');
      piece.style.setProperty('--delay', (Math.random() * 0.6).toFixed(2) + 's');
      piece.style.setProperty('--drift', (Math.random() * 240 - 120).toFixed(0) + 'px');
      piece.style.setProperty('--rot', (360 + Math.random() * 540).toFixed(0) + 'deg');
      piece.style.setProperty('--color', CONFETTI_COLORS[i % CONFETTI_COLORS.length]);
      layer.appendChild(piece);
    }
    document.body.appendChild(layer);
    lightsOutToast('\uD83E\uDE84 Make a wish.');
    // Safety net: the layer cleans itself up once the storm has passed.
    setTimeout(function () { layer.remove(); }, 4200);
  }

  function maybeMagic() {
    if (!search || search.value.trim().toLowerCase() !== 'magic') return;
    search.value = ''; // the wand does not filter games
    applyFilter();
    confettiStorm();
  }

  if (search) {
    search.addEventListener('input', maybeMagic);
    // Test hooks (harmless in normal use).
    window.__launcher.magic = function () { return !!document.querySelector('.magic-confetti'); };
    window.__launcher.confettiStorm = confettiStorm;
  }

  // ===== Secret #13: dog — a good boy trots by 🐶 =====
  // Type "dog" into the search box and a puppy trots across the page. Click
  // him and he happily drops a bone. He only stops for treats and naps —
  // he's gone in a few seconds either way.
  var BARK_LINES = [
    '\uD83D\uDC36 Woof!',
    '\uD83D\uDC36 *happy tail wiggles*',
    '\uD83D\uDC36 Boof. (He means it.)',
  ];

  function dogTrot() {
    if (document.querySelector('.dog-rider')) return; // one dog at a time
    var dog = document.createElement('div');
    dog.className = 'dog-rider';
    dog.setAttribute('role', 'button');
    dog.setAttribute('aria-label', 'dog');
    dog.textContent = '\uD83D\uDC36';
    var dur = 5.4 + Math.random() * 1.4;
    dog.style.setProperty('--dur', dur.toFixed(2) + 's');
    var barks = 0;

    dog.addEventListener('click', function () {
      lightsOutToast(BARK_LINES[barks % BARK_LINES.length]);
      barks++;
      for (var i = 0; i < 3; i++) {
        var bone = document.createElement('span');
        bone.className = 'bone-drop';
        bone.textContent = '\uD83E\uDDF4';
        bone.style.setProperty('--dx', (Math.random() * 70 - 35).toFixed(0) + 'px');
        bone.style.setProperty('--delay', (i * 0.08).toFixed(2) + 's');
        dog.appendChild(bone);
        (function (el) { setTimeout(function () { el.remove(); }, 1100); })(bone);
      }
    });

    document.body.appendChild(dog);
    // Safety net: the dog trots off (animation end) and never overstay.
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(function () { if (document.contains(dog)) dog.remove(); },
      (reduced ? 4000 : (dur + 1) * 1000));
  }

  function maybeDog() {
    if (!search || search.value.trim().toLowerCase() !== 'dog') return;
    search.value = ''; // the dog does not fetch search results
    applyFilter();
    dogTrot();
  }

  if (search) {
    search.addEventListener('input', maybeDog);
    // Test hooks (harmless in normal use).
    window.__launcher.dog = function () { return !!document.querySelector('.dog-rider'); };
    window.__launcher.dogTrot = dogTrot;
  }

  // ===== Secret #5: xyzzy =====
  // The legendary cave word from Colossal Cave Adventure. Type it into the
  // search box (it matches nothing) and the "no games match" line answers
  // back with a hollow voice. Clear the search and the cave falls silent.
  var XYZZY_TEXT = 'A hollow voice says: “Plugh.”';
  var EMPTY_TEXT = 'No games match — try another search.';
  function maybeXYZZY() {
    if (!empty || empty.hidden) return; // only when a search yields zero matches
    if (search.value.trim().toLowerCase() === 'xyzzy') {
      empty.textContent = XYZZY_TEXT;
      empty.classList.add('xyzzy-voice');
    } else if (empty.classList.contains('xyzzy-voice')) {
      empty.textContent = EMPTY_TEXT;
      empty.classList.remove('xyzzy-voice');
    }
  }
  if (search) {
    search.addEventListener('input', maybeXYZZY);
    search.addEventListener('search', maybeXYZZY); // native clear button in some browsers
    // Test hook (harmless in normal use).
    window.__launcher.xyzzy = function () {
      return empty.classList.contains('xyzzy-voice') ? XYZZY_TEXT : null;
    };
  }

  // ===== Secret #6: The Fish Tank =====
  // Type "fish" or "tank" into the search box and it turns into a little
  // aquarium: three little fish swim by and bubbles rise. Clear the search
  // (or type anything else) and the water drains. No game matches — sorry,
  // the fish pay no rent.
  function spawnTankFish(tank, n) {
    var EMOJI = ['\uD83D\uDC1F', '\uD83D\uDC20', '\uD83E\uDD88'];
    for (var i = 0; i < n; i++) {
      var f = document.createElement('span');
      f.className = 'tank-fish';
      f.textContent = EMOJI[i % EMOJI.length];
      var dur = 7 + Math.random() * 6;
      var delay = -Math.random() * dur; // negative: start mid-swim, evenly spread
      var top = 28 + Math.random() * 44; // % — swim in the lower band
      var scale = 0.7 + Math.random() * 0.5;
      f.style.setProperty('--dur', dur.toFixed(2) + 's');
      f.style.setProperty('--delay', delay.toFixed(2) + 's');
      f.style.setProperty('--top', top.toFixed(1) + '%');
      f.style.setProperty('--scale', scale.toFixed(2));
      // These fish emojis face left by default; fish swim left→right, so flip.
      f.style.setProperty('--flip', '-1');
      f.addEventListener('animationiteration', function () {
        // re-randomize the next lap so they don't look like a metronome
        this.style.setProperty('--dur', (7 + Math.random() * 6).toFixed(2) + 's');
        this.style.setProperty('--top', (28 + Math.random() * 44).toFixed(1) + '%');
        this.style.setProperty('--scale', (0.7 + Math.random() * 0.5).toFixed(2));
      });
      tank.appendChild(f);
    }
    // A few rising bubbles for good measure.
    for (var b = 0; b < 3; b++) {
      var bub = document.createElement('span');
      bub.className = 'tank-bubble';
      bub.textContent = '\u25CB';
      bub.style.setProperty('--dur', (3.2 + Math.random() * 2.4).toFixed(2) + 's');
      bub.style.setProperty('--delay', (-Math.random() * 5).toFixed(2) + 's');
      bub.style.setProperty('--left', (10 + Math.random() * 80).toFixed(1) + '%');
      tank.appendChild(bub);
    }
  }
  function maybeFishTank() {
    var want = search && /^(fish|tank)$/.test(search.value.trim().toLowerCase());
    if (want && !document.querySelector('.toolbar-search--tank')) {
      var tank = document.createElement('span');
      tank.className = 'tank-layer';
      tank.setAttribute('aria-hidden', 'true');
      search.parentNode.insertBefore(tank, search.nextSibling);
      search.classList.add('toolbar-search--tank');
      spawnTankFish(tank, 3);
    } else if (!want && document.querySelector('.toolbar-search--tank')) {
      search.classList.remove('toolbar-search--tank');
      var layer = document.querySelector('.tank-layer');
      if (layer) layer.remove();
    }
  }
  if (search) {
    search.addEventListener('input', maybeFishTank);
    search.addEventListener('search', maybeFishTank); // native clear button in some browsers
    // Test hook (harmless in normal use).
    window.__launcher.fishTank = function () {
      return !!document.querySelector('.toolbar-search--tank');
    };
  }

  // ===== Secret #7: Lights Out =====
  // Type "lights" into the search box and the arcade shuts down to one small
  // nightlight around the search bar. Press the power button (or "lights"
  // again, or Escape) to flip the lights back on.
  function lightsOutToast(text) {
    var toast = document.createElement('div');
    toast.className = 'party-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = text;
    document.body.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 2200);
  }

  function setLights(out) {
    if (out === document.body.classList.contains('lights-out')) return;
    document.body.classList.toggle('lights-out', out);
    // Keep keyboard/AT users out of the near-invisible dimmed regions.
    ['.arcade-nav', '.arcade-header', '.toolbar-chips', '.game-grid', '.arcade-footer']
      .forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.inert = out;
      });
    if (out) {
      lightsOutToast('\uD83D\uDD06 LIGHTS OUT \u2014 press the little power button.');
    } else {
      lightsOutToast('\uD83D\uDCA1 The arcade hums back to life.');
    }
  }

  function toggleLights() {
    setLights(!document.body.classList.contains('lights-out'));
  }

  function maybeLightsOut() {
    if (search && search.value.trim().toLowerCase() === 'lights') {
      toggleLights(); // the word itself is the switch — type it again to flip back on
      search.value = ''; // the switch flips, the search box empties
      applyFilter();
    }
  }
  if (search) {
    search.addEventListener('input', maybeLightsOut);
    // Test hook (harmless in normal use).
    window.__launcher.lightsOut = function () {
      return document.body.classList.contains('lights-out');
    };
    window.__launcher.setLights = setLights;
  }

  // ===== Secret #8: Disco Floor =====
  // Type "disco" into the search box and the arcade throws a party: a 🪩
  // drops from the ceiling, the tiles shimmer like a dance floor, and the
  // whole grid pulses. Type "disco" again (or press Escape) to stop the music.
  function discoToast(text) {
    var toast = document.createElement('div');
    toast.className = 'party-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = text;
    document.body.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 2200);
  }

  function buildDanceFloor() {
    var ball = document.createElement('div');
    ball.className = 'disco-ball';
    ball.setAttribute('role', 'img');
    ball.setAttribute('aria-label', 'disco ball');
    ball.textContent = '\uD83E\uDEA9';
    ball.addEventListener('click', function () {
      discoToast('\uD83E\uDEA9 You rang? The party continues.');
    });
    document.body.appendChild(ball);

    var floor = document.createElement('div');
    floor.className = 'dance-floor';
    floor.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 12; i++) {
      var tile = document.createElement('span');
      tile.className = 'dance-tile';
      tile.style.setProperty('--left', ((i / 12) * 100 + Math.random() * 6).toFixed(1) + '%');
      tile.style.setProperty('--dur', (1.1 + Math.random() * 1.6).toFixed(2) + 's');
      tile.style.setProperty('--delay', (-Math.random() * 2).toFixed(2) + 's');
      floor.appendChild(tile);
    }
    document.body.appendChild(floor);
  }

  function exitDanceFloor() {
    if (!document.body.classList.contains('disco-mode')) return;
    document.body.classList.remove('disco-mode');
    ['.disco-ball', '.dance-floor'].forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.remove();
    });
    discoToast('\uD83E\uDEA9 The music stops. The floor thanks you.');
  }

  function maybeDisco() {
    if (!search) return;
    var on = document.body.classList.contains('disco-mode');
    if (search.value.trim().toLowerCase() === 'disco') {
      if (on) {
        exitDanceFloor();
      } else {
        document.body.classList.add('disco-mode');
        buildDanceFloor();
        discoToast('\uD83E\uDEA9 DISCO MODE — stay groovy.');
      }
      search.value = '';
      applyFilter();
    } else if (on) {
      // any other typing stops the music
      exitDanceFloor();
    }
  }

  if (search) {
    search.addEventListener('input', maybeDisco);
    search.addEventListener('search', maybeDisco); // native clear button
    // Test hooks (harmless in normal use).
    window.__launcher.disco = function () {
      return document.body.classList.contains('disco-mode');
    };
    window.__launcher.setDisco = function (on) {
      if (on) {
        if (!document.body.classList.contains('disco-mode')) {
          document.body.classList.add('disco-mode');
          buildDanceFloor();
        }
      } else {
        exitDanceFloor();
      }
    };
  }

  // Escape stops the music (lights/Escape and party/Escape keep their own handlers).
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('disco-mode')) {
      exitDanceFloor();
    }
  });

  // The little power button that lives next to the search box. Click it when
  // the lights are out to flip them back on.
  var lightsBtn = document.createElement('button');
  lightsBtn.type = 'button';
  lightsBtn.id = 'lights-switch';
  lightsBtn.className = 'lights-switch';
  lightsBtn.textContent = '\u23FB';
  lightsBtn.setAttribute('aria-label', 'Turn the arcade lights back on');
  lightsBtn.addEventListener('click', function () {
    if (document.body.classList.contains('lights-out')) setLights(false);
  });
  if (search && search.parentNode) search.parentNode.insertBefore(lightsBtn, search);

  // Escape flips the lights back on (the Konami handler deals with the rest).
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('lights-out')) setLights(false);
  });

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