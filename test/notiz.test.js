import test from 'node:test'; import assert from 'node:assert/strict';
import { Detector } from '../app/js/vision.js'; import { camera, board, addDart, frame, rng } from './lib/sim.js'; import { views } from './lib/vision.js';
test('Nicht gezählte Veränderungen nennen ihren Grund', () => {
  const r = rng(5), cam = camera(960, 720, views.rechts), bg = board(cam), d = new Detector(960, 720, cam.pts), notes = [], ev = [];
  const feed = (img, n) => { for (let i = 0; i < n; i++) { const e = d.process(frame(img, r, 4)); if (e) ev.push(e.type); if (d.note) notes.push(d.note); } };
  feed(bg, 8); assert.deepEqual(notes, []);
  const at = lean => { const o = bg.slice(); addDart(o, cam, { x: 40, y: 60, lean, flight: [30, 60, 190] }); return o; };
  feed(at([0, -.08]), 8); feed(at([.05, -.02]), 20);
  assert.deepEqual(ev, ['ready', 'dart']); assert.ok(notes.includes('als bewegter Pfeil gewertet'), notes.join());
});
