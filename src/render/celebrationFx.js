/**
 * Full-screen festive Canvas celebration overlay:
 * - Multi-stage fireworks & firecracker spark bursts
 * - Cascading 3D-fluttering colorful confetti ribbons
 */
const CONFETTI_COLORS = [
  '#ff4d4f', '#ff9f1c', '#facc15', '#4ade80', '#22c55e',
  '#38bdf8', '#a855f7', '#fb7185'
];

export class CelebrationFX {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'celebration-canvas';
    this.ctx = this.canvas.getContext('2d');
    document.body.appendChild(this.canvas);

    this.particles = [];
    this.sparks = [];
    this.rafId = null;
    this.lastTime = 0;

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Triggers festive firework bursts + confetti shower.
   * @param {boolean} isGrandFinale True when all 3 levels are cleared
   */
  launch(isGrandFinale = false) {
    const w = this.width;
    const h = this.height;

    // Immediate celebratory confetti cannons from left & right bottom corners
    this.spawnConfettiCannon(w * 0.15, h * 0.65, -Math.PI * 0.34, isGrandFinale ? 55 : 34);
    this.spawnConfettiCannon(w * 0.85, h * 0.65, -Math.PI * 0.66, isGrandFinale ? 55 : 34);

    // Staggered firework / firecracker star bursts across upper viewport
    const burstSchedule = isGrandFinale
      ? [
          { delay: 80, x: w * 0.28, y: h * 0.28, color: '#ff4d4f' },
          { delay: 240, x: w * 0.72, y: h * 0.24, color: '#facc15' },
          { delay: 460, x: w * 0.5, y: h * 0.2, color: '#22c55e' },
          { delay: 720, x: w * 0.24, y: h * 0.36, color: '#ff9f1c' },
          { delay: 940, x: w * 0.76, y: h * 0.34, color: '#fb7185' }
        ]
      : [
          { delay: 90, x: w * 0.3, y: h * 0.28, color: '#ff4d4f' },
          { delay: 320, x: w * 0.7, y: h * 0.26, color: '#facc15' }
        ];

    for (const b of burstSchedule) {
      setTimeout(() => {
        this.spawnFireworkBurst(b.x, b.y, b.color);
      }, b.delay);
    }

    this.ensureRunning();
  }

  spawnConfettiCannon(x, y, baseAngle, count) {
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 0.85;
      const speed = 340 + Math.random() * 440;
      this.particles.push({
        x,
        y,
        vx: Math.cos(baseAngle + spread) * speed,
        vy: Math.sin(baseAngle + spread) * speed,
        sizeW: 6 + Math.random() * 6,
        sizeH: 10 + Math.random() * 8,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 11,
        tilt: Math.random() * Math.PI,
        tiltSpeed: 6 + Math.random() * 8,
        life: 0,
        maxLife: 2.2 + Math.random() * 1.1
      });
    }
  }

  spawnFireworkBurst(x, y, primaryColor) {
    const count = 34;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.14;
      const speed = 90 + Math.random() * 210;
      const useGold = i % 3 === 0;
      this.sparks.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        color: useGold ? '#fde047' : primaryColor,
        radius: 2 + Math.random() * 2.2,
        life: 0,
        maxLife: 0.75 + Math.random() * 0.45
      });
    }
    this.ensureRunning();
  }

  ensureRunning() {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame((now) => this.tick(now));
  }

  tick(now) {
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Update & draw confetti ribbons
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }

      p.vx *= Math.pow(0.985, dt * 60);
      p.vy += 580 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.rotSpeed * dt;
      p.tilt += p.tiltSpeed * dt;

      const alpha = Math.max(0, 1 - Math.pow(p.life / p.maxLife, 2.2));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.scale(1, Math.cos(p.tilt));
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.sizeW / 2, -p.sizeH / 2, p.sizeW, p.sizeH);
      ctx.restore();
    }

    // Update & draw firework / firecracker sparks with glowing trails
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.sparks.splice(i, 1);
        continue;
      }

      s.px = s.x;
      s.py = s.y;
      s.vx *= Math.pow(0.94, dt * 60);
      s.vy *= Math.pow(0.94, dt * 60);
      s.vy += 180 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;

      const alpha = Math.max(0, 1 - s.life / s.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.radius;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(s.px, s.py);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (this.particles.length > 0 || this.sparks.length > 0) {
      this.rafId = requestAnimationFrame((t) => this.tick(t));
    } else {
      this.rafId = null;
      ctx.clearRect(0, 0, this.width, this.height);
    }
  }
}
