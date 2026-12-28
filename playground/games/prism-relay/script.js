/* Prism Relay — Synthwave Optical Laser Puzzle */
(function () {
  'use strict';

  // ===== Color Bitmasks (Additive RGB) =====
  const R = 1;
  const G = 2;
  const B = 4;
  const Y = R | G;     // 3 — Solar Gold
  const M = R | B;     // 5 — Synth Magenta
  const C = G | B;     // 6 — Cyber Cyan
  const W = R | G | B; // 7 — Prism White

  const COLOR_INFO = {
    1: { hex: '#ff3b6b', glow: 'rgba(255, 59, 107, 0.85)', name: 'Red',     short: 'R', formula: 'R' },
    2: { hex: '#3bff85', glow: 'rgba(59, 255, 133, 0.85)', name: 'Green',   short: 'G', formula: 'G' },
    4: { hex: '#4585ff', glow: 'rgba(69, 133, 255, 0.85)', name: 'Blue',    short: 'B', formula: 'B' },
    3: { hex: '#ffe14d', glow: 'rgba(255, 225, 77, 0.9)',  name: 'Yellow',  short: 'Y', formula: 'R+G' },
    5: { hex: '#ff4fd8', glow: 'rgba(255, 79, 216, 0.9)',  name: 'Magenta', short: 'M', formula: 'R+B' },
    6: { hex: '#38f6ff', glow: 'rgba(56, 246, 255, 0.9)',  name: 'Cyan',    short: 'C', formula: 'G+B' },
    7: { hex: '#ffffff', glow: 'rgba(255, 255, 255, 0.95)', name: 'White',  short: 'W', formula: 'R+G+B' },
  };

  // ===== Directions (0=N, 1=E, 2=S, 3=W) =====
  const N = 0;
  const E = 1;
  const S = 2;
  const WEST = 3;
  const DX = [0, 1, 0, -1];
  const DY = [-1, 0, 1, 0];
  const OPP = [2, 3, 0, 1];

  // Mirror / Splitter reflection tables:
  // rot 0 = "/" (bottom-left to top-right): N<->E, S<->W
  // rot 1 = "\" (top-left to bottom-right): N<->W, E<->S
  const REFLECT = [
    [1, 0, 3, 2],
    [3, 2, 1, 0],
  ];

  // ===== Storage Keys =====
  const SAVE_KEY = 'prismRelaySave_v1';
  const MUTE_KEY = 'prismRelayMuted_v1';

  // ===== 12 Handcrafted Campaign Levels =====
  const CAMPAIGN_LEVELS = [
    {
      id: 1,
      name: '01 · First Bounce',
      hint: 'Place mirrors to bend the cyan beam around the obsidian pillar.',
      cols: 7,
      rows: 5,
      par: 2,
      inventory: { mirror: 3, splitter: 0, prism: 0 },
      emitters: [{ x: 0, y: 1, dir: E, color: C }],
      targets: [{ x: 6, y: 3, color: C }],
      walls: [{ x: 3, y: 1 }, { x: 3, y: 2 }],
      filters: [],
      portals: [],
      solution: [
        { x: 2, y: 1, type: 'mirror', rot: 1 },
        { x: 2, y: 3, type: 'mirror', rot: 1 },
      ],
    },
    {
      id: 2,
      name: '02 · Chicane',
      hint: 'Weave the magenta beam through both barriers. Click any placed mirror to rotate it.',
      cols: 7,
      rows: 5,
      par: 4,
      inventory: { mirror: 5, splitter: 0, prism: 0 },
      emitters: [{ x: 0, y: 0, dir: E, color: M }],
      targets: [{ x: 6, y: 1, color: M }],
      walls: [
        { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 2 },
        { x: 5, y: 3 }, { x: 5, y: 4 },
      ],
      filters: [],
      portals: [],
      solution: [
        { x: 2, y: 0, type: 'mirror', rot: 1 },
        { x: 2, y: 3, type: 'mirror', rot: 1 },
        { x: 4, y: 3, type: 'mirror', rot: 0 },
        { x: 4, y: 1, type: 'mirror', rot: 0 },
      ],
    },
    {
      id: 3,
      name: '03 · Twin Signal',
      hint: 'A Splitter passes half the beam straight through while reflecting a copy 90°.',
      cols: 7,
      rows: 5,
      par: 2,
      inventory: { mirror: 2, splitter: 1, prism: 0 },
      emitters: [{ x: 0, y: 2, dir: E, color: G }],
      targets: [
        { x: 3, y: 0, color: G },
        { x: 5, y: 4, color: G },
      ],
      walls: [{ x: 6, y: 2 }],
      filters: [],
      portals: [],
      solution: [
        { x: 3, y: 2, type: 'splitter', rot: 0 },
        { x: 5, y: 2, type: 'mirror', rot: 1 },
      ],
    },
    {
      id: 4,
      name: '04 · Chromatic Fusion',
      hint: 'Combine Red + Blue inside the same receiver to forge Magenta (M).',
      cols: 7,
      rows: 5,
      par: 2,
      inventory: { mirror: 3, splitter: 0, prism: 0 },
      emitters: [
        { x: 0, y: 1, dir: E, color: R },
        { x: 0, y: 3, dir: E, color: B },
      ],
      targets: [{ x: 5, y: 2, color: M }],
      walls: [{ x: 3, y: 2 }],
      filters: [],
      portals: [],
      solution: [
        { x: 5, y: 1, type: 'mirror', rot: 1 },
        { x: 5, y: 3, type: 'mirror', rot: 0 },
      ],
    },
    {
      id: 5,
      name: '05 · Dark Side',
      hint: 'A Prism splits White light into Red (left), Green (straight), and Blue (right).',
      cols: 7,
      rows: 5,
      par: 3,
      inventory: { mirror: 3, splitter: 0, prism: 1 },
      emitters: [{ x: 0, y: 2, dir: E, color: W }],
      targets: [
        { x: 5, y: 0, color: R },
        { x: 6, y: 2, color: G },
        { x: 5, y: 4, color: B },
      ],
      walls: [{ x: 1, y: 0 }, { x: 1, y: 4 }],
      filters: [],
      portals: [],
      solution: [
        { x: 3, y: 2, type: 'prism', rot: 0 },
        { x: 3, y: 0, type: 'mirror', rot: 0 },
        { x: 3, y: 4, type: 'mirror', rot: 1 },
      ],
    },
    {
      id: 6,
      name: '06 · Gold & Cyan',
      hint: 'Split Green light so it fuses with Red for Yellow (Y) and with Blue for Cyan (C).',
      cols: 8,
      rows: 6,
      par: 4,
      inventory: { mirror: 4, splitter: 1, prism: 0 },
      emitters: [
        { x: 1, y: 0, dir: S, color: R },
        { x: 0, y: 3, dir: E, color: G },
        { x: 1, y: 5, dir: N, color: B },
      ],
      targets: [
        { x: 4, y: 1, color: Y },
        { x: 6, y: 4, color: C },
      ],
      walls: [{ x: 1, y: 2 }, { x: 4, y: 0 }, { x: 4, y: 5 }],
      filters: [],
      portals: [],
      solution: [
        { x: 1, y: 1, type: 'mirror', rot: 1 },
        { x: 1, y: 4, type: 'mirror', rot: 0 },
        { x: 4, y: 3, type: 'splitter', rot: 0 },
        { x: 6, y: 3, type: 'mirror', rot: 1 },
      ],
    },
    {
      id: 7,
      name: '07 · Warp Gate',
      hint: 'Phase Portals teleport beams across walls while preserving their direction.',
      cols: 8,
      rows: 6,
      par: 3,
      inventory: { mirror: 3, splitter: 1, prism: 0 },
      emitters: [{ x: 0, y: 4, dir: E, color: C }],
      targets: [
        { x: 7, y: 4, color: C },
        { x: 5, y: 1, color: C },
      ],
      walls: [
        { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 2 },
        { x: 3, y: 3 }, { x: 3, y: 4 }, { x: 3, y: 5 },
      ],
      filters: [],
      portals: [
        { x: 2, y: 1, pair: 0 },
        { x: 4, y: 4, pair: 0 },
      ],
      solution: [
        { x: 1, y: 4, type: 'mirror', rot: 0 },
        { x: 1, y: 1, type: 'mirror', rot: 0 },
        { x: 5, y: 4, type: 'splitter', rot: 0 },
      ],
    },
    {
      id: 8,
      name: '08 · Glass Firewall',
      hint: 'Colored Filter panes strip out other channels. Split White through both panes to synthesize Magenta.',
      cols: 8,
      rows: 6,
      par: 3,
      inventory: { mirror: 2, splitter: 2, prism: 0 },
      emitters: [{ x: 0, y: 1, dir: E, color: W }],
      targets: [
        { x: 7, y: 1, color: R },
        { x: 6, y: 4, color: M },
      ],
      walls: [
        { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 4, y: 3 }, { x: 4, y: 5 },
      ],
      filters: [
        { x: 4, y: 1, color: R },
        { x: 4, y: 4, color: B },
      ],
      portals: [],
      solution: [
        { x: 2, y: 1, type: 'splitter', rot: 1 },
        { x: 2, y: 4, type: 'mirror', rot: 1 },
        { x: 6, y: 1, type: 'splitter', rot: 1 },
      ],
    },
    {
      id: 9,
      name: '09 · Prism Flip',
      hint: 'Click a placed Prism to invert its refraction (B left / R right) and mix Yellow below.',
      cols: 8,
      rows: 6,
      par: 4,
      inventory: { mirror: 3, splitter: 1, prism: 1 },
      emitters: [{ x: 0, y: 2, dir: E, color: W }],
      targets: [
        { x: 6, y: 0, color: B },
        { x: 7, y: 2, color: G },
        { x: 5, y: 4, color: Y },
      ],
      walls: [{ x: 4, y: 1 }, { x: 4, y: 3 }],
      filters: [],
      portals: [],
      solution: [
        { x: 3, y: 2, type: 'prism', rot: 1 },
        { x: 3, y: 0, type: 'mirror', rot: 0 },
        { x: 3, y: 4, type: 'mirror', rot: 1 },
        { x: 5, y: 2, type: 'splitter', rot: 1 },
      ],
    },
    {
      id: 10,
      name: '10 · Crossfire Matrix',
      hint: 'Perpendicular beams cross cleanly without colliding. Fuse all three primaries into White (W).',
      cols: 9,
      rows: 6,
      par: 5,
      inventory: { mirror: 4, splitter: 2, prism: 0 },
      emitters: [
        { x: 0, y: 0, dir: E, color: R },
        { x: 0, y: 3, dir: E, color: G },
        { x: 0, y: 5, dir: E, color: B },
      ],
      targets: [
        { x: 5, y: 3, color: W },
        { x: 7, y: 1, color: C },
      ],
      walls: [
        { x: 2, y: 2 }, { x: 2, y: 4 }, { x: 4, y: 2 }, { x: 6, y: 3 },
      ],
      filters: [],
      portals: [],
      solution: [
        { x: 5, y: 0, type: 'mirror', rot: 1 },
        { x: 3, y: 3, type: 'splitter', rot: 0 },
        { x: 3, y: 1, type: 'mirror', rot: 0 },
        { x: 5, y: 5, type: 'splitter', rot: 0 },
        { x: 7, y: 5, type: 'mirror', rot: 0 },
      ],
    },
    {
      id: 11,
      name: '11 · Portal Prism',
      hint: 'Warp White light into the prism vault, isolate Red up top, and recombine G+B into Cyan.',
      cols: 9,
      rows: 6,
      par: 5,
      inventory: { mirror: 5, splitter: 0, prism: 1 },
      emitters: [{ x: 1, y: 0, dir: S, color: W }],
      targets: [
        { x: 8, y: 0, color: R },
        { x: 8, y: 4, color: C },
      ],
      walls: [
        { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 2 },
        { x: 3, y: 3 }, { x: 3, y: 4 }, { x: 3, y: 5 },
      ],
      filters: [],
      portals: [
        { x: 2, y: 4, pair: 0 },
        { x: 4, y: 2, pair: 0 },
      ],
      solution: [
        { x: 1, y: 4, type: 'mirror', rot: 1 },
        { x: 6, y: 2, type: 'prism', rot: 0 },
        { x: 6, y: 0, type: 'mirror', rot: 0 },
        { x: 8, y: 2, type: 'mirror', rot: 1 },
        { x: 6, y: 4, type: 'mirror', rot: 1 },
      ],
    },
    {
      id: 12,
      name: '12 · Synthwave Core',
      hint: 'Final relay: unite Prism dispersion, Filter extraction, Splitters, and Warp Portals across four receivers.',
      cols: 9,
      rows: 7,
      par: 5,
      inventory: { mirror: 2, splitter: 3, prism: 1 },
      emitters: [
        { x: 0, y: 3, dir: E, color: W },
        { x: 6, y: 0, dir: S, color: W },
      ],
      targets: [
        { x: 4, y: 1, color: B },
        { x: 6, y: 3, color: C },
        { x: 4, y: 4, color: Y },
        { x: 8, y: 2, color: M },
      ],
      walls: [
        { x: 0, y: 0 }, { x: 0, y: 6 }, { x: 4, y: 0 },
        { x: 5, y: 5 }, { x: 8, y: 6 }, { x: 1, y: 5 },
      ],
      filters: [
        { x: 6, y: 1, color: B },
      ],
      portals: [
        { x: 2, y: 5, pair: 0 },
        { x: 8, y: 0, pair: 0 },
      ],
      solution: [
        { x: 2, y: 3, type: 'prism', rot: 1 },
        { x: 2, y: 1, type: 'mirror', rot: 0 },
        { x: 4, y: 3, type: 'splitter', rot: 1 },
        { x: 2, y: 4, type: 'splitter', rot: 1 },
        { x: 6, y: 2, type: 'splitter', rot: 1 },
      ],
    },
  ];

  // ===== Procedural Web Audio SFX =====
  const audio = (function () {
    let ctx = null;
    let muted = false;
    try {
      muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch (_) {
      muted = false;
    }

    function ensureCtx() {
      if (muted) return null;
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(function () {});
      }
      return ctx;
    }

    function tone(freq, dur, type, vol, slideTo, delay) {
      const c = ensureCtx();
      if (!c) return;
      const now = c.currentTime + (delay || 0);
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) {
        osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol || 0.08, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    return {
      isMuted: function () { return muted; },
      setMuted: function (val, playConfirm) {
        muted = !!val;
        try {
          localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
        } catch (_) {}
        if (!muted && playConfirm) {
          tone(587.33, 0.08, 'triangle', 0.07, 880, 0);
        }
      },
      place: function () {
        tone(440, 0.07, 'triangle', 0.075, 660, 0);
      },
      rotate: function () {
        tone(523.25, 0.06, 'sine', 0.065, 784, 0);
      },
      remove: function () {
        tone(340, 0.08, 'triangle', 0.06, 190, 0);
      },
      targetLock: function (idx) {
        const scale = [523.25, 659.25, 783.99, 987.77, 1174.66];
        const f = scale[idx % scale.length];
        tone(f, 0.16, 'sine', 0.09, f * 1.01, 0);
        tone(f * 1.5, 0.14, 'triangle', 0.045, f * 1.5, 0.03);
      },
      mismatch: function () {
        tone(175, 0.1, 'sawtooth', 0.035, 145, 0);
      },
      win: function () {
        const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
        for (let i = 0; i < notes.length; i++) {
          tone(notes[i], 0.28, i % 2 === 0 ? 'triangle' : 'sine', 0.08, notes[i], i * 0.055);
        }
      },
      ui: function () {
        tone(620, 0.05, 'sine', 0.05, 720, 0);
      },
    };
  })();

  // ===== Ray-Tracing Engine (Pure & Deterministic) =====
  function traceBeams(level, placedMap) {
    const cols = level.cols;
    const rows = level.rows;

    // Static lookup maps
    const wallSet = new Set();
    const emitterSet = new Set();
    const targetMap = new Map();
    const filterMap = new Map();
    const portalMap = new Map();
    const portalPairs = new Map();

    for (let i = 0; i < level.walls.length; i++) {
      const w = level.walls[i];
      wallSet.add(w.x + ',' + w.y);
    }
    for (let i = 0; i < level.emitters.length; i++) {
      const em = level.emitters[i];
      emitterSet.add(em.x + ',' + em.y);
    }
    for (let i = 0; i < level.targets.length; i++) {
      const t = level.targets[i];
      targetMap.set(t.x + ',' + t.y, t);
    }
    for (let i = 0; i < level.filters.length; i++) {
      const f = level.filters[i];
      filterMap.set(f.x + ',' + f.y, f);
    }
    for (let i = 0; i < level.portals.length; i++) {
      const p = level.portals[i];
      portalMap.set(p.x + ',' + p.y, p);
      if (!portalPairs.has(p.pair)) portalPairs.set(p.pair, []);
      portalPairs.get(p.pair).push(p);
    }

    // Per-cell half-segment color bitmasks: halfSeg[y][x][edge] (0..7)
    // flowOut[y][x][edge]: true if light travels center->edge, else edge->center
    const halfSeg = [];
    const flowOut = [];
    const visited = [];
    for (let y = 0; y < rows; y++) {
      halfSeg[y] = [];
      flowOut[y] = [];
      visited[y] = [];
      for (let x = 0; x < cols; x++) {
        halfSeg[y][x] = [0, 0, 0, 0];
        flowOut[y][x] = [0, 0, 0, 0]; // bit 1 = outward, bit 2 = inward
        visited[y][x] = [0, 0, 0, 0];
      }
    }

    const targetInputs = new Map();
    for (let i = 0; i < level.targets.length; i++) {
      const t = level.targets[i];
      targetInputs.set(t.x + ',' + t.y, 0);
    }

    const queue = [];

    function enqueue(x, y, dir, color) {
      if (color === 0) return;
      if (x < 0 || x >= cols || y < 0 || y >= rows) return;
      const newBits = color & ~visited[y][x][dir];
      if (newBits === 0) return;
      visited[y][x][dir] |= newBits;
      queue.push({ x: x, y: y, dir: dir, color: newBits });
    }

    // Seed beams from all emitters
    for (let i = 0; i < level.emitters.length; i++) {
      const em = level.emitters[i];
      halfSeg[em.y][em.x][em.dir] |= em.color;
      flowOut[em.y][em.x][em.dir] |= 1;
      enqueue(em.x + DX[em.dir], em.y + DY[em.dir], em.dir, em.color);
    }

    let head = 0;
    while (head < queue.length) {
      const ray = queue[head++];
      const x = ray.x;
      const y = ray.y;
      const d = ray.dir;
      const bits = ray.color;
      const key = x + ',' + y;

      // Solid walls & emitters stop incoming rays at the shared border
      if (wallSet.has(key) || emitterSet.has(key)) {
        continue;
      }

      // Mark entry half-segment (edge -> center)
      const inEdge = OPP[d];
      halfSeg[y][x][inEdge] |= bits;
      flowOut[y][x][inEdge] |= 2;

      // Target absorbs light and records incoming wavelength
      if (targetMap.has(key)) {
        targetInputs.set(key, (targetInputs.get(key) || 0) | bits);
        continue;
      }

      // Portal teleports beam to partner portal in same direction
      if (portalMap.has(key)) {
        const portal = portalMap.get(key);
        const pairList = portalPairs.get(portal.pair) || [];
        let partner = null;
        for (let i = 0; i < pairList.length; i++) {
          if (pairList[i].x !== x || pairList[i].y !== y) {
            partner = pairList[i];
            break;
          }
        }
        if (partner) {
          halfSeg[partner.y][partner.x][d] |= bits;
          flowOut[partner.y][partner.x][d] |= 1;
          enqueue(partner.x + DX[d], partner.y + DY[d], d, bits);
        }
        continue;
      }

      // Fixed Color Filter passes only matching RGB channels straight
      if (filterMap.has(key)) {
        const f = filterMap.get(key);
        const passed = bits & f.color;
        if (passed !== 0) {
          halfSeg[y][x][d] |= passed;
          flowOut[y][x][d] |= 1;
          enqueue(x + DX[d], y + DY[d], d, passed);
        }
        continue;
      }

      // Player-placed optic
      const piece = placedMap.get(key);
      if (piece) {
        if (piece.type === 'mirror') {
          const outDir = REFLECT[piece.rot & 1][d];
          halfSeg[y][x][outDir] |= bits;
          flowOut[y][x][outDir] |= 1;
          enqueue(x + DX[outDir], y + DY[outDir], outDir, bits);
          continue;
        }
        if (piece.type === 'splitter') {
          const reflDir = REFLECT[piece.rot & 1][d];
          // Pass straight
          halfSeg[y][x][d] |= bits;
          flowOut[y][x][d] |= 1;
          enqueue(x + DX[d], y + DY[d], d, bits);
          // Reflect 90°
          halfSeg[y][x][reflDir] |= bits;
          flowOut[y][x][reflDir] |= 1;
          enqueue(x + DX[reflDir], y + DY[reflDir], reflDir, bits);
          continue;
        }
        if (piece.type === 'prism') {
          const leftDir = (d + 3) % 4;
          const rightDir = (d + 1) % 4;
          const rBit = bits & R;
          const gBit = bits & G;
          const bBit = bits & B;
          const rDir = (piece.rot & 1) === 0 ? leftDir : rightDir;
          const bDir = (piece.rot & 1) === 0 ? rightDir : leftDir;

          if (rBit) {
            halfSeg[y][x][rDir] |= rBit;
            flowOut[y][x][rDir] |= 1;
            enqueue(x + DX[rDir], y + DY[rDir], rDir, rBit);
          }
          if (gBit) {
            halfSeg[y][x][d] |= gBit;
            flowOut[y][x][d] |= 1;
            enqueue(x + DX[d], y + DY[d], d, gBit);
          }
          if (bBit) {
            halfSeg[y][x][bDir] |= bBit;
            flowOut[y][x][bDir] |= 1;
            enqueue(x + DX[bDir], y + DY[bDir], bDir, bBit);
          }
          continue;
        }
      }

      // Empty cell: continue straight
      halfSeg[y][x][d] |= bits;
      flowOut[y][x][d] |= 1;
      enqueue(x + DX[d], y + DY[d], d, bits);
    }

    // Evaluate targets
    let lockedCount = 0;
    let mismatchCount = 0;
    const targetStates = [];
    for (let i = 0; i < level.targets.length; i++) {
      const t = level.targets[i];
      const key = t.x + ',' + t.y;
      const got = targetInputs.get(key) || 0;
      const locked = got === t.color;
      const mismatch = got !== 0 && !locked;
      if (locked) lockedCount++;
      if (mismatch) mismatchCount++;
      targetStates.push({
        x: t.x,
        y: t.y,
        need: t.color,
        got: got,
        locked: locked,
        mismatch: mismatch,
      });
    }

    return {
      halfSeg: halfSeg,
      flowOut: flowOut,
      targetStates: targetStates,
      lockedCount: lockedCount,
      mismatchCount: mismatchCount,
      totalTargets: level.targets.length,
      allLocked: lockedCount === level.targets.length && level.targets.length > 0,
    };
  }

  // ===== Procedural Endless Puzzle Generator =====
  function generateEndlessLevel(roundNum) {
    const cols = 8;
    const rows = 6;

    function randInt(min, max) {
      return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    // Try up to 40 random constructions to get a crisp, non-trivial, verified-solvable board
    for (let attempt = 0; attempt < 40; attempt++) {
      const usePrism = roundNum >= 2 && (roundNum % 2 === 0 || Math.random() < 0.55);
      const useSplitter = roundNum >= 1 && (!usePrism || Math.random() < 0.65);

      const used = new Set();
      const emitters = [];
      const solution = [];
      const walls = [];
      const filters = [];
      const portals = [];

      // Choose emitter on left or top edge
      const fromLeft = Math.random() < 0.7;
      const ex = fromLeft ? 0 : randInt(1, cols - 2);
      const ey = fromLeft ? randInt(1, rows - 2) : 0;
      const edir = fromLeft ? E : S;
      const primaryPool = [R, G, B, C, M, Y];
      const ecolor = usePrism ? W : primaryPool[randInt(0, primaryPool.length - 1)];

      emitters.push({ x: ex, y: ey, dir: edir, color: ecolor });
      used.add(ex + ',' + ey);

      // Walk forward 2..4 cells to place first optic
      const step1 = randInt(2, fromLeft ? 4 : 3);
      const px = ex + DX[edir] * step1;
      const py = ey + DY[edir] * step1;
      if (px <= 0 || px >= cols - 1 || py <= 0 || py >= rows - 1) continue;

      const firstType = usePrism ? 'prism' : (useSplitter ? 'splitter' : 'mirror');
      const firstRot = randInt(0, 1);
      solution.push({ x: px, y: py, type: firstType, rot: firstRot });
      used.add(px + ',' + py);

      // Trace temporary board to see where outgoing rays travel
      const tempLevel = {
        cols: cols,
        rows: rows,
        emitters: emitters,
        targets: [],
        walls: walls,
        filters: filters,
        portals: portals,
      };

      const placedMap = new Map();
      solution.forEach(function (s) { placedMap.set(s.x + ',' + s.y, { type: s.type, rot: s.rot }); });

      // Add 1-2 extra mirrors along resulting rays to create bends
      let extraMirrors = randInt(1, 2);
      for (let m = 0; m < extraMirrors; m++) {
        const res = traceBeams(tempLevel, placedMap);
        const candidates = [];
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const k = x + ',' + y;
            if (used.has(k)) continue;
            // Must have light entering and exiting straight along a single axis
            const seg = res.halfSeg[y][x];
            const hasH = (seg[E] | seg[WEST]) !== 0;
            const hasV = (seg[N] | seg[S]) !== 0;
            if (hasH !== hasV) {
              candidates.push({ x: x, y: y });
            }
          }
        }
        if (!candidates.length) break;
        const pick = candidates[randInt(0, candidates.length - 1)];
        const mRot = randInt(0, 1);
        const piece = { x: pick.x, y: pick.y, type: 'mirror', rot: mRot };
        solution.push(piece);
        used.add(pick.x + ',' + pick.y);
        placedMap.set(pick.x + ',' + pick.y, { type: 'mirror', rot: mRot });
      }

      // Trace final solution and find endpoint cells where rays leave the board
      const finalTrace = traceBeams(tempLevel, placedMap);
      const endpointCells = [];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const k = x + ',' + y;
          if (used.has(k)) continue;
          const seg = finalTrace.halfSeg[y][x];
          const out = finalTrace.flowOut[y][x];
          let exitColor = 0;
          let touchesEdge = false;
          for (let d = 0; d < 4; d++) {
            if (seg[d] && (out[d] & 1)) {
              const nx = x + DX[d];
              const ny = y + DY[d];
              if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) {
                touchesEdge = true;
                exitColor |= seg[d];
              }
            }
          }
          if (touchesEdge && exitColor !== 0) {
            endpointCells.push({ x: x, y: y, color: exitColor });
          }
        }
      }

      if (endpointCells.length < (usePrism ? 2 : 1)) continue;

      // Pick 2..3 targets from endpoint cells
      const targetCount = Math.min(endpointCells.length, usePrism ? 3 : 2);
      const targets = [];
      for (let i = 0; i < targetCount; i++) {
        const idx = randInt(0, endpointCells.length - 1);
        const ep = endpointCells.splice(idx, 1)[0];
        targets.push({ x: ep.x, y: ep.y, color: ep.color });
        used.add(ep.x + ',' + ep.y);
      }

      // Add 2..4 walls on cells not traversed by the solution
      let wallBudget = randInt(2, 4);
      for (let wTry = 0; wTry < 25 && wallBudget > 0; wTry++) {
        const wx = randInt(0, cols - 1);
        const wy = randInt(0, rows - 1);
        const wk = wx + ',' + wy;
        if (used.has(wk)) continue;
        const seg = finalTrace.halfSeg[wy][wx];
        if (seg[0] || seg[1] || seg[2] || seg[3]) continue;
        walls.push({ x: wx, y: wy });
        used.add(wk);
        wallBudget--;
      }

      // Build inventory from solution (+1 spare mirror for creative freedom)
      const inv = { mirror: 1, splitter: 0, prism: 0 };
      for (let i = 0; i < solution.length; i++) {
        inv[solution[i].type] = (inv[solution[i].type] || 0) + 1;
      }

      const candidate = {
        id: 1000 + roundNum,
        name: 'Endless #' + roundNum,
        hint: 'Procedurally synthesized relay — match every target wavelength.',
        cols: cols,
        rows: rows,
        par: solution.length,
        inventory: inv,
        emitters: emitters,
        targets: targets,
        walls: walls,
        filters: filters,
        portals: portals,
        solution: solution,
      };

      // Verify: (1) empty board is NOT already solved, (2) solution solves ALL targets exactly
      const emptyCheck = traceBeams(candidate, new Map());
      if (emptyCheck.allLocked) continue;

      const solMap = new Map();
      solution.forEach(function (s) { solMap.set(s.x + ',' + s.y, { type: s.type, rot: s.rot }); });
      const solCheck = traceBeams(candidate, solMap);
      if (!solCheck.allLocked) continue;

      return candidate;
    }

    // Deterministic fallback (guaranteed valid)
    return {
      id: 1000 + roundNum,
      name: 'Endless #' + roundNum,
      hint: 'Split the white beam and route each channel to its receiver.',
      cols: 8,
      rows: 6,
      par: 3,
      inventory: { mirror: 3, splitter: 0, prism: 1 },
      emitters: [{ x: 0, y: 2, dir: E, color: W }],
      targets: [
        { x: 6, y: 0, color: R },
        { x: 7, y: 2, color: G },
        { x: 6, y: 5, color: B },
      ],
      walls: [{ x: 2, y: 0 }, { x: 2, y: 5 }],
      filters: [],
      portals: [],
      solution: [
        { x: 3, y: 2, type: 'prism', rot: 0 },
        { x: 3, y: 0, type: 'mirror', rot: 0 },
        { x: 3, y: 5, type: 'mirror', rot: 1 },
      ],
    };
  }

  // ===== DOM Elements =====
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const levelModeLabelEl = document.getElementById('level-mode-label');
  const levelValueEl = document.getElementById('level-value');
  const prevLevelBtn = document.getElementById('prev-level-btn');
  const nextLevelBtn = document.getElementById('next-level-btn');
  const targetsValueEl = document.getElementById('targets-value');
  const parValueEl = document.getElementById('par-value');
  const timeValueEl = document.getElementById('time-value');
  const starsValueEl = document.getElementById('stars-value');
  const modeBtn = document.getElementById('mode-btn');
  const pauseBtn = document.getElementById('pause-btn');
  const muteBtn = document.getElementById('mute-btn');
  const levelNameEl = document.getElementById('level-name');
  const levelHintEl = document.getElementById('level-hint');
  const bannerToastEl = document.getElementById('banner-toast');

  const overlayEl = document.getElementById('overlay');
  const overlayTitleEl = document.getElementById('overlay-title');
  const overlayTextEl = document.getElementById('overlay-text');
  const overlayMetaEl = document.getElementById('overlay-meta');
  const overlayBtn = document.getElementById('overlay-button');
  const overlaySecondaryBtn = document.getElementById('overlay-secondary');

  const toolBtns = {
    mirror: document.getElementById('tool-mirror'),
    splitter: document.getElementById('tool-splitter'),
    prism: document.getElementById('tool-prism'),
    erase: document.getElementById('tool-erase'),
  };
  const countEls = {
    mirror: document.getElementById('count-mirror'),
    splitter: document.getElementById('count-splitter'),
    prism: document.getElementById('count-prism'),
  };
  const undoBtn = document.getElementById('undo-btn');
  const resetBtn = document.getElementById('reset-btn');

  // ===== Persistent Save State =====
  let save = {
    starsByLevel: {},
    unlockedLevel: 0, // 0-based index of highest unlocked campaign level
    endlessBest: 0,
  };

  function loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          save.starsByLevel = parsed.starsByLevel || {};
          save.unlockedLevel = Math.max(0, Math.min(CAMPAIGN_LEVELS.length - 1, parsed.unlockedLevel || 0));
          save.endlessBest = parsed.endlessBest || 0;
        }
      }
    } catch (_) {}
  }

  function persistSave() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    } catch (_) {}
  }

  function totalStars() {
    let sum = 0;
    for (let i = 0; i < CAMPAIGN_LEVELS.length; i++) {
      sum += save.starsByLevel[CAMPAIGN_LEVELS[i].id] || 0;
    }
    return sum;
  }

  // ===== Game State =====
  const LOGICAL_W = 720;
  const LOGICAL_H = 480;

  let state = 'title'; // 'title' | 'playing' | 'paused' | 'levelclear' | 'victory'
  let mode = 'campaign'; // 'campaign' | 'endless'
  let levelIndex = 0;
  let endlessRound = 1;
  let currentLevel = CAMPAIGN_LEVELS[0];

  let placed = new Map(); // "x,y" -> { type, rot }
  let undoStack = [];
  let selectedTool = 'mirror';
  let moves = 0;
  let elapsedMs = 0;
  let lastTs = 0;
  let animTime = 0;
  let beamResult = null;
  let prevLockedKeys = new Set();

  // Win celebration timer (brief pause so user sees the glowing completed circuit)
  let winDelayTimer = 0;
  let pendingWin = false;

  // Cursor / hover / drag state
  let hoverCell = null;
  let cursorCell = { x: 2, y: 1 };
  let cursorActive = false;
  let dragState = null; // { fromX, fromY, piece, startPx, startPy, dragging }

  // Visual particles & shockwaves
  let particles = [];
  let shockwaves = [];
  let toastTimer = null;

  // Grid layout metrics inside canvas
  let layout = { cell: 64, ox: 40, oy: 40, cols: 7, rows: 5 };

  // ===== Canvas High-DPI Setup =====
  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = LOGICAL_W * dpr;
    canvas.height = LOGICAL_H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function computeLayout() {
    const padX = 28;
    const padY = 24;
    const availW = LOGICAL_W - padX * 2;
    const availH = LOGICAL_H - padY * 2;
    const cell = Math.floor(Math.min(availW / currentLevel.cols, availH / currentLevel.rows));
    const gridW = cell * currentLevel.cols;
    const gridH = cell * currentLevel.rows;
    layout = {
      cell: cell,
      ox: Math.floor((LOGICAL_W - gridW) / 2),
      oy: Math.floor((LOGICAL_H - gridH) / 2),
      cols: currentLevel.cols,
      rows: currentLevel.rows,
    };
  }

  // ===== Helper Queries =====
  function isStaticOccupied(x, y) {
    for (let i = 0; i < currentLevel.emitters.length; i++) {
      if (currentLevel.emitters[i].x === x && currentLevel.emitters[i].y === y) return true;
    }
    for (let i = 0; i < currentLevel.targets.length; i++) {
      if (currentLevel.targets[i].x === x && currentLevel.targets[i].y === y) return true;
    }
    for (let i = 0; i < currentLevel.walls.length; i++) {
      if (currentLevel.walls[i].x === x && currentLevel.walls[i].y === y) return true;
    }
    for (let i = 0; i < currentLevel.filters.length; i++) {
      if (currentLevel.filters[i].x === x && currentLevel.filters[i].y === y) return true;
    }
    for (let i = 0; i < currentLevel.portals.length; i++) {
      if (currentLevel.portals[i].x === x && currentLevel.portals[i].y === y) return true;
    }
    return false;
  }

  function getRemainingInventory() {
    const rem = {
      mirror: currentLevel.inventory.mirror || 0,
      splitter: currentLevel.inventory.splitter || 0,
      prism: currentLevel.inventory.prism || 0,
    };
    placed.forEach(function (p) {
      if (rem[p.type] !== undefined) rem[p.type]--;
    });
    return rem;
  }

  function pickFirstAvailableTool() {
    const rem = getRemainingInventory();
    const order = ['mirror', 'splitter', 'prism'];
    for (let i = 0; i < order.length; i++) {
      if (rem[order[i]] > 0) return order[i];
    }
    return 'mirror';
  }

  function snapshotPlaced() {
    const arr = [];
    placed.forEach(function (v, k) {
      arr.push([k, { type: v.type, rot: v.rot }]);
    });
    return arr;
  }

  function pushUndo() {
    undoStack.push(snapshotPlaced());
    if (undoStack.length > 80) undoStack.shift();
  }

  function formatTime(ms) {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return min + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function showToast(msg) {
    bannerToastEl.textContent = msg;
    bannerToastEl.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      bannerToastEl.classList.remove('is-visible');
    }, 1800);
  }

  function spawnBurst(cx, cy, hex, count) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 45 + Math.random() * 115;
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
        size: 2 + Math.random() * 2.5,
        color: hex,
      });
    }
  }

  function spawnShockwave(cx, cy, hex) {
    shockwaves.push({
      x: cx,
      y: cy,
      r: 8,
      maxR: layout.cell * 0.95,
      life: 0.55,
      maxLife: 0.55,
      color: hex,
    });
  }

  // ===== Level Loading & Recalculation =====
  function loadLevelData(lvl, keepState) {
    currentLevel = lvl;
    placed = new Map();
    undoStack = [];
    moves = 0;
    elapsedMs = 0;
    pendingWin = false;
    winDelayTimer = 0;
    particles = [];
    shockwaves = [];
    prevLockedKeys = new Set();
    dragState = null;

    computeLayout();
    cursorCell = { x: Math.floor(lvl.cols / 2), y: Math.floor(lvl.rows / 2) };
    selectedTool = pickFirstAvailableTool();
    recalcBeams(false);

    if (!keepState) {
      state = 'playing';
      hideOverlay();
    }
    syncUI();
  }

  function loadCampaignLevel(idx, keepState) {
    mode = 'campaign';
    levelIndex = Math.max(0, Math.min(CAMPAIGN_LEVELS.length - 1, idx));
    loadLevelData(CAMPAIGN_LEVELS[levelIndex], keepState);
  }

  function startEndlessRound(roundNum) {
    mode = 'endless';
    endlessRound = Math.max(1, roundNum || 1);
    const lvl = generateEndlessLevel(endlessRound);
    loadLevelData(lvl, false);
    showToast('Endless Relay #' + endlessRound);
  }

  function recalcBeams(triggerSfx) {
    beamResult = traceBeams(currentLevel, placed);

    // Detect newly locked targets for audio & particle celebration
    const nextLockedKeys = new Set();
    let newLocks = 0;
    for (let i = 0; i < beamResult.targetStates.length; i++) {
      const ts = beamResult.targetStates[i];
      const key = ts.x + ',' + ts.y;
      if (ts.locked) {
        nextLockedKeys.add(key);
        if (!prevLockedKeys.has(key) && triggerSfx) {
          const cx = layout.ox + (ts.x + 0.5) * layout.cell;
          const cy = layout.oy + (ts.y + 0.5) * layout.cell;
          const cHex = COLOR_INFO[ts.need].hex;
          spawnBurst(cx, cy, cHex, 14);
          spawnShockwave(cx, cy, cHex);
          newLocks++;
        }
      }
    }
    if (triggerSfx && newLocks > 0 && !beamResult.allLocked) {
      audio.targetLock(nextLockedKeys.size - 1);
    } else if (triggerSfx && newLocks === 0 && beamResult.mismatchCount > 0) {
      // Soft feedback if player routed a wrong color into a target
      // (Only if they actually hit something newly mismatched—keep subtle)
    }
    prevLockedKeys = nextLockedKeys;

    // Check level solved
    if (beamResult.allLocked && state === 'playing' && !pendingWin) {
      pendingWin = true;
      winDelayTimer = 0.58;
      if (triggerSfx) {
        audio.win();
      }
      for (let i = 0; i < beamResult.targetStates.length; i++) {
        const ts = beamResult.targetStates[i];
        const cx = layout.ox + (ts.x + 0.5) * layout.cell;
        const cy = layout.oy + (ts.y + 0.5) * layout.cell;
        const cHex = COLOR_INFO[ts.need].hex;
        spawnBurst(cx, cy, cHex, 20);
        spawnShockwave(cx, cy, cHex);
      }
    }

    syncUI();
  }

  function completeLevel() {
    pendingWin = false;
    const piecesUsed = placed.size;
    const stars = piecesUsed <= currentLevel.par ? 3 : (piecesUsed === currentLevel.par + 1 ? 2 : 1);
    const starStr = '★'.repeat(stars) + '☆'.repeat(3 - stars);

    if (mode === 'campaign') {
      const prevBest = save.starsByLevel[currentLevel.id] || 0;
      if (stars > prevBest) {
        save.starsByLevel[currentLevel.id] = stars;
      }
      if (levelIndex + 1 > save.unlockedLevel && levelIndex + 1 < CAMPAIGN_LEVELS.length) {
        save.unlockedLevel = levelIndex + 1;
      }
      persistSave();
      syncUI();

      const isFinal = levelIndex === CAMPAIGN_LEVELS.length - 1;
      if (isFinal) {
        state = 'victory';
        showOverlay(
          'Relay Complete! ' + starStr,
          'You cleared all <strong>12 Synthwave Circuits</strong> and earned <strong>' + totalStars() + ' / ' + (CAMPAIGN_LEVELS.length * 3) + ' ★</strong>.',
          'Pieces: <strong>' + piecesUsed + '</strong> (Par ' + currentLevel.par + ') &middot; Moves: <strong>' + moves + '</strong> &middot; Time: <strong>' + formatTime(elapsedMs) + '</strong>',
          'Enter Endless Mode',
          'Replay Level'
        );
      } else {
        state = 'levelclear';
        showOverlay(
          'Circuit Locked ' + starStr,
          '<strong>' + currentLevel.name + '</strong> powered cleanly.',
          'Pieces: <strong>' + piecesUsed + '</strong> (Par ' + currentLevel.par + ') &middot; Moves: <strong>' + moves + '</strong> &middot; Time: <strong>' + formatTime(elapsedMs) + '</strong>',
          'Next Level →',
          'Replay'
        );
      }
    } else {
      if (endlessRound > save.endlessBest) {
        save.endlessBest = endlessRound;
        persistSave();
      }
      syncUI();
      state = 'levelclear';
      showOverlay(
        'Endless #' + endlessRound + ' Locked ' + starStr,
        'Streak: <strong>' + endlessRound + '</strong> &middot; Best: <strong>' + save.endlessBest + '</strong>',
        'Pieces: <strong>' + piecesUsed + '</strong> (Par ' + currentLevel.par + ') &middot; Moves: <strong>' + moves + '</strong> &middot; Time: <strong>' + formatTime(elapsedMs) + '</strong>',
        'Next Relay →',
        'Replay'
      );
    }
  }

  // ===== Board Actions =====
  function setTool(tool) {
    if (!toolBtns[tool]) return;
    selectedTool = tool;
    syncUI();
  }

  function placeOrRotate(x, y) {
    if (state !== 'playing' || pendingWin) return false;
    if (x < 0 || x >= currentLevel.cols || y < 0 || y >= currentLevel.rows) return false;
    if (isStaticOccupied(x, y)) return false;

    const key = x + ',' + y;
    const existing = placed.get(key);

    if (selectedTool === 'erase') {
      return removeAt(x, y);
    }

    if (existing) {
      pushUndo();
      existing.rot = (existing.rot + 1) % 2;
      moves++;
      audio.rotate();
      recalcBeams(true);
      return true;
    }

    // Place new optic from inventory
    const rem = getRemainingInventory();
    let toolToPlace = selectedTool;
    if ((rem[toolToPlace] || 0) <= 0) {
      // Auto-fallback if current tool ran out? Better: toast so user sees it's empty
      showToast('No ' + toolToPlace + 's remaining');
      audio.mismatch();
      return false;
    }

    pushUndo();
    placed.set(key, { type: toolToPlace, rot: 0 });
    moves++;
    audio.place();

    // Auto-select next available optic if we just placed the last of this kind
    const afterRem = getRemainingInventory();
    if ((afterRem[toolToPlace] || 0) <= 0) {
      const next = pickFirstAvailableTool();
      if ((afterRem[next] || 0) > 0) {
        selectedTool = next;
      }
    }

    recalcBeams(true);
    return true;
  }

  function rotateAt(x, y) {
    if (state !== 'playing' || pendingWin) return false;
    const key = x + ',' + y;
    const existing = placed.get(key);
    if (!existing) return false;
    pushUndo();
    existing.rot = (existing.rot + 1) % 2;
    moves++;
    audio.rotate();
    recalcBeams(true);
    return true;
  }

  function removeAt(x, y) {
    if (state !== 'playing' || pendingWin) return false;
    const key = x + ',' + y;
    if (!placed.has(key)) return false;
    pushUndo();
    const removed = placed.get(key);
    placed.delete(key);
    moves++;
    audio.remove();
    // If user wasn't in erase mode and had 0 of the removed tool, make it easy to re-place
    if (selectedTool !== 'erase') {
      const rem = getRemainingInventory();
      if ((rem[selectedTool] || 0) <= 0 && rem[removed.type] > 0) {
        selectedTool = removed.type;
      }
    }
    recalcBeams(true);
    return true;
  }

  function movePlaced(fromX, fromY, toX, toY) {
    if (state !== 'playing' || pendingWin) return false;
    if (fromX === toX && fromY === toY) return false;
    if (toX < 0 || toX >= currentLevel.cols || toY < 0 || toY >= currentLevel.rows) return false;
    const fromKey = fromX + ',' + fromY;
    const toKey = toX + ',' + toY;
    if (!placed.has(fromKey)) return false;
    if (isStaticOccupied(toX, toY) || placed.has(toKey)) return false;

    pushUndo();
    const piece = placed.get(fromKey);
    placed.delete(fromKey);
    placed.set(toKey, { type: piece.type, rot: piece.rot });
    moves++;
    audio.place();
    recalcBeams(true);
    return true;
  }

  function undo() {
    if (state !== 'playing' || pendingWin || undoStack.length === 0) return false;
    const snap = undoStack.pop();
    placed = new Map();
    for (let i = 0; i < snap.length; i++) {
      placed.set(snap[i][0], { type: snap[i][1].type, rot: snap[i][1].rot });
    }
    audio.remove();
    recalcBeams(false);
    return true;
  }

  function clearBoard() {
    if (state !== 'playing' || pendingWin || placed.size === 0) return false;
    pushUndo();
    placed = new Map();
    selectedTool = pickFirstAvailableTool();
    audio.remove();
    recalcBeams(false);
    return true;
  }

  // ===== Overlay & Pause Management =====
  function showOverlay(title, textHtml, metaHtml, primaryLabel, secondaryLabel) {
    overlayTitleEl.textContent = title;
    overlayTextEl.innerHTML = textHtml;
    overlayMetaEl.innerHTML = metaHtml;
    overlayBtn.textContent = primaryLabel;
    if (secondaryLabel) {
      overlaySecondaryBtn.textContent = secondaryLabel;
      overlaySecondaryBtn.hidden = false;
    } else {
      overlaySecondaryBtn.hidden = true;
    }
    overlayEl.classList.remove('is-hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('is-hidden');
  }

  function pauseGame(reason) {
    if (state !== 'playing') return false;
    state = 'paused';
    dragState = null;
    const subtitle = reason === 'blur'
      ? 'Auto-paused while tab was inactive.'
      : 'Laser emitter array standing by.';
    showOverlay(
      'Paused',
      subtitle + ' Press <strong>P</strong>, <strong>Esc</strong>, or click Resume to continue.',
      '<strong>' + currentLevel.name + '</strong> &middot; Time: <strong>' + formatTime(elapsedMs) + '</strong> &middot; Targets: <strong>' + beamResult.lockedCount + ' / ' + beamResult.totalTargets + '</strong>',
      'Resume',
      'Clear Board'
    );
    syncUI();
    return true;
  }

  function resumeGame() {
    if (state !== 'paused') return false;
    state = 'playing';
    lastTs = performance.now();
    hideOverlay();
    syncUI();
    return true;
  }

  function togglePause() {
    if (state === 'playing') return pauseGame('manual');
    if (state === 'paused') return resumeGame();
    return false;
  }

  function toggleMute() {
    audio.setMuted(!audio.isMuted(), true);
    syncUI();
  }

  // ===== UI Synchronization =====
  function syncUI() {
    if (mode === 'campaign') {
      levelModeLabelEl.textContent = 'Level';
      levelValueEl.textContent = (levelIndex + 1) + ' / ' + CAMPAIGN_LEVELS.length;
      prevLevelBtn.disabled = levelIndex <= 0;
      nextLevelBtn.disabled = levelIndex >= CAMPAIGN_LEVELS.length - 1;
      modeBtn.textContent = 'Endless';
      modeBtn.classList.remove('is-endless');
      starsValueEl.textContent = totalStars() + ' / ' + (CAMPAIGN_LEVELS.length * 3);
    } else {
      levelModeLabelEl.textContent = 'Endless';
      levelValueEl.textContent = '#' + endlessRound;
      prevLevelBtn.disabled = true;
      nextLevelBtn.disabled = false;
      modeBtn.textContent = 'Campaign';
      modeBtn.classList.add('is-endless');
      starsValueEl.textContent = 'Best ' + save.endlessBest;
    }

    levelNameEl.textContent = currentLevel.name;
    levelHintEl.textContent = currentLevel.hint;

    if (beamResult) {
      targetsValueEl.textContent = beamResult.lockedCount + ' / ' + beamResult.totalTargets;
    }
    parValueEl.textContent = placed.size + ' / ' + currentLevel.par;
    timeValueEl.textContent = formatTime(elapsedMs);

    const rem = getRemainingInventory();
    const types = ['mirror', 'splitter', 'prism'];
    for (let i = 0; i < types.length; i++) {
      const t = types[i];
      const count = rem[t] || 0;
      countEls[t].textContent = String(count);
      const total = currentLevel.inventory[t] || 0;
      toolBtns[t].classList.toggle('is-selected', selectedTool === t);
      toolBtns[t].classList.toggle('is-empty', count <= 0);
      toolBtns[t].style.display = total > 0 ? '' : 'none';
    }
    toolBtns.erase.classList.toggle('is-selected', selectedTool === 'erase');

    undoBtn.disabled = undoStack.length === 0 || state !== 'playing';
    resetBtn.disabled = placed.size === 0 || state !== 'playing';

    pauseBtn.textContent = state === 'paused' ? '▶' : '⏸';
    pauseBtn.setAttribute('aria-label', state === 'paused' ? 'Resume game' : 'Pause game');
    muteBtn.textContent = audio.isMuted() ? '🔇' : '🔊';
    muteBtn.setAttribute('aria-label', audio.isMuted() ? 'Unmute sound' : 'Mute sound');
  }

  // ===== Canvas Coordinate Mapping =====
  function pointerToCell(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const lx = ((clientX - rect.left) / rect.width) * LOGICAL_W;
    const ly = ((clientY - rect.top) / rect.height) * LOGICAL_H;
    const cx = Math.floor((lx - layout.ox) / layout.cell);
    const cy = Math.floor((ly - layout.oy) / layout.cell);
    if (cx < 0 || cx >= layout.cols || cy < 0 || cy >= layout.rows) return null;
    return { x: cx, y: cy, lx: lx, ly: ly };
  }

  // ===== Canvas Rendering =====
  function drawRoundedRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawColorPips(cx, cy, colorMask, radius) {
    const bits = [];
    if (colorMask & R) bits.push('#ff3b6b');
    if (colorMask & G) bits.push('#3bff85');
    if (colorMask & B) bits.push('#4585ff');
    const spacing = 6.5;
    const startX = cx - ((bits.length - 1) * spacing) / 2;
    for (let i = 0; i < bits.length; i++) {
      ctx.beginPath();
      ctx.arc(startX + i * spacing, cy, radius || 2.3, 0, Math.PI * 2);
      ctx.fillStyle = bits[i];
      ctx.fill();
    }
  }

  function drawBackground() {
    // Deep synthwave circuit void
    const bgGrad = ctx.createRadialGradient(
      LOGICAL_W * 0.5, LOGICAL_H * 0.45, 30,
      LOGICAL_W * 0.5, LOGICAL_H * 0.5, LOGICAL_W * 0.65
    );
    bgGrad.addColorStop(0, '#0d1030');
    bgGrad.addColorStop(1, '#050612');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Subtle outer frame around board
    const gw = layout.cols * layout.cell;
    const gh = layout.rows * layout.cell;
    drawRoundedRect(layout.ox - 6, layout.oy - 6, gw + 12, gh + 12, 10);
    ctx.fillStyle = 'rgba(7, 9, 26, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 246, 255, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Grid tiles
    for (let y = 0; y < layout.rows; y++) {
      for (let x = 0; x < layout.cols; x++) {
        const px = layout.ox + x * layout.cell;
        const py = layout.oy + y * layout.cell;
        ctx.fillStyle = (x + y) % 2 === 0 ? 'rgba(16, 20, 48, 0.68)' : 'rgba(12, 15, 38, 0.68)';
        ctx.fillRect(px + 1, py + 1, layout.cell - 2, layout.cell - 2);
      }
    }

    // Neon grid lines
    ctx.strokeStyle = 'rgba(56, 246, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= layout.cols; x++) {
      const gx = layout.ox + x * layout.cell + 0.5;
      ctx.moveTo(gx, layout.oy);
      ctx.lineTo(gx, layout.oy + gh);
    }
    for (let y = 0; y <= layout.rows; y++) {
      const gy = layout.oy + y * layout.cell + 0.5;
      ctx.moveTo(layout.ox, gy);
      ctx.lineTo(layout.ox + gw, gy);
    }
    ctx.stroke();

    // Glowing intersection dots
    ctx.fillStyle = 'rgba(56, 246, 255, 0.22)';
    for (let y = 1; y < layout.rows; y++) {
      for (let x = 1; x < layout.cols; x++) {
        ctx.fillRect(layout.ox + x * layout.cell - 1, layout.oy + y * layout.cell - 1, 2, 2);
      }
    }
  }

  function drawBeams() {
    if (!beamResult) return;
    const half = layout.cell / 2;

    ctx.save();
    ctx.lineCap = 'round';

    // Pass 1: Outer soft glow & mid neon beam
    for (let y = 0; y < layout.rows; y++) {
      for (let x = 0; x < layout.cols; x++) {
        const seg = beamResult.halfSeg[y][x];
        const cx = layout.ox + x * layout.cell + half;
        const cy = layout.oy + y * layout.cell + half;

        for (let d = 0; d < 4; d++) {
          const c = seg[d];
          if (!c) continue;
          const info = COLOR_INFO[c];
          const ex = cx + DX[d] * half;
          const ey = cy + DY[d] * half;

          // Wide atmospheric glow
          ctx.strokeStyle = info.glow;
          ctx.lineWidth = 11;
          ctx.globalAlpha = 0.22;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(ex, ey);
          ctx.stroke();

          // Saturated neon body
          ctx.strokeStyle = info.hex;
          ctx.lineWidth = 4.6;
          ctx.globalAlpha = 0.92;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(ex, ey);
          ctx.stroke();

          // Hot white inner core
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }
      }
    }

    // Pass 2: Animated photon pulses streaming along beams
    const phase = (animTime * 2.2) % 1;
    for (let y = 0; y < layout.rows; y++) {
      for (let x = 0; x < layout.cols; x++) {
        const seg = beamResult.halfSeg[y][x];
        const fl = beamResult.flowOut[y][x];
        const cx = layout.ox + x * layout.cell + half;
        const cy = layout.oy + y * layout.cell + half;

        for (let d = 0; d < 4; d++) {
          const c = seg[d];
          if (!c) continue;
          const outBit = fl[d] & 1;
          const inBit = fl[d] & 2;
          const t = outBit ? phase : (inBit ? (1 - phase) : phase);
          const px = cx + DX[d] * half * t;
          const py = cy + DY[d] * half * t;
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(px, py, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  function drawWalls() {
    const pad = 4;
    for (let i = 0; i < currentLevel.walls.length; i++) {
      const w = currentLevel.walls[i];
      const px = layout.ox + w.x * layout.cell + pad;
      const py = layout.oy + w.y * layout.cell + pad;
      const sz = layout.cell - pad * 2;

      drawRoundedRect(px, py, sz, sz, 7);
      const grad = ctx.createLinearGradient(px, py, px + sz, py + sz);
      grad.addColorStop(0, '#22284e');
      grad.addColorStop(1, '#0e1128');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(130, 150, 220, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Subtle diagonal tech hatch
      ctx.strokeStyle = 'rgba(56, 246, 255, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + 8, py + sz - 8);
      ctx.lineTo(px + sz - 8, py + 8);
      ctx.stroke();
    }
  }

  function drawPortals() {
    const pairColors = [
      { ring: '#38f6ff', inner: '#ff4fd8' },
      { ring: '#ffe14d', inner: '#3bff85' },
    ];
    for (let i = 0; i < currentLevel.portals.length; i++) {
      const p = currentLevel.portals[i];
      const cx = layout.ox + (p.x + 0.5) * layout.cell;
      const cy = layout.oy + (p.y + 0.5) * layout.cell;
      const r = layout.cell * 0.34;
      const pal = pairColors[p.pair % pairColors.length];

      ctx.save();
      ctx.translate(cx, cy);

      // Outer pulsing aura
      const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.25);
      grad.addColorStop(0, 'rgba(255, 79, 216, 0.45)');
      grad.addColorStop(0.6, 'rgba(56, 246, 255, 0.22)');
      grad.addColorStop(1, 'rgba(56, 246, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.25, 0, Math.PI * 2);
      ctx.fill();

      // Rotating dashed vortex rings
      ctx.rotate(animTime * 1.8);
      ctx.strokeStyle = pal.ring;
      ctx.lineWidth = 2.6;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.rotate(-animTime * 3.4);
      ctx.strokeStyle = pal.inner;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawFilters() {
    for (let i = 0; i < currentLevel.filters.length; i++) {
      const f = currentLevel.filters[i];
      const info = COLOR_INFO[f.color];
      const px = layout.ox + f.x * layout.cell + 6;
      const py = layout.oy + f.y * layout.cell + 6;
      const sz = layout.cell - 12;
      const cx = layout.ox + (f.x + 0.5) * layout.cell;
      const cy = layout.oy + (f.y + 0.5) * layout.cell;

      ctx.save();
      drawRoundedRect(px, py, sz, sz, 8);
      ctx.fillStyle = info.hex;
      ctx.globalAlpha = 0.2;
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = info.hex;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Inner crystal diamond
      const d = sz * 0.28;
      ctx.beginPath();
      ctx.moveTo(cx, cy - d);
      ctx.lineTo(cx + d, cy);
      ctx.lineTo(cx, cy + d);
      ctx.lineTo(cx - d, cy);
      ctx.closePath();
      ctx.fillStyle = info.hex;
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 0.95;
      ctx.stroke();

      // Label
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 11px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(info.short, cx, cy);
      ctx.restore();
    }
  }

  function drawEmitters() {
    for (let i = 0; i < currentLevel.emitters.length; i++) {
      const em = currentLevel.emitters[i];
      const info = COLOR_INFO[em.color];
      const cx = layout.ox + (em.x + 0.5) * layout.cell;
      const cy = layout.oy + (em.y + 0.5) * layout.cell;
      const r = layout.cell * 0.34;
      const ang = (em.dir - 1) * (Math.PI / 2); // E=0, S=90, W=180, N=-90

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);

      // Chassis housing
      drawRoundedRect(-r, -r * 0.85, r * 1.75, r * 1.7, 7);
      ctx.fillStyle = '#141838';
      ctx.fill();
      ctx.strokeStyle = info.hex;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Barrel nozzle
      ctx.fillStyle = info.hex;
      ctx.fillRect(r * 0.65, -4.5, r * 0.55, 9);

      // Pulsing energy core
      const pulse = 0.85 + 0.15 * Math.sin(animTime * 5);
      ctx.beginPath();
      ctx.arc(-r * 0.12, 0, r * 0.42 * pulse, 0, Math.PI * 2);
      ctx.fillStyle = info.hex;
      ctx.shadowColor = info.hex;
      ctx.shadowBlur = 14;
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.beginPath();
      ctx.arc(-r * 0.12, 0, r * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.restore();
    }
  }

  function drawTargets() {
    if (!beamResult) return;
    for (let i = 0; i < beamResult.targetStates.length; i++) {
      const ts = beamResult.targetStates[i];
      const info = COLOR_INFO[ts.need];
      const cx = layout.ox + (ts.x + 0.5) * layout.cell;
      const cy = layout.oy + (ts.y + 0.5) * layout.cell;
      const r = layout.cell * 0.35;

      ctx.save();
      ctx.translate(cx, cy);

      // Locked outer halo
      if (ts.locked) {
        const halo = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.45);
        halo.addColorStop(0, info.glow);
        halo.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
        ctx.fill();
      }

      // Octagonal receiver socket
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (Math.PI * 2 * k) / 8 + Math.PI / 8;
        const vx = Math.cos(a) * r;
        const vy = Math.sin(a) * r;
        if (k === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      ctx.fillStyle = ts.locked ? info.hex : '#0e112a';
      ctx.globalAlpha = ts.locked ? 0.35 : 0.95;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = info.hex;
      ctx.lineWidth = ts.locked ? 3 : 2.2;
      ctx.stroke();

      // Rotating lock ring when energized
      if (ts.locked) {
        ctx.save();
        ctx.rotate(animTime * 2.1);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (ts.mismatch) {
        // Mismatch shimmer warning ring
        const blink = 0.5 + 0.5 * Math.sin(animTime * 11);
        ctx.strokeStyle = 'rgba(255, 91, 115, ' + (0.45 + 0.5 * blink) + ')';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Inner crystal core
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = ts.locked ? '#ffffff' : info.hex;
      ctx.globalAlpha = ts.locked ? 0.98 : 0.45;
      ctx.fill();
      ctx.globalAlpha = 1;

      // Color letter badge + R/G/B pips below core
      ctx.fillStyle = ts.locked ? '#07081a' : '#eef4ff';
      ctx.font = '900 10px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(info.short, 0, 0.5);

      ctx.restore();

      // Small RGB component pips at bottom of target cell for colorblind clarity
      drawColorPips(cx, cy + r * 0.78, ts.need, 2.2);
    }
  }

  function drawOpticPiece(cx, cy, type, rot, alpha) {
    const r = layout.cell * 0.34;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = alpha !== undefined ? alpha : 1;

    // Subtle mounting ring
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 26, 62, 0.58)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(147, 163, 216, 0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (type === 'mirror') {
      // rot 0 = "/" (-r,+r to +r,-r), rot 1 = "\" (-r,-r to +r,+r)
      const x1 = -r * 0.78;
      const y1 = rot === 0 ? r * 0.78 : -r * 0.78;
      const x2 = r * 0.78;
      const y2 = rot === 0 ? -r * 0.78 : r * 0.78;

      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(56, 246, 255, 0.4)';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = '#38f6ff';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (type === 'splitter') {
      const x1 = -r * 0.78;
      const y1 = rot === 0 ? r * 0.78 : -r * 0.78;
      const x2 = r * 0.78;
      const y2 = rot === 0 ? -r * 0.78 : r * 0.78;

      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255, 79, 216, 0.35)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = '#ff4fd8';
      ctx.lineWidth = 3.2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Center diamond node
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#ff4fd8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (type === 'prism') {
      // Crystal triangle — flip vertically when rot === 1 so chirality is unmistakable!
      const flip = rot === 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.85 * flip);
      ctx.lineTo(r * 0.82, r * 0.68 * flip);
      ctx.lineTo(-r * 0.82, r * 0.68 * flip);
      ctx.closePath();

      const grad = ctx.createLinearGradient(-r, -r, r, r);
      grad.addColorStop(0, 'rgba(255, 59, 107, 0.25)');
      grad.addColorStop(0.5, 'rgba(59, 255, 133, 0.22)');
      grad.addColorStop(1, 'rgba(69, 133, 255, 0.28)');
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // R/G/B refraction facet dots showing chirality (rot=0: R top/left, B bottom/right; rot=1 swapped)
      const rY = rot === 0 ? -r * 0.26 : r * 0.32;
      const bY = rot === 0 ? r * 0.32 : -r * 0.26;
      ctx.fillStyle = '#ff3b6b';
      ctx.beginPath();
      ctx.arc(-4.5, rY, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#3bff85';
      ctx.beginPath();
      ctx.arc(5.5, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#4585ff';
      ctx.beginPath();
      ctx.arc(-4.5, bY, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawPlacedOptics() {
    placed.forEach(function (piece, key) {
      const parts = key.split(',');
      const x = parseInt(parts[0], 10);
      const y = parseInt(parts[1], 10);
      const isDragged = dragState && dragState.dragging && dragState.fromX === x && dragState.fromY === y;
      const cx = layout.ox + (x + 0.5) * layout.cell;
      const cy = layout.oy + (y + 0.5) * layout.cell;
      drawOpticPiece(cx, cy, piece.type, piece.rot, isDragged ? 0.28 : 1);
    });
  }

  function drawHoverAndCursor() {
    if (state !== 'playing') return;

    const focus = hoverCell || (cursorActive ? cursorCell : null);
    if (focus) {
      const px = layout.ox + focus.x * layout.cell;
      const py = layout.oy + focus.y * layout.cell;
      const key = focus.x + ',' + focus.y;
      const hasPlaced = placed.has(key);
      const occupied = isStaticOccupied(focus.x, focus.y);

      // Reticle highlight
      ctx.save();
      ctx.strokeStyle = selectedTool === 'erase'
        ? 'rgba(255, 59, 107, 0.85)'
        : (occupied ? 'rgba(147, 163, 216, 0.35)' : 'rgba(56, 246, 255, 0.85)');
      ctx.lineWidth = 2;
      drawRoundedRect(px + 2, py + 2, layout.cell - 4, layout.cell - 4, 6);
      ctx.stroke();

      // Ghost preview of piece to be placed
      if (!occupied && !hasPlaced && selectedTool !== 'erase') {
        const rem = getRemainingInventory();
        if ((rem[selectedTool] || 0) > 0) {
          drawOpticPiece(px + layout.cell / 2, py + layout.cell / 2, selectedTool, 0, 0.38);
        }
      }

      // Show mismatch hint tooltip if hovering a mismatched target
      if (beamResult) {
        for (let i = 0; i < beamResult.targetStates.length; i++) {
          const ts = beamResult.targetStates[i];
          if (ts.x === focus.x && ts.y === focus.y && ts.mismatch) {
            const needInfo = COLOR_INFO[ts.need];
            const gotInfo = COLOR_INFO[ts.got];
            const label = 'Got ' + gotInfo.short + ' · Needs ' + needInfo.short + ' (' + needInfo.formula + ')';
            ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
            const tw = ctx.measureText(label).width + 14;
            const bx = Math.max(8, Math.min(LOGICAL_W - tw - 8, px + layout.cell / 2 - tw / 2));
            const by = Math.max(6, py - 24);
            drawRoundedRect(bx, by, tw, 20, 6);
            ctx.fillStyle = 'rgba(10, 12, 32, 0.94)';
            ctx.fill();
            ctx.strokeStyle = '#ff5b73';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#ffd1d9';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, bx + tw / 2, by + 10);
          }
        }
      }
      ctx.restore();
    }

    // Drag ghost following cursor
    if (dragState && dragState.dragging) {
      drawOpticPiece(dragState.curLx, dragState.curLy, dragState.piece.type, dragState.piece.rot, 0.85);
    }
  }

  function drawEffects() {
    // Expanding shockwaves
    for (let i = 0; i < shockwaves.length; i++) {
      const sw = shockwaves[i];
      const p = 1 - sw.life / sw.maxLife;
      const r = sw.r + (sw.maxR - sw.r) * p;
      ctx.save();
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = (1 - p) * 0.85;
      ctx.lineWidth = 2.5 * (1 - p) + 0.5;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Spark particles
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      ctx.save();
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function render() {
    drawBackground();
    drawBeams();
    drawWalls();
    drawPortals();
    drawFilters();
    drawPlacedOptics();
    drawEmitters();
    drawTargets();
    drawHoverAndCursor();
    drawEffects();
  }

  // ===== Main Animation Loop =====
  function tick(ts) {
    if (!lastTs) lastTs = ts;
    const rawDt = (ts - lastTs) / 1000;
    lastTs = ts;
    const dt = Math.min(rawDt, 0.1);

    if (state === 'playing') {
      animTime += dt;
      if (!pendingWin) {
        const prevSec = Math.floor(elapsedMs / 1000);
        elapsedMs += dt * 1000;
        if (Math.floor(elapsedMs / 1000) !== prevSec) {
          timeValueEl.textContent = formatTime(elapsedMs);
        }
      } else {
        winDelayTimer -= dt;
        if (winDelayTimer <= 0) {
          completeLevel();
        }
      }
    } else if (state === 'title' || state === 'levelclear' || state === 'victory') {
      // Gentle idle animation behind overlay (frozen when paused!)
      animTime += dt * 0.5;
    }

    // Update particles & shockwaves (frozen when paused)
    if (state !== 'paused') {
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.94;
        pt.vy *= 0.94;
        pt.life -= dt;
        if (pt.life <= 0) particles.splice(i, 1);
      }
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        shockwaves[i].life -= dt;
        if (shockwaves[i].life <= 0) shockwaves.splice(i, 1);
      }
    }

    render();
    requestAnimationFrame(tick);
  }

  // ===== Input Handlers =====
  canvas.addEventListener('pointermove', function (e) {
    if (state !== 'playing') return;
    const cell = pointerToCell(e.clientX, e.clientY);
    hoverCell = cell ? { x: cell.x, y: cell.y } : null;
    if (cell) cursorActive = false;

    if (dragState) {
      const rect = canvas.getBoundingClientRect();
      const lx = ((e.clientX - rect.left) / rect.width) * LOGICAL_W;
      const ly = ((e.clientY - rect.top) / rect.height) * LOGICAL_H;
      dragState.curLx = lx;
      dragState.curLy = ly;
      const dist = Math.hypot(e.clientX - dragState.startPx, e.clientY - dragState.startPy);
      if (dist > 8) {
        dragState.dragging = true;
      }
    }
  });

  canvas.addEventListener('pointerleave', function () {
    hoverCell = null;
  });

  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing' || pendingWin) return;
    if (e.button === 2) return; // handled by contextmenu
    const cell = pointerToCell(e.clientX, e.clientY);
    if (!cell) return;
    cursorCell = { x: cell.x, y: cell.y };

    if (e.shiftKey) {
      removeAt(cell.x, cell.y);
      return;
    }

    const key = cell.x + ',' + cell.y;
    const existing = placed.get(key);
    if (existing && selectedTool !== 'erase') {
      dragState = {
        fromX: cell.x,
        fromY: cell.y,
        piece: existing,
        startPx: e.clientX,
        startPy: e.clientY,
        curLx: cell.lx,
        curLy: cell.ly,
        dragging: false,
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    placeOrRotate(cell.x, cell.y);
  });

  canvas.addEventListener('pointerup', function (e) {
    if (!dragState) return;
    const ds = dragState;
    dragState = null;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch (_) {}

    if (state !== 'playing' || pendingWin) return;
    if (ds.dragging) {
      const drop = pointerToCell(e.clientX, e.clientY);
      if (drop && (drop.x !== ds.fromX || drop.y !== ds.fromY)) {
        movePlaced(ds.fromX, ds.fromY, drop.x, drop.y);
      }
    } else {
      // Quick click on placed optic rotates it
      rotateAt(ds.fromX, ds.fromY);
    }
  });

  canvas.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    if (state !== 'playing' || pendingWin) return;
    const cell = pointerToCell(e.clientX, e.clientY);
    if (cell) removeAt(cell.x, cell.y);
  });

  // Toolbar buttons
  Object.keys(toolBtns).forEach(function (tool) {
    toolBtns[tool].addEventListener('click', function () {
      if (state !== 'playing') return;
      audio.ui();
      setTool(tool);
    });
  });

  undoBtn.addEventListener('click', function () { undo(); });
  resetBtn.addEventListener('click', function () { clearBoard(); });

  prevLevelBtn.addEventListener('click', function () {
    if (state === 'paused') return;
    if (mode === 'campaign' && levelIndex > 0) {
      audio.ui();
      loadCampaignLevel(levelIndex - 1, false);
    }
  });

  nextLevelBtn.addEventListener('click', function () {
    if (state === 'paused') return;
    audio.ui();
    if (mode === 'campaign' && levelIndex < CAMPAIGN_LEVELS.length - 1) {
      loadCampaignLevel(levelIndex + 1, false);
    } else if (mode === 'endless') {
      startEndlessRound(endlessRound + 1);
    }
  });

  modeBtn.addEventListener('click', function () {
    if (state === 'paused') return;
    audio.ui();
    if (mode === 'campaign') {
      startEndlessRound(1);
    } else {
      loadCampaignLevel(levelIndex, false);
    }
  });

  pauseBtn.addEventListener('click', function () {
    togglePause();
  });

  muteBtn.addEventListener('click', function () {
    toggleMute();
  });

  overlayBtn.addEventListener('click', function () {
    audio.ui();
    if (state === 'title') {
      state = 'playing';
      lastTs = performance.now();
      hideOverlay();
      syncUI();
    } else if (state === 'paused') {
      resumeGame();
    } else if (state === 'levelclear') {
      if (mode === 'campaign') {
        loadCampaignLevel(levelIndex + 1, false);
      } else {
        startEndlessRound(endlessRound + 1);
      }
    } else if (state === 'victory') {
      startEndlessRound(1);
    }
  });

  overlaySecondaryBtn.addEventListener('click', function () {
    audio.ui();
    if (state === 'paused') {
      resumeGame();
      clearBoard();
    } else if (state === 'levelclear' || state === 'victory') {
      loadLevelData(currentLevel, false);
    }
  });

  // Keyboard controls
  document.addEventListener('keydown', function (e) {
    if (e.repeat) return;
    const key = e.key;
    const lower = key.toLowerCase();

    // Mute toggle works anytime (even while overlay is up)
    if (lower === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleMute();
      return;
    }

    // Pause / Resume toggle
    if (lower === 'p' || key === 'Escape') {
      if (state === 'playing' || state === 'paused') {
        e.preventDefault();
        togglePause();
      }
      return;
    }

    // Overlay primary action on Enter / Space
    if (state === 'title' || state === 'levelclear' || state === 'victory') {
      if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        overlayBtn.click();
      }
      return;
    }

    // Strictly gate all gameplay inputs while paused
    if (state !== 'playing' || pendingWin) return;

    if (key === '1') { e.preventDefault(); setTool('mirror'); return; }
    if (key === '2') { e.preventDefault(); setTool('splitter'); return; }
    if (key === '3') { e.preventDefault(); setTool('prism'); return; }
    if (key === '4') { e.preventDefault(); setTool('erase'); return; }

    if (lower === 'z') { e.preventDefault(); undo(); return; }
    if (lower === 'c') { e.preventDefault(); clearBoard(); return; }

    // Grid cursor navigation
    if (key === 'ArrowUp' || lower === 'w') {
      e.preventDefault();
      cursorActive = true;
      cursorCell.y = (cursorCell.y + currentLevel.rows - 1) % currentLevel.rows;
      return;
    }
    if (key === 'ArrowDown' || lower === 's') {
      e.preventDefault();
      cursorActive = true;
      cursorCell.y = (cursorCell.y + 1) % currentLevel.rows;
      return;
    }
    if (key === 'ArrowLeft' || lower === 'a') {
      e.preventDefault();
      cursorActive = true;
      cursorCell.x = (cursorCell.x + currentLevel.cols - 1) % currentLevel.cols;
      return;
    }
    if (key === 'ArrowRight' || lower === 'd') {
      e.preventDefault();
      cursorActive = true;
      cursorCell.x = (cursorCell.x + 1) % currentLevel.cols;
      return;
    }

    if (key === ' ' || key === 'Enter') {
      e.preventDefault();
      cursorActive = true;
      placeOrRotate(cursorCell.x, cursorCell.y);
      return;
    }
    if (lower === 'r') {
      e.preventDefault();
      const t = hoverCell || cursorCell;
      rotateAt(t.x, t.y);
      return;
    }
    if (lower === 'x' || key === 'Backspace' || key === 'Delete') {
      e.preventDefault();
      const t = hoverCell || cursorCell;
      removeAt(t.x, t.y);
      return;
    }
  });

  // Auto-pause on window blur or tab switch
  window.addEventListener('blur', function () {
    if (state === 'playing') {
      pauseGame('blur');
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'playing') {
      pauseGame('blur');
    }
  });

  window.addEventListener('resize', resizeCanvas);

  // ===== Test Hook (harmless in normal use) =====
  window.__prismRelay = {
    state: function () { return state; },
    mode: function () { return mode; },
    levelIndex: function () { return levelIndex; },
    levelCount: function () { return CAMPAIGN_LEVELS.length; },
    endlessRound: function () { return endlessRound; },
    level: function () { return currentLevel; },
    placed: function () { return snapshotPlaced(); },
    inventory: function () { return getRemainingInventory(); },
    selectedTool: function () { return selectedTool; },
    targets: function () { return beamResult ? beamResult.targetStates : []; },
    allLocked: function () { return !!(beamResult && beamResult.allLocked); },
    moves: function () { return moves; },
    elapsedMs: function () { return elapsedMs; },
    paused: function () { return state === 'paused'; },
    muted: function () { return audio.isMuted(); },
    stars: function () { return totalStars(); },
    endlessBest: function () { return save.endlessBest; },
    layout: function () { return layout; },
    cellToClient: function (x, y) {
      const rect = canvas.getBoundingClientRect();
      const lx = layout.ox + (x + 0.5) * layout.cell;
      const ly = layout.oy + (y + 0.5) * layout.cell;
      return {
        x: rect.left + (lx / LOGICAL_W) * rect.width,
        y: rect.top + (ly / LOGICAL_H) * rect.height,
      };
    },
    start: function () {
      if (state === 'title') {
        state = 'playing';
        lastTs = performance.now();
        hideOverlay();
        syncUI();
      }
    },
    loadLevel: function (idx) { loadCampaignLevel(idx, false); },
    startEndless: function (round) { startEndlessRound(round || 1); },
    setTool: setTool,
    placeOrRotate: placeOrRotate,
    rotateAt: rotateAt,
    removeAt: removeAt,
    undo: undo,
    clearBoard: clearBoard,
    pause: function () { return pauseGame('manual'); },
    resume: resumeGame,
    toggleMute: toggleMute,
    traceSolution: function (idx) {
      const lvl = idx !== undefined ? CAMPAIGN_LEVELS[idx] : currentLevel;
      const emptyRes = traceBeams(lvl, new Map());
      const solMap = new Map();
      lvl.solution.forEach(function (s) {
        solMap.set(s.x + ',' + s.y, { type: s.type, rot: s.rot });
      });
      const solRes = traceBeams(lvl, solMap);
      return {
        id: lvl.id,
        name: lvl.name,
        emptySolved: emptyRes.allLocked,
        solutionSolved: solRes.allLocked,
        solutionPieces: lvl.solution.length,
        par: lvl.par,
        targets: solRes.targetStates,
      };
    },
    applySolution: function () {
      if (state !== 'playing') return false;
      placed = new Map();
      currentLevel.solution.forEach(function (s) {
        placed.set(s.x + ',' + s.y, { type: s.type, rot: s.rot });
      });
      moves += currentLevel.solution.length;
      recalcBeams(true);
      return !!(beamResult && beamResult.allLocked);
    },
  };

  // ===== Boot =====
  loadSave();
  resizeCanvas();
  loadCampaignLevel(0, true);
  syncUI();
  requestAnimationFrame(tick);
})();
