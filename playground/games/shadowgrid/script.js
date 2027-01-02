// Shadowgrid — Raycast Stealth Heist starring Kitsune the Cyber-Fox
(function () {
  'use strict';

  const W = 800;
  const H = 520;
  const TILE = 40;
  const COLS = 20;
  const ROWS = 13;

  const STORAGE_KEY = 'shadowgrid_best_v1';
  const EGG_WORD = 'FOX';
  const EGG_DURATION = 8.0;

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');

  // HUD & UI elements
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');
  const vaultEl = document.getElementById('vault-value');
  const nodesEl = document.getElementById('nodes-value');
  const livesEl = document.getElementById('lives-value');
  const dashStatusEl = document.getElementById('dash-status');
  const chirpStatusEl = document.getElementById('chirp-status');
  const pauseBtn = document.getElementById('pause-btn');
  const muteBtn = document.getElementById('mute-btn');
  const bannerToast = document.getElementById('banner-toast');

  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayMeta = document.getElementById('overlay-meta');
  const overlayBtn = document.getElementById('overlay-button');
  const overlaySecondaryBtn = document.getElementById('overlay-secondary-button');

  // Touch buttons
  const btnUp = document.getElementById('btn-up');
  const btnDown = document.getElementById('btn-down');
  const btnLeft = document.getElementById('btn-left');
  const btnRight = document.getElementById('btn-right');
  const btnSneak = document.getElementById('btn-sneak');
  const btnChirp = document.getElementById('btn-chirp');
  const btnDash = document.getElementById('btn-dash');

  // ===== Audio Synthesizer =====
  let audioCtx = null;
  let muted = false;

  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  function playTone(freq, dur, type, vol, slideTo) {
    const ac = ensureAudio();
    if (!ac) return;
    try {
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + dur);
      }
      gain.gain.setValueAtTime(vol || 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + dur);
    } catch (_) {}
  }

  const sfx = {
    step: function () { playTone(180, 0.04, 'triangle', 0.025, 110); },
    dash: function () { playTone(320, 0.16, 'sawtooth', 0.06, 680); },
    chirp: function () {
      playTone(880, 0.09, 'sine', 0.09, 1320);
      setTimeout(function () { playTone(1180, 0.1, 'sine', 0.07, 740); }, 70);
    },
    hackTick: function (prog) { playTone(440 + prog * 420, 0.05, 'sine', 0.04); },
    nodeDone: function () {
      playTone(523.25, 0.1, 'triangle', 0.09);
      setTimeout(function () { playTone(659.25, 0.12, 'triangle', 0.09); }, 80);
      setTimeout(function () { playTone(783.99, 0.18, 'triangle', 0.1); }, 160);
    },
    gem: function () {
      playTone(987.77, 0.08, 'sine', 0.08);
      setTimeout(function () { playTone(1318.5, 0.14, 'sine', 0.09); }, 70);
    },
    alert: function () {
      playTone(620, 0.12, 'square', 0.09, 310);
      setTimeout(function () { playTone(520, 0.14, 'square', 0.09, 260); }, 120);
    },
    investigate: function () { playTone(390, 0.09, 'triangle', 0.06, 480); },
    clear: function () {
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        setTimeout(function () { playTone(f, 0.16, 'triangle', 0.09); }, i * 85);
      });
    },
    egg: function () {
      [587.33, 739.99, 880, 1174.66].forEach(function (f, i) {
        setTimeout(function () { playTone(f, 0.18, 'sine', 0.09); }, i * 70);
      });
    },
  };

  // ===== Hand-Crafted Vault Levels (20x13) =====
  // # wall, . floor, S shadow alcove, P player spawn, T terminal, G gem, X exit, L laser gate
  const VAULTS = [
    {
      name: 'Entry Protocol',
      grid: [
        '####################',
        '#P..#..........#..X#',
        '#...#..SSSSSS..#...#',
        '#...#..#....#..#...#',
        '#......#..T.#......#',
        '###.####....####.###',
        '#......S....S......#',
        '#..##..........##..#',
        '#..#G...####...#...#',
        '#..#....#..#...#...#',
        '#.......#T.#.......#',
        '#SSSS..........SSSS#',
        '####################',
      ],
      drones: [
        { waypoints: [[6, 6], [13, 6]], speed: 78, fov: 1.05, range: 175 },
        { waypoints: [[14, 2], [14, 10], [6, 10], [6, 2]], speed: 74, fov: 1.0, range: 165 },
      ],
    },
    {
      name: 'Twin Corridors',
      grid: [
        '####################',
        '#P...#...G....#...X#',
        '#....#..####..#....#',
        '#..S....#T.#....S..#',
        '####.##.#..#.##.####',
        '#.......L..L.......#',
        '#..SS..........SS..#',
        '#.......#..#.......#',
        '####.##.#..#.##.####',
        '#..S....#..#....S..#',
        '#....#..#T.#..#....#',
        '#....#........#...G#',
        '####################',
      ],
      drones: [
        { waypoints: [[3, 5], [16, 5]], speed: 92, fov: 1.05, range: 185 },
        { waypoints: [[3, 7], [16, 7]], speed: 92, fov: 1.05, range: 185 },
        { waypoints: [[15, 2], [15, 10]], speed: 82, fov: 0.95, range: 165 },
      ],
    },
    {
      name: 'Shadow Courtyard',
      grid: [
        '####################',
        '#P..S....##....S..X#',
        '#........##........#',
        '#..####......####..#',
        '#..#T.#..SS..#G.#..#',
        '#..#..L......L..#..#',
        '#......S....S......#',
        '#..#..L......L..#..#',
        '#..#G.#..SS..#T.#..#',
        '#..####......####..#',
        '#........##........#',
        '#..S.....##..T..S..#',
        '####################',
      ],
      drones: [
        { waypoints: [[6, 2], [13, 2], [13, 10], [6, 10]], speed: 96, fov: 1.05, range: 185 },
        { waypoints: [[13, 10], [6, 10], [6, 2], [13, 2]], speed: 96, fov: 1.05, range: 185 },
        { waypoints: [[2, 6], [17, 6]], speed: 88, fov: 1.0, range: 175 },
      ],
    },
    {
      name: 'Laser Grid',
      grid: [
        '####################',
        '#P...L...SS...L...X#',
        '#....#........#....#',
        '#.##.#..####..#.##.#',
        '#T...#..#G.#..#...T#',
        '####.L..#..#..L.####',
        '#.......S..S.......#',
        '####.L..#..#..L.####',
        '#G...#..#T.#..#....#',
        '#.##.#..####..#.##.#',
        '#....#........#....#',
        '#..S.....SS.....S..#',
        '####################',
      ],
      drones: [
        { waypoints: [[6, 2], [13, 2]], speed: 102, fov: 1.05, range: 190 },
        { waypoints: [[13, 10], [6, 10]], speed: 102, fov: 1.05, range: 190 },
        { waypoints: [[2, 6], [17, 6]], speed: 98, fov: 1.0, range: 180 },
        { waypoints: [[10, 6]], speed: 0, rotSpeed: 1.35, fov: 0.95, range: 195 },
      ],
    },
    {
      name: 'The Crossroads',
      grid: [
        '####################',
        '#P..#...S..S...#..X#',
        '#...L..........L...#',
        '#...#..##..##..#...#',
        '#T.....#....#.....T#',
        '###.##.#.SS.#.##.###',
        '#...S....##....S...#',
        '###.##.#.SS.#.##.###',
        '#G.....#....#.....T#',
        '#...#..##..##..#...#',
        '#...L..........L...#',
        '#...#...S..S...#..G#',
        '####################',
      ],
      drones: [
        { waypoints: [[5, 2], [14, 2], [14, 10], [5, 10]], speed: 108, fov: 1.08, range: 195 },
        { waypoints: [[14, 10], [5, 10], [5, 2], [14, 2]], speed: 108, fov: 1.08, range: 195 },
        { waypoints: [[2, 4], [2, 8]], speed: 84, fov: 1.0, range: 165 },
        { waypoints: [[17, 8], [17, 4]], speed: 84, fov: 1.0, range: 165 },
      ],
    },
    {
      name: 'Core Sanctum',
      grid: [
        '####################',
        '#P..S..L....L..S..X#',
        '#......#....#......#',
        '#.####.#.TT.#.####.#',
        '#.#G...L....L...G#.#',
        '#.#.##...SS...##.#.#',
        '#...S....##....S...#',
        '#.#.##...SS...##.#.#',
        '#.#T...L....L...T#.#',
        '#.####.#....#.####.#',
        '#......#....#......#',
        '#..SS..........SS..#',
        '####################',
      ],
      drones: [
        { waypoints: [[5, 2], [14, 2], [14, 10], [5, 10]], speed: 112, fov: 1.1, range: 200 },
        { waypoints: [[14, 10], [5, 10], [5, 2], [14, 2]], speed: 112, fov: 1.1, range: 200 },
        { waypoints: [[2, 5], [17, 5]], speed: 100, fov: 1.0, range: 185 },
        { waypoints: [[17, 7], [2, 7]], speed: 100, fov: 1.0, range: 185 },
        { waypoints: [[10, 4]], speed: 0, rotSpeed: 1.5, fov: 0.9, range: 185 },
      ],
    },
  ];

  // ===== Procedural Vault Generator (Vault 7+) =====
  function generateProceduralVault(vaultNum) {
    for (let attempt = 0; attempt < 25; attempt++) {
      const grid = Array.from({ length: ROWS }, function (_, r) {
        return Array.from({ length: COLS }, function (__, c) {
          if (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1) return '#';
          return Math.random() < 0.24 ? '#' : '.';
        });
      });

      // Clear spawn (1,1) and exit (COLS-2, 1) neighborhoods
      const spawn = [1, 1];
      const exit = [COLS - 2, 1];
      [[1, 1], [2, 1], [1, 2], [COLS - 2, 1], [COLS - 3, 1], [COLS - 2, 2]].forEach(function (pt) {
        grid[pt[1]][pt[0]] = '.';
      });
      grid[spawn[1]][spawn[0]] = 'P';
      grid[exit[1]][exit[0]] = 'X';

      // BFS to find all reachable floor cells from spawn
      const visited = Array.from({ length: ROWS }, function () { return Array(COLS).fill(false); });
      const queue = [spawn];
      visited[spawn[1]][spawn[0]] = true;
      const reachable = [];
      while (queue.length) {
        const cur = queue.shift();
        reachable.push(cur);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          const nx = cur[0] + d[0];
          const ny = cur[1] + d[1];
          if (nx > 0 && nx < COLS - 1 && ny > 0 && ny < ROWS - 1 && !visited[ny][nx] && grid[ny][nx] !== '#') {
            visited[ny][nx] = true;
            queue.push([nx, ny]);
          }
        });
      }

      if (!visited[exit[1]][exit[0]] || reachable.length < 70) continue;

      // Filter candidates far enough from spawn & exit
      const candidates = reachable.filter(function (pt) {
        const ds = Math.abs(pt[0] - spawn[0]) + Math.abs(pt[1] - spawn[1]);
        const de = Math.abs(pt[0] - exit[0]) + Math.abs(pt[1] - exit[1]);
        return ds >= 4 && de >= 3;
      });
      if (candidates.length < 18) continue;

      // Shuffle candidates
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = candidates[i];
        candidates[i] = candidates[j];
        candidates[j] = tmp;
      }

      const termCount = Math.min(5, 3 + Math.floor((vaultNum - 6) / 2));
      for (let i = 0; i < termCount; i++) {
        const pt = candidates[i];
        grid[pt[1]][pt[0]] = 'T';
      }
      for (let i = termCount; i < termCount + 2; i++) {
        const pt = candidates[i];
        grid[pt[1]][pt[0]] = 'G';
      }
      for (let i = termCount + 2; i < Math.min(candidates.length, termCount + 14); i++) {
        const pt = candidates[i];
        grid[pt[1]][pt[0]] = 'S';
      }

      // Place patrol drones on reachable floor tiles far from spawn
      const dronePool = reachable.filter(function (pt) {
        return Math.abs(pt[0] - spawn[0]) + Math.abs(pt[1] - spawn[1]) >= 6 && grid[pt[1]][pt[0]] === '.';
      });
      const droneCount = Math.min(6, 3 + Math.floor((vaultNum - 5) / 2));
      const drones = [];
      for (let i = 0; i < droneCount && dronePool.length > 1; i++) {
        const a = dronePool[Math.floor(Math.random() * dronePool.length)];
        // Find a second waypoint reachable nearby
        let b = a;
        for (let k = 0; k < 15; k++) {
          const cand = dronePool[Math.floor(Math.random() * dronePool.length)];
          const dist = Math.abs(cand[0] - a[0]) + Math.abs(cand[1] - a[1]);
          if (dist >= 3 && dist <= 8) {
            b = cand;
            break;
          }
        }
        const spd = Math.min(130, 95 + vaultNum * 3);
        drones.push({
          waypoints: a === b ? [a] : [a, b],
          speed: a === b ? 0 : spd,
          rotSpeed: a === b ? 1.4 : 0,
          fov: 1.05,
          range: Math.min(220, 175 + vaultNum * 3),
        });
      }

      return {
        name: 'Sector ' + vaultNum,
        grid: grid.map(function (row) { return row.join(''); }),
        drones: drones,
      };
    }
    // Fallback to Core Sanctum if RNG fails
    return VAULTS[VAULTS.length - 1];
  }

  // ===== Game State =====
  const state = {
    phase: 'title', // 'title' | 'playing' | 'paused' | 'vaultclear' | 'gameover'
    score: 0,
    best: loadBest(),
    vault: 1,
    lives: 3,
    ghostRun: true,
    vaultTime: 0,
    lastTs: 0,
    eggTimer: 0,
    eggSeq: 0,
    alertFlash: 0,
    bannerTimer: 0,
  };

  const level = {
    name: '',
    tiles: [], // 2D array of chars
    terminals: [],
    gems: [],
    lasers: [],
    drones: [],
    ripples: [],
    particles: [],
    afterimages: [],
    spawn: { x: 60, y: 60 },
    exit: { x: 740, y: 60, open: false },
  };

  const fox = {
    x: 60,
    y: 60,
    vx: 0,
    vy: 0,
    angle: 0,
    radius: 12,
    speed: 175,
    sneaking: false,
    touchSneak: false,
    dashTime: 0,
    dashCooldown: 0,
    dashDirX: 1,
    dashDirY: 0,
    chirpCooldown: 0,
    invuln: 0,
    spottedMeter: 0,
    inShadow: false,
    stepTimer: 0,
    tailPhase: 0,
  };

  const input = {
    up: false,
    down: false,
    left: false,
    right: false,
    shift: false,
  };

  function loadBest() {
    try {
      const raw = Number(localStorage.getItem(STORAGE_KEY));
      return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    } catch (_) {
      return 0;
    }
  }

  function saveBest(val) {
    try {
      localStorage.setItem(STORAGE_KEY, String(Math.floor(val)));
    } catch (_) {}
  }

  // ===== Level Loading =====
  function loadVault(vaultNum) {
    const def = vaultNum <= VAULTS.length ? VAULTS[vaultNum - 1] : generateProceduralVault(vaultNum);
    level.name = def.name;
    level.tiles = [];
    level.terminals = [];
    level.gems = [];
    level.lasers = [];
    level.drones = [];
    level.ripples = [];
    level.particles = [];
    level.afterimages = [];
    level.exit.open = false;

    for (let r = 0; r < ROWS; r++) {
      const row = [];
      for (let c = 0; c < COLS; c++) {
        const ch = def.grid[r][c];
        const cx = c * TILE + TILE / 2;
        const cy = r * TILE + TILE / 2;
        if (ch === 'P') {
          level.spawn = { x: cx, y: cy };
          row.push('.');
        } else if (ch === 'X') {
          level.exit = { x: cx, y: cy, open: false };
          row.push('.');
        } else if (ch === 'T') {
          level.terminals.push({ x: cx, y: cy, progress: 0, hacked: false });
          row.push('.');
        } else if (ch === 'G') {
          level.gems.push({ x: cx, y: cy, collected: false, bob: Math.random() * Math.PI * 2 });
          row.push('.');
        } else if (ch === 'L') {
          const horiz = (def.grid[r][c - 1] === '#' || def.grid[r][c + 1] === '#');
          level.lasers.push({
            col: c,
            row: r,
            x: cx,
            y: cy,
            horiz: horiz,
            timer: (c + r) * 0.45,
            active: true,
          });
          row.push('.');
        } else {
          row.push(ch);
        }
      }
      level.tiles.push(row);
    }

    def.drones.forEach(function (d) {
      const wps = d.waypoints.map(function (wp) {
        return { x: wp[0] * TILE + TILE / 2, y: wp[1] * TILE + TILE / 2 };
      });
      const start = wps[0];
      const next = wps[1] || start;
      const ang = Math.atan2(next.y - start.y, next.x - start.x);
      level.drones.push({
        x: start.x,
        y: start.y,
        angle: ang,
        targetAngle: ang,
        waypoints: wps,
        wpIndex: wps.length > 1 ? 1 : 0,
        speed: d.speed || 0,
        rotSpeed: d.rotSpeed || 0,
        fov: d.fov || 1.0,
        range: d.range || 175,
        mode: 'patrol', // 'patrol' | 'investigate' | 'alert'
        investigatePos: null,
        investigateTimer: 0,
        conePoly: [],
      });
    });

    resetFoxToSpawn();
    state.vaultTime = 0;
    state.ghostRun = true;
    state.alertFlash = 0;
    syncHud();
  }

  function resetFoxToSpawn() {
    fox.x = level.spawn.x;
    fox.y = level.spawn.y;
    fox.vx = 0;
    fox.vy = 0;
    fox.dashTime = 0;
    fox.dashCooldown = 0;
    fox.chirpCooldown = 0;
    fox.spottedMeter = 0;
    fox.inShadow = false;
    fox.invuln = 1.2;
  }

  // ===== Geometry & Raycasting =====
  function isWallTile(col, row) {
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return true;
    return level.tiles[row][col] === '#';
  }

  function tileAtPos(x, y) {
    const col = Math.floor(x / TILE);
    const row = Math.floor(y / TILE);
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return '#';
    return level.tiles[row][col];
  }

  function resolveWallCollision(x, y, radius) {
    let nx = x;
    let ny = y;
    const minC = Math.max(0, Math.floor((nx - radius) / TILE) - 1);
    const maxC = Math.min(COLS - 1, Math.floor((nx + radius) / TILE) + 1);
    const minR = Math.max(0, Math.floor((ny - radius) / TILE) - 1);
    const maxR = Math.min(ROWS - 1, Math.floor((ny + radius) / TILE) + 1);

    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        if (level.tiles[r][c] !== '#') continue;
        const rx = c * TILE;
        const ry = r * TILE;
        const closestX = Math.max(rx, Math.min(nx, rx + TILE));
        const closestY = Math.max(ry, Math.min(ny, ry + TILE));
        const dx = nx - closestX;
        const dy = ny - closestY;
        const distSq = dx * dx + dy * dy;
        if (distSq < radius * radius) {
          const dist = Math.sqrt(distSq) || 0.001;
          const overlap = radius - dist;
          nx += (dx / dist) * overlap;
          ny += (dy / dist) * overlap;
        }
      }
    }
    return { x: nx, y: ny };
  }

  function castRay(ox, oy, angle, maxDist) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const step = 4;
    let dist = 0;
    while (dist < maxDist) {
      dist += step;
      const px = ox + dx * dist;
      const py = oy + dy * dist;
      if (px <= 0 || px >= W || py <= 0 || py >= H || tileAtPos(px, py) === '#') {
        // Binary refine for crisp wall edges
        let lo = dist - step;
        let hi = dist;
        for (let i = 0; i < 4; i++) {
          const mid = (lo + hi) * 0.5;
          const mx = ox + dx * mid;
          const my = oy + dy * mid;
          if (mx <= 0 || mx >= W || my <= 0 || my >= H || tileAtPos(mx, my) === '#') {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        return { x: ox + dx * hi, y: oy + dy * hi, dist: hi };
      }
    }
    return { x: ox + dx * maxDist, y: oy + dy * maxDist, dist: maxDist };
  }

  function hasLineOfSight(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return true;
    const hit = castRay(x1, y1, Math.atan2(dy, dx), dist);
    return hit.dist >= dist - 4;
  }

  function buildVisionCone(drone) {
    const rays = 30;
    const half = drone.fov * 0.5;
    const pts = [{ x: drone.x, y: drone.y }];
    for (let i = 0; i <= rays; i++) {
      const a = drone.angle - half + (drone.fov * i) / rays;
      const hit = castRay(drone.x, drone.y, a, drone.range);
      pts.push({ x: hit.x, y: hit.y });
    }
    drone.conePoly = pts;
  }

  // ===== Sound Ripples & Particles =====
  function emitRipple(x, y, maxRadius, color, alertDrones) {
    level.ripples.push({
      x: x,
      y: y,
      r: 6,
      maxR: maxRadius,
      color: color || 'rgba(74, 242, 255, 0.75)',
      alpha: 1,
    });

    if (!alertDrones) return;
    level.drones.forEach(function (d) {
      if (d.speed === 0) return; // stationary turret doesn't walk to noise
      const dist = Math.hypot(d.x - x, d.y - y);
      if (dist <= maxRadius + 24 && d.mode !== 'alert') {
        d.mode = 'investigate';
        d.investigatePos = { x: x, y: y };
        d.investigateTimer = 3.2;
        sfx.investigate();
      }
    });
  }

  function spawnParticles(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 110;
      level.particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        color: color,
        size: 2 + Math.random() * 2.5,
      });
    }
  }

  // ===== Fox Abilities =====
  function triggerDash() {
    if (state.phase !== 'playing' || fox.dashCooldown > 0 || fox.dashTime > 0) return;
    let dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    let dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    if (dx === 0 && dy === 0) {
      dx = Math.cos(fox.angle);
      dy = Math.sin(fox.angle);
    } else {
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
    }
    fox.dashDirX = dx;
    fox.dashDirY = dy;
    fox.angle = Math.atan2(dy, dx);
    fox.dashTime = 0.16;
    fox.dashCooldown = 2.0;
    sfx.dash();
    emitRipple(fox.x, fox.y, 175, 'rgba(255, 140, 58, 0.85)', true);
    spawnParticles(fox.x, fox.y, '#ff8c3a', 10);
  }

  function triggerChirp() {
    if (state.phase !== 'playing' || fox.chirpCooldown > 0) return;
    fox.chirpCooldown = 4.5;
    sfx.chirp();
    emitRipple(fox.x, fox.y, 280, 'rgba(74, 242, 255, 0.9)', true);
    spawnParticles(fox.x, fox.y, '#4af2ff', 8);
    showBanner('Decoy Chirp! Drones lured');
  }

  // ===== Banners & HUD =====
  function showBanner(msg) {
    bannerToast.textContent = msg;
    bannerToast.classList.add('is-visible');
    state.bannerTimer = 2.1;
  }

  function syncHud() {
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(state.best);
    vaultEl.textContent = String(state.vault);
    const hacked = level.terminals.filter(function (t) { return t.hacked; }).length;
    nodesEl.textContent = hacked + '/' + level.terminals.length;
    livesEl.textContent = String(state.lives);

    if (fox.dashCooldown <= 0) {
      dashStatusEl.textContent = 'READY';
      dashStatusEl.classList.add('is-ready');
    } else {
      dashStatusEl.textContent = fox.dashCooldown.toFixed(1) + 's';
      dashStatusEl.classList.remove('is-ready');
    }

    if (fox.chirpCooldown <= 0) {
      chirpStatusEl.textContent = 'READY';
      chirpStatusEl.classList.add('is-ready');
    } else {
      chirpStatusEl.textContent = fox.chirpCooldown.toFixed(1) + 's';
      chirpStatusEl.classList.remove('is-ready');
    }
  }

  function addScore(pts) {
    const mult = state.eggTimer > 0 ? 2 : 1;
    state.score += Math.round(pts * mult);
    if (state.score > state.best) {
      state.best = state.score;
      saveBest(state.best);
    }
  }

  // ===== Simulation Step =====
  function angleDiff(a, b) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function stepSim(dt) {
    state.vaultTime += dt;
    if (state.eggTimer > 0) state.eggTimer = Math.max(0, state.eggTimer - dt);
    if (state.alertFlash > 0) state.alertFlash = Math.max(0, state.alertFlash - dt);
    if (state.bannerTimer > 0) {
      state.bannerTimer -= dt;
      if (state.bannerTimer <= 0) bannerToast.classList.remove('is-visible');
    }

    // Fox timers
    if (fox.dashCooldown > 0) fox.dashCooldown = Math.max(0, fox.dashCooldown - dt);
    if (fox.chirpCooldown > 0) fox.chirpCooldown = Math.max(0, fox.chirpCooldown - dt);
    if (fox.invuln > 0) fox.invuln = Math.max(0, fox.invuln - dt);

    fox.sneaking = input.shift || fox.touchSneak;

    // Fox movement
    if (fox.dashTime > 0) {
      fox.dashTime = Math.max(0, fox.dashTime - dt);
      const dashSpd = 520;
      const res = resolveWallCollision(
        fox.x + fox.dashDirX * dashSpd * dt,
        fox.y + fox.dashDirY * dashSpd * dt,
        fox.radius
      );
      fox.x = res.x;
      fox.y = res.y;
      level.afterimages.push({ x: fox.x, y: fox.y, angle: fox.angle, alpha: 0.6 });
    } else {
      let mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      let my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
      if (mx !== 0 || my !== 0) {
        const len = Math.hypot(mx, my);
        mx /= len;
        my /= len;
        const spd = fox.sneaking ? fox.speed * 0.52 : fox.speed;
        fox.vx = mx * spd;
        fox.vy = my * spd;
        fox.angle = Math.atan2(my, mx);
        fox.tailPhase += dt * (fox.sneaking ? 6 : 12);

        const res = resolveWallCollision(fox.x + fox.vx * dt, fox.y + fox.vy * dt, fox.radius);
        fox.x = res.x;
        fox.y = res.y;

        // Footstep sound ripples when not sneaking and not in Nine-Tails mode
        if (!fox.sneaking && state.eggTimer <= 0) {
          fox.stepTimer += dt;
          if (fox.stepTimer >= 0.34) {
            fox.stepTimer = 0;
            sfx.step();
            emitRipple(fox.x, fox.y, 82, 'rgba(255, 179, 71, 0.45)', true);
          }
        }
      } else {
        fox.vx = 0;
        fox.vy = 0;
        fox.tailPhase += dt * 2.5;
      }
    }

    fox.inShadow = tileAtPos(fox.x, fox.y) === 'S' && fox.dashTime <= 0;

    // Laser gates
    for (let i = 0; i < level.lasers.length; i++) {
      const l = level.lasers[i];
      l.timer += dt;
      l.active = Math.sin(l.timer * 2.1) > -0.25;
      if (l.active && fox.invuln <= 0 && fox.dashTime <= 0) {
        const hitDist = l.horiz ? Math.abs(fox.y - l.y) < 10 && Math.abs(fox.x - l.x) < TILE * 0.48
          : Math.abs(fox.x - l.x) < 10 && Math.abs(fox.y - l.y) < TILE * 0.48;
        if (hitDist) {
          handleCaught('Zapped by a laser gate!');
          return;
        }
      }
    }

    // Terminals (auto-hack when nearby)
    let allHacked = true;
    for (let i = 0; i < level.terminals.length; i++) {
      const t = level.terminals[i];
      if (t.hacked) continue;
      allHacked = false;
      const dist = Math.hypot(fox.x - t.x, fox.y - t.y);
      if (dist <= 30) {
        const prevStep = Math.floor(t.progress * 4);
        t.progress = Math.min(1, t.progress + dt * 0.95);
        const curStep = Math.floor(t.progress * 4);
        if (curStep > prevStep && t.progress < 1) sfx.hackTick(t.progress);
        if (t.progress >= 1) {
          t.hacked = true;
          addScore(250);
          sfx.nodeDone();
          spawnParticles(t.x, t.y, '#34f5a1', 16);
          showBanner('Node Hacked! +250');
        }
      } else if (t.progress > 0) {
        t.progress = Math.max(0, t.progress - dt * 0.35);
      }
    }
    if (allHacked && !level.exit.open) {
      level.exit.open = true;
      showBanner('All Nodes Hacked — Extraction Portal Open!');
      spawnParticles(level.exit.x, level.exit.y, '#34f5a1', 20);
    }

    // Bonus Gems
    for (let i = 0; i < level.gems.length; i++) {
      const g = level.gems[i];
      g.bob += dt * 3;
      if (!g.collected && Math.hypot(fox.x - g.x, fox.y - g.y) <= 22) {
        g.collected = true;
        addScore(150);
        sfx.gem();
        spawnParticles(g.x, g.y, '#ffd166', 14);
        showBanner('Data Shard! +150');
      }
    }

    // Extraction check
    if (level.exit.open && Math.hypot(fox.x - level.exit.x, fox.y - level.exit.y) <= 24) {
      handleVaultClear();
      return;
    }

    // Drones AI & Detection
    let seenThisFrame = false;
    for (let i = 0; i < level.drones.length; i++) {
      const d = level.drones[i];
      if (d.speed === 0) {
        // Stationary rotating scanner
        d.angle += d.rotSpeed * dt;
      } else if (d.mode === 'investigate' && d.investigatePos) {
        const dx = d.investigatePos.x - d.x;
        const dy = d.investigatePos.y - d.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 14) {
          const desired = Math.atan2(dy, dx);
          d.angle += angleDiff(d.angle, desired) * Math.min(1, dt * 6);
          const stepSpd = d.speed * 0.85;
          const res = resolveWallCollision(
            d.x + Math.cos(d.angle) * stepSpd * dt,
            d.y + Math.sin(d.angle) * stepSpd * dt,
            13
          );
          d.x = res.x;
          d.y = res.y;
        } else {
          d.angle += 1.6 * dt; // look around
        }
        d.investigateTimer -= dt;
        if (d.investigateTimer <= 0) {
          d.mode = 'patrol';
          d.investigatePos = null;
        }
      } else {
        // Patrol waypoints
        const wp = d.waypoints[d.wpIndex];
        const dx = wp.x - d.x;
        const dy = wp.y - d.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 8) {
          d.wpIndex = (d.wpIndex + 1) % d.waypoints.length;
        } else {
          const desired = Math.atan2(dy, dx);
          d.angle += angleDiff(d.angle, desired) * Math.min(1, dt * 7);
          const res = resolveWallCollision(
            d.x + (dx / dist) * d.speed * dt,
            d.y + (dy / dist) * d.speed * dt,
            13
          );
          d.x = res.x;
          d.y = res.y;
        }
      }

      buildVisionCone(d);

      // Check if fox is inside vision cone
      if (fox.invuln <= 0) {
        const effRange = fox.inShadow ? d.range * 0.5 : d.range;
        const distToFox = Math.hypot(fox.x - d.x, fox.y - d.y);
        if (distToFox <= effRange) {
          const angToFox = Math.atan2(fox.y - d.y, fox.x - d.x);
          if (Math.abs(angleDiff(d.angle, angToFox)) <= d.fov * 0.5) {
            if (hasLineOfSight(d.x, d.y, fox.x, fox.y)) {
              seenThisFrame = true;
              d.mode = 'alert';
            }
          }
        }
      }
      if (!seenThisFrame && d.mode === 'alert') {
        d.mode = 'patrol';
      }
    }

    if (seenThisFrame) {
      fox.spottedMeter = Math.min(1, fox.spottedMeter + dt * 2.8);
      if (fox.spottedMeter >= 1) {
        handleCaught('Spotted by a security drone!');
        return;
      }
    } else {
      fox.spottedMeter = Math.max(0, fox.spottedMeter - dt * 1.8);
    }

    // Update ripples, particles, afterimages
    for (let i = level.ripples.length - 1; i >= 0; i--) {
      const r = level.ripples[i];
      r.r += 260 * dt;
      r.alpha = Math.max(0, 1 - r.r / r.maxR);
      if (r.r >= r.maxR) level.ripples.splice(i, 1);
    }

    for (let i = level.particles.length - 1; i >= 0; i--) {
      const p = level.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) level.particles.splice(i, 1);
    }

    for (let i = level.afterimages.length - 1; i >= 0; i--) {
      const a = level.afterimages[i];
      a.alpha -= dt * 2.6;
      if (a.alpha <= 0) level.afterimages.splice(i, 1);
    }

    syncHud();
  }

  function handleCaught(reason) {
    sfx.alert();
    state.ghostRun = false;
    state.alertFlash = 0.45;
    state.lives -= 1;
    spawnParticles(fox.x, fox.y, '#ff3b6b', 20);
    syncHud();

    if (state.lives <= 0) {
      state.phase = 'gameover';
      clearInputs();
      showOverlay(
        'Caught in the Grid',
        reason + ' You reached Vault ' + state.vault + ' (' + level.name + ') with a score of ' + state.score + '.',
        'Best Score: ' + state.best + ' — Ready for another heist?',
        'Play Again',
        false
      );
    } else {
      resetFoxToSpawn();
      showBanner(reason + ' (' + state.lives + ' lives left)');
    }
  }

  function handleVaultClear() {
    sfx.clear();
    const baseBonus = 500 * state.vault;
    const timeBonus = Math.max(0, Math.round((45 - state.vaultTime) * 15));
    const ghostBonus = state.ghostRun ? 500 : 0;
    addScore(baseBonus + timeBonus + ghostBonus);
    syncHud();

    state.phase = 'vaultclear';
    clearInputs();
    showOverlay(
      'Vault ' + state.vault + ' Cleared!',
      'Kitsune slipped through ' + level.name + ' in ' + state.vaultTime.toFixed(1) + 's.',
      'Clear: +' + baseBonus + '  •  Speed: +' + timeBonus + (ghostBonus ? '  •  Ghost Bonus: +500!' : '  •  (Detected: no Ghost Bonus)'),
      'Next Vault →',
      true
    );
  }

  // ===== Rendering =====
  function draw() {
    ctx.clearRect(0, 0, W, H);

    // Subtle cyber grid background
    ctx.fillStyle = '#080a16';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(74, 242, 255, 0.045)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += TILE) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += TILE) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Shadow alcoves & Walls
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = level.tiles[r][c];
        const x = c * TILE;
        const y = r * TILE;
        if (ch === 'S') {
          ctx.fillStyle = 'rgba(168, 85, 247, 0.22)';
          ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.4)';
          ctx.strokeRect(x + 2, y + 2, TILE - 4, TILE - 4);
        } else if (ch === '#') {
          ctx.fillStyle = '#151a36';
          ctx.fillRect(x, y, TILE, TILE);
          ctx.strokeStyle = 'rgba(74, 242, 255, 0.25)';
          ctx.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
        }
      }
    }

    // Extraction portal
    const ex = level.exit;
    ctx.save();
    ctx.translate(ex.x, ex.y);
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, Math.PI * 2);
    ctx.fillStyle = ex.open ? 'rgba(52, 245, 161, 0.25)' : 'rgba(154, 167, 204, 0.12)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = ex.open ? '#34f5a1' : '#556080';
    ctx.stroke();
    ctx.fillStyle = ex.open ? '#34f5a1' : '#7b87a8';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ex.open ? 'EXIT' : 'LOCK', 0, 0);
    ctx.restore();

    // Terminals
    level.terminals.forEach(function (t) {
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.fillStyle = t.hacked ? 'rgba(52, 245, 161, 0.22)' : 'rgba(74, 242, 255, 0.18)';
      ctx.strokeStyle = t.hacked ? '#34f5a1' : '#4af2ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-11, -11, 22, 22, 5);
      ctx.fill();
      ctx.stroke();

      if (t.progress > 0 && !t.hacked) {
        ctx.beginPath();
        ctx.arc(0, 0, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t.progress);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.fillStyle = t.hacked ? '#34f5a1' : '#4af2ff';
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // Bonus Gems
    level.gems.forEach(function (g) {
      if (g.collected) return;
      const dy = Math.sin(g.bob) * 3;
      ctx.save();
      ctx.translate(g.x, g.y + dy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#ffd166';
      ctx.shadowColor = '#ffd166';
      ctx.shadowBlur = 10;
      ctx.fillRect(-6, -6, 12, 12);
      ctx.restore();
    });

    // Laser gates
    level.lasers.forEach(function (l) {
      ctx.save();
      ctx.strokeStyle = l.active ? '#ff3b6b' : 'rgba(255, 59, 107, 0.22)';
      ctx.lineWidth = l.active ? 4 : 1.5;
      if (l.active) {
        ctx.shadowColor = '#ff3b6b';
        ctx.shadowBlur = 12;
      }
      ctx.beginPath();
      if (l.horiz) {
        ctx.moveTo(l.x - TILE / 2, l.y);
        ctx.lineTo(l.x + TILE / 2, l.y);
      } else {
        ctx.moveTo(l.x, l.y - TILE / 2);
        ctx.lineTo(l.x, l.y + TILE / 2);
      }
      ctx.stroke();
      ctx.restore();
    });

    // Sound Ripples
    level.ripples.forEach(function (r) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = r.alpha;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    });

    // Raycasted Drone Vision Cones & Drones
    level.drones.forEach(function (d) {
      if (d.conePoly.length > 2) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(d.conePoly[0].x, d.conePoly[0].y);
        for (let i = 1; i < d.conePoly.length; i++) {
          ctx.lineTo(d.conePoly[i].x, d.conePoly[i].y);
        }
        ctx.closePath();

        if (state.eggTimer > 0) {
          const hue = (Date.now() * 0.18) % 360;
          ctx.fillStyle = 'hsla(' + hue + ', 90%, 60%, 0.18)';
        } else if (d.mode === 'alert') {
          ctx.fillStyle = 'rgba(255, 59, 107, 0.32)';
        } else if (d.mode === 'investigate') {
          ctx.fillStyle = 'rgba(255, 179, 71, 0.25)';
        } else {
          ctx.fillStyle = 'rgba(74, 242, 255, 0.17)';
        }
        ctx.fill();
        ctx.restore();
      }

      // Drone body
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.angle);
      ctx.fillStyle = d.mode === 'alert' ? '#ff3b6b' : d.mode === 'investigate' ? '#ffb347' : '#4af2ff';
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#070812';
      ctx.fillRect(3, -3, 6, 6);
      ctx.restore();

      if (d.mode === 'investigate' || d.mode === 'alert') {
        ctx.fillStyle = d.mode === 'alert' ? '#ff3b6b' : '#ffb347';
        ctx.font = 'bold 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(d.mode === 'alert' ? '!' : '?', d.x, d.y - 16);
      }
    });

    // Dash Afterimages
    level.afterimages.forEach(function (a) {
      drawFox(a.x, a.y, a.angle, a.alpha * 0.55, false, false);
    });

    // Kitsune the Fox
    const blink = fox.invuln > 0 && Math.floor(fox.invuln * 14) % 2 === 0;
    if (!blink) {
      drawFox(fox.x, fox.y, fox.angle, fox.inShadow ? 0.55 : 1, fox.sneaking, state.eggTimer > 0);
    }

    // Detection Meter above Fox
    if (fox.spottedMeter > 0) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillRect(fox.x - 16, fox.y - 24, 32, 5);
      ctx.fillStyle = '#ff3b6b';
      ctx.fillRect(fox.x - 16, fox.y - 24, 32 * fox.spottedMeter, 5);
    }

    // Particles
    level.particles.forEach(function (p) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // Alert screen flash
    if (state.alertFlash > 0) {
      ctx.fillStyle = 'rgba(255, 59, 107, ' + (state.alertFlash * 0.45) + ')';
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawFox(x, y, angle, alpha, sneaking, nineTails) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalAlpha = alpha;
    if (sneaking) ctx.scale(0.92, 0.86);

    const sway = Math.sin(fox.tailPhase) * 0.28;

    // Nine-tails golden aura or normal bushy tail
    if (nineTails) {
      for (let t = -2; t <= 2; t++) {
        ctx.save();
        ctx.rotate(sway + t * 0.28);
        ctx.fillStyle = t % 2 === 0 ? '#ffd166' : '#ff8c3a';
        ctx.beginPath();
        ctx.ellipse(-15, 0, 10, 4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else {
      ctx.save();
      ctx.rotate(sway);
      ctx.fillStyle = '#ff8c3a';
      ctx.beginPath();
      ctx.ellipse(-13, 0, 8.5, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
      // White tail tip
      ctx.fillStyle = '#fff5eb';
      ctx.beginPath();
      ctx.ellipse(-18, 0, 4, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Fox body/head
    ctx.fillStyle = nineTails ? '#ffd166' : '#ff7b29';
    ctx.beginPath();
    ctx.ellipse(0, 0, 11, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pointed snout
    ctx.beginPath();
    ctx.moveTo(6, -5);
    ctx.lineTo(15, 0);
    ctx.lineTo(6, 5);
    ctx.closePath();
    ctx.fill();

    // Nose tip
    ctx.fillStyle = '#121528';
    ctx.beginPath();
    ctx.arc(14.5, 0, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Pointed fox ears
    ctx.fillStyle = '#d9540f';
    ctx.beginPath();
    ctx.moveTo(-2, -6);
    ctx.lineTo(-7, -13);
    ctx.lineTo(3, -8);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-2, 6);
    ctx.lineTo(-7, 13);
    ctx.lineTo(3, 8);
    ctx.closePath();
    ctx.fill();

    // Glowing cyber-goggles
    ctx.fillStyle = '#4af2ff';
    ctx.fillRect(4, -5.5, 3, 4);
    ctx.fillRect(4, 1.5, 3, 4);

    ctx.restore();
  }

  // ===== Overlay & Flow =====
  function showOverlay(title, text, meta, btnLabel, showSecondary) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayMeta.textContent = meta;
    overlayBtn.textContent = btnLabel;
    if (showSecondary) {
      overlaySecondaryBtn.classList.remove('is-hidden');
    } else {
      overlaySecondaryBtn.classList.add('is-hidden');
    }
    overlay.classList.remove('is-hidden');
  }

  function hideOverlay() {
    overlay.classList.add('is-hidden');
  }

  function startNewRun() {
    state.score = 0;
    state.vault = 1;
    state.lives = 3;
    state.eggTimer = 0;
    state.eggSeq = 0;
    loadVault(1);
    state.phase = 'playing';
    state.lastTs = 0;
    hideOverlay();
    showBanner('Vault 1: ' + level.name);
  }

  function nextVault() {
    state.vault += 1;
    loadVault(state.vault);
    state.phase = 'playing';
    state.lastTs = 0;
    hideOverlay();
    showBanner('Vault ' + state.vault + ': ' + level.name);
  }

  function pauseGame() {
    if (state.phase !== 'playing') return;
    state.phase = 'paused';
    clearInputs();
    showOverlay(
      'Paused',
      'Kitsune is tucked in the shadows.',
      'Vault ' + state.vault + ': ' + level.name + '  •  Score: ' + state.score,
      'Resume',
      true
    );
  }

  function resumeGame() {
    if (state.phase !== 'paused') return;
    state.phase = 'playing';
    state.lastTs = 0;
    hideOverlay();
  }

  function clearInputs() {
    input.up = false;
    input.down = false;
    input.left = false;
    input.right = false;
    input.shift = false;
  }

  // ===== Input Handling =====
  window.addEventListener('keydown', function (e) {
    const code = e.code;

    // Easter egg: type FOX during active play
    if (state.phase === 'playing' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const ch = (e.key || '').toUpperCase();
      if (ch.length === 1 && ch >= 'A' && ch <= 'Z') {
        if (ch === EGG_WORD[state.eggSeq]) {
          state.eggSeq++;
          if (state.eggSeq >= EGG_WORD.length) {
            state.eggSeq = 0;
            state.eggTimer = EGG_DURATION;
            sfx.egg();
            showBanner('Nine-Tails Mode! 2× Score & Silent Steps');
          }
        } else {
          state.eggSeq = ch === EGG_WORD[0] ? 1 : 0;
        }
      }
    }

    // Movement keys latched before repeat guard so held keys survive pause/resume
    if (code === 'ArrowUp' || code === 'KeyW') { input.up = true; e.preventDefault(); }
    if (code === 'ArrowDown' || code === 'KeyS') { input.down = true; e.preventDefault(); }
    if (code === 'ArrowLeft' || code === 'KeyA') { input.left = true; e.preventDefault(); }
    if (code === 'ArrowRight' || code === 'KeyD') { input.right = true; e.preventDefault(); }
    if (code === 'ShiftLeft' || code === 'ShiftRight') { input.shift = true; }

    if (e.repeat) return;

    if (code === 'KeyM') {
      toggleMute();
      return;
    }

    if (code === 'KeyP' || code === 'Escape') {
      if (state.phase === 'playing') pauseGame();
      else if (state.phase === 'paused') resumeGame();
      return;
    }

    if (state.phase === 'playing') {
      if (code === 'Space') {
        e.preventDefault();
        triggerDash();
      } else if (code === 'KeyE' || code === 'KeyF') {
        triggerChirp();
      }
      return;
    }

    // Overlay keyboard activation (skip if a button already has focus)
    if (code === 'Space' || code === 'Enter') {
      if (e.target && e.target.closest && e.target.closest('button, a, input')) return;
      e.preventDefault();
      overlayBtn.click();
    }
  });

  window.addEventListener('keyup', function (e) {
    const code = e.code;
    if (code === 'ArrowUp' || code === 'KeyW') input.up = false;
    if (code === 'ArrowDown' || code === 'KeyS') input.down = false;
    if (code === 'ArrowLeft' || code === 'KeyA') input.left = false;
    if (code === 'ArrowRight' || code === 'KeyD') input.right = false;
    if (code === 'ShiftLeft' || code === 'ShiftRight') input.shift = false;
  });

  window.addEventListener('blur', function () {
    clearInputs();
    if (state.phase === 'playing') pauseGame();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      clearInputs();
      if (state.phase === 'playing') pauseGame();
    }
  });

  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  overlayBtn.addEventListener('click', function () {
    overlayBtn.blur();
    if (state.phase === 'title' || state.phase === 'gameover') startNewRun();
    else if (state.phase === 'paused') resumeGame();
    else if (state.phase === 'vaultclear') nextVault();
  });

  overlaySecondaryBtn.addEventListener('click', function () {
    overlaySecondaryBtn.blur();
    startNewRun();
  });

  function toggleMute() {
    muted = !muted;
    muteBtn.textContent = muted ? '🔇' : '🔊';
  }

  pauseBtn.addEventListener('click', function () {
    pauseBtn.blur();
    if (state.phase === 'playing') pauseGame();
    else if (state.phase === 'paused') resumeGame();
  });

  muteBtn.addEventListener('click', function () {
    muteBtn.blur();
    toggleMute();
  });

  // Touch bindings
  function bindDirBtn(btn, key) {
    if (!btn) return;
    btn.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      input[key] = true;
    });
    const up = function () { input[key] = false; };
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('pointerleave', up);
  }
  bindDirBtn(btnUp, 'up');
  bindDirBtn(btnDown, 'down');
  bindDirBtn(btnLeft, 'left');
  bindDirBtn(btnRight, 'right');

  if (btnSneak) {
    btnSneak.addEventListener('click', function () {
      fox.touchSneak = !fox.touchSneak;
      btnSneak.setAttribute('aria-pressed', fox.touchSneak ? 'true' : 'false');
    });
  }
  if (btnChirp) btnChirp.addEventListener('click', triggerChirp);
  if (btnDash) btnDash.addEventListener('click', triggerDash);

  // ===== Main Loop =====
  function loop(ts) {
    if (state.phase === 'playing') {
      if (!state.lastTs) state.lastTs = ts;
      const dt = Math.min(0.05, Math.max(0, (ts - state.lastTs) / 1000));
      state.lastTs = ts;
      stepSim(dt);
    }
    draw();
    requestAnimationFrame(loop);
  }

  // ===== Test Hooks =====
  window.__shadowgrid = {
    state: function () { return { phase: state.phase, score: state.score, vault: state.vault, lives: state.lives, eggTimer: state.eggTimer }; },
    fox: function () { return { x: fox.x, y: fox.y, inShadow: fox.inShadow, spottedMeter: fox.spottedMeter }; },
    drones: function () { return level.drones.map(function (d) { return { x: d.x, y: d.y, mode: d.mode }; }); },
    start: startNewRun,
    step: stepSim,
    loadVault: loadVault,
    triggerDash: triggerDash,
    triggerChirp: triggerChirp,
  };

  // Init
  loadVault(1);
  requestAnimationFrame(loop);
})();
