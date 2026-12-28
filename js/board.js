// Board-Geometrie in Millimetern: Ursprung = Bull, x nach rechts, y nach unten.
export const ORDER = [20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
export const R = { bull: 6.35, outer: 15.9, t0: 99, t1: 107, d0: 162, d1: 170, edge: 225 };
const rad = d => d * Math.PI / 180;
export const polar = (r, deg) => [r * Math.sin(rad(deg)), -r * Math.cos(rad(deg))];

export function scoreAt(x, y) {
  const r = Math.hypot(x, y);
  if (r <= R.bull) return { n: 25, m: 2 };
  if (r <= R.outer) return { n: 25, m: 1 };
  if (r > R.d1) return { n: 0, m: 0 };
  const deg = (Math.atan2(x, -y) * 180 / Math.PI + 360 + 9) % 360;
  const n = ORDER[Math.floor(deg / 18) % 20];
  const m = r >= R.d0 ? 2 : r >= R.t0 && r <= R.t1 ? 3 : 1;
  return { n, m };
}
// Mittelpunkt eines Feldes, für von Hand eingegebene Pfeile
export function centerOf(n, m) {
  if (!n) return polar(195, 45);
  if (n === 25) return m === 2 ? [0, 0] : [0, 11];
  return polar(m === 3 ? 103 : m === 2 ? 166 : 135, ORDER.indexOf(n) * 18);
}
export const points = d => d.n * d.m;
export const label = d => !d.n ? '0' : d.n === 25 ? (d.m === 2 ? 'Bull' : '25') : ['', '', 'D', 'T'][d.m] + d.n;

// Kalibrierpunkte: Außenkante des Doppelrings an den Drähten 20|1, 6|10, 3|19, 11|14
export const CAL = [9, 99, 189, 279].map(a => polar(R.d1, a));
export const CAL_NAMES = ['20 | 1', '6 | 10', '3 | 19', '11 | 14'];

export function homography(src, dst) {
  const M = [];
  src.forEach(([x, y], i) => {
    const [u, v] = dst[i];
    M.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 8; r++) if (r !== c) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 9; k++) M[r][k] -= f * M[c][k];
    }
  }
  return [...M.map((r, i) => r[8] / r[i]), 1];
}
export const project = (H, x, y) => {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
};
// Vier Punkte müssen ein konvexes, im Uhrzeigersinn laufendes Viereck bilden
export const validQuad = p => p.every((a, i) => {
  const b = p[(i + 1) % 4], c = p[(i + 2) % 4];
  return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 400;
});
