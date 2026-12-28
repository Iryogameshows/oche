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

// Zwei Graubilder zur Deckung bringen (Lucas-Kanade, affin, robust gegen Hand und Pfeile).
// Ergebnis d: Punkt (x,y) in ref liegt in cur bei x+d0+d1*u+d2*v, y+d3+d4*u+d5*v
function register(ref, cur, w, box, step, d, affine, rounds) {
  const [x0, y0, x1, y1] = box, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, sc = 2 / Math.max(x1 - x0, y1 - y0), n = affine ? 6 : 2, P = [];
  for (let y = y0 + 2; y < y1 - 2; y += step) for (let x = x0 + 2; x < x1 - 2; x += step) {
    const k = y * w + x, gx = (ref[k + 1] - ref[k - 1]) / 2, gy = (ref[k + w] - ref[k - w]) / 2;
    if (Math.abs(gx) + Math.abs(gy) > 5) P.push(k, x, y, gx, gy);
  }
  if (P.length < 5 * 60) return d;
  for (let q = 0; q < rounds; q++) {
    const M = Array.from({ length: n }, () => new Float64Array(n + 1)), tol = q < 2 ? 40 : 14, J = new Float64Array(n);
    for (let i = 0; i < P.length; i += 5) {
      const u = (P[i + 1] - cx) * sc, v = (P[i + 2] - cy) * sc, x = P[i + 1] + d[0] + d[1] * u + d[2] * v, y = P[i + 2] + d[3] + d[4] * u + d[5] * v;
      const ix = Math.floor(x), iy = Math.floor(y); if (ix < x0 || iy < y0 || ix >= x1 || iy >= y1) continue;
      const fx = x - ix, fy = y - iy, k = iy * w + ix;
      const e = (cur[k] * (1 - fx) + cur[k + 1] * fx) * (1 - fy) + (cur[k + w] * (1 - fx) + cur[k + w + 1] * fx) * fy - ref[P[i]];
      const wt = 1 / (1 + (e / tol) ** 2) ** 2, gx = P[i + 3], gy = P[i + 4];
      if (affine) { J[0] = gx; J[1] = gx * u; J[2] = gx * v; J[3] = gy; J[4] = gy * u; J[5] = gy * v; } else { J[0] = gx; J[1] = gy; }
      for (let a = 0; a < n; a++) { for (let b = a; b < n; b++) M[a][b] += wt * J[a] * J[b]; M[a][n] -= wt * J[a] * e; }
    }
    for (let a = 0; a < n; a++) { for (let b = 0; b < a; b++) M[a][b] = M[b][a]; M[a][a] += 1e-3 + M[a][a] * 1e-6; }
    for (let c = 0; c < n; c++) for (let a = 0; a < n; a++) if (a !== c) { const m = M[a][c] / M[c][c]; for (let b = c; b <= n; b++) M[a][b] -= m * M[c][b]; }
    const g = M.map((m, i) => m[n] / m[i]); if (!g.every(Number.isFinite)) return d;
    if (affine) for (let a = 0; a < 6; a++) d[a] += g[a]; else { d[0] += g[0]; d[3] += g[1]; }
  }
  return d;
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
  reset() { this.ref = this.empty = this.prev = null; this.darts = 0; this.marks = []; this.stable = 0; this.calm = 0; this.big = 0; }

  // Kameralage aus der Homographie: in welche Bildrichtung ragt ein Pfeil aus dem Board?
  pose() {
    const { cx, cy } = this.lens, H = this.H, big = Math.max(this.w, this.h);
    // Brennweite aus der Verzerrung des Boards bestimmen (jedes Handy ist anders); von vorn geht das nicht, dann Schätzwert
    const A = [H[0] - cx * H[6], H[3] - cy * H[6], H[6]], B = [H[1] - cx * H[7], H[4] - cy * H[7], H[7]];
    const p1 = A[0] * B[0] + A[1] * B[1], q1 = A[2] * B[2], p2 = A[0] ** 2 + A[1] ** 2 - B[0] ** 2 - B[1] ** 2, q2 = A[2] ** 2 - B[2] ** 2;
    const inv = -(p1 * q1 + p2 * q2) / (p1 * p1 + p2 * p2 || 1), sure = Math.hypot(p1, p2) / (A[0] ** 2 + A[1] ** 2 + B[0] ** 2 + B[1] ** 2) > 0.04;
    const f = sure && inv > 0 ? Math.max(0.5 * big, Math.min(4 * big, Math.sqrt(1 / inv))) : this.lens.f;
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
    if (this.prev) for (let y = 1; y < bh - 1; y++) {
      const p = this.prev, q = []; // Helligkeit je Zeile angleichen (Lampenflackern läuft als Streifen durchs Bild)
      for (let x = 0; x < bw; x += 2) q.push((cur[y * bw + x] + 4) / (p[y * bw + x] + 4));
      const g = q.sort((a, b) => a - b)[q.length >> 1];
      for (let x = 1; x < bw - 1; x++) {
        const i = y * bw + x, c = cur[i] / g;
        const lo = Math.min(p[i], p[i - 1], p[i + 1], p[i - bw], p[i + bw]), hi = Math.max(p[i], p[i - 1], p[i + 1], p[i - bw], p[i + bw]);
        if (c < lo - 8 || c > hi + 8) moved++;
      }
    }
    const first = !this.prev;
    this.prev = cur;
    this.motion = moved / cur.length;
    // Leichte Dauerunruhe (Bildstabilisator, Autofokus, LED-Flimmern) darf das Auswerten nicht für immer blockieren
    this.calm = !first && this.motion < 0.012 ? this.calm + 1 : 0;
    if (first || moved > Math.max(6, cur.length * 0.001)) { this.stable = 0; if (this.calm < 12) return null; this.calm = 0; return this.evaluate(blur(px, this.w, this.h)); }
    this.stable++;
    if (this.stable !== 3 && this.stable % 10) return null; // schont Akku und langsame Handys
    return this.evaluate(blur(px, this.w, this.h));
  }

  // Bild auf die Referenz legen: Lage (Wackeln, Autofokus) und Helligkeit (Belichtung, Flackern)
  align(cur) {
    const { w, x0, x1, y0, y1, ref } = this, W = x1 - x0 + 1, H = y1 - y0 + 1;
    const gray = a => { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0, i = ((y + y0) * w + x0) * 4; x < W; x++, i += 4) o[y * W + x] = (a[i] + 2 * a[i + 1] + a[i + 2]) / 4; return o; };
    const small = a => { const ww = W >> 2, o = new Float32Array(ww * (H >> 2)); for (let y = 0; y < H >> 2; y++) for (let x = 0; x < ww; x++) { let v = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += a[(y * 4 + j) * W + x * 4 + i]; o[y * ww + x] = v / 16; } return o; };
    const R0 = gray(ref); let C = gray(cur);
    const rows = c => { // Helligkeitsfaktor je Zeile, geglättet
      const B = 8, m = [];
      for (let b = 0; b * B < H; b++) { const q = []; for (let y = b * B; y < Math.min(H, b * B + B); y += 2) for (let x = 0; x < W; x += 5) { const k = y * W + x; if (R0[k] > 22 && c[k] > 12 && c[k] < 250) q.push(R0[k] / c[k]); } q.sort((i, j) => i - j); m.push(q.length > 30 ? q[q.length >> 1] : m.at(-1) ?? 1); }
      return y => { const t = Math.max(0, Math.min(m.length - 1.001, y / B - 0.5)), i = Math.floor(t); return m[i] + (m[Math.min(i + 1, m.length - 1)] - m[i]) * (t - i); };
    };
    const lit = f => { const o = new Float32Array(C.length); for (let y = 0; y < H; y++) { const g = f(y); for (let x = 0; x < W; x++) o[y * W + x] = C[y * W + x] * g; } return o; };
    const N = lit(rows(C)), ww = W >> 2, hh = H >> 2;
    let d = register(small(R0), small(N), ww, [0, 0, ww - 1, hh - 1], 1, [0, 0, 0, 0, 0, 0], false, 8);
    d = register(R0, N, W, [0, 0, W - 1, H - 1], 3, d.map(v => v * 4), true, 6);
    this.shift = Math.hypot(d[0], d[3]);
    const out = new Uint8ClampedArray(cur.length), cx = (W - 1) / 2, cy = (H - 1) / 2, sc = 2 / Math.max(W - 1, H - 1);
    const place = (x, y) => { const u = (x - cx) * sc, v = (y - cy) * sc; return [Math.max(0, Math.min(W - 1.01, x + d[0] + d[1] * u + d[2] * v)), Math.max(0, Math.min(H - 1.01, y + d[3] + d[4] * u + d[5] * v))]; };
    const M = new Float32Array(W * H * 3), G = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [px, py] = place(x, y), ix = px | 0, iy = py | 0, fx = px - ix, fy = py - iy, i = ((iy + y0) * w + ix + x0) * 4, j = i + w * 4, k = y * W + x;
      for (let c = 0; c < 3; c++) M[k * 3 + c] = (cur[i + c] * (1 - fx) + cur[i + 4 + c] * fx) * (1 - fy) + (cur[j + c] * (1 - fx) + cur[j + 4 + c] * fx) * fy;
      G[k] = (M[k * 3] + 2 * M[k * 3 + 1] + M[k * 3 + 2]) / 4;
    }
    const f = rows(G);
    for (let y = 0; y < H; y++) { const g = f(y); for (let x = 0; x < W; x++) { const k = (y * W + x) * 3, i = ((y + y0) * w + x + x0) * 4; for (let c = 0; c < 3; c++) out[i + c] = M[k + c] * g; } }
    return out;
  }

  evaluate(cur) {
    if (!this.ref) { this.ref = this.empty = cur; return { type: 'ready' }; }
    cur = this.align(cur);
    const s2 = this.s ** 2, min = 130 * s2, max = 9500 * s2;
    if (this.darts) {
      const e = this.diff(cur, this.empty);
      let gone = 0; for (const k of this.marks) if (!e.mask[k]) gone++;
      // leer, wenn an allen Pfeilstellen wieder das nackte Board zu sehen ist; etwas Restunruhe ist erlaubt
      if (e.count < min * 0.8 || (gone > 0.9 * this.marks.length && e.count < min * 5)) {
        this.ref = this.empty = cur; this.darts = 0; this.marks = []; this.big = 0;
        return { type: 'takeout' };
      }
    }
    const d = this.diff(cur, this.ref);
    if (d.count > max) {
      if (++this.big < 4) return null;
      this.big = 0; // Referenz und gezählte Pfeile behalten, vielleicht steht nur jemand davor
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
    this.darts++; for (const k of blob) this.marks.push(k);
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
      const i = k * 4 + 1, edge = Math.abs(b[i + 4] - b[i - 4]) + Math.abs(b[i + this.w * 4] - b[i - this.w * 4]);
      if (this.delta(a, b, k * 4, g) > 26 + 0.22 * edge && // an Drähten etwas toleranter
         !this.shadow(a, b, k * 4, g)) { mask[k] = 1; count++; }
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

  // Spitze suchen: vom auffälligsten Teil (meist Flight) aus in Pfeilrichtung laufen, bis nichts mehr zu sehen ist.
  // Hier ohne Schattenfilter, denn ein graues Barrel auf überstrahltem Weiß sieht genau wie ein Schatten aus.
  tip(blob, cur, g) {
    const { w, h, s, ref } = this, A = axis(blob, w), pad = Math.ceil(170 * s);
    const X0 = Math.max(2, Math.floor(A.mx - pad)), X1 = Math.min(w - 3, Math.ceil(A.mx + pad)), Y0 = Math.max(2, Math.floor(A.my - pad)), Y1 = Math.min(h - 3, Math.ceil(A.my + pad)), W = X1 - X0 + 1;
    const D = new Float32Array(W * (Y1 - Y0 + 1)), Z = new Uint8Array(D.length); // Unterschied; Z = könnte Schatten sein
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
      const i = (y * w + x) * 4, c = i + 1, edge = Math.abs(ref[c + 4] - ref[c - 4]) + Math.abs(ref[c + w * 4] - ref[c - w * 4]);
      D[(y - Y0) * W + x - X0] = Math.max(0, Math.min(40, this.delta(cur, ref, i, g) - 7 - 0.2 * edge));
      // auf überstrahltem Weiß zeichnet sich kein Schatten ab, dort ist Graues der Pfeil
      if (Math.min(ref[i], ref[i + 1], ref[i + 2]) < 236 && this.shadow(cur, ref, i, g, 0.2)) Z[(y - Y0) * W + x - X0] = 1;
    }
    const at = (x, y) => { x = Math.round(x) - X0; y = Math.round(y) - Y0; return x < 0 || y < 0 || x >= W || y > Y1 - Y0 ? 0 : D[y * W + x]; };
    // Fußpunkt und Richtung aus der Kameralage
    let [bx, by] = project(this.inv, A.mx, A.my);
    for (let k = 0; k < 6; k++) { const a = project(this.inv, ...this.out(bx, by, 100)), c = project(this.inv, A.mx, A.my); bx += c[0] - a[0]; by += c[1] - a[1]; }
    const p0 = this.out(bx, by, 0), p1 = this.out(bx, by, 150), len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1, base = Math.atan2(p0[1] - p1[1], p0[0] - p1[0]);
    const reach = Math.min(1.25 * len, pad), side = Math.max(3, 6.5 * s);
    let best = null;
    const smooth = (x, y) => { x -= X0; y -= Y0; const a = Math.floor(x), b = Math.floor(y); if (a < 0 || b < 0 || a >= W - 1 || b >= Y1 - Y0) return 0; const u = x - a, v = y - b, k = b * W + a; return (D[k] * (1 - u) + D[k + 1] * u) * (1 - v) + (D[k + W] * (1 - u) + D[k + W + 1] * u) * v; };
    const scan = (d0, d1, dd, o0, o1, od, at) => { for (let da = d0; da <= d1; da += dd) {
      const th = base + da * Math.PI / 180, ux = Math.cos(th), uy = Math.sin(th);
      for (let o = o0; o <= o1; o += od) {
        let sum = 0, end = 0, gap = 0, run = 0, score = 0, first = null;
        const ox = A.mx - uy * o, oy = A.my + ux * o;
        for (let t = -0.3 * len; t < reach; t++) {
          const x = ox + ux * t, y = oy + uy * t;
          const c = (at(x, y) * 2 + at(x - uy, y + ux) + at(x + uy, y - ux)) / 4, b = Math.min(at(x - uy * side, y + ux * side), at(x + uy * side, y - ux * side));
          sum += Math.min(c, 22) - 0.6 * Math.min(b, 22);
          if (c > 3.5) { run++; if (run >= 4 * s) {
            if (first === null) first = t - run;
            // ein unsichtbarer Schaft darf eine große Lücke lassen, hinter einem schon vollständigen Pfeil kommt aber nichts mehr
            if (t - first < 1.35 * len && gap < (end - first > 0.85 * len ? 9 : 55) * s) { end = t; score = sum; gap = 0; }
          } } else { gap++; if (gap > 2) run = 0; }
        }
        score -= 0.12 * Math.abs(da) * s; // im Zweifel die erwartete Richtung
        if (!best || score > best.score) best = { score, end, ox, oy, ux, uy, da, o };
      }
    } };
    scan(-30, 30, 1.5, -10 * s, 10 * s, 1, at);
    if (best) { const { da, o } = best; best = null; scan(da - 1.5, da + 1.5, 0.3, o - 1.5, o + 1.5, 0.5, smooth); } // fein nachstellen
    if (!best || best.score < 60 * s) return null;
    // Hinter der Spitze kann in gleicher Richtung der Schatten weiterlaufen. Ist der Pfeil ohne schattenartige
    // Stellen schon lang genug, endet er dort; sonst gehört Graues dazu, aber nur bis zur üblichen Länge.
    const { ox, oy, ux, uy } = best, zat = (x, y) => { x = Math.round(x) - X0; y = Math.round(y) - Y0; return x >= 0 && y >= 0 && x < W && y <= Y1 - Y0 && Z[y * W + x]; };
    let from = null, solid = null, run = 0, hard = 0;
    for (let t = -0.45 * len; t <= best.end; t++) {
      const x = ox + ux * t, y = oy + uy * t, on = (at(x, y) * 2 + at(x - uy, y + ux) + at(x + uy, y - ux)) / 4 > 3.5;
      run = on ? run + 1 : 0; if (from === null && run >= 4 * s) from = t - run + 1;
      const real = on && [0, -1, 1].some(o => at(x - uy * o, y + ux * o) > 3.5 && !zat(x - uy * o, y + ux * o));
      hard = real ? hard + 1 : 0; if (hard >= 3) solid = t;
    }
    let end = best.end;
    if (from !== null) {
      if (solid !== null && solid - from > 0.8 * len) end = solid;
      else end = Math.min(end, from + 1.3 * len);
    }
    this.info = { len: (best.end - from) / len, solid: (solid - from) / len };
    // seitlich genau: Schwerpunkt quer zum Pfeil auf den letzten Zentimetern, als Gerade bis zur Spitze verlängert
    let n = 0, mt = 0, mq = 0; const P = [];
    for (let t = end - 32 * s; t <= end; t++) {
      let m = 0, q = 0; for (let o = -4; o <= 4; o += 0.5) { const v = smooth(ox + ux * t - uy * o, oy + uy * t + ux * o); m += v; q += v * o; }
      if (m > 20) { const k = Math.min(m, 120); P.push([t, q / m, k]); n += k; mt += k * t; mq += k * q / m; }
    }
    let shift = 0;
    if (P.length > 6) { mt /= n; mq /= n; let a = 0, b = 0; for (const [t, q, k] of P) { a += k * (t - mt) * (q - mq); b += k * (t - mt) ** 2; } shift = Math.max(-2.5, Math.min(2.5, mq + a / b * (end - mt))); }
    return [ox + ux * end - uy * shift, oy + uy * end + ux * shift];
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
