// Pfeilerkennung: Bild mit dem Bild vor dem Wurf vergleichen, Pfeil ausschneiden, Spitze suchen.
import { CAL, R, ORDER, homography, project, polar, scoreAt } from './board.js';

export function blur(src, w, h) { // 3x3-Mittelwert auf RGBA
  const out = new Uint8ClampedArray(src.length), row = w * 4;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = (y * w + x) * 4;
    for (let c = i; c < i + 3; c++)
      out[c] = (src[c - row - 4] + src[c - row] + src[c - row + 4] + src[c - 4] + src[c] + src[c + 4]
        + src[c + row - 4] + src[c + row] + src[c + row + 4]) / 9;
  }
  return out;
}

export class Detector {
  constructor(w, h, pts, lens) { // lens: Brennweite und Bildmitte, falls nur ein Ausschnitt verwendet wird
    this.w = w; this.h = h;
    this.lens = lens || { f: 0.85 * Math.max(w, h), cx: w / 2, cy: h / 2 };
    this.H = homography(CAL, pts);
    this.inv = homography(pts, CAL);
    const c = project(this.H, 0, 0);
    let area = 0;
    pts.forEach((a, i) => { const b = pts[(i + 1) % 4]; area += a[0] * b[1] - b[0] * a[1]; });
    this.s = Math.sqrt(Math.abs(area) / 2 / (2 * R.d1 ** 2)); // Pixel pro mm
    const ring = Array.from({ length: 36 }, (_, i) => project(this.H, ...polar(R.edge, i * 10)));
    const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]), m = 60 * this.s;
    this.x0 = Math.max(1, Math.floor(Math.min(...xs) - m)); this.x1 = Math.min(w - 2, Math.ceil(Math.max(...xs) + m));
    this.y0 = Math.max(1, Math.floor(Math.min(...ys) - m)); this.y1 = Math.min(h - 2, Math.ceil(Math.max(...ys) + m));
    this.center = c;
    this.pose();
    this.reset();
  }
  reset() { this.ref = this.empty = this.prev = null; this.darts = 0; this.stable = 0; this.big = 0; }

  // Kameralage aus der Homographie: in welche Bildrichtung ragt ein Pfeil aus dem Board?
  pose() {
    const { f, cx, cy } = this.lens, H = this.H;
    const col = k => [(H[k] - cx * H[k + 6]) / f, (H[k + 3] - cy * H[k + 6]) / f, H[k + 6]];
    const a = col(0), b = col(1), t = col(2);
    const l = 2 / (Math.hypot(...a) + Math.hypot(...b)) * Math.sign(t[2]);
    const [r1, r2, tt] = [a, b, t].map(v => v.map(q => q * l));
    const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
    this.out = (x, y, z) => {
      const p = [0, 1, 2].map(i => r1[i] * x + r2[i] * y + tt[i] - r3[i] * z);
      return [f * p[0] / p[2] + cx, f * p[1] / p[2] + cy];
    };
  }

  // Wie schräg schaut die Kamera? 0 = genau von vorn, 1 = von der Seite
  get slant() { const a = this.out(0, 0, 0), b = this.out(0, 0, 50); return Math.hypot(b[0] - a[0], b[1] - a[1]) / (50 * this.s); }

  // Ein Kamerabild auswerten. Rückgabe: null oder {type:'dart'|'takeout'|'disturbed'|'ready'}
  process(px) {
    const { w, x0, x1, y0, y1 } = this;
    const bw = (x1 - x0) >> 2, bh = (y1 - y0) >> 2, cur = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      let v = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x += 1) {
        const i = ((y0 + by * 4 + y) * w + x0 + bx * 4 + x) * 4;
        v += px[i] + 2 * px[i + 1] + px[i + 2];
      }
      cur[by * bw + bx] = v / 64;
    }
    let moved = 0;
    if (this.prev) for (let i = 0; i < cur.length; i++) if (Math.abs(cur[i] - this.prev[i]) > 9) moved++;
    const first = !this.prev;
    this.prev = cur;
    this.motion = moved / cur.length;
    if (first || moved > Math.max(4, cur.length * 0.0006)) { this.stable = 0; return null; }
    this.stable++;
    if (this.stable !== 3 && this.stable % 12) return null;
    return this.evaluate(blur(px, this.w, this.h));
  }

  evaluate(cur) {
    if (!this.ref) { this.ref = this.empty = cur; return { type: 'ready' }; }
    const s2 = this.s ** 2, min = 130 * s2, max = 9500 * s2;
    if (this.darts) {
      const e = this.diff(cur, this.empty);
      if (e.count < min * 0.8) {
        this.ref = this.empty = cur; this.darts = 0; this.big = 0;
        return { type: 'takeout' };
      }
    }
    const d = this.diff(cur, this.ref);
    if (d.count > max) {
      if (++this.big < 4) return null;
      this.ref = this.empty = cur; this.darts = 0; this.big = 0;
      return { type: 'disturbed' };
    }
    this.big = 0;
    if (d.count < min * 0.5) {
      if (!this.darts) this.ref = this.empty = cur; // langsame Lichtänderung mitnehmen
      return null;
    }
    const blob = this.blob(d.mask);
    if (!blob || blob.length < min) return null;
    if (this.darts) { // wurde nur ein Pfeil herausgezogen?
      const g = this.gain(cur, this.empty);
      let same = 0;
      for (const i of blob) if (this.delta(cur, this.empty, i * 4, g) < 22) same++;
      if (same > blob.length * 0.6) { this.ref = cur; return null; }
    }
    const tip = this.tip(blob, cur, d.g);
    this.ref = cur;
    if (!tip) return null;
    this.darts++;
    const [x, y] = project(this.inv, ...tip);
    return { type: 'dart', x, y, tip, ...scoreAt(x, y) };
  }

  gain(a, b) { // Helligkeit/Weißabgleich je Farbkanal ausgleichen (Median)
    return [0, 1, 2].map(c => {
      const q = [];
      for (let y = this.y0; y < this.y1; y += 9) for (let x = this.x0; x < this.x1; x += 9) {
        const i = (y * this.w + x) * 4 + c;
        if (b[i] > 40 && b[i] < 235) q.push(a[i] / b[i]);
      }
      q.sort((m, n) => m - n);
      return q.length > 30 ? q[q.length >> 1] : 1;
    });
  }
  delta(a, b, i, g) {
    return Math.max(Math.abs(a[i] - b[i] * g[0]), Math.abs(a[i + 1] - b[i + 1] * g[1]), Math.abs(a[i + 2] - b[i + 2] * g[2]));
  }
  shadow(a, b, i, g, tol = 0.13) { // gleichmäßig dunkler, gleiche Farbe
    let lo = 9, hi = 0;
    for (let c = 0; c < 3; c++) {
      const v = (a[i + c] + 4) / (b[i + c] * g[c] + 4);
      if (v < lo) lo = v; if (v > hi) hi = v;
    }
    return hi < 0.97 && lo > 0.42 && hi - lo < tol;
  }
  diff(a, b) {
    const g = this.gain(a, b), mask = new Uint8Array(this.w * this.h);
    let count = 0;
    for (let y = this.y0; y <= this.y1; y++) for (let x = this.x0; x <= this.x1; x++) {
      const k = y * this.w + x;
      if (this.delta(a, b, k * 4, g) > 26 && !this.shadow(a, b, k * 4, g)) { mask[k] = 1; count++; }
    }
    return { mask, count, g };
  }

  // Größte zusammenhängende Fläche; kleine Lücken überbrücken, Teile auf derselben Achse anhängen
  blob(mask) {
    const { w } = this, rad = Math.max(2, Math.round(this.s * 1.5)), seen = new Uint8Array(mask.length), comps = [];
    for (let y = this.y0; y <= this.y1; y++) for (let x = this.x0; x <= this.x1; x++) {
      const k = y * w + x;
      if (!mask[k] || seen[k]) continue;
      const comp = [k]; seen[k] = 1;
      for (let q = 0; q < comp.length; q++) {
        const cx = comp[q] % w, cy = (comp[q] / w) | 0;
        for (let ny = Math.max(this.y0, cy - rad); ny <= Math.min(this.y1, cy + rad); ny++)
          for (let nx = Math.max(this.x0, cx - rad); nx <= Math.min(this.x1, cx + rad); nx++) {
            const n = ny * w + nx;
            if (mask[n] && !seen[n]) { seen[n] = 1; comp.push(n); }
          }
      }
      if (comp.length > 5 * this.s ** 2) comps.push(comp);
    }
    if (!comps.length) return null;
    comps.sort((a, b) => b.length - a.length);
    let main = comps[0];
    // Ein dunkler Schaft vor schwarzem Feld ist unsichtbar: der Pfeil zerfällt in Flight und Barrel.
    // Deshalb Teile einsammeln, die in der erwarteten Pfeilrichtung liegen.
    const A = axis(main, w), z = 125;
    let [bx, by] = project(this.inv, A.mx, A.my);
    for (let i = 0; i < 6; i++) {
      const q = this.out(bx, by, z), a = project(this.inv, ...q), c = project(this.inv, A.mx, A.my);
      bx += c[0] - a[0]; by += c[1] - a[1];
    }
    const foot = project(this.H, bx, by), dx = foot[0] - A.mx, dy = foot[1] - A.my, reach = Math.hypot(dx, dy) || 1;
    for (const c of comps.slice(1)) {
      const C = axis(c, w), ex = C.mx - A.mx, ey = C.my - A.my;
      const along = Math.abs(ex * dx + ey * dy) / reach, off = Math.abs(ex * dy - ey * dx) / reach;
      if (along < reach * 1.3 + 15 * this.s && off < 8 * this.s + 0.32 * along) main = main.concat(c);
    }
    return main;
  }

  tip(blob, cur, g) {
    const { w, s } = this, A = axis(blob, w);
    const bins = Math.max(8, Math.round(A.len / 2)), acc = Array.from({ length: bins }, () => []);
    for (const k of blob) {
      const dx = k % w - A.mx, dy = ((k / w) | 0) - A.my;
      const b = Math.min(bins - 1, Math.floor((dx * A.ux + dy * A.uy - A.lo) / A.len * bins));
      acc[Math.max(0, b)].push(dx * A.uy - dy * A.ux);
    }
    const width = acc.map(v => v.length ? Math.max(...v) - Math.min(...v) + 1 : 0);
    const part = Math.max(2, Math.round(bins * 0.35));
    const mean = v => v.reduce((a, b) => a + b, 0) / v.length;
    const wLo = mean(width.slice(0, part)), wHi = mean(width.slice(-part));
    // erwartete Richtung Spitze -> Flight
    const [bx, by] = project(this.inv, A.mx, A.my);
    const p0 = this.out(bx, by, 0), p1 = this.out(bx, by, 100);
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1], el = Math.hypot(ex, ey);
    const cos = (ex * A.ux + ey * A.uy) / (el || 1), trust = Math.min(1, el / (40 * s));
    const loIsTip = 2 * (wHi - wLo) / (wHi + wLo) + 4 * cos * trust > 0;

    // Gerade durch die schmale Hälfte, dann entlang dieser Geraden bis zum Ende laufen
    const pts = [];
    for (let i = 0; i < bins; i++) {
      const j = loIsTip ? i : bins - 1 - i;
      if (i < bins * 0.5 && acc[j].length) {
        const v = acc[j];
        pts.push([(j + 0.5) / bins * A.len + A.lo, (Math.max(...v) + Math.min(...v)) / 2]);
      }
    }
    if (pts.length < 3) return null;
    let line = fit(pts);
    const good = pts.filter(p => Math.abs(line(p[0]) - p[1]) < 2.5 * s);
    if (good.length > 3) line = fit(good);
    const at = t => { const o = line(t); return [A.mx + t * A.ux + o * A.uy, A.my + t * A.uy - o * A.ux]; };
    const dir = loIsTip ? -1 : 1;
    let t = loIsTip ? A.lo : A.lo + A.len, gap = 0, end = t;
    for (let i = 0; i < 22 * s && gap < 3; i++) {
      t += dir;
      const [x, y] = at(t).map(Math.round);
      if (x < 2 || y < 2 || x > w - 3 || y > this.h - 3) break;
      let hit = false;
      for (let o = -1; o <= 1; o++) {
        const k = ((y + Math.round(-A.ux * o)) * w + x + Math.round(A.uy * o)) * 4;
        if (this.delta(cur, this.ref, k, g) > 15 && !this.shadow(cur, this.ref, k, g, 0.22)) hit = true;
      }
      if (hit) { end = t; gap = 0; } else gap++;
    }
    return at(end - dir); // der 3x3-Weichzeichner verbreitert den Pfeil um einen Pixel
  }
}

function axis(px, w) {
  let mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
  for (const k of px) { mx += k % w; my += (k / w) | 0; }
  mx /= px.length; my /= px.length;
  for (const k of px) { const x = k % w - mx, y = ((k / w) | 0) - my; xx += x * x; yy += y * y; xy += x * y; }
  const a = Math.atan2(2 * xy, xx - yy) / 2, ux = Math.cos(a), uy = Math.sin(a);
  let lo = 1e9, hi = -1e9;
  for (const k of px) { const t = (k % w - mx) * ux + (((k / w) | 0) - my) * uy; if (t < lo) lo = t; if (t > hi) hi = t; }
  return { mx, my, ux, uy, lo, len: hi - lo + 1 };
}
function fit(p) {
  const n = p.length, mt = p.reduce((a, q) => a + q[0], 0) / n, mo = p.reduce((a, q) => a + q[1], 0) / n;
  let a = 0, b = 0;
  for (const [t, o] of p) { a += (t - mt) * (o - mo); b += (t - mt) ** 2; }
  const k = b ? a / b : 0;
  return t => mo + k * (t - mt);
}

// Rot-Grün-Wert -1 (grün) bis 1 (rot), unabhängig von der Helligkeit
export const redGreen = (px, i) => Math.max(-1, Math.min(1, 2.4 * (px[i] - px[i + 1]) / (px[i] + px[i + 1] + 40)));

// Kalibrierung verfeinern: Punkte so schieben, dass rote und grüne Felder genau auf den Ringen liegen
const samples = [];
{
  ORDER.forEach((_, i) => {
    const want = i % 2 ? -1 : 1; // 20 ist rot, 1 ist grün
    for (const da of [-7.5, -4, 0, 4, 7.5]) for (const [r, v] of [[100.2, 1], [103, 1], [105.8, 1], [163.2, 1], [166, 1], [168.8, 1], [95, 0], [111, 0], [158, 0], [174, 0]])
      samples.push([...polar(r, i * 18 + da), want, v]);
  });
}
export function ringScore(px, w, h, p) {
    const H = homography(CAL, p);
    if (!H) return -1e9;
    let sum = 0;
    for (const [x, y, want, on] of samples) {
      const [u, v] = project(H, x, y), a = Math.round(u), b = Math.round(v);
      if (a < 0 || b < 0 || a >= w || b >= h) continue;
      const c = redGreen(px, (b * w + a) * 4);
      sum += on ? c * want : -Math.abs(c);
    }
    return sum / samples.length;
}
export function refine(px, w, h, pts) {
  const score = p => ringScore(px, w, h, p);
  let best = pts.map(p => [...p]), bs = score(best);
  const start = bs, size = Math.hypot(pts[0][0] - pts[2][0], pts[0][1] - pts[2][1]);
  // gemeinsame Bewegungen (alle Punkte) und Einzelpunkte abwechselnd
  const moves = [];
  for (const a of [0, 1]) moves.push(p => p.map((q, i) => q.map((v, c) => c === a ? 1 : 0)));
  moves.push(p => { const [cx, cy] = mid(p); return p.map(q => [(q[0] - cx) / size * 2, (q[1] - cy) / size * 2]); });
  moves.push(p => { const [cx, cy] = mid(p); return p.map(q => [-(q[1] - cy) / size * 2, (q[0] - cx) / size * 2]); });
  for (let i = 0; i < 4; i++) for (const a of [0, 1]) moves.push(p => p.map((_, j) => [j === i && !a ? 1 : 0, j === i && a ? 1 : 0]));
  for (let step = size * 0.035; step > 0.2; step *= 0.7) for (let k = 0; k < 4; k++) {
    let any = false;
    for (const mv of moves) for (const sg of [1, -1]) {
      const d = mv(best), c = best.map((q, i) => [q[0] + d[i][0] * step * sg, q[1] + d[i][1] * step * sg]), v = score(c);
      if (v > bs) { bs = v; best = c; any = true; }
    }
    if (!any) break;
  }
  return { pts: best, before: start, score: bs };
}
const mid = p => [0, 1].map(c => p.reduce((a, q) => a + q[c], 0) / 4);
