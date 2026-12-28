import test from 'node:test'; import assert from 'node:assert/strict';
import { Detector } from '../app/js/vision.js'; import { camera, board, addDart, frame, rng } from './lib/sim.js'; import { views } from './lib/vision.js';
test('Pfeile ziehen wird erkannt, auch wenn vorher lange jemand davor steht', () => {
  const r = rng(2), cam = camera(960, 720, views.rechts), bg = board(cam), d = new Detector(960, 720, cam.pts), ev = [];
  const feed = (img, n) => { for (let i = 0; i < n; i++) { const e = d.process(frame(img, r, 4)); if (e) ev.push(e.type); } };
  feed(bg, 5); let img = bg;
  for (const [x, y] of [[0, -103], [40, 60], [-70, 20]]) { img = img.slice(); addDart(img, cam, { x, y, lean: [0, -.08], flight: [30, 60, 190] }); feed(img, 5); }
  const man = img.slice(); for (let y = 100; y < 720; y++) for (let x = 250; x < 750; x++) for (let c = 0; c < 3; c++) man[(y * 960 + x) * 3 + c] = [90, 60, 50][c];
  feed(man, 45); assert.ok(ev.includes('disturbed')); feed(img, 5); feed(bg, 6);
  assert.deepEqual(ev.filter(e => e !== 'disturbed'), ['ready', 'dart', 'dart', 'dart', 'takeout']);
});
