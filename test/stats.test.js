import test from 'node:test'; import assert from 'node:assert/strict';
import { summary, commitBody, parse } from '../app/js/stats.js'; import { replay } from '../app/js/game.js';
const d = (n, m = 1) => ({ t: 'dart', n, m });
const room = { gid: '0123456789abcdef', cfg: { game: 'x01', start: 301, out: 'double', legs: 1 }, players: [{ name: 'Mia' }, { name: 'Tom/2' }, { name: 'mia ' }] };
test('Spiel wird richtig zusammengefasst', () => {
  const ev = [d(20, 3), d(20, 3), d(20, 3), { t: 'next' }, d(1), { t: 'next' }, { t: 'next' }, d(20, 3), d(19), d(2, 1), { t: 'next' }, { t: 'next' }, { t: 'next' }, d(20, 2)];
  const s = replay(room.players, room.cfg, ev); assert.equal(s.winner, 0);
  const g = summary(room, s); assert.equal(g.list.length, 2, 'gleicher Name nur einmal');
  assert.deepEqual(g.list[0], { key: 'p_mia', name: 'Mia', win: 1, darts: 7, points: 301, best: 180, n180: 1 }); assert.ok(!g.list[1].key.includes('/'));
  const w = commitBody(g).writes; assert.equal(w.length, 3); assert.equal(w[0].currentDocument.exists, false);
});
test('Antwort lesen', () => { const [p] = parse({ documents: [{ fields: { name: { stringValue: 'Mia' }, darts: { integerValue: '6' }, points: { integerValue: '120' }, wins: { integerValue: '2' } } }] }); assert.equal(p.avg, 60); assert.equal(p.wins, 2); assert.deepEqual(parse({}), []); });
