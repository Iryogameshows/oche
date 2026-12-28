import test from 'node:test'; import assert from 'node:assert/strict';
import { locate } from '../app/js/locate.js'; import { refine } from '../app/js/vision.js';
import { camera, board, frame, rng } from './lib/sim.js';
const err = (p, q) => Math.max(...p.map((a, i) => Math.hypot(a[0] - q[i][0], a[1] - q[i][1])));
const tint = (img, t) => img.map((v, i) => v * t[i % 3]);
const poses = [[330, -120, 520], [-350, 60, 520], [40, -400, 480], [60, 380, 500], [0, 0.1, 700], [-420, -250, 700], [600, 0, 700], [250, 150, 1000]];
test('findet das Board aus jeder Richtung, auch dunkel und bei warmem Licht', () => {
  const r = rng(4);
  for (const pos of poses) for (const [name, t] of [['normal', [1, 1, 1]], ['dunkel', [.45, .45, .45]], ['warm', [1.1, .92, .65]]]) {
    const cam = camera(960, 720, pos), px = frame(tint(board(cam), t), r, 4), t0 = performance.now(), q = locate(px, 960, 720), ms = performance.now() - t0;
    if (!q.ok) { console.log(pos.join(), name, q); assert.fail(`${pos} ${name}: ${q.code}`); }
    const f = refine(px, 960, 720, q.pts), e = err(f.pts, cam.pts);
    console.log(pos.join(), name, 'grob', err(q.pts, cam.pts).toFixed(1), 'fein', e.toFixed(1), 'px, Wert', f.score.toFixed(2), ms.toFixed(0) + ' ms');
    assert.ok(e < 5, `${pos} ${name}: ${e}`);
  }
});
test('sagt, was nicht stimmt', () => {
  const r = rng(5), cam = camera(960, 720, [200, -100, 520]), src = board(cam);
  const shift = (dx, dy) => { const o = new Float32Array(src.length).fill(110); for (let y = 0; y < 720; y++) for (let x = 0; x < 960; x++) { const a = x - dx, b = y - dy; if (a >= 0 && b >= 0 && a < 960 && b < 720) for (let c = 0; c < 3; c++) o[(y * 960 + x) * 3 + c] = src[(b * 960 + a) * 3 + c]; } return o; };
  const code = img => locate(frame(img, r, 4), 960, 720).code;
  assert.equal(code(shift(0, 260)), 'bottom'); assert.equal(code(shift(0, -260)), 'top'); assert.equal(code(shift(-380, 0)), 'left'); assert.equal(code(shift(380, 0)), 'right');
  for (const z of [260, 300, 340, 400]) assert.equal(code(board(camera(960, 720, [60, -40, z]))), 'close', 'Abstand ' + z);
  assert.equal(code(new Float32Array(src.length).fill(110)), 'none'); assert.equal(code(new Float32Array(src.length).fill(8)), 'dark');
});
