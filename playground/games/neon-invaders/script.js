/* ==========================================================================
   Neon Invaders — script.js
   A synthwave space shooter with a risk/reward combo-banking mechanic.

   Core loop:
   - Move left/right, shoot descending invaders.
   - Each kill raises a combo multiplier; the combo meter decays over time.
   - Press B to BANK the combo: the multiplier is locked in and added to your
     score. Die or let it fully decay and the pending combo is lost.
   - Clearing a wave banks the combo automatically and speeds things up.
   ========================================================================== */

(() => {
  'use strict';

  // ------------------------------------------------------------------
  // DOM
  // ------------------------------------------------------------------
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const scoreEl = document.getElementById('score');
  const waveEl = document.getElementById('wave');
  const highScoreEl = document.getElementById('high-score');
  const livesEl = document.getElementById('lives');
  const comboFillEl = document.getElementById('combo-fill');
  const comboLabelEl = document.getElementById('combo-label');
  const overlayEl = document.getElementById('overlay');
  const overlayTitleEl = document.getElementById('overlay-title');
  const overlayTextEl = document.getElementById('overlay-text');
  const overlayButtonEl = document.getElementById('overlay-button');

  const W = canvas.width;   // 480
  const H = canvas.height;  // 600
  const HIGH_SCORE_KEY = 'neon-invaders-high-score';

  // ------------------------------------------------------------------
  // Tuning
  // ------------------------------------------------------------------
  const PLAYER = { w: 34, h: 18, y: H - 42, speed: 300, cooldown: 0.18 };
  const BULLET = { w: 3, h: 12, speed: 520 };
  const ENEMY_BULLET = { w: 3, h: 10, speed: 190 };
  const COMBO_DECAY_TIME = 3.0;   // seconds for the meter to fully drain
  const COMBO_STEP = 0.5;         // multiplier gained per kill
  const COMBO_MAX = 10;
  const START_LIVES = 3;
  const MAX_LIVES = 5;
  const WALL_PAD = 10;            // horizontal wall margin for swarm bounce

  // ------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------
  let state = 'menu'; // menu | playing | paused | gameover
  let score = 0;
  let highScore = loadHighScore();
  let wave = 1;
  let lives = START_LIVES;

  let player = { x: W / 2, cool: 0, invincible: 0 };
  let bullets = [];        // player bullets
  let enemyBullets = [];
  let enemies = [];
  let swarmDir = 1;        // shared horizontal travel direction (1 = right, -1 = left)
  let bounceCool = 0;      // cooldown preventing consecutive wall-bounce drops
  let waveTotalEnemies = 1; // initial wave count for remaining-enemy speed-up
  let particles = [];
  let floaters = [];       // floating score text

  let combo = 1;           // current multiplier (pending until banked)
  let comboTimer = 0;      // seconds since last kill
  let pendingComboScore = 0;

  let fireHeld = false;
  let keys = { left: false, right: false };
  let shake = 0;
  let lastTime = 0;
  let waveBanner = 0;      // seconds remaining to show "WAVE N" banner

  // Easter egg: the Mystery Ship (type MOTHERSHIP while playing)
  let ufo = null;          // the mystery ship entity (null when absent)
  let eggBuf = '';         // letter buffer for the egg word
  let eggLast = 0;         // performance.now() of last egg letter (buffer expiry)

  // ------------------------------------------------------------------
  // Persistence
  // ------------------------------------------------------------------
  function loadHighScore() {
    try { return parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0; }
    catch { return 0; }
  }

  function saveHighScore() {
    try { localStorage.setItem(HIGH_SCORE_KEY, String(highScore)); }
    catch { /* private mode — ignore */ }
  }

  // ------------------------------------------------------------------
  // Wave spawning
  // ------------------------------------------------------------------
  function spawnWave(n) {
    enemies = [];
    swarmDir = 1;
    bounceCool = 0;
    const cols = Math.min(5 + Math.floor(n / 2), 8);
    const rows = Math.min(2 + Math.floor(n / 3), 5);
    const gapX = 12;
    const gapY = 14;
    const size = 26;
    const totalW = cols * size + (cols - 1) * gapX;
    const startX = (W - totalW) / 2;
    const startY = 50;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        // Top rows are worth more and tougher.
        const tier = rows - 1 - r; // 0 = bottom row
        enemies.push({
          x: startX + c * (size + gapX),
          y: startY + r * (size + gapY),
          w: size,
          h: size,
          tier,
          hp: 1 + Math.floor(tier / 2),
          maxHp: 1 + Math.floor(tier / 2),
          points: 10 + tier * 10,
          phase: Math.random() * Math.PI * 2,
          shootBias: Math.random(),
        });
      }
    }
    waveTotalEnemies = Math.max(1, enemies.length);
  }

  function enemySpeed() {
    // Gentle early pacing that scales gradually with wave, plus classic
    // arcade speed-up as fewer invaders remain in the swarm.
    const total = Math.max(1, waveTotalEnemies);
    const cleared = Math.max(0, 1 - enemies.length / total);
    const rush = 1 + cleared * cleared * 1.45;
    const drift = Math.min((46 + (wave - 1) * 8) * rush, 240);
    return {
      drift,
      wobble: Math.min(drift * 0.42, 42),
      descend: 5.5 + Math.min(wave - 1, 12) * 1.3,
      drop: 13 + Math.min(wave - 1, 10) * 1.2,
      fire: Math.min((0.28 + (wave - 1) * 0.08) * (1 + cleared * 0.3), 1.15),
    };
  }

  // ------------------------------------------------------------------
  // Combo mechanics
  // ------------------------------------------------------------------
  function addKill(points) {
    combo = Math.min(combo + COMBO_STEP, COMBO_MAX);
    comboTimer = 0;
    pendingComboScore += Math.round(points * combo);
  }

  function bankCombo(auto) {
    if (pendingComboScore > 0 && combo > 1) {
      score += pendingComboScore;
      addFloater(player.x, player.y - 26, 'BANKED +' + pendingComboScore, '#4dff88');
    } else if (pendingComboScore > 0) {
      score += pendingComboScore;
    }
    pendingComboScore = 0;
    combo = 1;
    comboTimer = 0;
    if (auto) addFloater(W / 2, H / 2 - 60, 'WAVE CLEAR — COMBO BANKED', '#4de3ff');
  }

  function loseCombo() {
    if (pendingComboScore > 0) {
      addFloater(player.x, player.y - 26, 'COMBO LOST', '#ff5470');
    }
    pendingComboScore = 0;
    combo = 1;
    comboTimer = 0;
  }

  // ------------------------------------------------------------------
  // Effects
  // ------------------------------------------------------------------
  function burst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 40 + Math.random() * 160;
      particles.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: 0.4 + Math.random() * 0.4,
        maxLife: 0.8,
        color,
      });
    }
  }

  function addFloater(x, y, text, color) {
    floaters.push({ x, y, text, color, life: 1.1 });
  }

  // ------------------------------------------------------------------
  // Easter egg: the Mystery Ship
  // Typing MOTHERSHIP while playing summons a golden UFO that cruises
  // across the top of the screen. Shooting it banks a 100-point bonus
  // through the combo multiplier (a nod to the classic Space Invaders
  // mystery ship). It ignores walls and simply flies off-screen.
  // ------------------------------------------------------------------
  const EGG_WORD = 'MOTHERSHIP';
  const EGG_GAP_MS = 1500;   // buffer expires if typing pauses this long

  function spawnUfo() {
    if (ufo || state !== 'playing') return;
    const fromLeft = Math.random() < 0.5;
    ufo = {
      x: fromLeft ? -50 : W + 50,
      y: 16,
      w: 46,
      h: 16,
      vx: (fromLeft ? 1 : -1) * 72,
      points: 100,
      phase: 0,
    };
    addFloater(W / 2, 64, 'MYSTERY SHIP INBOUND', '#ffd86b');
  }

  // ------------------------------------------------------------------
  // Game flow
  // ------------------------------------------------------------------
  function startGame() {
    score = 0;
    wave = 1;
    lives = START_LIVES;
    bullets = [];
    enemyBullets = [];
    particles = [];
    floaters = [];
    ufo = null;
    combo = 1;
    comboTimer = 0;
    pendingComboScore = 0;
    player = { x: W / 2, y: PLAYER.y, cool: 0, invincible: 1.2 };
    spawnWave(wave);
    waveBanner = 1.6;
    state = 'playing';
    hideOverlay();
    updateHud();
  }

  function nextWave(cleanClear = true) {
    if (cleanClear) bankCombo(true);
    else if (pendingComboScore > 0) bankCombo(false);
    wave++;
    enemyBullets = [];
    bullets = [];
    spawnWave(wave);
    waveBanner = 1.6;
    if (wave % 3 === 0 && lives < MAX_LIVES) {
      lives++;
      addFloater(W / 2, H / 2 - 30, '+1 LIFE', '#ff4dd8');
    }
    updateHud();
  }

  function gameOver() {
    state = 'gameover';
    loseCombo();
    const prevBest = highScore;
    if (score > highScore) {
      highScore = score;
      saveHighScore();
    }
    const isNewHigh = score > prevBest && score > 0;
    updateHud();
    showOverlay(
      'Game Over',
      'Final score: <strong>' + score + '</strong> &middot; Wave ' + wave +
        (isNewHigh ? '<br><strong>New high score!</strong>' : ''),
      'Play Again'
    );
  }

  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      showOverlay('Paused', 'Take a breath, pilot.', 'Resume');
    } else if (state === 'paused') {
      state = 'playing';
      hideOverlay();
    }
  }

  function showOverlay(title, html, buttonLabel) {
    overlayTitleEl.textContent = title;
    overlayTextEl.innerHTML = html;
    overlayButtonEl.textContent = buttonLabel;
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  // ------------------------------------------------------------------
  // Update
  // ------------------------------------------------------------------
  function update(dt) {
    if (state !== 'playing') return;

    // --- Player movement ---
    const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    player.x = Math.max(PLAYER.w / 2 + 4, Math.min(W - PLAYER.w / 2 - 4, player.x + dir * PLAYER.speed * dt));
    player.cool = Math.max(0, player.cool - dt);
    player.invincible = Math.max(0, player.invincible - dt);

    if (fireHeld && player.cool === 0) {
      bullets.push({ x: player.x, y: player.y - PLAYER.h / 2 });
      player.cool = PLAYER.cooldown;
    }

    // --- Combo decay ---
    if (combo > 1 || pendingComboScore > 0) {
      comboTimer += dt;
      if (comboTimer >= COMBO_DECAY_TIME) loseCombo();
    }

    // --- Bullets ---
    bullets = bullets.filter(b => {
      b.y -= BULLET.speed * dt;
      return b.y > -BULLET.h;
    });
    enemyBullets = enemyBullets.filter(b => {
      b.y += ENEMY_BULLET.speed * dt;
      return b.y < H + ENEMY_BULLET.h;
    });

    // --- Easter egg: mystery ship cruises across the top ---
    if (ufo) {
      ufo.x += ufo.vx * dt;
      ufo.phase += dt * 3;
      if (ufo.x < -60 || ufo.x > W + 60) ufo = null;
    }

    // --- Enemies: oscillating swarm with shared bounce and gradual descent ---
    const spd = enemySpeed();
    bounceCool = Math.max(0, bounceCool - dt);
    let minX = Infinity;
    let maxRight = -Infinity;
    for (const e of enemies) {
      e.phase += dt * 2.4;
      const vx = swarmDir * spd.drift + Math.sin(e.phase) * spd.wobble;
      e.x += vx * dt;
      e.y += spd.descend * dt;
      if (e.x < minX) minX = e.x;
      if (e.x + e.w > maxRight) maxRight = e.x + e.w;
    }
    const hitRight = swarmDir > 0 && maxRight >= W - WALL_PAD;
    const hitLeft = swarmDir < 0 && minX <= WALL_PAD;
    if ((hitRight || hitLeft) && bounceCool <= 0) {
      const push = hitRight ? (W - WALL_PAD) - maxRight : WALL_PAD - minX;
      swarmDir = hitRight ? -1 : 1;
      bounceCool = 0.18;
      for (const e of enemies) {
        e.x = Math.max(WALL_PAD, Math.min(W - e.w - WALL_PAD, e.x + push));
        e.y += spd.drop;
      }
    } else {
      for (const e of enemies) {
        if (e.x < WALL_PAD) e.x = WALL_PAD;
        else if (e.x + e.w > W - WALL_PAD) e.x = W - e.w - WALL_PAD;
      }
    }

    // --- Enemy fire ---
    // Pick a random column, then the bottom-most enemy in it, so shots come
    // from the front line of the swarm instead of random back rows.
    if (enemies.length && Math.random() < spd.fire * dt) {
      const seed = enemies[Math.floor(Math.random() * enemies.length)];
      let shooter = seed;
      for (const e of enemies) {
        // Same column as the seed enemy (within one cell width)?
        if (Math.abs(e.x - seed.x) < 40 && e.y > shooter.y) {
          shooter = e;
        }
      }
      enemyBullets.push({ x: shooter.x + shooter.w / 2, y: shooter.y + shooter.h });
    }

    // --- Player bullet vs enemy ---
    for (const b of bullets) {
      for (const e of enemies) {
        if (e.hp <= 0) continue;
        if (b.x > e.x - 2 && b.x < e.x + e.w + 2 && b.y > e.y - 2 && b.y < e.y + e.h + 2) {
          const hitX = b.x, hitY = b.y; // capture before marking the bullet dead
          e.hp--;
          b.y = -999; // mark dead
          if (e.hp <= 0) {
            addKill(e.points);
            burst(e.x + e.w / 2, e.y + e.h / 2, tierColor(e.tier), 14);
            addFloater(e.x + e.w / 2, e.y, '+' + e.points, tierColor(e.tier));
            shake = Math.min(shake + 2, 6);
          } else {
            burst(hitX, hitY, '#8a93c4', 4);
          }
          break;
        }
      }
    }
    // --- Easter egg: player bullet vs mystery ship ---
    // Runs before the dead-bullet filter so a hit bullet (b.y = -999) is
    // removed this same frame. The UFO is not part of `enemies`, so killing
    // it never interferes with the wave-clear check.
    if (ufo) {
      for (const b of bullets) {
        if (b.y > -100 &&
            b.x > ufo.x - 2 && b.x < ufo.x + ufo.w + 2 &&
            b.y > ufo.y - 2 && b.y < ufo.y + ufo.h + 2) {
          b.y = -999; // mark dead
          addKill(ufo.points);
          burst(ufo.x + ufo.w / 2, ufo.y + ufo.h / 2, '#ffd86b', 26);
          addFloater(ufo.x + ufo.w / 2, ufo.y - 4, 'MYSTERY SHIP!', '#ffd86b');
          shake = Math.min(shake + 4, 8);
          ufo = null;
          break;
        }
      }
    }
    bullets = bullets.filter(b => b.y > -100);
    const before = enemies.length;
    enemies = enemies.filter(e => e.hp > 0);
    if (enemies.length === 0 && before > 0) {
      nextWave();
      return;
    }

    // --- Enemy reached the bottom danger line? ---
    // Despawn any breaching invader so it cannot stay off-screen draining
    // every remaining life. A breach costs 1 life when vulnerable (respecting
    // invincibility frames so simultaneous breachers don't chain-kill).
    const breachY = player.y - PLAYER.h / 2;
    let breached = false;
    const survivors = [];
    for (const e of enemies) {
      if (e.y + e.h >= breachY) {
        breached = true;
        burst(e.x + e.w / 2, breachY, '#ff5470', 10);
      } else {
        survivors.push(e);
      }
    }
    if (breached) {
      enemies = survivors;
      if (player.invincible <= 0) {
        addFloater(W / 2, breachY - 14, 'BREACH!', '#ff5470');
        hitPlayer();
        if (state !== 'playing') return;
      }
      if (enemies.length === 0) {
        nextWave(false);
        return;
      }
    }

    // --- Enemy bullet vs player ---
    if (player.invincible <= 0) {
      for (const b of enemyBullets) {
        if (
          b.x > player.x - PLAYER.w / 2 && b.x < player.x + PLAYER.w / 2 &&
          b.y > player.y - PLAYER.h / 2 && b.y < player.y + PLAYER.h / 2
        ) {
          b.y = 99999;
          hitPlayer();
          break;
        }
      }
      enemyBullets = enemyBullets.filter(b => b.y < 99999);
    }

    // --- Particles + floaters ---
    particles = particles.filter(p => {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 220 * dt;
      return p.life > 0;
    });
    floaters = floaters.filter(f => {
      f.life -= dt;
      f.y -= 34 * dt;
      return f.life > 0;
    });

    shake = Math.max(0, shake - dt * 14);
    waveBanner = Math.max(0, waveBanner - dt);
    updateHud();
  }

  function hitPlayer() {
    lives--;
    burst(player.x, player.y, '#ff4dd8', 24);
    shake = 8;
    loseCombo();
    if (lives <= 0) {
      gameOver();
    } else {
      player.invincible = 2.0;
      player.x = W / 2;
      enemyBullets = [];
    }
    updateHud();
  }

  function tierColor(tier) {
    return ['#4de3ff', '#9b6bff', '#ff4dd8', '#ffd86b', '#4dff88'][tier % 5];
  }

  // ------------------------------------------------------------------
  // HUD
  // ------------------------------------------------------------------
  function updateHud() {
    scoreEl.textContent = String(score + pendingComboScore);
    waveEl.textContent = String(wave);
    highScoreEl.textContent = String(highScore);

    // Lives
    let hearts = '';
    for (let i = 0; i < MAX_LIVES; i++) {
      if (i < START_LIVES || i < lives) {
        hearts += '<span class="life' + (i < lives ? '' : ' lost') + '">&#9829;</span>';
      }
    }
    livesEl.innerHTML = hearts;

    // Combo meter: drains as comboTimer approaches COMBO_DECAY_TIME
    const frac = Math.max(0, 1 - comboTimer / COMBO_DECAY_TIME);
    comboFillEl.style.width = (combo > 1 ? frac * 100 : 0) + '%';
    comboLabelEl.textContent = 'Combo ×' + combo.toFixed(1) +
      (pendingComboScore > 0 ? '  (+' + pendingComboScore + ')' : '');
    comboLabelEl.classList.toggle('hot', combo >= 4);
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  function render() {
    ctx.save();
    if (shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    // Background: void + subtle grid
    ctx.fillStyle = '#05060f';
    ctx.fillRect(-10, -10, W + 20, H + 20);

    ctx.strokeStyle = 'rgba(120, 140, 255, 0.07)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // Danger line near the bottom
    ctx.strokeStyle = 'rgba(255, 84, 112, 0.25)';
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.moveTo(0, player.y - PLAYER.h);
    ctx.lineTo(W, player.y - PLAYER.h);
    ctx.stroke();
    ctx.setLineDash([]);

    // Enemies
    for (const e of enemies) {
      const color = tierColor(e.tier);
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.fillStyle = color;
      const pulse = 1 + Math.sin(e.phase * 2) * 0.06;
      const ew = e.w * pulse, eh = e.h * pulse;
      const ex = e.x + (e.w - ew) / 2, ey = e.y + (e.h - eh) / 2;
      // Simple invader shape: body + eyes
      ctx.fillRect(ex + 3, ey + 3, ew - 6, eh - 6);
      ctx.fillStyle = '#05060f';
      ctx.fillRect(ex + ew * 0.25, ey + eh * 0.35, 4, 4);
      ctx.fillRect(ex + ew * 0.65, ey + eh * 0.35, 4, 4);
      // Damage indicator
      if (e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(5,6,15,0.45)';
        ctx.fillRect(ex + 3, ey + 3, (ew - 6) * (1 - e.hp / e.maxHp), eh - 6);
      }
    }
    ctx.shadowBlur = 0;

    // Mystery ship (easter egg): golden saucer with a pulsing dome
    if (ufo) {
      const pulse = 1 + Math.sin(ufo.phase * 2) * 0.08;
      ctx.shadowColor = '#ffd86b';
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#ffd86b';
      ctx.beginPath();
      ctx.ellipse(ufo.x + ufo.w / 2, ufo.y + ufo.h * 0.62,
        (ufo.w / 2) * pulse, ufo.h * 0.4 * pulse, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath();
      ctx.arc(ufo.x + ufo.w / 2, ufo.y + ufo.h * 0.5, ufo.h * 0.36, Math.PI, 0);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Player bullets
    ctx.shadowColor = '#4de3ff';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#4de3ff';
    for (const b of bullets) ctx.fillRect(b.x - BULLET.w / 2, b.y, BULLET.w, BULLET.h);

    // Enemy bullets
    ctx.shadowColor = '#ff5470';
    ctx.fillStyle = '#ff5470';
    for (const b of enemyBullets) ctx.fillRect(b.x - ENEMY_BULLET.w / 2, b.y, ENEMY_BULLET.w, ENEMY_BULLET.h);
    ctx.shadowBlur = 0;

    // Player (blinks while invincible)
    if (state === 'playing' || state === 'paused') {
      const blink = player.invincible > 0 && Math.floor(player.invincible * 10) % 2 === 0;
      if (!blink) {
        ctx.shadowColor = '#4dff88';
        ctx.shadowBlur = 14;
        ctx.fillStyle = '#4dff88';
        ctx.beginPath();
        ctx.moveTo(player.x, player.y - PLAYER.h);
        ctx.lineTo(player.x - PLAYER.w / 2, player.y + PLAYER.h / 2);
        ctx.lineTo(player.x + PLAYER.w / 2, player.y + PLAYER.h / 2);
        ctx.closePath();
        ctx.fill();
        // Engine glow
        ctx.fillStyle = '#ffd86b';
        ctx.fillRect(player.x - 3, player.y + PLAYER.h / 2, 6, 4 + Math.random() * 4);
        ctx.shadowBlur = 0;
      }
    }

    // Particles
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;

    // Floating text
    ctx.textAlign = 'center';
    ctx.font = 'bold 13px "Segoe UI", system-ui, sans-serif';
    for (const f of floaters) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // Wave banner
    if (waveBanner > 0 && state === 'playing') {
      ctx.globalAlpha = Math.min(1, waveBanner);
      ctx.font = 'bold 34px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = '#9b6bff';
      ctx.shadowColor = '#9b6bff';
      ctx.shadowBlur = 20;
      ctx.fillText('WAVE ' + wave, W / 2, H / 2 - 40);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Main loop
  // ------------------------------------------------------------------
  function frame(t) {
    const dt = Math.min((t - lastTime) / 1000, 0.05);
    lastTime = t;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------
  // Input
  // ------------------------------------------------------------------
  document.addEventListener('keydown', (ev) => {
    // BUG-INV-3: preventDefault for Space/arrows must run BEFORE the OS key
    // auto-repeat early-return below — otherwise holding fire/move scrolls the
    // page on every repeat event (same class as BUG-FLAPPY-2 / BUG-GW-2 /
    // BUG-VOID-2). The repeat guard stays in front of the gameplay switch so
    // held keys still cannot re-trigger pause/start actions.
    if (ev.code === 'Space' || ev.code === 'ArrowLeft' || ev.code === 'ArrowRight') {
      ev.preventDefault();
    }
    // BUG-INV-1: OS key auto-repeat must not re-trigger pause — holding P
    // would otherwise flicker playing↔paused ~30×/s.
    if (ev.repeat) return;
    // Easter egg: type MOTHERSHIP while playing to summon the mystery ship.
    // Letters outside of playing are ignored (never consumed); the buffer
    // expires if typing pauses for more than EGG_GAP_MS.
    if (ev.code.startsWith('Key')) {
      const now = performance.now();
      if (now - eggLast > EGG_GAP_MS) eggBuf = '';
      eggLast = now;
      eggBuf = (eggBuf + ev.code.slice(3)).slice(-EGG_WORD.length);
      if (eggBuf === EGG_WORD && state === 'playing') {
        eggBuf = '';
        spawnUfo();
        // Consume the completing letter: the word ends in 'P', and the
        // gameplay switch below would otherwise pause the game (KeyP).
        return;
      }
    }
    switch (ev.code) {
      case 'ArrowLeft': case 'KeyA':
        keys.left = true; ev.preventDefault(); break;
      case 'ArrowRight': case 'KeyD':
        keys.right = true; ev.preventDefault(); break;
      case 'Space':
        fireHeld = true; ev.preventDefault();
        if (state === 'menu' || state === 'gameover') startGame();
        break;
      case 'KeyB':
        if (state === 'playing') bankCombo(false);
        break;
      case 'KeyP': case 'Escape':
        togglePause(); break;
    }
  });

  document.addEventListener('keyup', (ev) => {
    switch (ev.code) {
      case 'ArrowLeft': case 'KeyA': keys.left = false; break;
      case 'ArrowRight': case 'KeyD': keys.right = false; break;
      case 'Space': fireHeld = false; break;
    }
  });

  // BUG-INV-2: on blur, un-latch held keys and auto-pause so a window switch
  // can't leave the run playing (and auto-firing) until the player dies.
  window.addEventListener('blur', () => {
    keys.left = false;
    keys.right = false;
    fireHeld = false;
    if (state === 'playing') togglePause();
  });

  overlayButtonEl.addEventListener('click', () => {
    // BUG-INV-4: a mouse click leaves the overlay button focused; a later
    // Enter keypress then re-fires its native activation (click handler's
    // else branch -> startGame()), silently wiping the live run. Blur after
    // the click so Enter belongs to the game, not the button.
    overlayButtonEl.blur();
    if (state === 'paused') togglePause();
    else startGame();
  });

  // Touch controls
  document.querySelectorAll('.touch-btn').forEach(btn => {
    const act = btn.dataset.act;
    const press = (e) => {
      e.preventDefault();
      if (act === 'left') keys.left = true;
      if (act === 'right') keys.right = true;
      if (act === 'fire') {
        fireHeld = true;
        if (state === 'menu' || state === 'gameover') startGame();
      }
      if (act === 'bank' && state === 'playing') bankCombo(false);
    };
    const release = (e) => {
      e.preventDefault();
      if (act === 'left') keys.left = false;
      if (act === 'right') keys.right = false;
      if (act === 'fire') fireHeld = false;
    };
    btn.addEventListener('touchstart', press, { passive: false });
    btn.addEventListener('touchend', release, { passive: false });
    // touchcancel fires when the browser takes over the touch (system gesture,
    // notification, etc.) without touchend — without this, fireHeld / move keys
    // would stick on (bug NI3).
    btn.addEventListener('touchcancel', release, { passive: true });
    btn.addEventListener('mousedown', press);
    btn.addEventListener('mouseup', release);
    btn.addEventListener('mouseleave', release);
  });

  // ------------------------------------------------------------------
  // Test hook
  // ------------------------------------------------------------------
  window.__neonInvaders = {
    state: () => ({
      state, score, highScore, wave, lives,
      combo, pendingComboScore,
      enemyCount: enemies.length,
      bulletCount: bullets.length,
      particles: particles.map(p => ({ x: p.x, y: p.y })),
    }),
    start: startGame,
    step: (dt) => update(dt),
    gameOver,
    setScore: (v) => { score = v; },
    setHighScore: (v) => { highScore = v; },
    setLives: (v) => { lives = v; },
    placeEnemy: (x, y, hp) => {
      swarmDir = 1;
      bounceCool = 0;
      waveTotalEnemies = 1;
      enemies = [{
        x, y, w: 26, h: 26, tier: 0,
        hp, maxHp: hp, points: 10,
        vx: 0, dir: 1,
        phase: 0, shootBias: 0,
      }];
    },
    fireBulletAt: (x, y) => { bullets = [{ x, y }]; },
    isFiring: () => fireHeld,
    ufo: () => ufo ? { x: ufo.x, y: ufo.y, w: ufo.w, h: ufo.h, vx: ufo.vx } : null,
    summonUfo: spawnUfo,
    keys: () => ({ left: keys.left, right: keys.right, fireHeld }),
    getOverlay: () => ({
      title: overlayTitleEl.textContent,
      text: overlayTextEl.innerHTML,
      hidden: overlayEl.classList.contains('hidden'),
    }),
    storedHighScore: () => {
      try { return parseInt(localStorage.getItem(HIGH_SCORE_KEY), 10) || 0; }
      catch { return -1; }
    },
  };

  // ------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------
  highScoreEl.textContent = String(highScore);
  updateHud();
  requestAnimationFrame((t) => { lastTime = t; requestAnimationFrame(frame); });
})();