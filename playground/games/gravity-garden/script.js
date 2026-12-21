// Gravity Garden — slingshot moons into orbit around orbiting planets.
// Every capture blooms a flower on that planet's ring. Closer rings score more.
(() => {
  'use strict';

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const CX = W / 2;
  const CY = H / 2;

  const moonsEl = document.getElementById('moons');
  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const comboEl = document.getElementById('combo');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayButton = document.getElementById('overlay-button');

  const BEST_KEY = 'gravityGarden.best';
  const DT = 1 / 60;
  const STAR_MASS = 900000;
  const STAR_RADIUS = 16;
  const PLANET_MASS = 26000;
  const CAPTURE_MIN = 6; // distance from planet surface
  const CAPTURE_MAX = 26;
  const CAPTURE_SPEED = 260;
  const CAPTURE_HOLD = 0.6; // seconds inside band to bloom
  const START_MOONS = 8;

  const PLANET_DEFS = [
    { orbit: 66, radius: 10, speed: 0.9, points: 300, color: '#f472b6', angle: 0 },
    { orbit: 104, radius: 13, speed: 0.55, points: 200, color: '#fbbf24', angle: 2.1 },
    { orbit: 144, radius: 16, speed: 0.34, points: 100, color: '#60a5fa', angle: 4.2 },
  ];

  let planets = [];
  let active = []; // moons in flight
  let blooms = []; // captured decorations: {planet, ring, angle}
  let running = false;
  let moonsLeft = 8;
  let score = 0;
  let combo = 1;
  let best = loadBest();
  let runStartBest = best;
  let drag = null; // {x0, y0, x, y}
  let particles = [];
  let rafId = null;
  let lastT = 0;
  let acc = 0;
  let simT = 0;

  function loadBest() {
    try {
      const v = parseInt(localStorage.getItem(BEST_KEY), 10);
      return Number.isFinite(v) ? v : 0;
    } catch { return 0; }
  }
  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch { /* private mode */ }
  }

  function resetWorld() {
    planets = PLANET_DEFS.map((d) => ({ ...d, x: 0, y: 0, bloomCount: 0 }));
    active = [];
    blooms = [];
    particles = [];
    moonsLeft = START_MOONS;
    score = 0;
    combo = 1;
    simT = 0;
    runStartBest = best;
    updatePlanetPositions();
    syncHud();
  }

  function updatePlanetPositions() {
    for (const p of planets) {
      p.x = CX + Math.cos(p.angle + p.speed * simT) * p.orbit;
      p.y = CY + Math.sin(p.angle + p.speed * simT) * p.orbit;
    }
  }

  function syncHud() {
    moonsEl.textContent = String(moonsLeft);
    scoreEl.textContent = String(score);
    bestEl.textContent = String(best);
    comboEl.textContent = 'x' + combo;
  }

  function start() {
    resetWorld();
    running = true;
    overlay.classList.add('hidden');
    lastT = performance.now();
    acc = 0;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
  }

  function end() {
    running = false;
    if (score > best) {
      best = score;
      saveBest(best);
    }
    syncHud();
    overlayTitle.textContent = 'Garden complete';
    overlayText.textContent =
      `You grew ${blooms.length} bloom${blooms.length === 1 ? '' : 's'} for ${score} points.` +
      (score > runStartBest && score > 0 ? ' New personal best \u2014 the garden whispers thank you.' : '');
    overlayButton.textContent = 'Plant again';
    overlay.classList.remove('hidden');
  }

  // ===== physics =====
  function accelToward(x, y, tx, ty, mass) {
    const dx = tx - x;
    const dy = ty - y;
    const d = Math.max(Math.hypot(dx, dy), 8);
    const g = mass / (d * d);
    return { ax: g * (dx / d), ay: g * (dy / d) };
  }

  function step(dt) {
    simT += dt;
    updatePlanetPositions();

    for (const m of active) {
      if (m.dead) continue;

      if (m.pin != null) {
        // test-hook pinned moon: glue to band around its planet, accumulate hold
        const p = planets[m.pin];
        const a = Math.atan2(m.y - p.y, m.x - p.x);
        m.pinAngle = a + 0.4 * dt;
        const d = p.radius + 14;
        m.x = p.x + Math.cos(m.pinAngle) * d;
        m.y = p.y + Math.sin(m.pinAngle) * d;
        m.hold += dt;
        if (m.hold >= CAPTURE_HOLD) capture(m, p);
        continue;
      }

      let ax = 0;
      let ay = 0;
      const star = accelToward(m.x, m.y, CX, CY, STAR_MASS);
      ax += star.ax; ay += star.ay;
      let nearest = null;
      let nearestD = Infinity;
      for (const p of planets) {
        const dx = p.x - m.x;
        const dy = p.y - m.y;
        const d = Math.max(Math.hypot(dx, dy), 1);
        if (d < nearestD) { nearestD = d; nearest = p; }
        const g = PLANET_MASS / (d * d);
        ax += g * (dx / d);
        ay += g * (dy / d);
      }
      m.vx += ax * dt;
      m.vy += ay * dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.trail.push({ x: m.x, y: m.y });
      if (m.trail.length > 18) m.trail.shift();

      // burnt by the star
      if (Math.hypot(m.x - CX, m.y - CY) < STAR_RADIUS + 3) {
        loseMoon(m, 'star');
        continue;
      }
      // lost to space
      if (m.x < -40 || m.x > W + 40 || m.y < -40 || m.y > H + 40) {
        loseMoon(m, 'space');
        continue;
      }
      // capture check
      const pSurf = nearestD - nearest.radius;
      if (pSurf < 2) {
        loseMoon(m, 'crash');
        continue;
      }
      if (pSurf >= CAPTURE_MIN && pSurf <= CAPTURE_MAX) {
        const speed = Math.hypot(m.vx, m.vy);
        if (speed < CAPTURE_SPEED) {
          m.hold += dt;
          if (m.hold >= CAPTURE_HOLD) { capture(m, nearest); continue; }
        } else {
          m.hold = 0;
        }
      } else {
        m.hold = 0;
      }
    }
    active = active.filter((m) => !m.dead);

    for (const b of blooms) b.angle += (0.6 + b.ring * 0.15) * dt;

    for (const pt of particles) {
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
    }
    particles = particles.filter((p) => p.life > 0);
  }

  function capture(moon, planet) {
    if (moon.dead) return;
    moon.dead = true;
    combo = Math.min(combo + 1, 5);
    score += planet.points * combo;
    planet.bloomCount += 1;
    blooms.push({
      planet: PLANET_DEFS.indexOf(planet),
      ring: planet.radius + 10 + Math.random() * 12,
      angle: Math.random() * Math.PI * 2,
    });
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      particles.push({
        x: moon.x, y: moon.y,
        vx: Math.cos(a) * (30 + Math.random() * 60),
        vy: Math.sin(a) * (30 + Math.random() * 60),
        life: 0.5 + Math.random() * 0.5,
        color: planet.color,
      });
    }
    syncHud();
  }

  function loseMoon(moon, why) {
    if (moon.dead) return;
    moon.dead = true;
    combo = 1;
    if (why === 'star') {
      for (let i = 0; i < 8; i++) {
        const a = Math.random() * Math.PI * 2;
        particles.push({
          x: moon.x, y: moon.y,
          vx: Math.cos(a) * 50, vy: Math.sin(a) * 50,
          life: 0.4, color: '#fbbf24',
        });
      }
    }
    syncHud();
  }

  // ===== rendering =====
  function render() {
    ctx.clearRect(0, 0, W, H);

    // starfield backdrop
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    for (let i = 0; i < 40; i++) {
      ctx.fillRect((i * 97) % W, (i * 61) % H, 1, 1);
    }

    // orbit guides + capture band hint
    ctx.setLineDash([3, 6]);
    for (const p of planets) {
      ctx.strokeStyle = 'rgba(139,163,199,0.18)';
      ctx.beginPath();
      ctx.arc(CX, CY, p.orbit, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(52,211,153,0.15)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius + CAPTURE_MAX, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // the star
    const glow = ctx.createRadialGradient(CX, CY, 2, CX, CY, STAR_RADIUS * 2.4);
    glow.addColorStop(0, 'rgba(253,224,71,0.9)');
    glow.addColorStop(1, 'rgba(253,224,71,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(CX, CY, STAR_RADIUS * 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(CX, CY, STAR_RADIUS, 0, Math.PI * 2);
    ctx.fill();

    // planets + bloom markers
    for (const p of planets) {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      if (p.bloomCount > 0) {
        ctx.font = '10px system-ui';
        ctx.textAlign = 'center';
        ctx.fillText('\u{1F338}'.repeat(Math.min(p.bloomCount, 4)), p.x, p.y - p.radius - 8);
      }
    }
    for (const b of blooms) {
      const p = planets[b.planet];
      if (!p) continue;
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(p.x + Math.cos(b.angle) * b.ring, p.y + Math.sin(b.angle) * b.ring, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // moons
    for (const m of active) {
      if (m.dead) continue;
      ctx.strokeStyle = 'rgba(230,240,255,0.25)';
      ctx.beginPath();
      for (let i = 0; i < m.trail.length; i++) {
        const pt = m.trail[i];
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.fillStyle = m.hold > 0 ? '#6ee7b7' : '#e6f0ff';
      ctx.beginPath();
      ctx.arc(m.x, m.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // particles
    for (const pt of particles) {
      ctx.globalAlpha = Math.max(pt.life, 0);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - 1.5, pt.y - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;

    // aim line
    if (drag) {
      ctx.strokeStyle = 'rgba(52,211,153,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(drag.x0, drag.y0);
      ctx.lineTo(drag.x, drag.y);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = 'rgba(230,240,255,0.7)';
      ctx.beginPath();
      ctx.arc(drag.x0, drag.y0, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function loop(now) {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    let frame = (now - lastT) / 1000;
    lastT = now;
    if (frame > 0.1) frame = 0.1;
    acc += frame;
    while (acc >= DT) {
      step(DT);
      acc -= DT;
    }
    render();
    if (running && moonsLeft === 0 && active.length === 0) end();
  }

  // ===== input =====
  function canvasPos(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (W / r.width),
      y: (e.clientY - r.top) * (H / r.height),
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!running) return;
    const p = canvasPos(e);
    drag = { x0: p.x, y0: p.y, x: p.x, y: p.y };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = canvasPos(e);
    drag.x = p.x;
    drag.y = p.y;
  });

  canvas.addEventListener('pointerup', () => {
    if (!drag) return;
    const dx = drag.x0 - drag.x;
    const dy = drag.y0 - drag.y;
    if (Math.hypot(dx, dy) > 8) launch(drag.x0, drag.y0, dx * 3.2, dy * 3.2);
    drag = null;
  });

  function launch(x, y, vx, vy) {
    if (!running || moonsLeft <= 0) return;
    moonsLeft -= 1;
    active.push({ x, y, vx, vy, hold: 0, dead: false, trail: [] });
    syncHud();
  }

  overlayButton.addEventListener('click', start);

  syncHud();
  saveBest(best); // persist boot value so pill and storage agree from frame one
  render();

  // ===== test hooks =====
  window.__gravityGarden = {
    state() {
      return {
        running, moonsLeft, score, combo, best,
        blooms: blooms.length,
        active: active.filter((m) => !m.dead).length,
      };
    },
    launch,
    // deterministic capture: pin a slow moon in the capture band around planet i
    seedCapture(planetIndex) {
      if (!running) return false;
      const p = planets[planetIndex];
      if (!p || moonsLeft <= 0) return false;
      moonsLeft -= 1;
      const a = Math.random() * Math.PI * 2;
      const d = p.radius + 14;
      active.push({
        x: p.x + Math.cos(a) * d,
        y: p.y + Math.sin(a) * d,
        vx: 0, vy: 0, hold: 0, dead: false, trail: [], pin: planetIndex, pinAngle: a,
      });
      syncHud();
      return true;
    },
    // throw a moon straight into the star
    selfDestruct() {
      if (!running || moonsLeft <= 0) return false;
      moonsLeft -= 1;
      active.push({ x: CX, y: CY - STAR_RADIUS - 10, vx: 0, vy: 60, hold: 0, dead: false, trail: [] });
      syncHud();
      return true;
    },
    restart: start,
  };
})();