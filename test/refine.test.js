import test from 'node:test'; import assert from 'node:assert/strict';
import { refine } from '../app/js/vision.js'; import { views } from './lib/vision.js';
import { camera, board, frame, rng } from './lib/sim.js';
test('Feinjustierung', () => {
  const r = rng(3), cam = camera(960, 720, views.rechts), px = frame(board(cam), r);
  for (let k = 0; k < 5; k++) { const o = refine(px, 960, 720, cam.pts.map(p => p.map(v => v + (r() - .5) * 24))); const e = Math.max(...o.pts.map((p, i) => Math.hypot(p[0] - cam.pts[i][0], p[1] - cam.pts[i][1]))); console.log('Restfehler', e.toFixed(1), 'px, Wert', o.score.toFixed(2)); assert.ok(e < 4); }
});
