// Der Spielstand wird immer komplett aus der Ereignisliste berechnet.
// Rückgängig = letztes Ereignis weg, Korrektur = Ereignis ersetzen.
import { points } from './board.js';
export const CRICKET = [20, 19, 18, 17, 16, 15, 25];

const fresh = cfg => cfg.game === 'x01' ? { rem: cfg.start }
  : cfg.game === 'cricket' ? { marks: Object.fromEntries(CRICKET.map(n => [n, 0])), pts: 0 }
  : { target: 1 };

export function replay(players, cfg, events) {
  const s = {
    cur: 0, turn: 0, leg: 1, starter: 0, darts: [], idx: [], wait: false, bust: false,
    legWon: null, winner: null,
    p: players.map(() => ({ ...fresh(cfg), legs: 0, thrown: 0, scored: 0, best: 0, n180: 0, last: null })),
  };
  const N = players.length;
  let before = s.p[0].rem;

  const finish = won => {
    const p = s.p[s.cur], sum = s.bust ? 0 : s.darts.reduce((a, d) => a + points(d), 0);
    p.thrown += won ? s.darts.length : 3;
    p.scored += sum; p.last = sum;
    p.best = Math.max(p.best, sum);
    if (sum === 180) p.n180++;
  };
  const advance = () => {
    if (s.winner !== null) return;
    if (s.legWon !== null) {
      s.leg++; s.starter = (s.starter + 1) % N; s.cur = s.starter;
      s.p.forEach(p => Object.assign(p, fresh(cfg), { last: null }));
    } else {
      finish(false);
      s.cur = (s.cur + 1) % N;
    }
    Object.assign(s, { darts: [], idx: [], wait: false, bust: false, legWon: null });
    s.turn++;
    before = s.p[s.cur].rem;
  };
  const win = () => {
    finish(true);
    s.wait = true; s.legWon = s.cur;
    if (++s.p[s.cur].legs >= cfg.legs) s.winner = s.cur;
  };
  const dart = (d, i) => {
    if (s.winner !== null) return;
    if (s.wait) advance();
    const p = s.p[s.cur];
    s.darts.push(d); s.idx.push(i);
    if (cfg.game === 'x01') {
      const r = p.rem - points(d);
      const dbl = cfg.out === 'double';
      if (r < 0 || (dbl && (r === 1 || (r === 0 && d.m !== 2)))) {
        p.rem = before; s.bust = true; s.wait = true; return;
      }
      p.rem = r;
      if (r === 0) return win();
    } else if (cfg.game === 'cricket') {
      if (d.n in p.marks) for (let k = 0; k < d.m; k++) {
        if (p.marks[d.n] < 3) p.marks[d.n]++;
        else if (s.p.some(o => o !== p && o.marks[d.n] < 3)) p.pts += d.n;
      }
      if (CRICKET.every(n => p.marks[n] >= 3) && s.p.every(o => o.pts <= p.pts)) return win();
    } else {
      if (d.n === (p.target === 21 ? 25 : p.target) && ++p.target > 21) return win();
    }
    if (s.darts.length === 3) s.wait = true;
  };
  events.forEach((e, i) => e.t === 'dart' ? dart(e, i) : advance());
  return s;
}
export const average = p => p.thrown ? (p.scored / p.thrown * 3) : 0;

const D = [20, 16, 18, 12, 10, 8, 14, 6, 4, 2, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1].map(n => ({ n, m: 2 }));
D.push({ n: 25, m: 2 });
const T = [20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map(n => ({ n, m: 3 }));
const S = Array.from({ length: 20 }, (_, i) => ({ n: 20 - i, m: 1 })).concat({ n: 25, m: 1 });
const memo = new Map();
// Finish-Vorschlag oder null
export function checkout(rem, left, out) {
  if (rem < 1 || rem > 180 || left < 1) return null;
  const key = `${rem},${left},${out}`;
  if (memo.has(key)) return memo.get(key);
  const last = out === 'double' ? D : [...S, ...D, ...T];
  let res = null;
  const one = last.find(d => points(d) === rem);
  if (one) res = [one];
  for (let n = 2; n <= left && !res; n++)
    for (const d of rem - 40 <= 20 ? [...S, ...T, D[20]] : [...T, D[20], ...S]) {
      const r = checkout(rem - points(d), n - 1, out);
      if (r && r.length === n - 1) { res = [d, ...r]; break; }
    }
  memo.set(key, res);
  return res;
}
