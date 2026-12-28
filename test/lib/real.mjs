// Realistischere Messung: node test/lib/real.mjs <ansicht> <seed> <störung>
import { Detector } from '../../app/js/vision.js'; import { scoreAt } from '../../app/js/board.js';
import { camera, board, addDart, frame, rng } from './sim.js'; import { views } from './vision.js';
const [v, seed, kind = 'alles'] = process.argv.slice(2), on = k => kind === k || kind === 'alles';
const W = 960, H = 720, r = rng(+seed), cam = camera(W, H, views[v]), bg = board(cam), n = s => (r() + r() + r() - 1.5) * s;
const cols = [[225, 225, 225], [30, 60, 190], [20, 20, 22], [200, 30, 40], [240, 200, 20]];
function shoot(img, sx, sy, gain, t) { // Verschiebung bilinear, Helligkeit, 50-Hz-Streifen
  const o = new Float32Array(img.length), ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
  for (let y = 0; y < H; y++) { const b = gain * (on('flackern') ? 1 + .035 * Math.sin(y / 70 + t * 1.9) : 1), y0 = Math.min(H - 2, Math.max(0, y + iy));
    for (let x = 0; x < W; x++) { const x0 = Math.min(W - 2, Math.max(0, x + ix)), a = (y0 * W + x0) * 3, k = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) o[k + c] = b * ((img[a + c] * (1 - fx) + img[a + 3 + c] * fx) * (1 - fy) + (img[a + W * 3 + c] * (1 - fx) + img[a + W * 3 + 3 + c] * fx) * fy); } }
  return frame(o, r, on('rauschen') ? 7 : 4);
}
const det = new Detector(W, H, cam.pts); let t = 0, px = 0, py = 0, g = 1; const ev = {};
const feed = (img, k) => { const out = []; for (let i = 0; i < k; i++) { t++; const e = det.process(shoot(img, px + (on('wackeln') ? n(.25) : 0), py + (on('wackeln') ? n(.25) : 0), g, t)); if (e) { ev[e.type] = (ev[e.type] || 0) + 1; out.push(e); } } return out; };
const move = () => { if (on('wackeln')) { px = n(1.6); py = n(1.6); } if (on('licht')) g = 1 + n(.08); };
feed(bg, 8); let N = 0, one = 0, ok = 0, none = 0, take = 0; const T = 5;
for (let k = 0; k < T; k++) { let img = bg;
  for (let i = 0; i < 3; i++) { const a = r() * 6.283, q = 165 * Math.sqrt(r()), d = { x: q * Math.cos(a), y: q * Math.sin(a), lean: [(r() - .5) * .3, (r() - .5) * .3 - .08], flight: cols[Math.floor(r() * 5)], shadow: [.35, .5] };
    img = img.slice(); addDart(img, cam, d); move(); const e = feed(img, 9).filter(e => e.type === 'dart'), w = scoreAt(d.x, d.y); N++;
    if (!e.length) none++; if (e.length === 1) { one++; if (e[0].n === w.n && e[0].m === w.m) ok++; } }
  const hand = img.slice(); for (let y = 200; y < H; y++) for (let x = 300; x < 700; x++) for (let c = 0; c < 3; c++) hand[(y * W + x) * 3 + c] = [190, 140, 115][c];
  feed(hand, 3); move(); if (feed(bg, 10).some(e => e.type === 'takeout')) take++; }
console.log(`${kind.padEnd(9)} ${v.padEnd(6)} richtig ${ok}/${N}, verpasst ${none}, gezogen ${take}/${T}, ${JSON.stringify(ev)}`);
