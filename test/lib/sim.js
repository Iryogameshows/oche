// Künstliche Kamera: rendert Board, Pfeile, Schatten, Rauschen in echter Perspektive.
import { ORDER, CAL, homography, project } from '../../app/js/board.js';
export function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const CREAM = [214, 196, 150], BLACK = [30, 28, 27], RED = [186, 38, 40], GREEN = [22, 112, 62];
const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };

export function camera(w, h, pos, f = 0.85) { // pos in mm, z>0 = vor dem Board
  const F = f * Math.max(w, h), z = unit(pos.map(v => -v)), x = unit(cross(z, [0, 1, 0])), y = cross(x, z);
  const P = p => { const d = sub(p, pos), Z = dot(d, z); return [F * dot(d, x) / Z + w / 2, F * dot(d, y) / Z + h / 2]; };
  return { w, h, P, pts: CAL.map(([a, b]) => P([a, b, 0])) };
}
export function board(cam) {
  const { w, h, pts } = cam, inv = homography(pts, CAL), img = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (const [ox, oy] of [[-.25, -.25], [.25, .25]]) {
    const [u, v] = project(inv, x + ox, y + oy), r = Math.hypot(u, v);
    const a = (Math.atan2(u, -v) * 180 / Math.PI + 369) % 360, i = Math.floor(a / 18) % 20, off = Math.min(a % 18, 18 - a % 18) * Math.PI / 180 * r;
    let c = r > 226 ? [120, 108, 96] : r > 170 ? BLACK : r < 6.35 ? RED : r < 15.9 ? GREEN
      : (r > 162 || (r > 99 && r < 107)) ? (i % 2 ? GREEN : RED) : (i % 2 ? CREAM : BLACK);
    if (r < 171 && ((r > 16 && off < .7) || [15.9, 99, 107, 162, 170].some(q => Math.abs(r - q) < .7))) c = [150, 150, 150];
    for (let k = 0; k < 3; k++) img[(y * w + x) * 3 + k] += c[k] / 2;
  }
  return img;
}
function quad(img, w, h, p, col, mul) {
  const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(h - 1, Math.max(...ys)); y++)
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(w - 1, Math.max(...xs)); x++) {
      let pos = 0, neg = 0;
      p.forEach((a, i) => { const b = p[(i + 1) % p.length], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (c > 0) pos++; else if (c < 0) neg++; });
      if (pos && neg) continue;
      const k = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) img[k + c] = mul ? img[k + c] * mul : col[c];
    }
}
export function addDart(img, cam, d) { // d: {x,y, lean:[dx,dy], flight:[r,g,b]}
  const { w, h, P } = cam, ax = unit([d.lean[0], d.lean[1], 1]);
  const at = t => [d.x + ax[0] * t, d.y + ax[1] * t, ax[2] * t];
  const seg = (a, b, wa, wb, col, map = P, mul) => {
    const A = map(at(a)), B = map(at(b)), n = unit([-(B[1] - A[1]), B[0] - A[0], 0]);
    const px = (t, mm) => { const q = at(t), s = P(q), s2 = P([q[0], q[1] + 1, q[2]]), s3 = P([q[0] + 1, q[1], q[2]]); return mm / 2 * Math.max(Math.hypot(s2[0] - s[0], s2[1] - s[1]), Math.hypot(s3[0] - s[0], s3[1] - s[1])); };
    const u = px(a, wa), v = px(b, wb);
    quad(img, w, h, [[A[0] + n[0] * u, A[1] + n[1] * u], [B[0] + n[0] * v, B[1] + n[1] * v], [B[0] - n[0] * v, B[1] - n[1] * v], [A[0] - n[0] * u, A[1] - n[1] * u]], col, mul);
  };
  if (d.shadow) { const S = p => P([p[0] + d.shadow[0] * p[2], p[1] + d.shadow[1] * p[2], 0]); seg(0, 30, 2.3, 2.3, null, S, .68); seg(30, 110, 7, 6, null, S, .68); seg(110, 150, 30, 30, null, S, .68); }
  seg(0, 27, 2, 2.4, [165, 165, 170]); seg(27, 78, 6.5, 7, [104, 102, 106]); seg(78, 112, 5, 5, [40, 40, 46]);
  const e1 = unit(cross(ax, [0.4, 1, 0])), e2 = cross(ax, e1), up = (t, e, m) => { const q = at(t); return P(q.map((v, i) => v + e[i] * m)); };
  for (const [e, k] of [[e1, 1], [e2, .8]]) quad(img, w, h, [up(108, e, 0), up(120, e, 18), up(150, e, 18), up(150, e, -18), up(120, e, -18)], d.flight.map(v => v * k));
}
// Rauschen einmal vorberechnen und je Bild an zufälliger Stelle beginnen (viel schneller, gleiche Verteilung)
let table;
export function frame(img, rand, noise = 4, gain = 1) {
  if (!table) { const q = rng(99); table = Float32Array.from({ length: 1 << 20 }, () => (q() + q() + q() - 1.5) * 2); }
  const n = img.length / 3, out = new Uint8ClampedArray(n * 4); let k = Math.floor(rand() * table.length);
  for (let i = 0; i < n; i++) { for (let c = 0; c < 3; c++) out[i * 4 + c] = img[i * 3 + c] * gain + table[k++ & 1048575] * noise; out[i * 4 + 3] = 255; }
  return out;
}

// Eine Stahlspitze (2,3 mm) kann nicht im Draht (1,4 mm) stecken: Abstand zur Drahtmitte mindestens 1,9 mm
export function throwAt(rand, max) {
  for (;;) {
    const a = rand() * 6.283, r = max * Math.sqrt(rand()), x = r * Math.cos(a), y = r * Math.sin(a);
    const deg = (Math.atan2(x, -y) * 180 / Math.PI + 369) % 18, spoke = Math.min(deg, 18 - deg) * Math.PI / 180 * r;
    if ([6.35, 15.9, 99, 107, 162, 170].every(q => Math.abs(q - r) >= 1.9) && (r < 15.9 || r > 170 || spoke >= 1.9)) return [x, y];
  }
}
