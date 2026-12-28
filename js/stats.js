// Globale Bestenliste über die Firestore-REST-Schnittstelle, ohne zusätzliche Bibliothek
import { PROJECT } from './config.js';
export const enabled = !!PROJECT;
const DB = `projects/${PROJECT}/databases/(default)/documents`, API = 'https://firestore.googleapis.com/v1/';
const int = v => ({ integerValue: String(Math.round(v)) }), str = v => ({ stringValue: v });
const keyOf = name => 'p_' + name.trim().toLowerCase().replace(/\//g, '∕');

// Zusammenfassung eines beendeten Spiels
export function summary(room, s) {
  const seen = new Set(), x01 = room.cfg.game === 'x01', team = room.players.length > 1, list = [];
  room.players.forEach((p, i) => {
    const key = keyOf(p.name); if (seen.has(key)) return; seen.add(key);
    const z = s.p[i];
    list.push({ key, name: p.name, win: team && s.winner === i ? 1 : 0, darts: x01 ? z.thrown : 0, points: x01 ? z.scored : 0, best: x01 ? z.best : 0, n180: x01 ? z.n180 : 0 });
  });
  return { gid: room.gid, game: room.cfg.game, winner: room.players[s.winner].name, list };
}
export function commitBody(g, db = DB) {
  const writes = [{
    update: { name: `${db}/games/${g.gid}`, fields: { game: str(g.game), winner: str(g.winner), names: { arrayValue: { values: g.list.map(p => str(p.name)) } } } },
    currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
  }];
  for (const p of g.list) writes.push({
    update: { name: `${db}/players/${p.key}`, fields: { name: str(p.name), last: str(g.gid) } }, updateMask: { fieldPaths: ['name', 'last'] },
    updateTransforms: [['games', 1], ['wins', p.win], ['darts', p.darts], ['points', p.points], ['n180', p.n180]].map(([fieldPath, v]) => ({ fieldPath, increment: int(v) })).concat({ fieldPath: 'best', maximum: int(p.best) }),
  });
  return { writes };
}
// true = erledigt (auch wenn schon gespeichert oder abgelehnt), false = später erneut versuchen
export async function send(g) {
  try {
    const r = await fetch(`${API}${DB}:commit`, { method: 'POST', body: JSON.stringify(commitBody(g)) });
    return r.ok || r.status === 409 || r.status === 400 || r.status === 403;
  } catch { return false; }
}
export async function board() {
  const r = await fetch(`${API}${DB}/players?pageSize=200&orderBy=${encodeURIComponent('games desc')}`);
  if (!r.ok) throw new Error(r.status);
  return parse(await r.json());
}
export const parse = j => (j.documents || []).map(d => {
  const f = d.fields, n = k => +(f[k]?.integerValue || 0), darts = n('darts');
  return { name: f.name?.stringValue || '?', games: n('games'), wins: n('wins'), best: n('best'), n180: n('n180'), avg: darts ? n('points') / darts * 3 : 0 };
});
