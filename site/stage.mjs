// Draws a total out of exactly that many marks, then lets them fall into their days.
import { DAYS } from "./src/stats.mjs";

const MOST_MARKS = 2400;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const settle = (t) => 1 - (1 - t) ** 4;
// Drops, lands, and hops once.
const fall = (t) => (t < .74 ? (t / .74) ** 2 : 1 - .045 * Math.sin(Math.PI * (t - .74) / .26));

// Digits as thick strokes in a 60 x 100 box, so the number looks the same on every computer.
const STROKE = 22;
const GLYPHS = {
  0: "M30 11A19 19 0 0 1 49 30V70A19 19 0 0 1 11 70V30A19 19 0 0 1 30 11Z",
  1: "M13 27 33 12V89",
  2: "M11 30A19 19 0 0 1 49 30C49 50 11 62 11 89H51",
  3: "M11 25A19 17 0 0 1 48 28C48 42 38 48 27 48C40 48 49 56 49 69A19 20 0 0 1 11 74",
  4: "M39 89V13L10 65H54",
  5: "M48 11H16L13 46C24 36 49 40 49 65A19 24 0 0 1 11 76",
  6: "M43 12C24 20 11 42 11 68A19 21 0 0 0 49 68A19 21 0 0 0 11 66",
  7: "M10 11H50L25 89",
  8: "M30 11A17 18 0 0 1 30 47A17 18 0 0 1 30 11M30 47A19 21 0 0 1 30 89A19 21 0 0 1 30 47",
  9: "M17 88C36 80 49 58 49 32A19 21 0 0 0 11 32A19 21 0 0 0 49 34",
  ",": "M13 86 8 104",
};
const widthOf = (c) => (c === "," ? 24 : 60);
const GAP = 9;

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.marks = [];
    this.daily = new Array(DAYS).fill(0);
    this.averages = [];
    this.total = 0;
    this.unit = 1;
    this.apart = false;
    this.blend = { from: 0, to: 0, start: 0, time: 1 }; // 1 = a number, 0 = days
    this.hover = null;
    this.selection = null;
    this.calm = matchMedia("(prefers-reduced-motion: reduce)");
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.draw());
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || (w === this.w && h === this.h)) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    Object.assign(this, { w, h, ratio });
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.place(0);
    this.draw();
    this.onlayout?.();
  }

  /** `daily` holds 28 counts and `averages` the four weekly averages of the 28 days before. */
  show({ daily, averages }, { apart }) {
    this.total = daily.reduce((a, b) => a + b, 0);
    this.daily = daily;
    this.averages = averages;
    this.unit = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((u) => this.total / u <= MOST_MARKS) ?? 5000;
    const next = [];
    daily.forEach((count, day) => {
      for (let i = 0; i < Math.round(count / this.unit); i++) next.push({ day, i });
    });
    const old = this.marks.filter((m) => !m.leaving);
    this.marks = next.map((m, i) => {
      const was = old.length ? old[Math.floor((i / next.length) * old.length)] : null;
      return Object.assign(m, was && i < old.length
        ? { x: was.x, y: was.y, w: was.w, h: was.h, a: was.a }
        : { x: Math.random() * this.w, y: -20 - Math.random() * this.h * .6, w: 6, h: 6, a: 0 });
    });
    this.hover = this.selection = null;
    this.go(apart);
  }

  go(apart) {
    this.step(performance.now()); // frames pause in a hidden tab, so catch up before setting off again
    this.apart = apart;
    this.blend = { from: this.numberness(), to: apart ? 0 : 1, start: performance.now(), time: apart ? 500 : 900 };
    this.place(apart ? 1050 : 850);
    this.run();
  }

  /** Lets every mark drop through the floor while the next repo is being read. */
  drain() {
    const start = performance.now();
    this.blend = { from: this.numberness(), to: 0, start, time: 300 };
    this.averages = [];
    this.selection = this.hover = null;
    for (const m of this.marks) {
      Object.assign(m, { leaving: true, sx: m.x, sy: m.y, sw: m.w, sh: m.h, sa: m.a, tx: m.x, ty: this.h + 30, tw: m.w, th: m.h, ta: m.a, start: start + Math.random() * 260, time: this.calm.matches ? 0 : 520, kind: "fall" });
    }
    this.run();
  }

  columns() {
    const gap = Math.max(1.5, this.w * .004), week = gap * 4;
    const cw = (this.w - 24 * gap - 3 * week) / DAYS;
    return { cw, left: (d) => d * (cw + gap) + Math.floor(d / 7) * (week - gap) };
  }

  dayAt(x) {
    const { cw, left } = this.columns();
    for (let d = 0; d < DAYS; d++) if (x < left(d) + cw + 1) return d;
    return DAYS - 1;
  }

  /** Picks how many marks sit side by side in a day, so that the tallest day still fits. */
  stacking() {
    const { cw } = this.columns();
    const room = this.h - 26;
    const top = Math.max(1, ...this.daily.map((n) => Math.round(n / this.unit)), ...this.averages.map((n) => n / this.unit));
    for (let k = 1; ; k++) {
      const side = cw / k;
      const h = Math.min(side * 1.1, 26, room / Math.ceil(top / k));
      if (h >= side * .3 || k === 12) return { k, h };
    }
  }

  place(time) {
    const start = performance.now();
    const still = this.calm.matches || time === 0;
    const { cw, left } = this.columns();
    const { k, h } = this.stacking();
    const spots = this.apart ? null : this.numberSpots(this.marks.length);
    const inset = h > 4 ? 1 : h > 2 ? .5 : .2;
    this.marks.forEach((m, i) => {
      if (m.leaving) return;
      let to;
      if (spots) {
        const s = spots[i];
        to = { tx: s.x, ty: s.y, tw: s.size, th: s.size, kind: "gather" };
        m.delay = (s.x / this.w) * 260 + Math.random() * 120;
      } else {
        const w = cw / k;
        to = { tx: left(m.day) + (m.i % k) * w + inset / 2, ty: this.h - (Math.floor(m.i / k) + 1) * h + inset / 2, tw: w - inset, th: h - inset, kind: "fall" };
        m.delay = m.day * 16 + Math.floor(m.i / k) * h * 1.1 + Math.random() * 60;
      }
      Object.assign(m, to, { ta: 1, sx: m.x, sy: m.y, sw: m.w, sh: m.h, sa: m.a, start: start + (still ? 0 : m.delay), time: still ? 0 : time });
      if (still) Object.assign(m, { x: m.tx, y: m.ty, w: m.tw, h: m.th, a: 1 });
    });
  }

  numberBox() {
    const text = this.total.toLocaleString("en-US");
    const units = [...text].reduce((w, c) => w + widthOf(c), 0) + GAP * (text.length - 1);
    const scale = Math.min((this.h * .86) / 100, this.w / units);
    return { text, scale, top: (this.h - 100 * scale) / 2 };
  }

  strokeNumber(ctx) {
    const { text, scale, top } = this.numberBox();
    ctx.save();
    ctx.translate(0, top);
    ctx.scale(scale, scale);
    ctx.lineWidth = STROKE;
    ctx.lineJoin = ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    for (const c of text) {
      ctx.stroke(new Path2D(GLYPHS[c]));
      ctx.translate(widthOf(c) + GAP, 0);
    }
    ctx.restore();
    return scale;
  }

  /** Finds `n` evenly spaced places inside the digits. */
  numberSpots(n) {
    if (!n) return [];
    const sheet = Object.assign(document.createElement("canvas"), { width: Math.ceil(this.w), height: Math.ceil(this.h) });
    const ctx = sheet.getContext("2d", { willReadFrequently: true });
    const scale = this.strokeNumber(ctx);
    const { data, width, height } = ctx.getImageData(0, 0, sheet.width, sheet.height);
    const inside = (x, y) => data[(Math.floor(y) * width + Math.floor(x)) * 4 + 3] > 127;
    // Each digit gets its own centered grid, so it stays symmetrical.
    const { text, scale: unit, top } = this.numberBox();
    const boxes = [];
    let edge = 0;
    for (const c of text) { boxes.push([edge * unit, widthOf(c) * unit]); edge += widthOf(c) + GAP; }
    const grid = (dx, dy) => {
      const spots = [];
      const rows = Math.floor((106 * unit) / dy), y0 = top + (100 * unit - Math.floor((100 * unit) / dy) * dy) / 2 + dy / 2;
      for (const [left, wide] of boxes) {
        const cols = Math.floor(wide / dx), x0 = left + (wide - cols * dx) / 2 + dx / 2;
        for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
          const x = x0 + i * dx, y = y0 + j * dy;
          if (y < height && inside(x, y)) spots.push([x, y]);
        }
      }
      return spots;
    };
    let lo = 1.5, hi = STROKE * scale * .8;
    if (grid(hi, hi).length < n) {
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (grid(mid, mid).length >= n) lo = mid; else hi = mid;
      }
    } else lo = hi;
    // Then nudges the spacing until the digits hold exactly n marks, with no holes.
    let best = grid(lo, lo), size = lo;
    if (lo < STROKE * scale * .8) {
      search: for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) {
        const [dx, dy] = [lo * (1.04 - i * .008), lo * (1.04 - j * .008)];
        const spots = grid(dx, dy);
        if (spots.length < n || spots.length >= best.length) continue;
        [best, size] = [spots, Math.min(dx, dy)];
        if (spots.length === n) break search;
      }
    }
    const spot = size * .76;
    return Array.from({ length: n }, (_, i) => {
      const [x, y] = best[Math.floor((i * best.length) / n)] ?? [0, 0];
      return { x: x - spot / 2, y: y - spot / 2, size: spot };
    });
  }

  numberness(now = performance.now()) {
    const { from, to, start, time } = this.blend;
    return lerp(from, to, this.calm.matches ? 1 : ease(clamp((now - start) / time, 0, 1)));
  }

  run() {
    if (this.frame) return;
    const tick = (now) => {
      this.frame = this.step(now) ? requestAnimationFrame(tick) : null;
      this.draw(now);
    };
    this.frame = requestAnimationFrame(tick);
  }

  step(now) {
    let moving = now - this.blend.start < this.blend.time;
    for (const m of this.marks) {
      if (m.start === undefined) continue; // new, and not placed yet
      const t = m.time ? clamp((now - m.start) / m.time, 0, 1) : 1;
      if (t < 1) moving = true;
      const falling = m.kind === "fall";
      const side = falling ? ease(clamp(t / .7, 0, 1)) : settle(t);
      m.x = lerp(m.sx, m.tx, side);
      m.y = lerp(m.sy, m.ty, falling ? fall(t) : settle(t));
      m.w = lerp(m.sw, m.tw, side);
      m.h = lerp(m.sh, m.th, side);
      m.a = lerp(m.sa, m.ta, clamp(t * 4, 0, 1));
    }
    if (!moving && this.marks[0]?.leaving) this.marks = [];
    return moving;
  }

  draw(now = performance.now()) {
    const { ctx, w, h } = this;
    const css = getComputedStyle(this.canvas);
    const color = (name) => css.getPropertyValue(name);
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const number = this.numberness(now);
    const { cw, left } = this.columns();

    if (number > .01) {
      ctx.globalAlpha = .13 * number;
      ctx.strokeStyle = color("--mark-lit");
      this.strokeNumber(ctx);
    }
    const lit = this.selection ?? (this.hover ? [this.hover.day, this.hover.day] : null);
    if (lit && this.apart) {
      ctx.globalAlpha = .1;
      ctx.fillStyle = color("--mark-lit");
      ctx.fillRect(left(lit[0]) - 2, 0, left(lit[1]) + cw - left(lit[0]) + 4, h);
    }
    for (const bright of [false, true]) {
      ctx.fillStyle = color(bright ? "--mark-lit" : "--mark");
      for (const m of this.marks) {
        const isLit = lit !== null && m.day >= lit[0] && m.day <= lit[1];
        if (isLit !== bright) continue;
        ctx.globalAlpha = m.a * (lit && !isLit ? .45 : 1);
        const grow = m === this.hover?.mark ? 2 : 0;
        const [mw, mh] = [m.w + grow * 2, m.h + grow * 2];
        if (Math.min(mw, mh) < 4) ctx.fillRect(m.x - grow, m.y - grow, mw, mh);
        else {
          ctx.beginPath();
          ctx.roundRect(m.x - grow, m.y - grow, mw, mh, Math.min(3, mh / 4));
          ctx.fill();
        }
      }
    }
    if (number < .99 && this.marks.length) {
      const { k, h: mh } = this.stacking();
      ctx.lineCap = "round";
      this.averages.forEach((avg, i) => {
        if (!avg) return;
        const y = h - (avg / this.unit / k) * mh;
        const [x1, x2] = [left(i * 7), left(i * 7 + 6) + cw];
        for (const [style, width] of [["--hero", 6], ["--before", 2.5]]) {
          ctx.globalAlpha = (1 - number) ** 3;
          ctx.strokeStyle = color(style);
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();
        }
      });
    }
    ctx.globalAlpha = 1;
  }

  /** The mark under the pointer, with a little slack because some are tiny. */
  markAt(x, y) {
    let best = null, near = 5;
    for (const m of this.marks) {
      if (m.leaving) continue;
      const away = Math.hypot(Math.max(m.x - x, 0, x - m.x - m.w), Math.max(m.y - y, 0, y - m.y - m.h));
      if (away < near) [best, near] = [m, away];
      if (away === 0) break;
    }
    return best;
  }
}
