import test from 'node:test'; import assert from 'node:assert/strict';
import { Detector } from '../../app/js/vision.js'; import { scoreAt } from '../../app/js/board.js';
import { camera, board, addDart, frame, rng } from './sim.js';
export const views = { rechts: [330, -120, 520], links: [-350, 60, 520], oben: [40, -400, 480], unten: [60, 380, 500] };
const flights = [[225, 225, 225], [30, 60, 190], [20, 20, 22], [200, 30, 40], [240, 200, 20]];
export function run(pos, seed, { turns = 12, shadow = true, jitter = 0 } = {}) {
  const r = rng(seed), cam = camera(960, 720, pos), bg = board(cam);
  const det = new Detector(960, 720, cam.pts.map(p => p.map(v => v + (r() - .5) * 2 * jitter)));
  const res = { n: 0, seen: 0, right: 0, err: [], takeout: 0, turns, wrong: [] };
  const feed = (img, k = 5) => { const o = []; for (let i = 0; i < k; i++) { const e = det.process(frame(img, r, 4, 1 + (r() - .5) * .02)); if (e) o.push(e); } return o; };
  feed(bg);
  for (let t = 0; t < turns; t++) {
    let img = bg.slice();
    for (let i = 0; i < 3; i++) {
      const a = r() * 6.283, q = 172 * Math.sqrt(r()), d = { x: q * Math.cos(a), y: q * Math.sin(a), lean: [(r() - .5) * .3, (r() - .5) * .3 - .08], flight: flights[Math.floor(r() * 5)], shadow: shadow ? [.35, .5] : null };
      img = img.slice(); addDart(img, cam, d);
      const e = feed(img).filter(e => e.type === 'dart'); res.n++;
      const want = scoreAt(d.x, d.y);
      if (e.length === 1) { res.seen++; const er = Math.hypot(e[0].x - d.x, e[0].y - d.y); res.err.push(er); if (e[0].n === want.n && e[0].m === want.m) res.right++; else res.wrong.push([want, e[0].n, e[0].m, er.toFixed(1)].map(v => JSON.stringify(v)).join(' ')); } else res.wrong.push('Ereignisse: ' + e.length);
    }
    const hand = img.slice(); for (let y = 200; y < 720; y++) for (let x = 300; x < 700; x++) for (let c = 0; c < 3; c++) hand[(y * 960 + x) * 3 + c] = [190, 140, 115][c];
    feed(hand, 4);
    if (feed(bg).some(e => e.type === 'takeout')) res.takeout++;
  }
  res.err.sort((a, b) => a - b); return res;
}
export const check = (name, seed = 7) => test('Erkennung, Kamera ' + name, () => {
  const q = run(views[name], seed);
  console.log(name, `${q.right}/${q.n} richtig, ${q.seen} erkannt, Median ${q.err[q.err.length >> 1]?.toFixed(1)} mm, Pfeile gezogen ${q.takeout}/${q.turns}`);
  if (process.env.V) console.log(q.wrong.join('\n'));
  assert.ok(q.right / q.n >= .85); assert.equal(q.takeout, q.turns);
});
