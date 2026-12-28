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

// Wo liegen Triple- und Doppelring auf diesem Board wirklich? Kanten der farbigen Bänder, rundum gemittelt (mm)
const NORM = [R.t0, R.t1, R.d0, R.d1];
export function ringRadii(px, w, h, H) {
  const out = [];
  for (const [r0, r1, a, b] of [[91, 115, R.t0, R.t1], [153, 179, R.d0, R.d1]]) {
    const p = []; let top = 0, at = 0;
    for (let r = r0; r <= r1; r += 0.5) {
      let sum = 0, n = 0;
      for (let k = 0; k < 20; k++) for (let o = -6; o <= 6; o += 2) {
        const [x, y] = project(H, ...polar(r, k * 18 + o)), X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y;
        if (X < 0 || Y < 0 || X > w - 2 || Y > h - 2) continue;
        const i = (Y * w + X) * 4, j = i + w * 4; n++;
        sum += Math.abs((redGreen(px, i) * (1 - u) + redGreen(px, i + 4) * u) * (1 - v) + (redGreen(px, j) * (1 - u) + redGreen(px, j + 4) * u) * v);
      }
      const m = n > 70 ? sum / n : 0; if (m > top) { top = m; at = p.length; } p.push(m);
    }
    let i = at, j = at; while (i > 0 && p[i] > top / 2) i--; while (j < p.length - 1 && p[j] > top / 2) j++;
    const lo = r0 + (i + (top / 2 - p[i]) / (p[i + 1] - p[i])) / 2, hi = r0 + (j - (top / 2 - p[j]) / (p[j - 1] - p[j])) / 2;
    const mid = (lo + hi) / 2 - (a + b) / 2, ok = top > 0.2 && Math.abs(mid) < 3 && hi - lo > 5 && hi - lo < 13;
    out.push(a + (ok ? mid : 0), b + (ok ? mid : 0));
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
  reset() { this.ref = this.empty = this.prev = null; this.darts = 0; this.marks = []; this.tips = []; this.rings = null; this.wait = null; this.blind = 0; this.stable = 0; this.calm = 0; this.big = 0; }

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
    if (first || moved > Math.max(6, cur.length * 0.001)) this.stable = 0; else this.stable++;
    const due = this.wait ? ++this.wait.age >= 2 && this.motion < 0.012 : this.stable === 2 || (this.stable && this.stable % 10 === 0) || this.calm >= 12; // schont Akku und langsame Handys
    this.note = null; // Grund, falls ein Unterschied nicht gezählt wird (nur für „Bild sichern“)
    if (!due) return null;
    if (!this.stable) this.calm = 0;
    const r = this.inspect(blur(px, this.w, this.h)), e = r?.event, old = this.wait?.seen || [];
    this.wait = null;
    if (!e || e.type === 'ready' || e.type === 'disturbed') { r?.commit(); return e || null; }
    // Pfeil und Ziehen zählen erst, wenn ein zweites Bild dasselbe zeigt. Ein Pfeil im Flug oder eine Hand ist dann schon woanders.
    // Sind sich zwei Bilder uneinig, entscheidet das nächste.
    if (!old.some(o => o.type === e.type && (!e.tip || Math.hypot(e.tip[0] - o.tip[0], e.tip[1] - o.tip[1]) < 5 * this.s))) { if (old.length) this.note = 'zwei Bilder uneinig'; this.wait = { age: 0, seen: [...old, e].slice(-3) }; return null; }
    r.commit();
    return e.type === 'moved' ? null : e;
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

  // Einmal auswerten und sofort übernehmen (ohne Bestätigung durch ein zweites Bild)
  evaluate(cur) { const r = this.inspect(cur); r?.commit?.(); return r?.event || null; }

  // Nur nachsehen. Erst commit() ändert den gemerkten Stand; so kann process() auf ein zweites, gleiches Ergebnis warten.
  inspect(cur) {
    if (!this.ref) return { event: { type: 'ready' }, commit: () => { this.ref = this.empty = cur; this.rings = ringRadii(cur, this.w, this.h, this.H); } };
    cur = this.align(cur);
    const s2 = this.s ** 2, min = 130 * s2, max = 9500 * s2;
    if (this.darts) {
      const e = this.diff(cur, this.empty);
      let gone = 0; for (const k of this.marks) if (!e.mask[k]) gone++;
      // leer, wenn an allen Pfeilstellen wieder das nackte Board zu sehen ist; etwas Restunruhe ist erlaubt
      const clean = e.count < min * 0.8;
      if (clean || (gone > 0.9 * this.marks.length && e.count < min * 5)) return { event: { type: 'takeout' }, commit: () => {
        if (clean) this.renew(cur); else this.ref = this.empty; // ist noch eine Hand im Bild, gilt weiter das alte leere Board
        this.darts = 0; this.marks = []; this.tips = []; this.big = 0; this.blind = 0;
      } };
    }
    const d = this.diff(cur, this.ref);
    if (d.count > max) this.note = 'zu viel verändert';
    if (d.count > max) return { commit: () => 0, event: ++this.big < 4 ? null : (this.big = 0, { type: 'disturbed' }) }; // Stand behalten, vielleicht steht nur jemand davor
    this.big = 0;
    if (d.count < min * 0.5) {
      // Langsame Lichtänderung mitnehmen, aber nur wenn nötig: jedes Übernehmen verschiebt das Bild um Bruchteile eines Pixels
      if (!this.darts && (d.count > min * 0.1 || d.g.some(v => Math.abs(v - 1) > 0.03))) this.renew(cur);
      return null;
    }
    const comps = this.comps(d.mask), blob = this.blob(comps);
    if (!blob || blob.length < min) { this.note = 'Unterschied zu klein'; return null; }
    const tip = this.tip(blob, cur, d.g);
    // Echte Pfeile zeigen mindestens 60 % der erwarteten Länge. Kürzeres ist ein Reflex, eine Fingerspitze oder ein nur halb erkannter Pfeil.
    const short = tip && this.info.len < 0.5;
    if (this.darts) {
      const g = this.gain(cur, this.empty);
      let same = 0;
      for (const i of blob) if (this.delta(cur, this.empty, i * 4, g) < 22) same++;
      same /= blob.length;
      // Ein Pfeil wurde herausgezogen, oder ein steckender hat sich nur bewegt (angestoßen, Flight verdreht)
      const known = tip && this.tips.some(q => Math.hypot(q[0] - tip[0], q[1] - tip[1]) < 10 * this.s);
      if (same > 0.6 || (known && same > 0.25)) return { event: { type: 'moved' }, commit: () => { this.ref = cur; this.note = 'als bewegter Pfeil gewertet'; } };
    }
    if (!tip || short) this.note = short ? 'zu kurz für einen Pfeil' : 'keine Spitze gefunden';
    if (!tip || short) return { event: null, commit: () => { if (++this.blind > 4) { this.ref = cur; this.blind = 0; } } };
    // Liegt noch ein zweiter Pfeil im Bild (kurz hintereinander geworfen), bleibt er als Unterschied stehen und kommt danach dran
    const rest = [];
    for (const c of comps) if (c.length >= min && !blob.has.has(c)) { const q = this.tip(c, cur, d.g); if (q && Math.hypot(q[0] - tip[0], q[1] - tip[1]) > 20 * this.s) rest.push(c); }
    const [x, y] = this.mm(...tip);
    return { event: { type: 'dart', x, y, tip, ...scoreAt(x, y) }, commit: () => {
      const old = this.ref; this.ref = cur; this.blind = 0;
      if (rest.length) {
        this.ref = cur.slice(); const p = Math.ceil(3 * this.s);
        for (const c of rest) for (const k of c) for (let v = -p; v <= p; v++) { const a = (k + v * this.w - p) * 4; this.ref.set(old.subarray(a, a + (2 * p + 1) * 4), a); }
      }
      this.darts++; this.tips.push(tip); for (const k of blob) this.marks.push(k);
    } };
  }

  // Bildpunkt in Millimeter; die Ringe liegen je nach Board etwas anders als in der Norm, das wird ausgeglichen
  mm(px, py) {
    const [x, y] = project(this.inv, px, py), r = Math.hypot(x, y), a = [0, R.outer, ...(this.rings || NORM), R.edge], b = [0, R.outer, ...NORM, R.edge];
    let i = 1; while (i < a.length - 1 && r > a[i]) i++;
    const q = r > R.edge ? r : b[i - 1] + (r - a[i - 1]) / (a[i] - a[i - 1]) * (b[i] - b[i - 1]);
    return r ? [x * q / r, y * q / r] : [x, y];
  }

  // Neues Bild vom leeren Board übernehmen und das Raster sanft nachführen, damit nichts wegwandert
  renew(cur) {
    this.ref = this.empty = cur;
    const pts = CAL.map(p => project(this.H, ...p)), n = refine(cur, this.w, this.h, pts);
    if (n.score > 0.2 && n.pts.every((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]) < 4 * this.s)) {
      const q = pts.map((p, i) => p.map((v, k) => v + 0.4 * (n.pts[i][k] - v)));
      this.H = homography(CAL, q); this.inv = homography(q, CAL); this.pose();
    }
    this.rings = ringRadii(cur, this.w, this.h, this.H);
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

  // Zusammenhängende Flächen, größte zuerst; kleine Lücken werden überbrückt
  comps(mask) {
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
    return comps.sort((a, b) => b.length - a.length);
  }
  // Größte Fläche samt aller Teile auf derselben Achse
  blob(comps) {
    if (!comps.length) return null;
    const { w } = this, has = new Set([comps[0]]);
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
      if (along < reach * 1.3 + 15 * this.s && off < 8 * this.s + 0.32 * along) { main = main.concat(c); has.add(c); }
    }
    main.has = has;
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
    // ein kurzer, blasser Fleck hinter einer Lücke ist Bildrauschen, keine Nadel
    let end = best.end, last = 0;
    for (let t = end, off = 0, n = 0, sum = 0; t > end - 14 * s; t--) {
      const x = ox + ux * t, y = oy + uy * t;
      const c = (at(x, y) * 2 + at(x - uy, y + ux) + at(x + uy, y - ux)) / 4;
      if (c > 3.5) { if (off >= 2) { if (n < 5 * s && sum / n < 10) last = t; break; } n++; sum += c; off = 0; } else if (n) off++;
    }
    if (last) { end = best.end = last; if (solid > end) solid = end; }
    if (from !== null) {
      if (solid !== null && solid - from > 0.8 * len) {
        // kurz und ganz blass dahinter ist kein Schatten, sondern die dünne Nadel
        let sum = 0, n = 0; for (let t = solid + 4; t <= end; t++, n++) sum += at(ox + ux * t, oy + uy * t);
        if (end - solid > 0.2 * len || (n && sum / n > 9)) end = solid;
      }
      else end = Math.min(end, from + 1.3 * len);
    }
    // Blasse Stahlnadel auf dunklem Feld: heller als das Board davor (ein Schatten ist nie heller). Über die ganze Länge
    // aufsummiert hebt sie sich vom Rauschen ab, auch wenn jeder einzelne Punkt zu schwach wäre.
    const lum = (p, x, y, k) => { const X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y; let m = 0; if (X < 1 || Y < 1 || X > w - 3 || Y > h - 3) return 0;
      for (let c = 0; c < 3; c++) { const i = (Y * w + X) * 4 + c, j = i + w * 4; m += ((p[i] * (1 - u) + p[i + 4] * u) * (1 - v) + (p[j] * (1 - u) + p[j + 4] * u) * v) * k[c] / 3; } return m; };
    const one = [1, 1, 1], bright = (t, q) => { const x = ox + ux * t - uy * q, y = oy + uy * t + ux * q; return lum(cur, x, y, one) - lum(ref, x, y, g); };
    let more = { sum: 0, t: end };
    for (const q0 of [-1.5, -0.5, 0.5, 1.5]) for (const lean of [-0.12, 0, 0.12]) {
      let sum = 0;
      for (let t = end + 1; t <= end + 0.2 * len; t++) {
        const q = q0 + lean * (t - end), x = ox + ux * t - uy * q, y = oy + uy * t + ux * q;
        if (lum(ref, x, y, g) < 185) { const m = (bright(t, q - 0.5) + bright(t, q + 0.5)) / 2; sum += Math.max(-10, Math.min(14, m, m - Math.max(0, (bright(t, q - 4) + bright(t, q + 4)) / 2))) - 3; }
        if (sum > more.sum) more = { sum, t, q };
      }
    }
    if (more.sum > 12 * s) end = more.t;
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
