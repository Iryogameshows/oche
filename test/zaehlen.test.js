import test from 'node:test'; import assert from 'node:assert/strict';
import { Detector, ringRadii } from '../app/js/vision.js'; import { CAL, homography, label } from '../app/js/board.js'; import { camera, board, addDart, frame, rng } from './lib/sim.js'; import { views } from './lib/vision.js';
const setup = () => { const r = rng(5), cam = camera(960, 720, views.rechts), bg = board(cam), d = new Detector(960, 720, cam.pts), ev = [];
  const feed = (img, n) => { for (let i = 0; i < n; i++) { const e = d.process(frame(img, r, 4)); if (e) ev.push(e.type === 'dart' ? label(e) : e.type); } };
  const dart = (img, x, y) => { const o = img.slice(); addDart(o, cam, { x, y, lean: [0, -.08], flight: [30, 60, 190] }); return o; };
  feed(bg, 5); return { cam, bg, d, ev, feed, dart }; };
test('Ein Pfeil im Flug zählt nicht, auch wenn gerade ausgewertet wird', () => {
  const { bg, ev, feed, dart } = setup();
  for (let k = 0; k < 14; k++) { feed(dart(bg, 120 - k, -190), 1); feed(bg, 3); }
  assert.deepEqual(ev, ['ready']); feed(dart(bg, 0, -60), 7); assert.deepEqual(ev, ['ready', '20']);
});
test('Zwei Pfeile fast gleichzeitig zählen beide, danach kommt nichts dazu', () => {
  const { bg, ev, feed, dart } = setup();
  feed(dart(dart(bg, -80, 55), 60, -60), 30); // im selben Moment neu im Bild
  assert.equal(ev.length, 3, ev.join()); feed(bg, 8); assert.equal(ev.at(-1), 'takeout'); assert.equal(ev.length, 4);
});
test('Ein angestoßener Pfeil wird nicht noch einmal gezählt', () => {
  const { cam, bg, ev, feed } = setup(), at = lean => { const o = bg.slice(); addDart(o, cam, { x: 40, y: 60, lean, flight: [30, 60, 190] }); return o; };
  feed(at([0, -.08]), 8); feed(at([.05, -.02]), 20); assert.equal(ev.length, 2, ev.join()); feed(bg, 8); assert.equal(ev.at(-1), 'takeout');
});
test('Ringe werden am Board ausgemessen', () => {
  const { cam, bg } = setup(), q = ringRadii(frame(bg, rng(1)), 960, 720, homography(CAL, cam.pts));
  [99, 107, 162, 170].forEach((v, i) => assert.ok(Math.abs(q[i] - v) < 0.7, q.join()));
});
test('Ein kleiner Fleck ist kein Pfeil, der nächste echte Pfeil zählt trotzdem', () => {
  const { bg, ev, feed, dart } = setup(), spot = img => { const o = img.slice(); for (let y = 300; y < 312; y++) for (let x = 560; x < 572; x++) for (let c = 0; c < 3; c++) o[(y * 960 + x) * 3 + c] = [48, 96, 224][c]; return o; };
  feed(spot(bg), 40); assert.deepEqual(ev, ['ready']); feed(spot(dart(bg, 0, -60)), 12); assert.deepEqual(ev, ['ready', '20']);
});
