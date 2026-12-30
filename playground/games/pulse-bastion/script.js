(() => {
  'use strict';

  // =========================================================================
  // Constants & Definitions
  // =========================================================================
  const COLS = 16;
  const ROWS = 10;
  const CELL = 48;
  const W = COLS * CELL; // 768
  const H = ROWS * CELL; // 480

  const BEST_KEY = 'pulseBastionBest_v1';
  const MUTE_KEY = 'pulseBastionMuted_v1';
  const CLEARS_KEY = 'pulseBastionClears_v1';
  const ENDLESS_KEY = 'pulseBastionEndless_v1';

  const OVERDRIVE_WORD = 'overdrive';
  const OVERDRIVE_DURATION = 12.0;
  const OVERDRIVE_BUF_TIMEOUT_MS = 2000;

  const TARGET_MODES = ['first', 'strong', 'close'];
  const TARGET_LABELS = { first: 'First', strong: 'Strong', close: 'Close' };

  const POWER_NODE_DEFS = {
    rate: {
      id: 'rate',
      name: 'Rapid Core',
      short: 'SPD',
      icon: '⚡',
      label: '+25% Fire Rate',
      color: '#38f6ff',
      fireRateMult: 1.25,
      rangeMult: 1,
      damageMult: 1,
    },
    range: {
      id: 'range',
      name: 'Relay Dish',
      short: 'RNG',
      icon: '◎',
      label: '+20% Range',
      color: '#b074ff',
      fireRateMult: 1,
      rangeMult: 1.2,
      damageMult: 1,
    },
    dmg: {
      id: 'dmg',
      name: 'Amp Core',
      short: 'DMG',
      icon: '▲',
      label: '+25% Damage',
      color: '#ff7b3d',
      fireRateMult: 1,
      rangeMult: 1,
      damageMult: 1.25,
    },
  };

  const DIFFICULTIES = {
    chill: {
      id: 'chill',
      name: 'Chill',
      startCredits: 200,
      startLives: 25,
      hpMult: 0.8,
      scoreMult: 1.0,
    },
    normal: {
      id: 'normal',
      name: 'Normal',
      startCredits: 160,
      startLives: 20,
      hpMult: 1.0,
      scoreMult: 1.25,
    },
    hard: {
      id: 'hard',
      name: 'Hard',
      startCredits: 140,
      startLives: 12,
      hpMult: 1.32,
      scoreMult: 1.65,
    },
  };

  const MAPS = {
    switchback: {
      id: 'switchback',
      name: 'Switchback',
      waves: 12,
      waypoints: [
        [0, 1], [13, 1], [13, 4], [2, 4], [2, 7], [15, 7],
      ],
      nodes: [
        { col: 11, row: 2, kind: 'dmg' },
        { col: 4, row: 5, kind: 'rate' },
        { col: 10, row: 6, kind: 'range' },
        { col: 14, row: 5, kind: 'dmg' },
      ],
    },
    helix: {
      id: 'helix',
      name: 'Twin Helix',
      waves: 14,
      waypoints: [
        [0, 2], [4, 2], [4, 8], [8, 8], [8, 1], [12, 1], [12, 7], [15, 7],
      ],
      nodes: [
        { col: 6, row: 6, kind: 'dmg' },
        { col: 10, row: 3, kind: 'rate' },
        { col: 2, row: 4, kind: 'range' },
        { col: 13, row: 5, kind: 'rate' },
      ],
    },
    citadel: {
      id: 'citadel',
      name: 'Core Citadel',
      waves: 16,
      waypoints: [
        [0, 1], [14, 1], [14, 8], [1, 8], [1, 3], [12, 3], [12, 6], [5, 6], [5, 5], [8, 5],
      ],
      nodes: [
        { col: 7, row: 4, kind: 'dmg' },
        { col: 13, row: 2, kind: 'rate' },
        { col: 3, row: 6, kind: 'range' },
        { col: 10, row: 7, kind: 'dmg' },
      ],
    },
  };

  const TURRET_DEFS = {
    pulse: {
      id: 'pulse',
      name: 'Pulse',
      color: '#38f6ff',
      glow: 'rgba(56, 246, 255, 0.55)',
      cost: 50,
      upgradeCosts: [45, 75],
      damage: [18, 30, 44],
      range: [135, 152, 172],
      fireRate: [2.2, 2.8, 3.6], // shots/sec
      projSpeed: 560,
      desc: 'Rapid plasma turret',
    },
    frost: {
      id: 'frost',
      name: 'Frost',
      color: '#73d2ff',
      glow: 'rgba(115, 210, 255, 0.55)',
      cost: 70,
      upgradeCosts: [55, 85],
      damage: [12, 20, 32],
      range: [122, 138, 156],
      fireRate: [0.88, 1.02, 1.18],
      splash: [64, 76, 90],
      slow: [0.35, 0.48, 0.58],
      slowDur: [2.2, 2.6, 3.1],
      projSpeed: 420,
      desc: 'Cryo AoE slow emitter',
    },
    rail: {
      id: 'rail',
      name: 'Rail',
      color: '#ff4fd8',
      glow: 'rgba(255, 79, 216, 0.58)',
      cost: 100,
      upgradeCosts: [80, 125],
      damage: [62, 108, 172],
      range: [215, 248, 284],
      fireRate: [0.54, 0.64, 0.76],
      pierce: [3, 4, 6],
      armorPierce: true,
      desc: 'Long-range piercing beam',
    },
    tesla: {
      id: 'tesla',
      name: 'Tesla',
      color: '#ffd45e',
      glow: 'rgba(255, 212, 94, 0.58)',
      cost: 115,
      upgradeCosts: [90, 135],
      damage: [25, 42, 65],
      range: [138, 156, 174],
      fireRate: [1.15, 1.35, 1.6],
      chains: [3, 4, 5],
      chainRange: 112,
      desc: 'Chain lightning coil',
    },
    mortar: {
      id: 'mortar',
      name: 'Nova',
      color: '#ff7b3d',
      glow: 'rgba(255, 123, 61, 0.6)',
      cost: 130,
      upgradeCosts: [100, 145],
      damage: [48, 78, 120],
      range: [210, 238, 268],
      fireRate: [0.46, 0.56, 0.68],
      splash: [74, 88, 104],
      projSpeed: 290,
      desc: 'Long-range explosive plasma artillery',
    },
  };

  const ENEMY_DEFS = {
    scout: {
      id: 'scout',
      name: 'Scout',
      hp: 46,
      speed: 96,
      bounty: 9,
      score: 35,
      livesCost: 1,
      radius: 10,
      color: '#38f6ff',
      shape: 'diamond',
    },
    trooper: {
      id: 'trooper',
      name: 'Trooper',
      hp: 78,
      speed: 68,
      bounty: 12,
      score: 50,
      livesCost: 1,
      radius: 12,
      color: '#6dff8f',
      shape: 'octagon',
    },
    swarm: {
      id: 'swarm',
      name: 'Swarm',
      hp: 34,
      speed: 112,
      bounty: 6,
      score: 25,
      livesCost: 1,
      radius: 8,
      color: '#ffe066',
      shape: 'chevron',
    },
    heavy: {
      id: 'heavy',
      name: 'Heavy',
      hp: 215,
      speed: 44,
      bounty: 24,
      score: 110,
      livesCost: 2,
      radius: 15,
      color: '#ff964f',
      shape: 'hex',
      armor: 0.28, // 28% dmg reduction vs non-rail
    },
    shielder: {
      id: 'shielder',
      name: 'Shielder',
      hp: 115,
      shield: 65,
      speed: 62,
      bounty: 20,
      score: 95,
      livesCost: 1,
      radius: 13,
      color: '#b074ff',
      shape: 'ring',
    },
    splitter: {
      id: 'splitter',
      name: 'Splitter',
      hp: 105,
      speed: 58,
      bounty: 14,
      score: 75,
      livesCost: 2,
      radius: 13,
      color: '#ff6ec7',
      shape: 'split',
      splitCount: 3,
      splitType: 'swarm',
    },
    medic: {
      id: 'medic',
      name: 'Medic',
      hp: 125,
      speed: 60,
      bounty: 22,
      score: 100,
      livesCost: 1,
      radius: 13,
      color: '#4fffb0',
      shape: 'cross',
      healRadius: 92,
      healInterval: 3.0,
      healPct: 0.16,
    },
    boss: {
      id: 'boss',
      name: 'Dreadnought',
      hp: 760,
      shield: 140,
      speed: 36,
      bounty: 95,
      score: 450,
      livesCost: 4,
      radius: 19,
      color: '#ff4f7a',
      shape: 'boss',
      armor: 0.2,
      slowResist: 0.5,
      auraRadius: 150,
      auraInterval: 4.8,
      isBoss: true,
    },
  };

  // =========================================================================
  // DOM References
  // =========================================================================
  const boardWrap = document.getElementById('board-wrap');
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');

  const creditsEl = document.getElementById('credits-value');
  const livesEl = document.getElementById('lives-value');
  const waveEl = document.getElementById('wave-value');
  const scoreEl = document.getElementById('score-value');
  const bestEl = document.getElementById('best-value');

  const speedBtn = document.getElementById('speed-btn');
  const autoBtn = document.getElementById('auto-btn');
  const pauseBtn = document.getElementById('pause-btn');
  const muteBtn = document.getElementById('mute-btn');

  const bannerToast = document.getElementById('banner-toast');
  const overlayEl = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayMeta = document.getElementById('overlay-meta');
  const setupSelectors = document.getElementById('setup-selectors');
  const overlayButton = document.getElementById('overlay-button');
  const overlaySecondary = document.getElementById('overlay-secondary');

  const mapPills = Array.from(document.querySelectorAll('#map-pills .selector-pill'));
  const diffPills = Array.from(document.querySelectorAll('#diff-pills .selector-pill'));
  const turretCards = Array.from(document.querySelectorAll('.turret-card[data-turret]'));

  const inspectorIdle = document.getElementById('inspector-idle');
  const inspectorHint = document.getElementById('inspector-hint');
  const inspectorSelected = document.getElementById('inspector-selected');
  const selTitle = document.getElementById('sel-title');
  const selStats = document.getElementById('sel-stats');
  const targetBtn = document.getElementById('target-btn');
  const upgradeBtn = document.getElementById('upgrade-btn');
  const sellBtn = document.getElementById('sell-btn');
  const deselectBtn = document.getElementById('deselect-btn');

  const waveBtn = document.getElementById('wave-btn');
  const waveBtnLabel = document.getElementById('wave-btn-label');
  const waveBtnSub = document.getElementById('wave-btn-sub');
  const waveIntelLabel = document.getElementById('wave-intel-label');
  const waveIntelChips = document.getElementById('wave-intel-chips');

  // =========================================================================
  // Web Audio Synth SFX
  // =========================================================================
  let audioCtx = null;
  let muted = loadBool(MUTE_KEY, false);

  function loadBool(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v === '1';
    } catch {
      return fallback;
    }
  }

  function loadBest() {
    try {
      const n = parseInt(localStorage.getItem(BEST_KEY) || '0', 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  function saveBest(val) {
    try {
      localStorage.setItem(BEST_KEY, String(val));
    } catch {}
  }

  function loadClears() {
    try {
      return JSON.parse(localStorage.getItem(CLEARS_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveClear(mapId, diffId) {
    const c = loadClears();
    c[`${mapId}:${diffId}`] = true;
    try {
      localStorage.setItem(CLEARS_KEY, JSON.stringify(c));
    } catch {}
  }

  function loadBestEndless() {
    try {
      const n = parseInt(localStorage.getItem(ENDLESS_KEY) || '0', 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  function saveBestEndless(val) {
    try {
      localStorage.setItem(ENDLESS_KEY, String(val));
    } catch {}
  }

  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      try {
        audioCtx = new Ctx();
      } catch {
        return null;
      }
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, endFreq, dur, type = 'sine', gainVal = 0.08, delay = 0) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainVal, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(ac.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  const sfx = {
    place() {
      playTone(320, 620, 0.09, 'triangle', 0.09);
      playTone(620, 880, 0.07, 'sine', 0.06, 0.04);
    },
    upgrade() {
      playTone(440, 660, 0.09, 'triangle', 0.09);
      playTone(660, 990, 0.12, 'sine', 0.08, 0.06);
    },
    sell() {
      playTone(540, 320, 0.09, 'sine', 0.07);
      playTone(720, 540, 0.08, 'triangle', 0.05, 0.04);
    },
    error() {
      playTone(170, 115, 0.11, 'sawtooth', 0.06);
    },
    pulse() {
      playTone(760, 340, 0.055, 'triangle', 0.032);
    },
    frost() {
      playTone(980, 420, 0.11, 'sine', 0.042);
    },
    rail() {
      playTone(1240, 180, 0.16, 'sawtooth', 0.055);
      playTone(520, 120, 0.14, 'triangle', 0.045);
    },
    tesla() {
      playTone(880, 1420, 0.06, 'square', 0.028);
      playTone(1320, 560, 0.07, 'sawtooth', 0.024, 0.025);
    },
    mortarLaunch() {
      playTone(190, 75, 0.16, 'triangle', 0.08);
      playTone(320, 120, 0.1, 'sine', 0.04);
    },
    mortarHit() {
      playTone(135, 38, 0.22, 'sawtooth', 0.09);
      playTone(260, 58, 0.18, 'triangle', 0.07, 0.02);
    },
    split() {
      playTone(620, 980, 0.08, 'triangle', 0.055);
    },
    heal() {
      playTone(580, 860, 0.12, 'sine', 0.045);
    },
    bossWarn() {
      playTone(165, 110, 0.28, 'sawtooth', 0.09);
      playTone(220, 146, 0.26, 'triangle', 0.07, 0.06);
    },
    bossAura() {
      playTone(260, 520, 0.16, 'triangle', 0.06);
    },
    overdrive() {
      [523, 659, 784, 1046, 1318].forEach((f, idx) => {
        playTone(f, f * 1.04, 0.16, 'triangle', 0.075, idx * 0.055);
      });
    },
    kill() {
      playTone(360, 680, 0.06, 'sine', 0.04);
    },
    bossKill() {
      playTone(220, 440, 0.14, 'sawtooth', 0.09);
      playTone(440, 880, 0.2, 'triangle', 0.09, 0.09);
      playTone(660, 1320, 0.24, 'sine', 0.08, 0.18);
    },
    breach() {
      playTone(240, 95, 0.22, 'sawtooth', 0.1);
    },
    waveStart() {
      playTone(330, 495, 0.11, 'triangle', 0.07);
      playTone(495, 660, 0.14, 'sine', 0.07, 0.08);
    },
    waveClear() {
      playTone(523, 659, 0.1, 'sine', 0.07);
      playTone(659, 784, 0.13, 'triangle', 0.07, 0.08);
    },
    victory() {
      [523, 659, 784, 1046].forEach((f, idx) => {
        playTone(f, f * 1.02, 0.2, 'triangle', 0.08, idx * 0.1);
      });
    },
    gameover() {
      [340, 270, 200, 130].forEach((f, idx) => {
        playTone(f, f * 0.9, 0.2, 'sawtooth', 0.07, idx * 0.12);
      });
    },
  };

  // =========================================================================
  // State
  // =========================================================================
  const state = {
    phase: 'title', // 'title' | 'playing' | 'paused' | 'victory' | 'gameover'
    mapId: 'switchback',
    diffId: 'normal',
    credits: 160,
    lives: 20,
    maxLives: 20,
    wave: 0,
    totalWaves: 12,
    endless: false,
    bestEndless: loadBestEndless(),
    score: 0,
    best: loadBest(),
    speed: 1, // 1, 2, or 3
    autoWave: false,
    autoTimer: 0,
    waveActive: false,
    spawnQueue: [],
    spawnTimer: 0,
    activeTool: null, // 'pulse' | 'frost' | 'rail' | 'tesla' | 'mortar' | null
    selectedTurretId: null,
    hoverCell: null, // { col, row } | null
    turrets: [],
    enemies: [],
    projectiles: [],
    beams: [],
    arcs: [],
    rings: [],
    particles: [],
    floats: [],
    pathGrid: [],
    pathPoints: [],
    pathSegments: [],
    powerNodes: [],
    powerNodeMap: new Map(),
    totalPathLen: 0,
    nextId: 1,
    elapsed: 0,
    shake: 0,
    coreFlash: 0,
    kills: 0,
    toastTimer: 0,
    overdriveTimer: 0,
    overdriveBuf: '',
    overdriveBufAt: 0,
  };

  // =========================================================================
  // Path & Map Geometry
  // =========================================================================
  function buildMapGeometry(mapId) {
    const map = MAPS[mapId] || MAPS.switchback;
    const grid = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
    const pts = map.waypoints.map(([c, r]) => ({
      col: c,
      row: r,
      x: c * CELL + CELL / 2,
      y: r * CELL + CELL / 2,
    }));

    const segs = [];
    let totalLen = 0;

    for (let i = 0; i < map.waypoints.length - 1; i++) {
      const [c1, r1] = map.waypoints[i];
      const [c2, r2] = map.waypoints[i + 1];
      let c = c1;
      let r = r1;
      if (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
        grid[r][c] = true;
      }
      // Guard against malformed non-axis-aligned waypoints (BUG-BASTION-3)
      const maxSteps = COLS + ROWS + 4;
      let steps = 0;
      while ((c !== c2 || r !== r2) && steps < maxSteps) {
        if (c !== c2) {
          c += Math.sign(c2 - c);
        } else if (r !== r2) {
          r += Math.sign(r2 - r);
        }
        if (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
          grid[r][c] = true;
        }
        steps++;
      }

      const p1 = pts[i];
      const p2 = pts[i + 1];
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy);
      segs.push({
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        dx,
        dy,
        len,
        startDist: totalLen,
        endDist: totalLen + len,
      });
      totalLen += len;
    }

    const nodeList = [];
    const nodeMap = new Map();
    const rawNodes = Array.isArray(map.nodes) ? map.nodes : [];
    for (let i = 0; i < rawNodes.length; i++) {
      const n = rawNodes[i];
      const def = POWER_NODE_DEFS[n.kind];
      if (!def) continue;
      if (n.col < 0 || n.col >= COLS || n.row < 0 || n.row >= ROWS) continue;
      if (grid[n.row][n.col]) continue;
      const entry = { col: n.col, row: n.row, kind: n.kind, def };
      nodeList.push(entry);
      nodeMap.set(`${n.col},${n.row}`, entry);
    }

    state.pathGrid = grid;
    state.pathPoints = pts;
    state.pathSegments = segs;
    state.powerNodes = nodeList;
    state.powerNodeMap = nodeMap;
    state.totalPathLen = totalLen;
    state.totalWaves = map.waves;
  }

  function powerNodeAt(col, row) {
    return state.powerNodeMap.get(`${col},${row}`) || null;
  }

  function pointAlongPath(dist) {
    const clamped = Math.max(0, Math.min(state.totalPathLen, dist));
    for (let i = 0; i < state.pathSegments.length; i++) {
      const s = state.pathSegments[i];
      if (clamped <= s.endDist || i === state.pathSegments.length - 1) {
        const t = s.len > 0 ? (clamped - s.startDist) / s.len : 0;
        return {
          x: s.x1 + s.dx * t,
          y: s.y1 + s.dy * t,
          angle: Math.atan2(s.dy, s.dx),
        };
      }
    }
    const last = state.pathPoints[state.pathPoints.length - 1];
    return { x: last.x, y: last.y, angle: 0 };
  }

  function turretAt(col, row) {
    return state.turrets.find((t) => t.col === col && t.row === row) || null;
  }

  function canBuildAt(col, row) {
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return false;
    if (state.pathGrid[row][col]) return false;
    if (turretAt(col, row)) return false;
    return true;
  }

  // =========================================================================
  // Wave Generation & Intel
  // =========================================================================
  function buildWaveQueue(waveNum, totalWaves, endless = false) {
    const q = [];
    const pushGroup = (type, count, interval, gapAfter = 0.55) => {
      for (let i = 0; i < count; i++) {
        q.push({ type, delay: i === 0 ? gapAfter : interval });
      }
    };

    if (endless && waveNum > totalWaves) {
      const over = waveNum - totalWaves;
      const isEndlessBoss = over % 3 === 0;
      if (isEndlessBoss) {
        const bosses = Math.min(4, 1 + Math.floor(over / 3));
        pushGroup('heavy', 3 + Math.floor(over / 2), 0.72, 0.1);
        pushGroup('medic', 2 + Math.floor(over / 4), 0.7, 0.5);
        pushGroup('boss', bosses, 1.85, 0.8);
        pushGroup('splitter', 3 + Math.floor(over / 3), 0.62, 0.65);
        pushGroup('shielder', 4 + Math.floor(over / 2), 0.55, 0.6);
      } else if (over % 3 === 1) {
        pushGroup('splitter', 4 + Math.floor(over / 2), 0.58, 0.1);
        pushGroup('swarm', 14 + over * 2, 0.18, 0.5);
        pushGroup('medic', 2 + Math.floor(over / 3), 0.68, 0.55);
        pushGroup('heavy', 3 + Math.floor(over / 2), 0.78, 0.55);
      } else {
        pushGroup('shielder', 5 + Math.floor(over / 2), 0.54, 0.1);
        pushGroup('medic', 2 + Math.floor(over / 3), 0.65, 0.5);
        pushGroup('splitter', 3 + Math.floor(over / 2), 0.6, 0.55);
        pushGroup('scout', 10 + over, 0.26, 0.5);
      }
      if (q.length > 0) q[0].delay = 0.05;
      return q;
    }

    const isBossWave = waveNum % 4 === 0 || waveNum === totalWaves;
    const isFinalWave = waveNum === totalWaves;

    if (waveNum === 1) {
      pushGroup('scout', 7, 0.72, 0.1);
    } else if (waveNum === 2) {
      pushGroup('trooper', 6, 0.78, 0.1);
      pushGroup('scout', 5, 0.52, 0.65);
    } else if (waveNum === 3) {
      pushGroup('swarm', 14, 0.28, 0.1);
      pushGroup('trooper', 5, 0.7, 0.65);
    } else if (isBossWave && !isFinalWave) {
      const tier = Math.floor(waveNum / 4);
      pushGroup('trooper', 4 + tier * 2, 0.65, 0.1);
      if (waveNum >= 8) {
        pushGroup('medic', 1 + Math.floor(tier / 2), 0.75, 0.55);
      }
      pushGroup('boss', tier >= 3 ? 2 : 1, 2.2, 0.85);
      if (waveNum >= 8) {
        pushGroup('shielder', 3 + tier, 0.62, 0.7);
      } else {
        pushGroup('scout', 6, 0.45, 0.7);
      }
    } else if (isFinalWave) {
      pushGroup('heavy', 4, 0.85, 0.1);
      pushGroup('medic', 2, 0.75, 0.55);
      pushGroup('shielder', 5, 0.6, 0.6);
      pushGroup('boss', 1, 1.0, 0.9);
      pushGroup('splitter', 3, 0.65, 0.7);
      pushGroup('swarm', 16, 0.2, 0.65);
      pushGroup('boss', 1, 1.0, 1.1);
    } else {
      // Mid/late tactical variety featuring Splitters (W5+) & Medics (W6+)
      const scale = waveNum;
      if (waveNum % 3 === 2) {
        pushGroup('heavy', 2 + Math.floor(scale / 3), 1.05, 0.1);
        pushGroup('splitter', 2 + Math.floor((scale - 4) / 3), 0.75, 0.55);
        pushGroup('swarm', 8 + scale, 0.22, 0.6);
      } else if (waveNum % 3 === 0) {
        pushGroup('shielder', 3 + Math.floor(scale / 2), 0.7, 0.1);
        pushGroup('medic', 1 + Math.floor((scale - 5) / 4), 0.8, 0.55);
        pushGroup('scout', 7 + Math.floor(scale / 2), 0.36, 0.6);
        pushGroup('heavy', 2 + Math.floor(scale / 4), 0.95, 0.6);
      } else {
        pushGroup('swarm', 10 + scale, 0.24, 0.1);
        pushGroup('splitter', 2 + Math.floor((scale - 4) / 3), 0.7, 0.55);
        pushGroup('medic', 1 + Math.floor((scale - 5) / 4), 0.78, 0.55);
        pushGroup('shielder', 2 + Math.floor(scale / 3), 0.68, 0.6);
      }
    }

    if (q.length > 0) q[0].delay = 0.05;
    return q;
  }

  function summarizeWave(waveNum, totalWaves = state.totalWaves, endless = state.endless) {
    if (!endless && waveNum > totalWaves) return null;
    const q = buildWaveQueue(waveNum, totalWaves, endless);
    const counts = new Map();
    for (let i = 0; i < q.length; i++) {
      const t = q[i].type;
      counts.set(t, (counts.get(t) || 0) + 1);
    }
    const groups = [];
    counts.forEach((count, type) => {
      const def = ENEMY_DEFS[type] || ENEMY_DEFS.trooper;
      groups.push({
        type,
        name: def.name,
        count,
        color: def.color,
        isBoss: !!def.isBoss,
      });
    });
    return {
      waveNum,
      isBoss: groups.some((g) => g.isBoss),
      groups,
    };
  }

  function spawnEnemy(type, waveNum = Math.max(1, state.wave), opts = {}) {
    const def = ENEMY_DEFS[type] || ENEMY_DEFS.trooper;
    const diff = DIFFICULTIES[state.diffId] || DIFFICULTIES.normal;
    // Gentle exponential + linear wave scaling; steeper scaling in Endless past totalWaves
    const endlessExtra = waveNum > state.totalWaves ? 1 + (waveNum - state.totalWaves) * 0.14 : 1;
    const waveScale = (1 + (waveNum - 1) * 0.22 + Math.pow(Math.max(0, waveNum - 4), 1.35) * 0.05) * endlessExtra;
    const hpOverride = typeof opts.hpMultOverride === 'number' ? opts.hpMultOverride : 1;
    const maxHp = Math.max(1, Math.round(def.hp * waveScale * diff.hpMult * hpOverride));
    const maxShield = def.shield ? Math.round(def.shield * waveScale * diff.hpMult * hpOverride) : 0;
    const startDist = typeof opts.startDist === 'number'
      ? Math.max(0, Math.min(Math.max(0, state.totalPathLen - 12), opts.startDist))
      : 0;
    const pos = pointAlongPath(startDist);

    const enemy = {
      id: state.nextId++,
      type: def.id,
      waveNum,
      x: pos.x,
      y: pos.y,
      angle: pos.angle,
      dist: startDist,
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      lastHitTime: -10,
      speed: def.speed * (1 + Math.min(0.32, (waveNum - 1) * 0.015)),
      bounty: def.bounty + Math.floor(waveNum / 4),
      score: Math.round(def.score * diff.scoreMult),
      livesCost: def.livesCost,
      radius: def.radius,
      color: def.color,
      shape: def.shape,
      armor: def.armor || 0,
      slowResist: def.slowResist || 0,
      isBoss: !!def.isBoss,
      splitCount: def.splitCount || 0,
      splitType: def.splitType || null,
      healRadius: def.healRadius || 0,
      healInterval: def.healInterval || 0,
      healPct: def.healPct || 0,
      healTimer: def.healInterval ? def.healInterval * 0.65 : 0,
      auraRadius: def.auraRadius || 0,
      auraInterval: def.auraInterval || 0,
      auraTimer: def.auraInterval ? def.auraInterval * 0.55 : 0,
      slowFactor: 0,
      slowTimer: 0,
      hitFlash: 0,
    };
    state.enemies.push(enemy);

    if (def.isBoss && !opts.suppressBossWarn) {
      state.shake = Math.max(state.shake, 5);
      state.rings.push({
        kind: 'bossWarn',
        x: pos.x,
        y: pos.y,
        maxR: 62,
        color: '#ff4f7a',
        life: 0.45,
        maxLife: 0.45,
      });
      sfx.bossWarn();
    }

    return enemy;
  }

  // =========================================================================
  // Particles, Floats & Toast
  // =========================================================================
  function addParticles(x, y, color, count = 8, speedMin = 40, speedMax = 140) {
    for (let i = 0; i < count; i++) {
      if (state.particles.length >= 220) state.particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      const life = 0.25 + Math.random() * 0.35;
      state.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        size: 1.8 + Math.random() * 2.6,
        life,
        maxLife: life,
      });
    }
  }

  function addFloat(x, y, text, color = '#ffd45e') {
    if (state.floats.length >= 40) state.floats.shift();
    state.floats.push({
      x,
      y,
      text,
      color,
      life: 0.95,
      maxLife: 0.95,
    });
  }

  function showToast(msg, duration = 2.0) {
    bannerToast.textContent = msg;
    bannerToast.classList.add('is-visible');
    state.toastTimer = duration;
  }

  // =========================================================================
  // Turret Actions (Build / Select / Upgrade / Sell / Target)
  // =========================================================================
  function getTurretStats(turret) {
    const def = TURRET_DEFS[turret.type];
    const idx = turret.level - 1;
    const node = powerNodeAt(turret.col, turret.row);
    const od = state.overdriveTimer > 0;
    const dmgMult = (node ? node.def.damageMult : 1) * (od ? 1.25 : 1);
    const rngMult = node ? node.def.rangeMult : 1;
    const rateMult = (node ? node.def.fireRateMult : 1) * (od ? 1.75 : 1);
    return {
      damage: Math.round(def.damage[idx] * dmgMult),
      range: Math.round(def.range[idx] * rngMult),
      fireRate: +(def.fireRate[idx] * rateMult).toFixed(2),
      splash: def.splash ? def.splash[idx] : 0,
      slow: def.slow ? def.slow[idx] : 0,
      slowDur: def.slowDur ? def.slowDur[idx] : 0,
      pierce: def.pierce ? def.pierce[idx] : 1,
      chains: def.chains ? def.chains[idx] : 0,
      chainRange: def.chainRange || 0,
      armorPierce: !!def.armorPierce,
      powerNode: node ? node.kind : null,
      powerNodeDef: node ? node.def : null,
      upgradeCost: turret.level < 3 ? def.upgradeCosts[turret.level - 1] : null,
      sellValue: Math.round(turret.invested * 0.75),
    };
  }

  function placeTurret(type, col, row) {
    if (state.phase !== 'playing') return null;
    const def = TURRET_DEFS[type];
    if (!def) return null;
    if (!canBuildAt(col, row)) {
      sfx.error();
      return null;
    }
    if (state.credits < def.cost) {
      sfx.error();
      showToast(`Need ⚡${def.cost} for ${def.name}`, 1.4);
      return null;
    }

    state.credits -= def.cost;
    const turret = {
      id: state.nextId++,
      type,
      col,
      row,
      x: col * CELL + CELL / 2,
      y: row * CELL + CELL / 2,
      level: 1,
      invested: def.cost,
      angle: -Math.PI / 2,
      cooldown: 0,
      recoil: 0,
      targetMode: 'first',
      kills: 0,
      damageDealt: 0,
    };
    state.turrets.push(turret);
    state.selectedTurretId = turret.id;
    state.activeTool = null;
    sfx.place();
    const node = powerNodeAt(col, row);
    addParticles(turret.x, turret.y, node ? node.def.color : def.color, node ? 18 : 12, 45, 145);
    addFloat(turret.x, turret.y - 16, `-${def.cost}⚡`, def.color);
    if (node) {
      addFloat(turret.x, turret.y - 30, `OVERCLOCK ${node.def.icon}${node.def.short}!`, node.def.color);
    }
    syncUI();
    return turret;
  }

  function getSelectedTurret() {
    if (state.selectedTurretId == null) return null;
    return state.turrets.find((t) => t.id === state.selectedTurretId) || null;
  }

  function upgradeSelected() {
    if (state.phase !== 'playing') return false;
    const t = getSelectedTurret();
    if (!t || t.level >= 3) return false;
    const stats = getTurretStats(t);
    if (state.credits < stats.upgradeCost) {
      sfx.error();
      showToast(`Need ⚡${stats.upgradeCost} to upgrade`, 1.4);
      return false;
    }
    state.credits -= stats.upgradeCost;
    t.invested += stats.upgradeCost;
    t.level += 1;
    const def = TURRET_DEFS[t.type];
    sfx.upgrade();
    addParticles(t.x, t.y, '#6dff8f', 16, 55, 155);
    addFloat(t.x, t.y - 18, `LV ${t.level}!`, '#6dff8f');
    syncUI();
    return true;
  }

  function sellSelected() {
    if (state.phase !== 'playing') return false;
    const idx = state.turrets.findIndex((t) => t.id === state.selectedTurretId);
    if (idx === -1) return false;
    const t = state.turrets[idx];
    const refund = getTurretStats(t).sellValue;
    state.credits += refund;
    state.turrets.splice(idx, 1);
    state.selectedTurretId = null;
    sfx.sell();
    addParticles(t.x, t.y, '#ffd45e', 12, 40, 120);
    addFloat(t.x, t.y - 14, `+${refund}⚡`, '#ffd45e');
    syncUI();
    return true;
  }

  function cycleTargetMode() {
    if (state.phase !== 'playing') return null;
    const t = getSelectedTurret();
    if (!t) return null;
    const idx = TARGET_MODES.indexOf(t.targetMode);
    t.targetMode = TARGET_MODES[(idx + 1) % TARGET_MODES.length];
    syncUI();
    return t.targetMode;
  }

  function selectBuildTool(type) {
    if (state.phase !== 'playing') return;
    if (state.activeTool === type) {
      state.activeTool = null;
    } else if (TURRET_DEFS[type]) {
      state.activeTool = type;
      state.selectedTurretId = null;
    }
    syncUI();
  }

  function clearSelection() {
    state.activeTool = null;
    state.selectedTurretId = null;
    syncUI();
  }

  // =========================================================================
  // Wave Management
  // =========================================================================
  function canSendWave() {
    if (state.phase !== 'playing') return false;
    if (!state.endless && state.wave >= state.totalWaves) return false;
    // Can send when no wave is active OR when current wave finished spawning (early call!)
    return !state.waveActive || state.spawnQueue.length === 0;
  }

  function sendWave() {
    if (!canSendWave()) return false;
    const earlyCall = state.waveActive && state.spawnQueue.length === 0 && state.enemies.length > 0;
    state.wave += 1;
    state.waveActive = true;
    state.autoTimer = 0;

    const intel = summarizeWave(state.wave, state.totalWaves, state.endless);
    const waveLabel = state.endless ? `${state.wave} ∞` : `${state.wave} / ${state.totalWaves}`;

    if (earlyCall) {
      const bonus = 15 + Math.min(20, state.wave * 2);
      state.credits += bonus;
      const odMult = state.overdriveTimer > 0 ? 2 : 1;
      state.score += Math.round(bonus * 3 * DIFFICULTIES[state.diffId].scoreMult * odMult);
      updateBest();
      const startPt = state.pathPoints[0];
      addFloat(startPt.x + 28, startPt.y, `EARLY +${bonus}⚡`, '#ffd45e');
      showToast(`WAVE ${state.wave} EARLY CALL +⚡${bonus}`, 1.8);
    } else if (intel && intel.isBoss) {
      showToast(`⚠ BOSS WAVE ${waveLabel}`, 2.3);
    } else {
      showToast(`WAVE ${waveLabel}`, 1.6);
    }

    state.spawnQueue = buildWaveQueue(state.wave, state.totalWaves, state.endless);
    state.spawnTimer = 0;
    sfx.waveStart();
    syncUI();
    return true;
  }

  function handleWaveCleared() {
    state.waveActive = false;
    const waveBonus = 25 + state.wave * 6;
    const interest = Math.min(60, Math.floor(state.credits * 0.1));
    const totalGain = waveBonus + interest;
    const odMult = state.overdriveTimer > 0 ? 2 : 1;
    state.credits += totalGain;
    state.score += Math.round((100 + state.wave * 35) * DIFFICULTIES[state.diffId].scoreMult * odMult);
    updateBest();

    if (state.endless) {
      if (state.wave > state.bestEndless) {
        state.bestEndless = state.wave;
        saveBestEndless(state.bestEndless);
      }
    } else if (state.wave >= state.totalWaves) {
      // Victory!
      const lifeBonus = Math.round(state.lives * 45 * DIFFICULTIES[state.diffId].scoreMult);
      state.score += lifeBonus;
      updateBest();
      saveClear(state.mapId, state.diffId);
      state.phase = 'victory';
      sfx.victory();
      showOverlay('victory', lifeBonus);
      syncUI();
      return;
    }

    sfx.waveClear();
    const interestText = interest > 0 ? ` + ⚡${interest} INTEREST` : '';
    showToast(`WAVE ${state.wave} CLEARED · +⚡${waveBonus}${interestText}`, 2.2);
    if (state.autoWave) {
      state.autoTimer = 4.0;
    }
    syncUI();
  }

  function startEndless() {
    if (state.phase !== 'victory') return false;
    state.endless = true;
    state.phase = 'playing';
    lastTs = 0;
    hideOverlay();
    showToast('∞ ENDLESS OVERDRIVE · HOLD THE LINE!', 2.4);
    syncUI();
    return true;
  }

  function triggerOverdrive() {
    if (state.phase !== 'playing') return false;
    state.overdriveTimer = OVERDRIVE_DURATION;
    state.overdriveBuf = '';
    state.shake = Math.max(state.shake, 4);
    sfx.overdrive();
    for (let i = 0; i < state.turrets.length; i++) {
      const t = state.turrets[i];
      addParticles(t.x, t.y, '#ffd45e', 10, 45, 145);
    }
    showToast('⚡ OVERDRIVE ENGAGED · 12s HYPER-FIRE + 2× SCORE!', 2.8);
    syncUI();
    return true;
  }

  function updateBest() {
    if (state.score > state.best) {
      state.best = state.score;
      saveBest(state.best);
    }
  }

  // =========================================================================
  // Combat Logic
  // =========================================================================
  function damageEnemy(enemy, rawDmg, { armorPierce = false, sourceTurret = null } = {}) {
    if (enemy.hp <= 0) return false;
    let dmg = rawDmg;
    if (!armorPierce && enemy.armor > 0) {
      dmg *= 1 - enemy.armor;
    }
    enemy.lastHitTime = state.elapsed;
    enemy.hitFlash = 0.12;

    let applied = 0;
    if (enemy.shield > 0) {
      const absorbed = Math.min(enemy.shield, dmg);
      enemy.shield -= absorbed;
      dmg -= absorbed;
      applied += absorbed;
    }
    if (dmg > 0) {
      const hpLoss = Math.min(enemy.hp, dmg);
      enemy.hp -= dmg;
      applied += hpLoss;
    }
    if (sourceTurret && applied > 0) {
      sourceTurret.damageDealt += applied;
    }

    if (enemy.hp <= 0) {
      enemy.hp = 0;
      const scoreGain = state.overdriveTimer > 0 ? enemy.score * 2 : enemy.score;
      state.credits += enemy.bounty;
      state.score += scoreGain;
      state.kills += 1;
      if (sourceTurret) sourceTurret.kills += 1;
      updateBest();

      // Splitter spawns fast Swarm drones at its death location
      if (enemy.splitCount > 0 && enemy.splitType) {
        const offsets = [-14, 0, 10];
        for (let k = 0; k < enemy.splitCount; k++) {
          const off = offsets[k % offsets.length];
          spawnEnemy(enemy.splitType, enemy.waveNum || Math.max(1, state.wave), {
            startDist: enemy.dist + off,
            hpMultOverride: 0.75,
            suppressBossWarn: true,
          });
        }
        sfx.split();
        addParticles(enemy.x, enemy.y, '#ff6ec7', 14, 55, 165);
        addFloat(enemy.x, enemy.y - 18, `SPLIT ×${enemy.splitCount}!`, '#ff6ec7');
        return true;
      }

      if (enemy.isBoss) {
        sfx.bossKill();
        state.shake = Math.max(state.shake, 9);
        addParticles(enemy.x, enemy.y, '#ff4f7a', 26, 70, 220);
        addParticles(enemy.x, enemy.y, '#ffd45e', 18, 50, 180);
        if (state.lives < state.maxLives) {
          state.lives = Math.min(state.maxLives, state.lives + 1);
          addFloat(enemy.x, enemy.y - 24, `+${enemy.bounty}⚡ +1♥`, '#ffd45e');
        } else {
          addFloat(enemy.x, enemy.y - 24, `+${enemy.bounty}⚡`, '#ffd45e');
        }
      } else {
        sfx.kill();
        addParticles(enemy.x, enemy.y, enemy.color, 9, 45, 130);
        addFloat(enemy.x, enemy.y - 12, `+${enemy.bounty}⚡`, '#ffd45e');
      }
      return true;
    }
    return false;
  }

  function applySlow(enemy, factor, dur) {
    const effective = factor * (1 - enemy.slowResist);
    if (effective > enemy.slowFactor || enemy.slowTimer <= 0.15) {
      enemy.slowFactor = Math.max(enemy.slowFactor, effective);
    }
    enemy.slowTimer = Math.max(enemy.slowTimer, dur);
  }

  function acquireTarget(turret, range) {
    let best = null;
    let bestScore = -Infinity;
    const rangeSq = range * range;

    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e.hp <= 0) continue;
      const dx = e.x - turret.x;
      const dy = e.y - turret.y;
      const dSq = dx * dx + dy * dy;
      if (dSq > rangeSq) continue;

      let metric;
      if (turret.targetMode === 'strong') {
        metric = (e.hp + e.shield) * 10000 + e.dist;
      } else if (turret.targetMode === 'close') {
        metric = -dSq;
      } else {
        metric = e.dist;
      }

      if (metric > bestScore) {
        bestScore = metric;
        best = e;
      }
    }
    return best;
  }

  function fireTurret(turret, target, stats) {
    const def = TURRET_DEFS[turret.type];
    turret.angle = Math.atan2(target.y - turret.y, target.x - turret.x);
    turret.cooldown = 1 / stats.fireRate;
    turret.recoil = 1;

    if (turret.type === 'pulse') {
      const mx = turret.x + Math.cos(turret.angle) * 16;
      const my = turret.y + Math.sin(turret.angle) * 16;
      state.projectiles.push({
        kind: 'pulse',
        x: mx,
        y: my,
        targetId: target.id,
        tx: target.x,
        ty: target.y,
        speed: def.projSpeed,
        damage: stats.damage,
        color: def.color,
        sourceTurret: turret,
      });
      sfx.pulse();
    } else if (turret.type === 'frost') {
      const mx = turret.x + Math.cos(turret.angle) * 14;
      const my = turret.y + Math.sin(turret.angle) * 14;
      state.projectiles.push({
        kind: 'frost',
        x: mx,
        y: my,
        targetId: target.id,
        tx: target.x,
        ty: target.y,
        speed: def.projSpeed,
        damage: stats.damage,
        splash: stats.splash,
        slow: stats.slow,
        slowDur: stats.slowDur,
        color: def.color,
        sourceTurret: turret,
      });
      sfx.frost();
    } else if (turret.type === 'rail') {
      const dirX = Math.cos(turret.angle);
      const dirY = Math.sin(turret.angle);
      const beamLen = stats.range + 44;
      const x1 = turret.x + dirX * 16;
      const y1 = turret.y + dirY * 16;
      const x2 = turret.x + dirX * beamLen;
      const y2 = turret.y + dirY * beamLen;

      // Collect enemies intersecting the ray sorted by distance along ray
      const hits = [];
      for (let i = 0; i < state.enemies.length; i++) {
        const e = state.enemies[i];
        if (e.hp <= 0) continue;
        const ex = e.x - turret.x;
        const ey = e.y - turret.y;
        const proj = ex * dirX + ey * dirY;
        if (proj < 0 || proj > beamLen) continue;
        const perp = Math.abs(ex * -dirY + ey * dirX);
        if (perp <= e.radius + 9) {
          hits.push({ enemy: e, proj });
        }
      }
      hits.sort((a, b) => a.proj - b.proj);
      const maxHits = Math.min(stats.pierce, hits.length);
      for (let i = 0; i < maxHits; i++) {
        const e = hits[i].enemy;
        damageEnemy(e, stats.damage, { armorPierce: true, sourceTurret: turret });
        addParticles(e.x, e.y, '#ff4fd8', 6, 40, 120);
      }

      state.beams.push({
        x1,
        y1,
        x2,
        y2,
        color: def.color,
        life: 0.22,
        maxLife: 0.22,
      });
      sfx.rail();
    } else if (turret.type === 'tesla') {
      const hitIds = new Set();
      const points = [{ x: turret.x, y: turret.y }];
      let current = target;
      let dmg = stats.damage;

      for (let jump = 0; jump < stats.chains && current; jump++) {
        hitIds.add(current.id);
        points.push({ x: current.x, y: current.y });
        damageEnemy(current, dmg, { sourceTurret: turret });
        addParticles(current.x, current.y, '#ffd45e', 5, 35, 100);
        dmg *= 0.82;

        // Find next closest enemy within chainRange
        let next = null;
        let bestDistSq = stats.chainRange * stats.chainRange;
        for (let i = 0; i < state.enemies.length; i++) {
          const e = state.enemies[i];
          if (e.hp <= 0 || hitIds.has(e.id)) continue;
          const dx = e.x - current.x;
          const dy = e.y - current.y;
          const dSq = dx * dx + dy * dy;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            next = e;
          }
        }
        current = next;
      }

      state.arcs.push({
        points,
        color: def.color,
        life: 0.18,
        maxLife: 0.18,
      });
      sfx.tesla();
    } else if (turret.type === 'mortar') {
      const mx = turret.x + Math.cos(turret.angle) * 14;
      const my = turret.y + Math.sin(turret.angle) * 14;
      const flightDist = Math.hypot(target.x - mx, target.y - my);
      const duration = Math.max(0.42, Math.min(0.92, flightDist / def.projSpeed));
      state.projectiles.push({
        kind: 'mortar',
        sx: mx,
        sy: my,
        x: mx,
        y: my,
        z: 0,
        tx: target.x,
        ty: target.y,
        targetId: target.id,
        progress: 0,
        duration,
        arcHeight: 46 + Math.min(30, flightDist * 0.12),
        damage: stats.damage,
        splash: stats.splash,
        color: def.color,
        sourceTurret: turret,
      });
      addParticles(mx, my, '#ff7b3d', 6, 30, 90);
      sfx.mortarLaunch();
    }
  }

  // =========================================================================
  // Fixed-Step Simulation Update
  // =========================================================================
  function stepSim(dt) {
    if (state.phase !== 'playing') return;

    state.elapsed += dt;
    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 28);
    if (state.coreFlash > 0) state.coreFlash = Math.max(0, state.coreFlash - dt * 2.8);
    if (state.overdriveTimer > 0) {
      state.overdriveTimer = Math.max(0, state.overdriveTimer - dt);
      if (state.overdriveTimer === 0) {
        syncUI();
      }
    }

    // 1. Auto-wave countdown when enabled
    if (!state.waveActive && state.autoWave && state.wave > 0 && (state.endless || state.wave < state.totalWaves)) {
      state.autoTimer -= dt;
      if (state.autoTimer <= 0) {
        sendWave();
      }
    }

    // 2. Spawning queue
    if (state.spawnQueue.length > 0) {
      state.spawnTimer += dt;
      while (state.spawnQueue.length > 0 && state.spawnTimer >= state.spawnQueue[0].delay) {
        state.spawnTimer -= state.spawnQueue[0].delay;
        const next = state.spawnQueue.shift();
        spawnEnemy(next.type, state.wave);
      }
    }

    // 3. Move enemies & handle core breach / shield regen / enemy abilities
    for (let i = state.enemies.length - 1; i >= 0; i--) {
      const e = state.enemies[i];
      if (e.hp <= 0) {
        state.enemies.splice(i, 1);
        continue;
      }

      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.slowTimer > 0) {
        e.slowTimer -= dt;
        if (e.slowTimer <= 0) {
          e.slowTimer = 0;
          e.slowFactor = 0;
        }
      }

      // Shielder regenerates shield if unharmed for 2.4s
      if (e.maxShield > 0 && e.shield < e.maxShield && state.elapsed - e.lastHitTime > 2.4) {
        e.shield = Math.min(e.maxShield, e.shield + e.maxShield * 0.22 * dt);
      }

      // Nanite Medic periodic healing pulse
      if (e.healInterval > 0) {
        e.healTimer -= dt;
        if (e.healTimer <= 0) {
          e.healTimer = e.healInterval;
          const rSq = e.healRadius * e.healRadius;
          let healedAny = false;
          for (let j = 0; j < state.enemies.length; j++) {
            const ally = state.enemies[j];
            if (ally.hp <= 0 || ally.hp >= ally.maxHp) continue;
            const dx = ally.x - e.x;
            const dy = ally.y - e.y;
            if (dx * dx + dy * dy <= rSq) {
              const healAmt = Math.max(1, Math.round(ally.maxHp * e.healPct));
              ally.hp = Math.min(ally.maxHp, ally.hp + healAmt);
              addParticles(ally.x, ally.y, '#4fffb0', 4, 25, 75);
              healedAny = true;
            }
          }
          if (healedAny) {
            state.rings.push({
              kind: 'heal',
              x: e.x,
              y: e.y,
              maxR: e.healRadius,
              color: '#4fffb0',
              life: 0.38,
              maxLife: 0.38,
            });
            addFloat(e.x, e.y - 16, '+HP', '#4fffb0');
            sfx.heal();
          }
        }
      }

      // Dreadnought Boss Aegis Shield Aura
      if (e.auraInterval > 0) {
        e.auraTimer -= dt;
        if (e.auraTimer <= 0) {
          e.auraTimer = e.auraInterval;
          const rSq = e.auraRadius * e.auraRadius;
          let boostedAny = false;
          for (let j = 0; j < state.enemies.length; j++) {
            const ally = state.enemies[j];
            if (ally.hp <= 0) continue;
            const dx = ally.x - e.x;
            const dy = ally.y - e.y;
            if (dx * dx + dy * dy <= rSq) {
              if (ally.id === e.id) {
                if (ally.maxShield > 0 && ally.shield < ally.maxShield) {
                  ally.shield = Math.min(ally.maxShield, ally.shield + Math.round(ally.maxShield * 0.15));
                  boostedAny = true;
                }
              } else {
                const cap = Math.max(ally.maxShield, Math.round(ally.maxHp * 0.28));
                if (ally.shield < cap) {
                  ally.maxShield = cap;
                  ally.shield = Math.min(cap, ally.shield + Math.round(ally.maxHp * 0.22));
                  addParticles(ally.x, ally.y, '#b074ff', 4, 25, 80);
                  boostedAny = true;
                }
              }
            }
          }
          if (boostedAny) {
            state.rings.push({
              kind: 'bossAura',
              x: e.x,
              y: e.y,
              maxR: e.auraRadius,
              color: '#ff4f7a',
              life: 0.44,
              maxLife: 0.44,
            });
            addFloat(e.x, e.y - 24, 'AEGIS PULSE', '#ff74b8');
            sfx.bossAura();
          }
        }
      }

      const moveSpeed = e.speed * (1 - e.slowFactor);
      e.dist += moveSpeed * dt;

      if (e.dist >= state.totalPathLen) {
        // Breached the Bastion Core!
        state.enemies.splice(i, 1);
        state.lives = Math.max(0, state.lives - e.livesCost);
        state.coreFlash = 1;
        state.shake = Math.max(state.shake, 7);
        const corePt = state.pathPoints[state.pathPoints.length - 1];
        addParticles(corePt.x, corePt.y, '#ff5b73', 16, 55, 160);
        addFloat(corePt.x, corePt.y - 16, `-${e.livesCost}♥`, '#ff5b73');
        sfx.breach();
        syncUI();

        if (state.lives <= 0) {
          state.phase = 'gameover';
          updateBest();
          sfx.gameover();
          showOverlay('gameover');
          syncUI();
          return;
        }
      } else {
        const pos = pointAlongPath(e.dist);
        e.x = pos.x;
        e.y = pos.y;
        e.angle = pos.angle;
      }
    }

    // 4. Turrets acquire targets & fire
    for (let i = 0; i < state.turrets.length; i++) {
      const t = state.turrets[i];
      if (t.cooldown > 0) t.cooldown = Math.max(0, t.cooldown - dt);
      if (t.recoil > 0) t.recoil = Math.max(0, t.recoil - dt * 5);

      const stats = getTurretStats(t);
      const target = acquireTarget(t, stats.range);
      if (target) {
        // Smoothly track target even while on cooldown
        t.angle = Math.atan2(target.y - t.y, target.x - t.x);
        if (t.cooldown <= 0) {
          fireTurret(t, target, stats);
        }
      }
    }

    // 5. Projectiles update & impact
    for (let i = state.projectiles.length - 1; i >= 0; i--) {
      const p = state.projectiles[i];
      const liveTarget = state.enemies.find((e) => e.id === p.targetId && e.hp > 0);

      if (p.kind === 'mortar') {
        if (liveTarget && p.progress < 0.65) {
          p.tx = liveTarget.x;
          p.ty = liveTarget.y;
        }
        p.progress += dt / p.duration;
        const clamped = Math.min(1, p.progress);
        p.x = p.sx + (p.tx - p.sx) * clamped;
        p.y = p.sy + (p.ty - p.sy) * clamped;
        p.z = Math.sin(clamped * Math.PI) * p.arcHeight;

        if (p.progress >= 1) {
          state.rings.push({
            kind: 'mortar',
            x: p.tx,
            y: p.ty,
            maxR: p.splash,
            color: p.color,
            life: 0.36,
            maxLife: 0.36,
          });
          const splashSq = p.splash * p.splash;
          const snapshot = state.enemies.slice();
          for (let j = 0; j < snapshot.length; j++) {
            const e = snapshot[j];
            if (e.hp <= 0) continue;
            const ex = e.x - p.tx;
            const ey = e.y - p.ty;
            if (ex * ex + ey * ey <= splashSq) {
              damageEnemy(e, p.damage, { sourceTurret: p.sourceTurret });
            }
          }
          addParticles(p.tx, p.ty, '#ff7b3d', 16, 45, 165);
          addParticles(p.tx, p.ty, '#ffd45e', 8, 30, 115);
          state.shake = Math.max(state.shake, 3.2);
          sfx.mortarHit();
          state.projectiles.splice(i, 1);
        }
        continue;
      }

      if (liveTarget) {
        p.tx = liveTarget.x;
        p.ty = liveTarget.y;
      }
      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const dist = Math.hypot(dx, dy);
      const stepDist = p.speed * dt;

      if (dist <= stepDist + 6) {
        // Impact
        if (p.kind === 'frost') {
          state.rings.push({
            kind: 'frost',
            x: p.tx,
            y: p.ty,
            maxR: p.splash,
            color: p.color,
            life: 0.28,
            maxLife: 0.28,
          });
          const splashSq = p.splash * p.splash;
          const snapshot = state.enemies.slice();
          for (let j = 0; j < snapshot.length; j++) {
            const e = snapshot[j];
            if (e.hp <= 0) continue;
            const ex = e.x - p.tx;
            const ey = e.y - p.ty;
            if (ex * ex + ey * ey <= splashSq) {
              applySlow(e, p.slow, p.slowDur);
              damageEnemy(e, p.damage, { sourceTurret: p.sourceTurret });
            }
          }
          addParticles(p.tx, p.ty, '#73d2ff', 8, 30, 95);
        } else if (liveTarget) {
          damageEnemy(liveTarget, p.damage, { sourceTurret: p.sourceTurret });
          addParticles(p.tx, p.ty, p.color, 4, 30, 85);
        }
        state.projectiles.splice(i, 1);
      } else {
        p.x += (dx / dist) * stepDist;
        p.y += (dy / dist) * stepDist;
      }
    }

    // Remove enemies killed during turret/projectile phase
    for (let i = state.enemies.length - 1; i >= 0; i--) {
      if (state.enemies[i].hp <= 0) state.enemies.splice(i, 1);
    }

    // 6. Visual FX decay
    for (let i = state.beams.length - 1; i >= 0; i--) {
      state.beams[i].life -= dt;
      if (state.beams[i].life <= 0) state.beams.splice(i, 1);
    }
    for (let i = state.arcs.length - 1; i >= 0; i--) {
      state.arcs[i].life -= dt;
      if (state.arcs[i].life <= 0) state.arcs.splice(i, 1);
    }
    for (let i = state.rings.length - 1; i >= 0; i--) {
      state.rings[i].life -= dt;
      if (state.rings[i].life <= 0) state.rings.splice(i, 1);
    }
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const pt = state.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= Math.pow(0.18, dt);
      pt.vy *= Math.pow(0.18, dt);
      pt.life -= dt;
      if (pt.life <= 0) state.particles.splice(i, 1);
    }
    for (let i = state.floats.length - 1; i >= 0; i--) {
      const f = state.floats[i];
      f.y -= 28 * dt;
      f.life -= dt;
      if (f.life <= 0) state.floats.splice(i, 1);
    }

    // 7. Check wave completion
    if (state.waveActive && state.spawnQueue.length === 0 && state.enemies.length === 0) {
      handleWaveCleared();
    } else {
      // Keep HUD values live during combat
      creditsEl.textContent = String(state.credits);
      scoreEl.textContent = String(state.score);
      bestEl.textContent = String(state.best);
      updateAffordability();
      updateWaveButton();
    }
  }

  function advance(totalDt) {
    let rem = Math.max(0, totalDt);
    while (rem > 0 && state.phase === 'playing') {
      const chunk = Math.min(rem, 0.025);
      stepSim(chunk);
      rem -= chunk;
    }
  }

  // =========================================================================
  // Rendering
  // =========================================================================
  function draw() {
    ctx.save();
    if (state.shake > 0.2) {
      const sx = (Math.random() - 0.5) * state.shake;
      const sy = (Math.random() - 0.5) * state.shake;
      ctx.translate(sx, sy);
    }

    // Background grid fill
    ctx.fillStyle = '#060918';
    ctx.fillRect(0, 0, W, H);

    // Subtle circuit tiles
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = c * CELL;
        const y = r * CELL;
        if (state.pathGrid[r][c]) {
          ctx.fillStyle = '#0d1533';
          ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
        } else {
          ctx.fillStyle = (c + r) % 2 === 0 ? '#080c1f' : '#0a0f26';
          ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
          // Subtle build-pad corner ticks
          ctx.fillStyle = 'rgba(120, 148, 255, 0.08)';
          ctx.fillRect(x + CELL / 2 - 1, y + CELL / 2 - 1, 2, 2);
        }
      }
    }

    // Tactical Map Power Nodes (Overclock Tiles)
    for (let i = 0; i < state.powerNodes.length; i++) {
      const node = state.powerNodes[i];
      const def = node.def;
      const x = node.col * CELL;
      const y = node.row * CELL;
      const cx = x + CELL / 2;
      const cy = y + CELL / 2;
      const pulse = 0.55 + Math.sin(state.elapsed * 3.4 + i * 1.4) * 0.25;
      const occupied = !!turretAt(node.col, node.row);

      ctx.save();
      ctx.fillStyle = def.color;
      ctx.globalAlpha = occupied ? 0.16 : 0.1 + pulse * 0.08;
      ctx.fillRect(x + 3, y + 3, CELL - 6, CELL - 6);

      ctx.globalAlpha = occupied ? 0.72 : 0.45 + pulse * 0.35;
      ctx.strokeStyle = def.color;
      ctx.lineWidth = occupied ? 2 : 1.5;
      ctx.strokeRect(x + 4, y + 4, CELL - 8, CELL - 8);

      if (!occupied) {
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = def.color;
        ctx.font = '800 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(def.icon, cx, cy - 6);
        ctx.font = '800 8.5px system-ui, sans-serif';
        ctx.fillText(def.short, cx, cy + 8);
      }
      ctx.restore();
    }

    // Crisp grid lines
    ctx.strokeStyle = 'rgba(56, 246, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= COLS; c++) {
      ctx.moveTo(c * CELL + 0.5, 0);
      ctx.lineTo(c * CELL + 0.5, H);
    }
    for (let r = 0; r <= ROWS; r++) {
      ctx.moveTo(0, r * CELL + 0.5);
      ctx.lineTo(W, r * CELL + 0.5);
    }
    ctx.stroke();

    // Glowing circuit trace path
    if (state.pathPoints.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Outer glow road
      ctx.strokeStyle = 'rgba(56, 246, 255, 0.14)';
      ctx.lineWidth = 28;
      ctx.beginPath();
      state.pathPoints.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();

      // Inner trace border
      ctx.strokeStyle = 'rgba(56, 246, 255, 0.34)';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Animated pulse dashes flowing from entry to core
      ctx.strokeStyle = 'rgba(255, 79, 216, 0.45)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 18]);
      ctx.lineDashOffset = -(state.elapsed * 34);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Entry Portal node
      const startPt = state.pathPoints[0];
      const pulse = 0.85 + Math.sin(state.elapsed * 4) * 0.15;
      ctx.save();
      ctx.translate(startPt.x, startPt.y);
      ctx.strokeStyle = '#ff4fd8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 15 * pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 79, 216, 0.25)';
      ctx.fill();
      ctx.fillStyle = '#eef4ff';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('IN', 0, 0.5);
      ctx.restore();

      // Bastion Core exit node
      const endPt = state.pathPoints[state.pathPoints.length - 1];
      ctx.save();
      ctx.translate(endPt.x, endPt.y);
      const coreGlow = state.coreFlash > 0 ? '#ff5b73' : '#38f6ff';
      ctx.rotate(state.elapsed * 0.65);
      drawPolygon(ctx, 0, 0, 17, 6);
      ctx.fillStyle = state.coreFlash > 0 ? 'rgba(255, 91, 115, 0.45)' : 'rgba(56, 246, 255, 0.22)';
      ctx.fill();
      ctx.strokeStyle = coreGlow;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.rotate(-state.elapsed * 1.3);
      drawPolygon(ctx, 0, 0, 9, 6);
      ctx.fillStyle = coreGlow;
      ctx.fill();
      ctx.restore();
    }

    // Selected turret range ring
    const sel = getSelectedTurret();
    if (sel) {
      const stats = getTurretStats(sel);
      const def = TURRET_DEFS[sel.type];
      ctx.save();
      ctx.beginPath();
      ctx.arc(sel.x, sel.y, stats.range, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 246, 255, 0.08)';
      ctx.fill();
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Hover placement preview
    if (state.phase === 'playing' && state.activeTool && state.hoverCell) {
      const { col, row } = state.hoverCell;
      const def = TURRET_DEFS[state.activeTool];
      const node = powerNodeAt(col, row);
      const valid = canBuildAt(col, row) && state.credits >= def.cost;
      const cx = col * CELL + CELL / 2;
      const cy = row * CELL + CELL / 2;
      const previewRange = Math.round(def.range[0] * (node ? node.def.rangeMult : 1));
      const accent = valid ? (node ? node.def.color : def.color) : '#ff5b73';

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, previewRange, 0, Math.PI * 2);
      ctx.fillStyle = valid ? 'rgba(56, 246, 255, 0.08)' : 'rgba(255, 91, 115, 0.09)';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = valid ? 'rgba(56, 246, 255, 0.2)' : 'rgba(255, 91, 115, 0.26)';
      ctx.fillRect(col * CELL + 2, row * CELL + 2, CELL - 4, CELL - 4);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(col * CELL + 2, row * CELL + 2, CELL - 4, CELL - 4);

      if (valid && node) {
        ctx.fillStyle = node.def.color;
        ctx.font = '800 9.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(node.def.label, cx, Math.max(12, row * CELL - 5));
      }
      ctx.restore();
    }

    // Turrets
    for (let i = 0; i < state.turrets.length; i++) {
      drawTurret(state.turrets[i]);
    }

    // Expanding effect rings (frost, mortar blast, medic heal, boss aura, boss warn)
    for (let i = 0; i < state.rings.length; i++) {
      const rg = state.rings[i];
      const prog = 1 - rg.life / rg.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - prog);
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.maxR * (0.22 + 0.78 * prog), 0, Math.PI * 2);
      if (rg.kind === 'mortar') {
        ctx.fillStyle = 'rgba(255, 123, 61, 0.24)';
        ctx.fill();
        ctx.strokeStyle = '#ffd45e';
        ctx.lineWidth = 3;
      } else if (rg.kind === 'heal') {
        ctx.fillStyle = 'rgba(79, 255, 176, 0.14)';
        ctx.fill();
        ctx.strokeStyle = '#4fffb0';
        ctx.lineWidth = 2.2;
      } else if (rg.kind === 'bossAura' || rg.kind === 'bossWarn') {
        ctx.fillStyle = 'rgba(255, 79, 122, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#ff4f7a';
        ctx.lineWidth = 2.8;
      } else {
        ctx.fillStyle = 'rgba(115, 210, 255, 0.16)';
        ctx.fill();
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = 2.5;
      }
      ctx.stroke();
      ctx.restore();
    }

    // Enemies
    for (let i = 0; i < state.enemies.length; i++) {
      drawEnemy(state.enemies[i]);
    }

    // Projectiles
    for (let i = 0; i < state.projectiles.length; i++) {
      const p = state.projectiles[i];
      ctx.save();
      if (p.kind === 'mortar') {
        // Target landing reticle & ground shadow
        ctx.strokeStyle = 'rgba(255, 123, 61, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(p.tx, p.ty, 10 + (1 - Math.min(1, p.progress)) * 12, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y + 4, 6, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();

        const shellY = p.y - (p.z || 0);
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(p.x, shellY, 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff5d6';
        ctx.beginPath();
        ctx.arc(p.x, shellY, 2.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.kind === 'frost' ? 5.2 : 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Piercing Railgun beams
    for (let i = 0; i < state.beams.length; i++) {
      const b = state.beams[i];
      const alpha = b.life / b.maxLife;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      ctx.strokeStyle = b.color;
      ctx.shadowColor = b.color;
      ctx.shadowBlur = 14;
      ctx.lineWidth = 7 * alpha;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4 * alpha;
      ctx.stroke();
      ctx.restore();
    }

    // Tesla chain lightning arcs
    for (let i = 0; i < state.arcs.length; i++) {
      const a = state.arcs[i];
      const alpha = a.life / a.maxLife;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = a.color;
      ctx.shadowColor = a.color;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 2.6;
      for (let j = 0; j < a.points.length - 1; j++) {
        const p1 = a.points[j];
        const p2 = a.points[j + 1];
        drawLightningSegment(p1.x, p1.y, p2.x, p2.y);
      }
      ctx.restore();
    }

    // Particles
    for (let i = 0; i < state.particles.length; i++) {
      const pt = state.particles[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
      ctx.restore();
    }

    // Floating combat texts
    ctx.save();
    ctx.font = '800 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (let i = 0; i < state.floats.length; i++) {
      const f = state.floats[i];
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();

    ctx.restore();
  }

  function drawPolygon(context, cx, cy, r, sides) {
    context.beginPath();
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2 - Math.PI / 2;
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
  }

  function drawLightningSegment(x1, y1, x2, y2) {
    const steps = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const jx = (Math.random() - 0.5) * 14;
      const jy = (Math.random() - 0.5) * 14;
      ctx.lineTo(x1 + (x2 - x1) * t + jx, y1 + (y2 - y1) * t + jy);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function drawTurret(t) {
    const def = TURRET_DEFS[t.type];
    const isSel = t.id === state.selectedTurretId;
    const node = powerNodeAt(t.col, t.row);

    ctx.save();
    ctx.translate(t.x, t.y);

    // Overdrive prismatic halo (easter egg)
    if (state.overdriveTimer > 0) {
      const hue = (state.elapsed * 260 + t.id * 45) % 360;
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, Math.PI * 2);
      ctx.strokeStyle = `hsl(${hue}, 100%, 66%)`;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (node) {
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.strokeStyle = node.def.color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Base pedestal
    ctx.fillStyle = '#12183a';
    ctx.strokeStyle = isSel ? '#ffffff' : def.color;
    ctx.lineWidth = isSel ? 2.4 : 1.5;
    ctx.beginPath();
    ctx.roundRect(-18, -18, 36, 36, 8);
    ctx.fill();
    ctx.stroke();

    // Level pips at bottom of pedestal
    for (let lv = 0; lv < t.level; lv++) {
      const px = -((t.level - 1) * 5) + lv * 10;
      ctx.fillStyle = '#ffd45e';
      ctx.beginPath();
      ctx.arc(px, 13, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Rotating turret head
    ctx.rotate(t.angle);
    const kick = -t.recoil * 3.5;

    if (t.type === 'pulse') {
      ctx.fillStyle = def.color;
      if (t.level >= 3) {
        ctx.fillRect(4 + kick, -6, 14, 4);
        ctx.fillRect(4 + kick, 2, 14, 4);
      } else {
        ctx.fillRect(4 + kick, -3, 14, 6);
      }
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = '#091028';
      ctx.fill();
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else if (t.type === 'frost') {
      drawPolygon(ctx, 0, 0, 11, 6);
      ctx.fillStyle = 'rgba(115, 210, 255, 0.25)';
      ctx.fill();
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#eef8ff';
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (t.type === 'rail') {
      ctx.fillStyle = def.color;
      ctx.fillRect(2 + kick, -4.5, 18, 2.5);
      ctx.fillRect(2 + kick, 2, 18, 2.5);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(6 + kick, -1, 13, 2);
      ctx.beginPath();
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = '#1b0f30';
      ctx.fill();
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else if (t.type === 'tesla') {
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffd45e';
      ctx.beginPath();
      ctx.arc(0, 0, 4.5 + Math.sin(state.elapsed * 9) * 0.9, 0, Math.PI * 2);
      ctx.fill();
    } else if (t.type === 'mortar') {
      // Heavy Nova plasma mortar cannon
      ctx.fillStyle = '#2a1612';
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = def.color;
      ctx.fillRect(0 + kick, -5.5, 16, 11);
      ctx.fillStyle = '#ffd45e';
      ctx.fillRect(10 + kick, -3, 6, 6);
      if (t.level >= 3) {
        ctx.fillStyle = '#ff5b73';
        ctx.fillRect(-3 + kick, -8.5, 10, 2.2);
        ctx.fillRect(-3 + kick, 6.3, 10, 2.2);
      }
      ctx.fillStyle = '#fff0cc';
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawEnemy(e) {
    ctx.save();
    ctx.translate(e.x, e.y);

    // Chilled frost aura
    if (e.slowTimer > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 4, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(115, 210, 255, 0.72)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Shield ring
    if (e.shield > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 5.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(176, 116, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Body shape
    ctx.save();
    ctx.rotate(e.angle);
    const fill = e.hitFlash > 0 ? '#ffffff' : e.color;
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#050612';
    ctx.lineWidth = 1.6;

    if (e.shape === 'diamond') {
      ctx.beginPath();
      ctx.moveTo(e.radius + 2, 0);
      ctx.lineTo(0, e.radius * 0.8);
      ctx.lineTo(-e.radius, 0);
      ctx.lineTo(0, -e.radius * 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (e.shape === 'chevron') {
      ctx.beginPath();
      ctx.moveTo(e.radius + 2, 0);
      ctx.lineTo(-e.radius, e.radius * 0.85);
      ctx.lineTo(-e.radius * 0.4, 0);
      ctx.lineTo(-e.radius, -e.radius * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (e.shape === 'hex') {
      drawPolygon(ctx, 0, 0, e.radius, 6);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1.5;
      drawPolygon(ctx, 0, 0, e.radius * 0.56, 6);
      ctx.stroke();
    } else if (e.shape === 'split') {
      // Twin-lobed Splitter crystal
      ctx.beginPath();
      ctx.arc(3, -4.5, e.radius * 0.62, 0, Math.PI * 2);
      ctx.arc(3, 4.5, e.radius * 0.62, 0, Math.PI * 2);
      ctx.arc(-4.5, 0, e.radius * 0.56, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd45e';
      ctx.beginPath();
      ctx.arc(1, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (e.shape === 'cross') {
      // Emerald Nanite Medic with glowing '+' emblem
      drawPolygon(ctx, 0, 0, e.radius, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#062119';
      ctx.fillRect(-7, -2.6, 14, 5.2);
      ctx.fillRect(-2.6, -7, 5.2, 14);
      ctx.fillStyle = '#eafff5';
      ctx.fillRect(-5.5, -1.6, 11, 3.2);
      ctx.fillRect(-1.6, -5.5, 3.2, 11);
    } else if (e.shape === 'boss') {
      drawPolygon(ctx, 0, 0, e.radius, 8);
      ctx.fill();
      ctx.strokeStyle = '#ffd45e';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillStyle = '#050612';
      drawPolygon(ctx, 0, 0, e.radius * 0.48, 8);
      ctx.fill();
      ctx.fillStyle = '#ffd45e';
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawPolygon(ctx, 0, 0, e.radius, e.shape === 'octagon' ? 8 : 12);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // HP & Shield bar above enemy
    const barW = e.isBoss ? 36 : 24;
    const barH = e.isBoss ? 4.5 : 3.2;
    const by = -e.radius - 9;
    ctx.fillStyle = 'rgba(5, 6, 18, 0.85)';
    ctx.fillRect(-barW / 2, by, barW, barH);
    const hpRatio = Math.max(0, Math.min(1, e.hp / e.maxHp));
    ctx.fillStyle = hpRatio > 0.45 ? '#6dff8f' : hpRatio > 0.2 ? '#ffd45e' : '#ff5b73';
    ctx.fillRect(-barW / 2, by, barW * hpRatio, barH);
    if (e.maxShield > 0 && e.shield > 0) {
      const shRatio = Math.max(0, Math.min(1, e.shield / e.maxShield));
      ctx.fillStyle = '#b074ff';
      ctx.fillRect(-barW / 2, by - 3, barW * shRatio, 2);
    }

    ctx.restore();
  }

  // =========================================================================
  // UI Synchronization & Overlays
  // =========================================================================
  function updateAffordability() {
    turretCards.forEach((card) => {
      const type = card.dataset.turret;
      const def = TURRET_DEFS[type];
      const selected = state.activeTool === type;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');
      card.classList.toggle('is-unaffordable', state.credits < def.cost);
    });
  }

  function updateWaveIntel() {
    if (!waveIntelLabel || !waveIntelChips) return;
    const nextWave = state.wave + 1;
    const intel = summarizeWave(nextWave, state.totalWaves, state.endless);
    if (!intel) {
      waveIntelLabel.textContent = state.waveActive ? `Final W${state.wave}` : 'All Clear';
      waveIntelLabel.classList.remove('is-boss');
      waveIntelChips.innerHTML = '<span class="intel-chip">Hold the line to secure the bastion!</span>';
      return;
    }

    const prefix = state.endless ? `Next W${intel.waveNum} ∞` : `Next W${intel.waveNum}`;
    waveIntelLabel.textContent = intel.isBoss ? `⚠ ${prefix}` : prefix;
    waveIntelLabel.classList.toggle('is-boss', intel.isBoss);
    waveIntelChips.innerHTML = intel.groups
      .map((g) => `<span class="intel-chip${g.isBoss ? ' intel-chip--boss' : ''}"><span class="intel-dot" style="background:${g.color}"></span>${g.count}&times; ${g.name}</span>`)
      .join('');
  }

  function updateWaveButton() {
    const canSend = canSendWave();
    waveBtn.disabled = !canSend;
    const earlyCall = canSend && state.waveActive && state.enemies.length > 0;
    waveBtn.classList.toggle('is-early', earlyCall);

    if (!state.endless && state.wave >= state.totalWaves) {
      waveBtnLabel.textContent = state.waveActive ? 'Final Wave' : 'Cleared!';
      waveBtnSub.textContent = `${state.wave}/${state.totalWaves}`;
    } else if (earlyCall) {
      const bonus = 15 + Math.min(20, (state.wave + 1) * 2);
      waveBtnLabel.textContent = `Wave ${state.wave + 1}`;
      waveBtnSub.textContent = `Early +⚡${bonus}`;
    } else if (state.waveActive) {
      waveBtnLabel.textContent = `Wave ${state.wave}`;
      waveBtnSub.textContent = 'Spawning…';
    } else {
      waveBtnLabel.textContent = state.wave === 0
        ? 'Start Wave 1'
        : `Wave ${state.wave + 1}${state.endless ? ' ∞' : ''}`;
      waveBtnSub.textContent = state.autoWave && state.autoTimer > 0
        ? `Auto ${Math.ceil(state.autoTimer)}s`
        : 'Space';
    }
  }

  function formatCompactDmg(val) {
    const n = Math.round(val || 0);
    if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
    return String(n);
  }

  function updateInspector() {
    const sel = getSelectedTurret();
    if (sel) {
      const def = TURRET_DEFS[sel.type];
      const stats = getTurretStats(sel);
      inspectorIdle.classList.add('is-hidden');
      inspectorSelected.classList.remove('is-hidden');
      const nodeBadge = stats.powerNodeDef ? ` · ${stats.powerNodeDef.icon}${stats.powerNodeDef.short}` : '';
      selTitle.textContent = `${def.name} Lv ${sel.level}${sel.level === 3 ? ' (MAX)' : ''}${nodeBadge}`;
      selStats.textContent = `DMG ${stats.damage} · RNG ${stats.range} · Kills ${sel.kills} · Dealt ${formatCompactDmg(sel.damageDealt)}`;
      targetBtn.textContent = TARGET_LABELS[sel.targetMode];
      if (stats.upgradeCost === null) {
        upgradeBtn.textContent = 'MAX';
        upgradeBtn.disabled = true;
      } else {
        upgradeBtn.textContent = `Upgrade ⚡${stats.upgradeCost}`;
        upgradeBtn.disabled = state.credits < stats.upgradeCost;
      }
      sellBtn.textContent = `Sell +${stats.sellValue}`;
    } else {
      inspectorSelected.classList.add('is-hidden');
      inspectorIdle.classList.remove('is-hidden');
      if (state.activeTool) {
        const def = TURRET_DEFS[state.activeTool];
        inspectorHint.textContent = `Placing ${def.name} (⚡${def.cost}) — ${def.desc}. Tap an open tile.`;
      } else {
        inspectorHint.textContent = 'Pick a turret (1–5) to build on tiles or Overclock Nodes, or tap a placed turret.';
      }
    }
  }

  function updateSelectorPills() {
    const clears = loadClears();
    mapPills.forEach((pill) => {
      const mId = pill.dataset.map;
      const active = mId === state.mapId;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-pressed', active ? 'true' : 'false');
      const cleared = !!clears[`${mId}:${state.diffId}`];
      const map = MAPS[mId];
      pill.querySelector('.pill-sub').textContent = `${map.waves} waves${cleared ? ' ★' : ''}`;
    });
    diffPills.forEach((pill) => {
      const active = pill.dataset.diff === state.diffId;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncUI() {
    creditsEl.textContent = String(state.credits);
    livesEl.textContent = String(state.lives);
    waveEl.textContent = state.endless ? `${state.wave} / ∞` : `${state.wave} / ${state.totalWaves}`;
    scoreEl.textContent = String(state.score);
    bestEl.textContent = String(state.best);

    speedBtn.textContent = `${state.speed}×`;
    speedBtn.classList.toggle('is-active', state.speed === 2);
    speedBtn.classList.toggle('is-turbo', state.speed === 3);
    autoBtn.classList.toggle('is-active', state.autoWave);
    autoBtn.setAttribute('aria-pressed', state.autoWave ? 'true' : 'false');
    pauseBtn.textContent = state.phase === 'paused' ? '▶' : '⏸';
    muteBtn.textContent = muted ? '🔇' : '🔊';
    if (boardWrap) {
      boardWrap.classList.toggle('is-overdrive', state.overdriveTimer > 0);
    }

    updateAffordability();
    updateInspector();
    updateWaveButton();
    updateWaveIntel();
    updateSelectorPills();
  }

  function showOverlay(mode, extra = 0) {
    overlayEl.classList.remove('is-hidden');
    overlaySecondary.classList.remove('overlay-button--endless');
    if (mode === 'title') {
      overlayTitle.textContent = 'Pulse Bastion';
      overlayText.innerHTML = 'Build and upgrade <strong>5 neon turrets</strong> on tactical <strong>Overclock Nodes</strong> to hold the grid against Splitters, Medics, and dreadnought bosses. Earn <strong>10% bank interest</strong> every wave cleared.';
      const endlessNote = state.bestEndless > 0 ? ` &middot; Best Endless: <strong>W${state.bestEndless}</strong>` : '';
      overlayMeta.innerHTML = `Tap or click tiles to deploy &middot; Keys <strong>1–5</strong> pick turrets &middot; <strong>U</strong> upgrade &middot; <strong>S</strong> sell &middot; <strong>Space</strong> send wave${endlessNote}.`;
      setupSelectors.classList.remove('is-hidden');
      overlayButton.textContent = 'Deploy Bastion';
      overlaySecondary.classList.add('is-hidden');
    } else if (mode === 'paused') {
      overlayTitle.textContent = 'Bastion Paused';
      const waveLabel = state.endless ? `${state.wave} / ∞` : `${state.wave} / ${state.totalWaves}`;
      overlayText.innerHTML = `Circuit: <strong>${MAPS[state.mapId].name}</strong> (${DIFFICULTIES[state.diffId].name}) &middot; Wave <strong>${waveLabel}</strong>`;
      overlayMeta.innerHTML = 'Press <strong>P</strong> / <strong>Esc</strong> to resume, or <strong>R</strong> to restart this map.';
      setupSelectors.classList.add('is-hidden');
      overlayButton.textContent = 'Resume';
      overlaySecondary.textContent = 'Change Map';
      overlaySecondary.classList.remove('is-hidden');
    } else if (mode === 'victory') {
      overlayTitle.textContent = 'Bastion Secured!';
      overlayText.innerHTML = `Cleared <strong>${MAPS[state.mapId].name}</strong> on <strong>${DIFFICULTIES[state.diffId].name}</strong>! Final score: <strong>${state.score}</strong> (incl. +${extra} core bonus).`;
      const endlessBest = state.bestEndless > 0 ? ` &middot; Best Endless: <strong>W${state.bestEndless}</strong>` : '';
      overlayMeta.innerHTML = `Kills: <strong>${state.kills}</strong> &middot; Lives left: <strong>${state.lives}♥</strong> &middot; Best: <strong>${state.best}</strong>${endlessBest}`;
      setupSelectors.classList.remove('is-hidden');
      overlayButton.textContent = 'Play Again';
      overlaySecondary.textContent = 'Continue Endless ∞';
      overlaySecondary.classList.add('overlay-button--endless');
      overlaySecondary.classList.remove('is-hidden');
    } else if (mode === 'gameover') {
      overlayTitle.textContent = state.endless ? 'Endless Run Ended' : 'Core Breached';
      const waveLabel = state.endless ? `${state.wave} ∞` : `${state.wave} / ${state.totalWaves}`;
      overlayText.innerHTML = `Overrun on Wave <strong>${waveLabel}</strong> (${MAPS[state.mapId].name} &middot; ${DIFFICULTIES[state.diffId].name}).`;
      const endlessBest = state.bestEndless > 0 ? ` &middot; Best Endless: <strong>W${state.bestEndless}</strong>` : '';
      overlayMeta.innerHTML = `Score: <strong>${state.score}</strong> &middot; Kills: <strong>${state.kills}</strong> &middot; Best: <strong>${state.best}</strong>${endlessBest}`;
      setupSelectors.classList.remove('is-hidden');
      overlayButton.textContent = 'Retry Circuit';
      overlaySecondary.classList.add('is-hidden');
    }
    updateSelectorPills();
  }

  function hideOverlay() {
    overlayEl.classList.add('is-hidden');
  }

  // =========================================================================
  // Lifecycle Controls (Start / Pause / Speed / Mute)
  // =========================================================================
  function clearBoardEntities() {
    state.wave = 0;
    state.endless = false;
    state.waveActive = false;
    state.autoTimer = 0;
    state.spawnQueue = [];
    state.spawnTimer = 0;
    state.activeTool = null;
    state.selectedTurretId = null;
    state.turrets = [];
    state.enemies = [];
    state.projectiles = [];
    state.beams = [];
    state.arcs = [];
    state.rings = [];
    state.particles = [];
    state.floats = [];
    state.shake = 0;
    state.coreFlash = 0;
    state.overdriveTimer = 0;
    state.overdriveBuf = '';
    state.overdriveBufAt = 0;
  }

  function resetToTitle() {
    // Fix BUG-BASTION-2: clear previous run's entities before returning to map select
    clearBoardEntities();
    buildMapGeometry(state.mapId);
    state.phase = 'title';
    showOverlay('title');
    syncUI();
  }

  function startGame() {
    const diff = DIFFICULTIES[state.diffId] || DIFFICULTIES.normal;
    buildMapGeometry(state.mapId);
    clearBoardEntities();
    state.phase = 'playing';
    state.credits = diff.startCredits;
    state.lives = diff.startLives;
    state.maxLives = diff.startLives;
    state.score = 0;
    state.kills = 0;
    state.activeTool = 'pulse';
    lastTs = 0;
    hideOverlay();
    showToast(`${MAPS[state.mapId].name.toUpperCase()} · DEPLOY TURRETS`, 2.0);
    syncUI();
  }

  function pauseGame() {
    if (state.phase !== 'playing') return false;
    state.phase = 'paused';
    showOverlay('paused');
    syncUI();
    return true;
  }

  function resumeGame() {
    if (state.phase !== 'paused') return false;
    state.phase = 'playing';
    lastTs = 0;
    hideOverlay();
    syncUI();
    return true;
  }

  function togglePause() {
    if (state.phase === 'playing') return pauseGame();
    if (state.phase === 'paused') return resumeGame();
    return false;
  }

  function setSpeed(mult) {
    state.speed = mult === 3 ? 3 : mult === 2 ? 2 : 1;
    syncUI();
  }

  function toggleSpeed() {
    setSpeed(state.speed === 1 ? 2 : state.speed === 2 ? 3 : 1);
  }

  function toggleAutoWave() {
    state.autoWave = !state.autoWave;
    if (state.autoWave && state.phase === 'playing' && !state.waveActive && state.wave > 0 && (state.endless || state.wave < state.totalWaves)) {
      state.autoTimer = 2.0;
    } else {
      state.autoTimer = 0;
    }
    syncUI();
  }

  function toggleMute() {
    muted = !muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {}
    if (!muted) {
      ensureAudio();
      playTone(540, 720, 0.08, 'sine', 0.06);
    }
    syncUI();
  }

  function selectMap(id) {
    if (!MAPS[id]) return;
    state.mapId = id;
    buildMapGeometry(id);
    syncUI();
  }

  function selectDifficulty(id) {
    if (!DIFFICULTIES[id]) return;
    state.diffId = id;
    syncUI();
  }

  // =========================================================================
  // Pointer & Touch Handling on Canvas
  // =========================================================================
  function canvasEventToCell(ev) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = ((ev.clientX - rect.left) / rect.width) * W;
    const y = ((ev.clientY - rect.top) / rect.height) * H;
    const col = Math.floor(x / CELL);
    const row = Math.floor(y / CELL);
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return null;
    return { col, row };
  }

  function handleTileTap(col, row) {
    if (state.phase !== 'playing') return;
    const existing = turretAt(col, row);
    if (existing) {
      // Tapping an existing turret selects it (or toggles if already selected)
      state.selectedTurretId = state.selectedTurretId === existing.id ? null : existing.id;
      state.activeTool = null;
      syncUI();
      return;
    }
    if (state.activeTool) {
      placeTurret(state.activeTool, col, row);
    } else {
      state.selectedTurretId = null;
      syncUI();
    }
  }

  canvas.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'mouse') {
      state.hoverCell = canvasEventToCell(ev);
    }
  });

  canvas.addEventListener('pointerleave', () => {
    state.hoverCell = null;
  });

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button && ev.button !== 0) return;
    const cell = canvasEventToCell(ev);
    if (!cell) return;
    handleTileTap(cell.col, cell.row);
  });

  // =========================================================================
  // Button & Keyboard Wiring
  // =========================================================================
  function bindButtonClick(el, fn) {
    el.addEventListener('click', (ev) => {
      fn(ev);
      // Drop pointer focus so subsequent Space presses don't double-fire HUD buttons (BUG-BASTION-1)
      if (ev && ev.detail > 0 && typeof el.blur === 'function') {
        el.blur();
      }
    });
  }

  mapPills.forEach((pill) => {
    bindButtonClick(pill, () => selectMap(pill.dataset.map));
  });

  diffPills.forEach((pill) => {
    bindButtonClick(pill, () => selectDifficulty(pill.dataset.diff));
  });

  turretCards.forEach((card) => {
    bindButtonClick(card, () => selectBuildTool(card.dataset.turret));
  });

  bindButtonClick(overlayButton, () => {
    if (state.phase === 'paused') {
      resumeGame();
    } else {
      startGame();
    }
  });

  bindButtonClick(overlaySecondary, () => {
    if (state.phase === 'victory') {
      startEndless();
    } else {
      resetToTitle();
    }
  });

  bindButtonClick(speedBtn, toggleSpeed);
  bindButtonClick(autoBtn, toggleAutoWave);
  bindButtonClick(pauseBtn, togglePause);
  bindButtonClick(muteBtn, toggleMute);

  bindButtonClick(waveBtn, () => sendWave());
  bindButtonClick(targetBtn, () => cycleTargetMode());
  bindButtonClick(upgradeBtn, () => upgradeSelected());
  bindButtonClick(sellBtn, () => sellSelected());
  bindButtonClick(deselectBtn, () => clearSelection());

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function isInteractiveControl(el) {
    if (!el) return false;
    if (typeof el.closest === 'function') {
      return !!el.closest('button, a');
    }
    return el.tagName === 'BUTTON' || el.tagName === 'A';
  }

  function feedOverdriveEasterEgg(low) {
    const now = Date.now();
    if (state.overdriveBuf && now - state.overdriveBufAt > OVERDRIVE_BUF_TIMEOUT_MS) {
      state.overdriveBuf = '';
    }
    const candidate = state.overdriveBuf + low;
    if (OVERDRIVE_WORD.startsWith(candidate)) {
      state.overdriveBuf = candidate;
      state.overdriveBufAt = now;
      if (state.overdriveBuf === OVERDRIVE_WORD) {
        triggerOverdrive();
        return true;
      }
    } else if (low === OVERDRIVE_WORD[0]) {
      state.overdriveBuf = low;
      state.overdriveBufAt = now;
    } else {
      state.overdriveBuf = '';
    }
    return false;
  }

  window.addEventListener('keydown', (e) => {
    if (isTypingTarget(e.target)) return;
    if (e.repeat) return;

    const key = e.key;
    const low = key.toLowerCase();

    // Prevent Space from both triggering a focused HUD button and sending a wave (BUG-BASTION-1)
    if (key === ' ' && isInteractiveControl(e.target)) {
      return;
    }

    if (state.phase === 'playing' && key.length === 1 && /^[a-z]$/i.test(key)) {
      if (feedOverdriveEasterEgg(low)) {
        e.preventDefault();
        return;
      }
    }

    if (low === 'm') {
      e.preventDefault();
      toggleMute();
      return;
    }

    if (key === 'Escape') {
      e.preventDefault();
      if (state.phase === 'playing' && (state.activeTool || state.selectedTurretId !== null)) {
        clearSelection();
      } else {
        togglePause();
      }
      return;
    }

    if (low === 'p') {
      e.preventDefault();
      togglePause();
      return;
    }

    if (low === 'r' && (state.phase === 'paused' || state.phase === 'gameover' || state.phase === 'victory')) {
      e.preventDefault();
      startGame();
      return;
    }

    if (state.phase !== 'playing') return;

    if (key === '1') { e.preventDefault(); selectBuildTool('pulse'); return; }
    if (key === '2') { e.preventDefault(); selectBuildTool('frost'); return; }
    if (key === '3') { e.preventDefault(); selectBuildTool('rail'); return; }
    if (key === '4') { e.preventDefault(); selectBuildTool('tesla'); return; }
    if (key === '5') { e.preventDefault(); selectBuildTool('mortar'); return; }
    if (low === 'u') { e.preventDefault(); upgradeSelected(); return; }
    if (low === 's') { e.preventDefault(); sellSelected(); return; }
    if (low === 't') { e.preventDefault(); cycleTargetMode(); return; }
    if (low === 'f') { e.preventDefault(); toggleSpeed(); return; }
    if (key === ' ') { e.preventDefault(); sendWave(); return; }
  });

  window.addEventListener('blur', () => {
    state.hoverCell = null;
    if (state.phase === 'playing') {
      pauseGame();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.phase === 'playing') {
      pauseGame();
    }
  });

  // =========================================================================
  // Main Loop
  // =========================================================================
  let lastTs = 0;

  function loop(ts) {
    if (!lastTs) lastTs = ts;
    const rawDt = Math.max(0, Math.min(0.05, (ts - lastTs) / 1000));
    lastTs = ts;

    if (state.toastTimer > 0) {
      state.toastTimer -= rawDt;
      if (state.toastTimer <= 0) {
        state.toastTimer = 0;
        bannerToast.classList.remove('is-visible');
      }
    }

    if (state.phase === 'playing') {
      advance(rawDt * state.speed);
    } else {
      // Gentle idle animation on title/pause background
      state.elapsed += rawDt * 0.4;
    }

    draw();
    requestAnimationFrame(loop);
  }

  // =========================================================================
  // Test Hook Bundle
  // =========================================================================
  window.__pulseBastion = {
    state: () => ({
      phase: state.phase,
      mapId: state.mapId,
      diffId: state.diffId,
      credits: state.credits,
      lives: state.lives,
      maxLives: state.maxLives,
      wave: state.wave,
      totalWaves: state.totalWaves,
      endless: state.endless,
      bestEndless: state.bestEndless,
      waveActive: state.waveActive,
      score: state.score,
      best: state.best,
      speed: state.speed,
      autoWave: state.autoWave,
      activeTool: state.activeTool,
      selectedTurretId: state.selectedTurretId,
      kills: state.kills,
      muted,
      spawnQueueLen: state.spawnQueue.length,
      overdriveTimer: state.overdriveTimer,
      powerNodeCount: state.powerNodes.length,
    }),
    maps: () => Object.keys(MAPS),
    difficulties: () => Object.keys(DIFFICULTIES),
    selectMap,
    selectDifficulty,
    startGame,
    startEndless,
    resetToTitle,
    placeTurret,
    selectTile: (col, row) => handleTileTap(col, row),
    selectBuildTool,
    upgradeSelected,
    sellSelected,
    cycleTargetMode,
    sendWave,
    canSendWave,
    setSpeed,
    toggleSpeed,
    toggleAutoWave,
    togglePause,
    toggleMute,
    triggerOverdrive,
    step: (dt) => advance(dt),
    turrets: () => state.turrets.map((t) => ({ ...t, ...getTurretStats(t) })),
    enemies: () => state.enemies.map((e) => ({
      id: e.id,
      type: e.type,
      x: e.x,
      y: e.y,
      hp: e.hp,
      maxHp: e.maxHp,
      shield: e.shield,
      maxShield: e.maxShield,
      dist: e.dist,
      slowFactor: e.slowFactor,
      slowTimer: e.slowTimer,
      isBoss: e.isBoss,
    })),
    powerNodes: () => state.powerNodes.map((n) => ({ col: n.col, row: n.row, kind: n.kind, label: n.def.label })),
    powerNodeAt: (col, row) => {
      const n = powerNodeAt(col, row);
      return n ? { col: n.col, row: n.row, kind: n.kind, label: n.def.label } : null;
    },
    nextWaveIntel: () => summarizeWave(state.wave + 1, state.totalWaves, state.endless),
    canBuildAt,
    pathGrid: () => state.pathGrid,
    spawnTestEnemy: (type, waveNum, opts) => spawnEnemy(type, waveNum, opts),
    clearEnemies: () => { state.enemies = []; state.spawnQueue = []; },
    setCredits: (n) => { state.credits = n; syncUI(); },
    setWave: (w) => { state.wave = w; syncUI(); },
    resetBest: () => {
      state.best = 0;
      state.bestEndless = 0;
      try {
        localStorage.removeItem(BEST_KEY);
        localStorage.removeItem(CLEARS_KEY);
        localStorage.removeItem(ENDLESS_KEY);
      } catch {}
      syncUI();
    },
  };

  // =========================================================================
  // Boot
  // =========================================================================
  buildMapGeometry(state.mapId);
  showOverlay('title');
  syncUI();
  requestAnimationFrame(loop);
})();
