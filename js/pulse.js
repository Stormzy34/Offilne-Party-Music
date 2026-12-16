// The neon pulse line: the zigzag from the logo, drawn live. It moves with the music,
// and the part you have already heard is lit up (cyan to pink) with a glowing dot at the playhead.

import { P, levels, el } from './player.js';
import { cyrb53 } from './util.js';
import { waveColors, onTheme } from './theme.js';

const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// The two colors of the lit part come from the theme (waveColors).
const mix = (t) => waveColors.a.map((c, i) => Math.round(c + (waveColors.b[i] - c) * t));
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export class Pulse {
  constructor(canvas, { spacing = 13 } = {}) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.spacing = spacing;
    this.seed = 1;
    this.cur = [];
    this.shape = [];
    this.raf = 0;
    this.W = this.H = 0;
    this.dpr = 1;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    onTheme(() => this.draw(performance.now())); // a paused wave is drawn again in the new colors
  }

  setSeed(id) {
    this.seed = cyrb53(String(id || 'x')) | 0;
    this.shape = [];
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = this.c.clientWidth;
    const hgt = this.c.clientHeight;
    if (!w || !hgt) return;
    this.W = Math.round(w * this.dpr);
    this.H = Math.round(hgt * this.dpr);
    this.c.width = this.W;
    this.c.height = this.H;
    this.shape = [];
    this.draw(performance.now());
  }

  start() {
    if (this.raf) return;
    const loop = (t) => {
      this.draw(t);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  draw(t) {
    const { g, W, H, dpr } = this;
    if (!W || !H) return;
    const n = Math.max(10, Math.round(W / dpr / this.spacing));
    if (this.shape.length !== n) {
      const r = rng(this.seed);
      this.shape = Array.from({ length: n }, () => 0.3 + 0.7 * r());
      this.cur = this.shape.map((s) => s * 0.3);
    }
    const live = levels(n);
    const still = reduced();
    for (let i = 0; i < n; i++) {
      let target;
      if (live) target = 0.2 * this.shape[i] + 0.8 * Math.pow(live[i], 0.85);
      else if (P.playing && !still) target = this.shape[i] * (0.4 + 0.5 * (0.5 + 0.5 * Math.sin(t * 0.006 + i * 0.75)));
      else target = this.shape[i] * 0.32;
      this.cur[i] += (target - this.cur[i]) * 0.28;
    }

    const mid = H / 2;
    const maxAmp = H * 0.4;
    const step = W / (n - 1);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const taper = Math.min(1, i / 2, (n - 1 - i) / 2);
      const amp = Math.max(0.05, this.cur[i]) * maxAmp * taper;
      pts.push([i * step, mid + (i % 2 ? amp : -amp)]);
    }
    const path = new Path2D();
    pts.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));

    const dur = el.duration;
    const prog = Number.isFinite(dur) && dur > 0 ? Math.min(1, el.currentTime / dur) : 0;
    const px = prog * W;

    g.clearRect(0, 0, W, H);
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = waveColors.track;
    g.lineWidth = 2 * dpr;
    g.stroke(path);

    if (px > 0) {
      const grad = g.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, `rgb(${waveColors.a})`);
      grad.addColorStop(1, `rgb(${waveColors.b})`);
      g.save();
      g.beginPath();
      g.rect(0, 0, px, H);
      g.clip();
      g.strokeStyle = grad;
      for (const [w, a] of [[13, 0.1], [7, 0.17], [3.2, 1]]) {
        g.globalAlpha = a;
        g.lineWidth = w * dpr;
        g.stroke(path);
      }
      g.restore();
      g.globalAlpha = 1;

      let i = Math.min(n - 2, Math.floor(px / step));
      const f = (px - pts[i][0]) / step;
      const y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * Math.min(1, Math.max(0, f));
      const col = mix(prog);
      g.fillStyle = `rgba(${col},0.22)`;
      g.beginPath();
      g.arc(px, y, 11 * dpr, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = waveColors.dot; // the soft off-white of the theme's text, never pure white
      g.beginPath();
      g.arc(px, y, 4.6 * dpr, 0, Math.PI * 2);
      g.fill();
    }
  }
}
