// Board ohne Hilfe finden: rot-grünen Doppelring suchen, Ellipse einpassen, Lage über das Bull bestimmen.
// Ergebnis: { ok:true, pts } oder { ok:false, code } mit dem Grund für eine Anweisung.
import { CAL, R, project, homography, validQuad, polar } from './board.js';
import { redGreen, ringScore } from './vision.js';

// Erst strenge Farbgrenze (warmes Licht macht auch Weiß rötlich), dann eine lockere für überstrahlte Bilder
export function locate(px, w, h) {
  const a = find(px, w, h, 0.62); if (a.ok) return a;
  const b = find(px, w, h, 0.42); return b.ok || a.code === 'unclear' || a.code === 'none' ? b : a;
}
function find(px, w, h, red) {
  const n = w * h, mask = new Uint8Array(n);
  let light = 0;
  for (let k = 0; k < n; k++) {
    const i = k * 4; light += px[i + 1];
    const c = redGreen(px, i);
    if (px[i] + px[i + 1] > 36) mask[k] = c > red ? 1 : c < -0.3 ? 2 : 0;
  }
  const comps = components(mask, w, h), size = c => Math.max(c.x1 - c.x0, c.y1 - c.y0);
  const rings = comps.filter(c => c.red > 0.15 * c.px.length && c.red < 0.85 * c.px.length && size(c) > 0.1 * Math.min(w, h)).sort((a, b) => size(b) - size(a));
  const dark = light / n < 28;
  if (!rings.length) return { ok: false, code: dark ? 'dark' : 'none' };

  // Am Rand abgeschnitten?
  const edge = c => ({ left: c.x0 < 3, right: c.x1 > w - 4, top: c.y0 < 3, bottom: c.y1 > h - 4 });
  let best = null;
  for (const ring of rings.slice(0, 3)) {
    const cut = Object.values(edge(ring)).some(Boolean);
    const fit = !cut && ellipse(ring, w);
    if (!fit) continue;
    const bull = findBull(comps, fit, ring);
    for (const radius of [R.d1, R.t1]) for (const c of bull ? [bull, null] : [null]) {
      const r = orient(px, w, h, fit, c, radius);
      if (r && (!best || r.score > best.score)) best = r;
    }
  }
  if (best && best.score > 0.2) {
    const H = homography(CAL, best.pts), rim = Array.from({ length: 24 }, (_, i) => project(H, ...polar(182, i * 15)));
    const out = { left: rim.some(p => p[0] < 0), right: rim.some(p => p[0] > w), top: rim.some(p => p[1] < 0), bottom: rim.some(p => p[1] > h) };
    const span = c => (Math.max(...rim.map(p => p[c])) - Math.min(...rim.map(p => p[c]))) / (c ? h : w);
    if (Object.values(out).some(Boolean) && Math.max(span(0), span(1)) > 0.9) return { ok: false, code: 'close' };
    if (Object.values(out).some(Boolean)) return { ok: false, code: cutCode(out) };
    return { ok: true, ...best };
  }
  // nur noch der Triple-Ring im Bild
  if (best && best.score > 0.1 && best.pts.some(([x, y]) => x < 0 || y < 0 || x > w || y > h)) return { ok: false, code: 'close' };
  const big = rings[0], cut = edge(big);
  // angeschnitten und trotzdem fast bildfüllend: hilft nur Abstand
  if (Object.values(cut).some(Boolean) && (big.y1 - big.y0 > 0.85 * h || big.x1 - big.x0 > 0.85 * w)) return { ok: false, code: 'close' };
  // Ringstücke reichen zusammen fast über das ganze Bild (auch wenn nur noch der Triple-Ring ganz zu sehen ist)
  const lo = k => Math.min(...rings.map(c => c[k])), hi = k => Math.max(...rings.map(c => c[k]));
  if (hi('y1') - lo('y0') > 0.92 * h || hi('x1') - lo('x0') > 0.92 * w) return { ok: false, code: 'close' };
  if (size(rings[0]) > 0.25 * Math.min(w, h) && Object.values(cut).some(Boolean)) return { ok: false, code: cutCode(cut) };
  return { ok: false, code: dark ? 'dark' : 'unclear' };
}
const cutCode = c => (c.left && c.right) || (c.top && c.bottom) ? 'close' : c.top ? 'top' : c.bottom ? 'bottom' : c.left ? 'left' : 'right';

function components(mask, w, h) { // Lücken bis 4 Pixel (Drähte) überbrücken
  const seen = new Uint8Array(mask.length), out = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const px = [s], c = { px, red: 0, x0: w, x1: 0, y0: h, y1: 0 }; seen[s] = 1;
    for (let q = 0; q < px.length; q++) {
      const k = px[q], x = k % w, y = (k / w) | 0;
      if (mask[k] === 1) c.red++;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let ny = Math.max(0, y - 4); ny <= Math.min(h - 1, y + 4); ny++) for (let nx = Math.max(0, x - 4); nx <= Math.min(w - 1, x + 4); nx++) {
        const m = ny * w + nx;
        if (mask[m] && !seen[m]) { seen[m] = 1; px.push(m); }
      }
    }
    if (px.length > 12) out.push(c);
  }
  return out;
}

function ellipse(c, w) {
  const mx = (c.x0 + c.x1) / 2, my = (c.y0 + c.y1) / 2, s = Math.max(c.x1 - c.x0, c.y1 - c.y0) / 2, B = 120, far = Array(B).fill(null);
  for (const k of c.px) {
    const x = (k % w - mx) / s, y = (((k / w) | 0) - my) / s, r = Math.hypot(x, y), b = Math.floor((Math.atan2(y, x) / (2 * Math.PI) + 0.5) * B) % B;
    if (!far[b] || r > far[b][2]) far[b] = [x, y, r];
  }
  let pts = far.filter(Boolean);
  if (pts.length < B * 0.75) return null; // kein geschlossener Ring
  let q;
  for (let round = 0; round < 4; round++) {
    q = conic(pts); if (!q) return null;
    const keep = pts.filter(([x, y]) => Math.abs(q[0] * x * x + q[1] * x * y + q[2] * y * y + q[3] * x + q[4] * y - 1) < [0.3, 0.15, 0.08, 0.08][round]);
    if (keep.length < B * 0.5) return null;
    pts = keep;
  }
  const [a, b, d, e, f] = q, det = 4 * a * d - b * b;
  if (det <= 0) return null;
  const cx = (b * f - 2 * d * e) / det, cy = (b * e - 2 * a * f) / det, g = 1 + a * cx * cx + b * cx * cy + d * cy * cy;
  const t = Math.atan2(b, a - d) / 2, co = Math.cos(t), si = Math.sin(t);
  const l1 = (a * co * co + b * co * si + d * si * si) / g, l2 = (a * si * si - b * co * si + d * co * co) / g;
  if (l1 <= 0 || l2 <= 0) return null;
  const A = s / Math.sqrt(l1), Bb = s / Math.sqrt(l2);
  if (Math.min(A, Bb) / Math.max(A, Bb) < 0.3) return null;
  return { x: mx + cx * s, y: my + cy * s, a: A, b: Bb, t };
}
function conic(p) { // kleinste Quadrate: a x² + b xy + c y² + d x + e y = 1
  const M = Array.from({ length: 5 }, () => Array(6).fill(0));
  for (const [x, y] of p) { const v = [x * x, x * y, y * y, x, y, 1]; for (let i = 0; i < 5; i++) for (let j = 0; j < 6; j++) M[i][j] += v[i] * v[j]; }
  for (let c = 0; c < 5; c++) {
    let k = c; for (let r = c + 1; r < 5; r++) if (Math.abs(M[r][c]) > Math.abs(M[k][c])) k = r;
    if (Math.abs(M[k][c]) < 1e-9) return null;
    [M[c], M[k]] = [M[k], M[c]];
    for (let r = 0; r < 5; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let j = c; j < 6; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((r, i) => r[5] / r[i]);
}
function findBull(comps, e, ring) {
  let best = null, bd = 0.3 * Math.min(e.a, e.b);
  for (const c of comps) {
    if (c === ring || c.x1 - c.x0 > 0.32 * e.a || c.y1 - c.y0 > 0.32 * e.a) continue;
    const x = (c.x0 + c.x1) / 2, y = (c.y0 + c.y1) / 2, d = Math.hypot(x - e.x, y - e.y);
    if (d < bd) { bd = d; best = [x, y]; }
  }
  return best;
}

// Kreis -> Ellipse mit bekanntem Bild des Mittelpunkts ist bis auf die Drehung eindeutig.
// Rot/Grün legt sie bis auf 36° fest; genommen wird die Lage, bei der die 20 oben ist.
function orient(px, w, h, e, bull, radius) {
  const co = Math.cos(e.t), si = Math.sin(e.t);
  let u = 0, v = 0;
  if (bull) { const dx = bull[0] - e.x, dy = bull[1] - e.y; u = (dx * co + dy * si) / e.a; v = (dy * co - dx * si) / e.b; }
  const rho = Math.hypot(u, v), g = 1 / Math.sqrt(1 - rho * rho), c = rho ? u / rho : 1, s = rho ? v / rho : 0;
  const map = (x, y, rot) => {
    const X = (x * Math.cos(rot) - y * Math.sin(rot)) / radius, Y = (x * Math.sin(rot) + y * Math.cos(rot)) / radius;
    const p = X * c + Y * s, q = Y * c - X * s, W = g * (1 + rho * p), P = g * (p + rho) / W, Q = q / W;
    const U = P * c - Q * s, V = P * s + Q * c;
    return [e.x + U * e.a * co - V * e.b * si, e.y + U * e.a * si + V * e.b * co];
  };
  const at = rot => CAL.map(p => map(p[0], p[1], rot)), rad = Math.PI / 180;
  let best = null;
  for (let d = 0; d < 36; d += 2) { const pts = at(d * rad), score = ringScore(px, w, h, pts); if (!best || score > best.score) best = { score, d }; }
  let up = null;
  for (let k = 0; k < 10; k++) {
    const rot = (best.d + k * 36) * rad, a = map(0, -R.d1, rot), b = map(0, R.d1, rot), tilt = Math.abs(Math.atan2(a[0] - b[0], b[1] - a[1]));
    if (!up || tilt < up.tilt) up = { tilt, pts: at(rot) };
  }
  return validQuad(up.pts) ? { pts: up.pts, score: best.score } : null;
}
