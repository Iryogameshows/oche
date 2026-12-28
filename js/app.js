import { ORDER, R, CAL, CAL_NAMES, polar, homography, project, scoreAt, centerOf, label, points } from './board.js';
import { replay, average, checkout, CRICKET } from './game.js';
import { Camera, MAX_ZOOM } from './camera.js';
import * as stats from './stats.js';
import { Net, newCode, cleanCode } from './net.js';

const $ = s => document.querySelector(s), app = $('#app'), sheet = $('#sheet');
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('oche.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('oche.' + k, JSON.stringify(v)); } catch { /* privat */ } } };
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');

let me = store.get('dev', null); if (!me) store.set('dev', me = id());
let voice = store.get('voice', true);
const GAMES = { x01: 'X01', cricket: 'Cricket', clock: 'Rund um die Uhr' };
const blank = () => ({ host: me, players: [], cfg: { game: 'x01', start: 501, out: 'double', legs: 1 }, boards: 'one', on: false, gid: '', events: [], online: [] });
let room = { ...blank(), ...store.get('room', {}), host: me, online: [] };
let net = null, netState = '', view = 'main', sheetFor = null, S = null, camMsg = '', drag = -1, manual = false, found = false, wake = null;

const cam = new Camera($('#cam'), onCamera);
const isHost = () => room.host === me;
const state = () => S = room.on ? replay(room.players, room.cfg, room.events) : null;

/* ---------- Aktionen: laufen immer beim Gastgeber ---------- */
const validDart = d => d && Number.isInteger(d.n) && Number.isInteger(d.m) && ((d.n === 0 && d.m === 0) || (d.n === 25 && (d.m === 1 || d.m === 2)) || (d.n >= 1 && d.n <= 20 && d.m >= 1 && d.m <= 3));
const cleanDart = d => ({ t: 'dart', n: d.n, m: d.m, x: Math.max(-260, Math.min(260, +d.x || 0)), y: Math.max(-260, Math.min(260, +d.y || 0)) });

function apply(dev, a) {
  if (!a || typeof a !== 'object') return;
  const host = dev === me, ev = room.events;
  if (a.op === 'add' && !room.on) {
    const name = String(a.name || '').trim().slice(0, 18);
    if (name && room.players.length < 8) room.players.push({ id: id(), name, dev });
  } else if (a.op === 'del' && !room.on) {
    room.players = room.players.filter(p => p.id !== a.id || !(host || p.dev === dev));
  } else if (host && a.op === 'up' && !room.on) {
    const i = room.players.findIndex(p => p.id === a.id);
    if (i > 0) room.players.splice(i - 1, 0, ...room.players.splice(i, 1));
  } else if (host && a.op === 'cfg' && !room.on) {
    if (a.k === 'boards') room.boards = a.v; else room.cfg[a.k] = a.v;
  } else if (host && a.op === 'start' && room.players.length) {
    Object.assign(room, { on: true, gid: id(), events: [] });
  } else if (host && a.op === 'quit') {
    Object.assign(room, { on: false, events: [] });
  } else if (room.on && a.gid === room.gid) {
    const s = state(), owner = room.players[s.cur].dev;
    if (!(host || room.boards === 'one' || owner === dev)) return;
    if (a.cam && room.boards === 'own' && owner !== dev) return;
    if (a.op === 'dart' && validDart(a.d) && s.winner === null) {
      if (a.cam && s.wait) return;
      ev.push(cleanDart(a.d));
    } else if (a.op === 'next' && a.turn === s.turn && s.winner === null) {
      if (a.cam && !s.darts.length) return;
      ev.push({ t: 'next' });
    } else if (a.op === 'undo') ev.pop();
    else if (a.op === 'edit' && a.turn === s.turn && s.idx[a.i] !== undefined) {
      if (a.d === null) ev.splice(s.idx[a.i], 1);
      else if (validDart(a.d)) ev[s.idx[a.i]] = cleanDart(a.d);
    } else return;
  } else return;
  changed();
}
function act(a) {
  if (isHost()) apply(me, a);
  else if (!net?.act(a)) toast('Gerade keine Verbindung zum Raum. Ich verbinde neu.');
}
function changed() {
  if (isHost()) {
    room.online = net ? [...net.devices()] : [];
    store.set('room', room);
    net?.broadcast(room);
  }
  const old = S, oldGid = changed.gid;
  state(); changed.gid = room.gid;
  if (S && old && oldGid === room.gid) announce(old, S);
  if (isHost()) record();
  if (room.on && view === 'main') keepAwake();
  render();
}
setInterval(() => { if (net && isHost()) net.broadcast(room); }, 5000);

/* ---------- Globale Bestenliste ---------- */
let share = store.get('share', true), queue = store.get('queue', []), sent = store.get('sent', []), due = null, dueT = 0, sending = false;
// Ein gewonnenes Spiel gilt nach 8 Sekunden, damit man einen falsch erkannten Siegwurf noch zurücknehmen kann
function record() {
  if (!stats.enabled) return;
  const won = share && S && S.winner !== null && !sent.includes(room.gid);
  if (due && (!won || due.gid !== room.gid)) { clearTimeout(dueT); const old = due; due = null; if (old.gid !== room.gid || !room.on) enqueue(old); }
  if (won) { clearTimeout(dueT); due = stats.summary(room, S); dueT = setTimeout(() => { const g = due; due = null; if (g) enqueue(g); }, 8000); }
}
function enqueue(g) {
  if (sent.includes(g.gid)) return;
  queue.push(g); sent = [...sent, g.gid].slice(-50); store.set('queue', queue); store.set('sent', sent); flush();
}
async function flush() {
  if (sending || !stats.enabled) return; sending = true;
  while (queue.length && await stats.send(queue[0])) { queue.shift(); store.set('queue', queue); }
  sending = false;
}
addEventListener('online', flush); setInterval(flush, 60000);
let table = null, sortBy = 'wins';
async function openStats() {
  view = 'stats'; table = null; render();
  try { await flush(); table = await stats.board(); } catch { table = 'fehler'; }
  if (view === 'stats') render();
}
const COLS = { wins: 'Siege', avg: 'Schnitt', best: 'Höchste', n180: '180er', games: 'Spiele' };
function statsView() {
  const rows = Array.isArray(table) ? [...table].sort((a, b) => b[sortBy] - a[sortBy] || b.wins - a.wins).slice(0, 100) : [];
  return `<div class="board"><div class="row"><h2 class="grow">Bestenliste</h2><button data-a="back">Zurück</button></div>
    <div class="seg" role="group" aria-label="Sortieren nach">${Object.entries(COLS).map(([k, t]) => `<button data-a="sort" data-k="${k}" aria-pressed="${k === sortBy}">${t}</button>`).join('')}</div>
    ${table === null ? '<p class="note" role="status">Lade die Bestenliste …</p>' : table === 'fehler' ? '<p class="note" role="status">Die Bestenliste ist gerade nicht erreichbar. Prüfe dein Internet.</p><button data-a="stats">Noch einmal laden</button>'
    : !rows.length ? '<p class="note">Noch keine Spiele. Beende ein Spiel, dann steht ihr hier.</p>'
    : `<ol class="rank">${rows.map(p => `<li><span>${esc(p.name)}<small>${Object.entries(COLS).filter(([k]) => k !== sortBy).map(([k, t]) => `${t} ${k === 'avg' ? f1(p.avg) : p[k]}`).join(', ')}</small></span><b>${sortBy === 'avg' ? f1(p.avg) : p[sortBy]}</b></li>`).join('')}</ol>`}
    <p class="note">Gleicher Name heißt gleicher Eintrag. Schnitt, höchste Aufnahme und 180er zählen nur bei X01, Siege nur gegen Mitspieler.</p></div>`;
}

/* ---------- Online ---------- */
function openRoom(code) {
  room.code = code;
  net = new Net({ status: s => { netState = s; render(); }, join: changed, leave: changed, act: apply });
  net.host(code); history.replaceState(null, '', '#' + code); changed();
}
function joinRoom(code) {
  if (code.length !== 5) return toast('Der Raumcode hat 5 Zeichen.');
  net?.close(); netState = 'verbinde';
  room = { ...blank(), host: null, code };
  net = new Net({ status: s => { netState = s; render(); }, state: r => { if (r && Array.isArray(r.players) && Array.isArray(r.events) && r.cfg) { room = r; changed(); } } });
  net.join(code, me); history.replaceState(null, '', '#' + code);
  render();
}
function leaveRoom() {
  net?.close(); net = null; netState = '';
  if (!isHost()) room = { ...blank(), ...store.get('room', {}), host: me };
  room.players = room.players.filter(p => p.dev === me);
  delete room.code; Object.assign(room, { online: [], boards: 'one', on: false, events: [] });
  history.replaceState(null, '', location.pathname); changed();
}
const link = () => location.href.split('#')[0] + '#' + room.code;

/* ---------- Kamera ---------- */
const GUIDE = {
  none: 'Ich sehe kein Board. Richte die Kamera auf die Scheibe.', dark: 'Zu dunkel. Mach mehr Licht an.',
  unclear: 'Board nicht klar zu sehen. Steht etwas davor oder spiegelt das Licht?',
  top: 'Oben abgeschnitten. Kamera etwas nach oben.', bottom: 'Unten abgeschnitten. Kamera etwas nach unten.',
  left: 'Links abgeschnitten. Kamera etwas nach links.', right: 'Rechts abgeschnitten. Kamera etwas nach rechts.',
  close: 'Zu nah. Etwas weiter weg.', far: 'Näher ran oder heranzoomen.', flat: 'Zu gerade davor. Stell die Kamera mehr zur Seite.',
  steep: 'Zu schräg. Stell die Kamera mehr vor das Board.', hold: 'Gut so. Kurz stillhalten.',
};
const guide = { code: '', seen: 0, said: '', at: 0 };
function showGuide(code) { // erst melden, wenn der Hinweis zweimal hintereinander kommt, damit er nicht flackert
  guide.seen = code === guide.code ? guide.seen + 1 : 1; guide.code = code;
  if (guide.seen < 2 && camMsg) return;
  const now = Date.now();
  if ((code !== guide.said && now - guide.at > 2500) || now - guide.at > 12000) { say(GUIDE[code]); guide.said = code; guide.at = now; }
  if (camMsg === GUIDE[code]) return;
  camMsg = GUIDE[code];
  const g = $('#guide'); if (g) g.textContent = camMsg; else render();
}
function onCamera(e) {
  if (e.type === 'guide') return showGuide(e.code);
  if (e.type === 'found') {
    camMsg = 'Kamera zählt mit'; guide.said = ''; if (!e.again) say('Board erkannt. Los geht\'s.');
    if (view !== 'cam') return render();
    found = true; const g = $('#guide'); if (g) { g.textContent = 'Board erkannt. Los geht\'s.'; g.classList.add('ok'); }
    setTimeout(() => { if (view === 'cam' && found) { view = 'main'; found = false; render(); } }, 2200);
    return;
  }
  if (e.type === 'disturbed') { cam.search(); camMsg = 'Sicht verdeckt oder Kamera bewegt. Ich prüfe das Board.'; return render(); }
  if (e.type === 'rotated' && (cam.searching || view === 'cam')) return showZoom();
  if (e.type === 'lost' || e.type === 'rotated') {
    toast(e.type === 'lost' ? 'Die Kamera wurde beendet. Bitte neu starten.' : 'Bild gedreht. Bitte das Board neu einrichten.');
    return render();
  }
  if (e.type === 'ready') { camMsg = 'Kamera zählt mit'; return render(); }
  camMsg = 'Kamera zählt mit';
  if (!S || S.winner !== null) return;
  if (e.type === 'dart') act({ op: 'dart', gid: room.gid, cam: true, d: { n: e.n, m: e.m, x: e.x, y: e.y } });
  if (e.type === 'takeout') act({ op: 'next', gid: room.gid, turn: S.turn, cam: true });
}
async function openCamera(dev) {
  fingers.clear(); drag = -1;
  try { await cam.open(dev); view = 'cam'; shown = ''; found = false; camMsg = ''; if (!manual) cam.search(); cam.devices = await cam.list(); render(); keepAwake(); requestAnimationFrame(drawCal); }
  catch (e) {
    toast({ NotAllowedError: 'Kein Zugriff auf die Kamera. Erlaube sie in den Browser-Einstellungen für diese Seite.', NotFoundError: 'Dieses Gerät hat keine Kamera. Nimm ein Handy oder tippe die Würfe aufs Board.', NotReadableError: 'Die Kamera wird gerade von einer anderen App benutzt.', Insecure: 'Die Kamera geht nur über eine https-Adresse.' }[e.name] || 'Die Kamera ließ sich nicht starten.');
    render();
  }
}
async function keepAwake() { try { if (!wake || wake.released) wake = await navigator.wakeLock?.request('screen'); } catch { /* nicht unterstützt */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && (room.on || cam.state !== 'aus')) keepAwake(); });

function drawCal() {
  const c = $('#cal'); if (view !== 'cam' || !c || cam.state === 'aus') return;
  if (c.width !== cam.w || c.height !== cam.h) { c.width = cam.w; c.height = cam.h; }
  const g = c.getContext('2d'), H = (manual || cam.seen) && homography(CAL, cam.pts);
  cam.draw(g);
  if (H) {
    const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const q = project(H, ...p); i ? g.lineTo(...q) : g.moveTo(...q); }); if (close) g.closePath(); g.stroke(); };
    g.lineWidth = found ? 3 : 1.5; g.strokeStyle = found ? '#63ff9a' : '#00f0ff';
    for (const r of [R.bull, R.outer, R.t0, R.t1, R.d0, R.d1]) path(Array.from({ length: 72 }, (_, i) => polar(r, i * 5)), true);
    for (let a = 9; a < 360; a += 18) path([polar(R.outer, a), polar(R.d1, a)]);
    g.fillStyle = '#00f0ff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 22px Sans,sans-serif';
    for (const [n, a] of [[20, 0], [6, 90], [3, 180], [11, 270]]) g.fillText(n, ...project(H, ...polar(192, a)));
  }
  if (manual) cam.pts.forEach(([x, y], i) => { g.beginPath(); g.arc(x, y, 15, 0, 7); g.lineWidth = 4; g.strokeStyle = i === drag ? '#fff' : '#ffe600'; g.stroke(); });
  if (drag >= 0) { // Lupe in der gegenüberliegenden Ecke
    const [x, y] = cam.pts[drag], r = Math.min(c.width, c.height) * 0.19, z = 4, cx = x < c.width / 2 ? c.width - r - 8 : r + 8, cy = r + 8;
    const k = cam.k, q = r / z;
    g.save(); g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = '#000'; g.fill(); g.clip();
    g.drawImage(cam.video, cam.sx + (x - q) * k, cam.sy + (y - q) * k, 2 * q * k, 2 * q * k, cx - r, cy - r, 2 * r, 2 * r);
    g.strokeStyle = '#ffe600'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx - r, cy); g.lineTo(cx + r, cy); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke(); g.restore();
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
  }
  requestAnimationFrame(drawCal);
}
const calPos = e => { // canvas nutzt object-fit: contain
  const c = $('#cal'), b = c.getBoundingClientRect(), k = Math.min(b.width / c.width, b.height / c.height);
  return [(e.clientX - b.left - (b.width - c.width * k) / 2) / k, (e.clientY - b.top - (b.height - c.height * k) / 2) / k];
};
let grabOff = [0, 0];
const fingers = new Map(); // Finger auf dem Kamerabild: einer zieht oder verschiebt, zwei zoomen
const setZoom = (z, x = cam.w / 2, y = cam.h / 2) => { manual ? cam.zoomAt(z, x, y) : cam.searchZoom(z, x, y); showZoom(); };
const zoomNow = () => manual ? cam.zoom : cam.searchValue, touchable = () => manual || cam.searching;
const showZoom = () => { const i = $('#zoom'); if (i) { i.value = zoomNow(); $('#zoomv').textContent = f1(zoomNow()) + '×'; } };
app.addEventListener('pointerdown', e => {
  if (e.target.id !== 'cal' || !touchable()) return;
  const p = calPos(e); fingers.set(e.pointerId, p); e.target.setPointerCapture(e.pointerId);
  if (fingers.size > 1 || !manual) { drag = -1; return; }
  const d = cam.pts.map(q => Math.hypot(q[0] - p[0], q[1] - p[1])), i = d.indexOf(Math.min(...d));
  if (d[i] > 44 * cam.w / e.target.getBoundingClientRect().width) return; // daneben: Bild verschieben
  drag = i; grabOff = [cam.pts[i][0] - p[0], cam.pts[i][1] - p[1]];
});
app.addEventListener('pointermove', e => {
  const was = fingers.get(e.pointerId); if (!was || e.target.id !== 'cal' || !touchable()) return;
  const p = calPos(e); fingers.set(e.pointerId, p);
  if (fingers.size === 2) {
    const o = [...fingers].find(([k]) => k !== e.pointerId)[1], gap = q => Math.hypot(q[0] - o[0], q[1] - o[1]);
    cam.pan((p[0] - was[0]) / 2, (p[1] - was[1]) / 2);
    return setZoom(zoomNow() * gap(p) / Math.max(20, gap(was)), (p[0] + o[0]) / 2, (p[1] + o[1]) / 2);
  }
  if (fingers.size > 2) return;
  if (drag < 0) { cam.pan(p[0] - was[0], p[1] - was[1]); if (!manual) { cam.seen = null; cam.hits = 0; cam.keepView(); } return; }
  cam.pts[drag] = [Math.max(0, Math.min(cam.w, p[0] + grabOff[0])), Math.max(0, Math.min(cam.h, p[1] + grabOff[1]))];
});
for (const t of ['pointerup', 'pointercancel']) app.addEventListener(t, e => { fingers.delete(e.pointerId); drag = -1; });
app.addEventListener('wheel', e => { if (e.target.id === 'cal' && touchable()) { e.preventDefault(); setZoom(zoomNow() * Math.exp(-e.deltaY / 400), ...calPos(e)); } }, { passive: false });
app.addEventListener('input', e => { if (e.target.id === 'zoom' && touchable()) setZoom(+e.target.value, ...(manual || cam.seen ? centerPts() : [])); });
const centerPts = () => [0, 1].map(c => cam.pts.reduce((a, p) => a + p[c], 0) / 4);

/* ---------- Ansage ---------- */
function say(t) { if (!voice || !window.speechSynthesis) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'de-DE'; u.rate = 1.05; speechSynthesis.speak(u); }
function announce(a, b) {
  if (b.turn < a.turn || room.events.length < (announce.n || 0)) { announce.n = room.events.length; return; }
  announce.n = room.events.length;
  const name = room.players[b.cur].name;
  if (b.winner !== null && a.winner === null) say(`Spiel für ${room.players[b.winner].name}!`);
  else if (b.legWon !== null && a.legWon === null) say(`Leg für ${room.players[b.legWon].name}`);
  else if (b.bust && !a.bust) say('Überworfen');
  else if (b.wait && !a.wait) say(room.cfg.game === 'x01' ? String(b.darts.reduce((n, d) => n + points(d), 0)) : 'Fertig');
  else if (b.turn > a.turn && !b.darts.length) say(room.cfg.game === 'x01' && b.p[b.cur].rem <= 170 ? `${name}, ${b.p[b.cur].rem} Rest` : name);
}

/* ---------- Darstellung ---------- */
const f1 = v => v.toFixed(1).replace('.', ',');
function boardSvg(darts = [], attrs = '') {
  const p = (r, a) => polar(r, a).map(v => v.toFixed(1)).join(' ');
  const cell = (r0, r1, a, c) => `<path fill="${c}" d="M${p(r0, a - 9)}A${r0} ${r0} 0 0 1 ${p(r0, a + 9)}L${p(r1, a + 9)}A${r1} ${r1} 0 0 0 ${p(r1, a - 9)}Z"/>`;
  let s = '<circle r="226" fill="#14110d"/>';
  ORDER.forEach((n, i) => {
    const a = i * 18, e = i % 2, f = e ? '#f1e2b8' : '#1f1b16', c = e ? '#14804f' : '#d3282b', [x, y] = polar(196, a);
    s += cell(R.outer, R.t0, a, f) + cell(R.t0, R.t1, a, c) + cell(R.t1, R.d0, a, f) + cell(R.d0, R.d1, a, c)
      + `<text x="${x.toFixed(1)}" y="${(y + 11).toFixed(1)}">${n}</text>`;
  });
  s += `<circle r="${R.outer}" fill="#14804f"/><circle r="${R.bull}" fill="#d3282b"/>`;
  darts.forEach((d, i) => { s += `<g transform="translate(${(+d.x).toFixed(1)} ${(+d.y).toFixed(1)})"><circle r="9" fill="#fff" stroke="#000" stroke-width="2"/><text y="5" style="font-size:14px;fill:#000">${i + 1}</text></g>`; });
  return `<svg viewBox="-228 -228 456 456" ${attrs}><style>text{font:700 31px Cond,sans-serif;fill:#f1e2b8;text-anchor:middle}</style>${s}</svg>`;
}
const seg = (k, v, opts) => `<div class="seg" role="group">${opts.map(([o, t]) => `<button data-a="cfg" data-k="${k}" data-v="${o}" aria-pressed="${String(o) === String(v)}" ${isHost() ? '' : 'disabled'}>${t}</button>`).join('')}</div>`;

function homeView() {
  const c = room.cfg, host = isHost(), waiting = !host && netState !== 'offen';
  const status = { verbinde: 'Verbinde mit dem Raum …', unbekannt: 'Diesen Raum gibt es gerade nicht. Stimmt der Code, und hat dein Freund die App offen? Ich versuche es weiter.', getrennt: 'Verbindung verloren. Ich verbinde neu …', fehler: 'Keine Verbindung. Prüfe dein Internet, ich versuche es weiter.' }[netState];
  return `<div class="home"><header class="hero">${boardSvg([], 'aria-hidden="true"')}<h1>Oche</h1><p>Handy vors Board stellen und werfen. Die App zählt.</p></header>
  <section class="stack"><h2>Wer spielt?</h2>
    ${status ? `<p class="note" role="status">${status}</p>` : ''}
    ${room.players.length ? `<ul class="names">${room.players.map((p, i) => `<li>${esc(p.name)}${room.code ? `<small>${p.dev === me ? 'dieses Gerät' : p.dev === room.host || room.online.includes(p.dev) ? 'verbunden' : 'offline'}</small>` : ''}<span style="${room.code ? '' : 'margin-left:auto'}">${host && i ? `<button class="bare" data-a="up" data-id="${esc(p.id)}" aria-label="${esc(p.name)} nach vorne">↑</button>` : ''}${host || p.dev === me ? `<button class="bare" data-a="del" data-id="${esc(p.id)}" aria-label="${esc(p.name)} entfernen">✕</button>` : ''}</span></li>`).join('')}</ul>` : ''}
    <form class="row" data-f="add"><input id="name" maxlength="18" placeholder="Name eingeben" aria-label="Name" autocomplete="off" ${waiting ? 'disabled' : ''}><button class="light">Hinzufügen</button></form>
    ${room.code ? `<h2 style="margin-top:14px">Raum</h2><div class="code">${esc(room.code)}</div><div class="row"><button class="grow light" data-a="share">Link teilen</button><button data-a="leave">Raum verlassen</button></div>
      ${host ? `<p class="note">Lass die App auf diesem Gerät offen, es führt den Spielstand.</p>` : ''}`
    : `<h2 style="margin-top:14px">Mit mehreren Geräten</h2><button data-a="invite">Raum für Freunde öffnen</button>
      <form class="row" data-f="join"><input id="code" maxlength="5" placeholder="Code vom Freund" aria-label="Raumcode" autocapitalize="characters" autocomplete="off"><button>Beitreten</button></form>`}
  </section>
  <section class="stack"><h2>Was wird gespielt?</h2>
    ${seg('game', c.game, Object.entries(GAMES))}
    ${c.game === 'x01' ? `<div class="opt">Startpunkte${seg('start', c.start, [[301, 301], [501, 501], [701, 701]])}</div><div class="opt">Ausmachen${seg('out', c.out, [['double', 'Mit Doppel'], ['single', 'Beliebig']])}</div>` : `<p class="note">${c.game === 'cricket' ? '15 bis 20 und Bull je dreimal treffen. Danach zählen Treffer Punkte, solange ein Gegner das Feld noch offen hat.' : 'Triff der Reihe nach 1 bis 20 und zum Schluss das Bull. Doppel und Triple zählen als Treffer.'}</p>`}
    <div class="opt">Gewonnene Legs zum Sieg${seg('legs', c.legs, [1, 2, 3, 5].map(n => [n, n]))}</div>
    ${room.code ? `<div class="opt">Wo steht das Board?${seg('boards', room.boards, [['one', 'Alle an einem'], ['own', 'Jeder am eigenen']])}</div>` : ''}
    ${camBar()}
    ${stats.enabled && host ? `<label class="row check"><input type="checkbox" id="share" ${share ? 'checked' : ''}><span>Ergebnis in die globale Bestenliste eintragen. Namen und Werte sind dann für alle sichtbar.</span></label>` : ''}
    ${host ? `<button class="go" data-a="start" ${room.players.length ? '' : 'disabled'}>Spiel starten</button>` : '<p class="note">Der Gastgeber startet das Spiel.</p>'}
    ${stats.enabled ? '<button data-a="stats">Bestenliste ansehen</button>' : ''}
  </section></div>`;
}
function camBar() {
  const a = cam.state === 'aktiv', bad = cam.state === 'sucht';
  return `<div class="cams"><i class="${bad ? 'bad' : a ? 'on' : ''}"></i><span>${a || bad ? camMsg || 'Suche das Board …' : cam.state === 'bereit' ? 'Board noch nicht eingerichtet' : 'Kamera ist aus'}</span><button class="bare" data-a="cam">${a ? 'Neu einrichten' : 'Kamera einrichten'}</button>${cam.state !== 'aus' ? '<button class="bare" data-a="camoff">Aus</button>' : ''}</div>`;
}
const main = (p) => room.cfg.game === 'x01' ? p.rem : room.cfg.game === 'cricket' ? p.pts : p.target > 21 ? '✓' : p.target === 21 ? 'Bull' : p.target;

function playView() {
  const s = S, c = room.cfg, pl = room.players[s.cur], p = s.p[s.cur];
  const sum = s.darts.reduce((a, d) => a + points(d), 0), mine = isHost() || room.boards === 'one' || pl.dev === me;
  const co = c.game === 'x01' && !s.wait && checkout(p.rem, 3 - s.darts.length, c.out);
  const offline = !isHost() && netState !== 'offen';
  const hint = s.winner !== null ? 'Spiel gewonnen!' : s.legWon !== null ? 'Leg gewonnen!' : s.bust ? 'Überworfen' : s.wait ? 'Pfeile ziehen' : co ? co.map(d => `<b>${label(d)}</b>`).join('') : c.game === 'cricket' ? 'Punkte' : c.game === 'clock' ? 'Nächstes Ziel' : '';
  const legs = c.legs > 1;
  return `<div class="play"><section class="stack">
    <div class="now ${s.bust ? 'bust' : ''}"><div class="who"><span>${esc(pl.name)}</span><small>${legs ? `${p.legs} von ${c.legs} Legs` : ''}${c.game === 'x01' && p.thrown ? ` Schnitt ${f1(average(p))}` : ''}</small></div><div class="big">${main(p)}</div><div class="hint">${hint}</div></div>
    <div class="darts">${[0, 1, 2].map(i => { const d = s.darts[i]; return `<button data-a="slot" data-i="${i}" class="${d ? 'hit' + (d.n ? '' : ' x') : ''}" ${mine ? '' : 'disabled'} aria-label="Pfeil ${i + 1}${d ? ': ' + label(d) + ', ändern' : ' eingeben'}">${d ? label(d) : '–'}</button>`; }).join('')}<output>${s.bust ? 0 : sum}</output></div>
    ${s.winner !== null && isHost() ? `<div class="row"><button data-a="undo">Rückgängig</button><button class="go grow" data-a="start">Revanche</button>${stats.enabled ? '<button data-a="stats">Bestenliste</button>' : ''}</div>` : `<div class="bar"><button data-a="undo" ${mine && room.events.length ? '' : 'disabled'}>Rückgängig</button><button data-a="next" class="light" ${mine && s.winner === null ? '' : 'disabled'}>${s.legWon !== null ? 'Nächstes Leg' : 'Weiter'}</button></div>`}
    ${c.game === 'cricket' ? `<table><thead><tr><th>Feld</th>${CRICKET.map(n => `<th>${n === 25 ? 'B' : n}</th>`).join('')}<th>Pkt.</th></tr></thead><tbody>${room.players.map((q, i) => `<tr><td>${esc(q.name)}</td>${CRICKET.map(n => `<td class="m">${['', '/', 'X', 'Ⓧ'][s.p[i].marks[n]]}</td>`).join('')}<td>${s.p[i].pts}</td></tr>`).join('')}</tbody></table>`
    : `<div class="others">${room.players.map((q, i) => { const z = s.p[i]; return `<div class="pl ${i === s.cur ? 'on' : ''}"><span>${esc(q.name)}</span><small>${legs ? z.legs + ' Legs' : ''}${c.game === 'x01' ? ` Ø ${f1(average(z))}${z.best ? ', max. ' + z.best : ''}${z.n180 ? `, ${z.n180} × 180` : ''}` : ''}</small><b>${main(z)}</b></div>`; }).join('')}</div>`}
  </section><section class="stack">
    ${offline ? '<p class="note" role="status">Verbindung zum Raum verloren. Ich verbinde neu …</p>' : ''}
    ${boardSvg(s.darts, 'class="face" data-a="board" role="img" aria-label="Dartscheibe. Antippen trägt einen Wurf ein."')}
    ${mine || cam.state !== 'aus' ? camBar() : `<p class="note">${esc(pl.name)} wirft am eigenen Board.</p>`}
    <div class="bar"><button class="bare" data-a="voice" aria-pressed="${voice}">Ansage ${voice ? 'an' : 'aus'}</button>${cam.state !== 'aus' ? '<button class="bare" data-a="report">Falsch erkannt? Bilder sichern</button>' : ''}${isHost() ? '<button class="bare" data-a="quit">Spiel beenden</button>' : '<button class="bare" data-a="leave">Raum verlassen</button>'}</div>
  </section></div>`;
}
function camView() {
  const devs = cam.devices?.length > 1 ? `<select id="devs" aria-label="Kamera wählen">${cam.devices.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cam.deviceId ? 'selected' : ''}>${esc(d.label || 'Kamera ' + (i + 1))}</option>`).join('')}</select>` : '';
  const range = manual ? { min: 1, max: MAX_ZOOM } : cam.searchRange;
  const slider = `<label class="row">Zoom<input class="grow" type="range" id="zoom" min="${range.min}" max="${range.max}" step="0.05" value="${zoomNow()}"><output id="zoomv">${f1(zoomNow())}×</output></label>`;
  if (!manual) return `<div class="cal auto"><p id="guide" role="status" aria-live="polite">${camMsg || 'Suche das Board …'}</p>
    <canvas id="cal" width="${cam.w}" height="${cam.h}" aria-label="Kamerabild"></canvas>
    <div class="stack">${slider}<p class="note">Zieh alle Pfeile aus dem Board und stell das Handy fest hin, schräg davor. Die App findet das Board selbst und startet, sobald alles passt.</p>${devs}
    <div class="bar"><button data-a="camback">Abbrechen</button><button class="bare" data-a="manual">Von Hand einrichten</button><button class="bare" data-a="report">Bilder sichern</button></div></div></div>`;
  return `<div class="cal"><div class="stack"><h2>Board einrichten</h2>
    <ol class="note"><li>Handy fest hinstellen, schräg vor dem Board, etwa 50 bis 80 cm entfernt. Das ganze Board muss im Bild sein, die Pfeile stecken noch nicht. Ist es klein, zoom mit zwei Fingern heran.</li><li>Zieh die gelben Kreise auf den äußeren Doppeldraht, genau zwischen ${CAL_NAMES.join(', ')}.</li><li>Tippe auf „Genau ausrichten“. Die blauen Linien sollen auf den Drähten liegen.</li></ol></div>
    <canvas id="cal" width="${cam.w}" height="${cam.h}" aria-label="Kamerabild mit vier verschiebbaren Punkten"></canvas>
    <div class="stack">${slider}
    ${devs}
    <div class="bar"><button data-a="auto">Automatisch</button><button data-a="refine">Genau ausrichten</button></div><button class="go" data-a="camgo">Passt, mitzählen</button></div></div>`;
}
let shown = '';
function render() {
  const key = view === 'cam' || view === 'stats' ? view : room.on ? 'play' : 'home';
  if (key === 'cam' && shown === 'cam' && $('#cal')) return; // laufendes Kamerabild nicht neu aufbauen
  const a = document.activeElement, keep = [...app.querySelectorAll('input:not([type=checkbox])')].map(i => [i.id, i.value]), foc = a?.id, sel = a?.selectionStart;
  app.innerHTML = key === 'cam' ? camView() : key === 'stats' ? statsView() : key === 'play' ? playView() : homeView();
  for (const [i, v] of keep) { const e = document.getElementById(i); if (e) e.value = v; }
  if (foc && shown === key) { const e = document.getElementById(foc); if (e && app.contains(e)) { e.focus({ preventScroll: true }); if (e.setSelectionRange && sel != null) e.setSelectionRange(sel, sel); } }
  if (shown !== key) scrollTo(0, 0);
  shown = key;
}
let toastT;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 5000); }

/* ---------- Eingabe von Hand ---------- */
let mult = 1;
function openSheet(kind, i) { sheetFor = { kind, i, gid: room.gid, turn: S?.turn }; mult = 1; drawSheet(); sheet.querySelector('button')?.focus(); }
function closeSheet() { sheet.hidden = true; sheet.innerHTML = ''; sheetFor = null; }
function drawSheet() {
  sheet.hidden = false;
  if (sheetFor.kind === 'quit') { sheet.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Spiel beenden"><h2>Spiel beenden?</h2><p>Der Spielstand geht verloren.</p><button class="go" data-a="quit!">Spiel beenden</button><button data-a="close">Weiterspielen</button></div>'; return; }
  const has = S.darts[sheetFor.i];
  sheet.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Wurf eingeben"><h2>Pfeil ${sheetFor.i + 1}${has ? ` ändern (jetzt ${label(has)})` : ' eingeben'}</h2>
    <div class="seg">${[[1, 'Einfach'], [2, 'Doppel'], [3, 'Triple']].map(([m, t]) => `<button data-a="mult" data-m="${m}" aria-pressed="${mult === m}">${t}</button>`).join('')}</div>
    <div class="pad">${Array.from({ length: 20 }, (_, i) => `<button data-a="num" data-n="${i + 1}">${['', '', 'D', 'T'][mult]}${i + 1}</button>`).join('')}</div>
    <div class="bar"><button data-a="num" data-n="25" data-m="1">25</button><button data-a="num" data-n="25" data-m="2">Bull</button><button data-a="num" data-n="0" data-m="0">Daneben</button></div>
    <div class="bar">${has ? '<button data-a="rm">Pfeil löschen</button>' : ''}<button data-a="close">Abbrechen</button></div></div>`;
}
function setDart(n, m) {
  const [x, y] = centerOf(n, m), d = { n, m, x, y }, f = sheetFor; closeSheet();
  if (f.gid !== room.gid || f.turn !== S?.turn) return toast('Die Aufnahme ist schon vorbei. Nutze „Rückgängig“.');
  act(S.darts[f.i] ? { op: 'edit', gid: room.gid, turn: f.turn, i: f.i, d } : { op: 'dart', gid: room.gid, d });
}

const on = {
  cfg: b => act({ op: 'cfg', k: b.k, v: /^\d+$/.test(b.v) ? +b.v : b.v }),
  del: b => act({ op: 'del', id: b.id }), up: b => act({ op: 'up', id: b.id }),
  start: () => { say(''); act({ op: 'start' }); },
  invite: () => openRoom(newCode()), leave: leaveRoom,
  share: async () => {
    const url = link();
    try { if (navigator.share) return await navigator.share({ title: 'Oche', text: `Spiel mit, Raum ${room.code}`, url }); } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast('Link kopiert.'); } catch { toast(url); }
  },
  cam: () => { manual = false; openCamera(); },
  report: async () => {
    const b = await cam.sheet(); if (!b) return toast('Noch keine Bilder da. Starte zuerst die Kamera.');
    const file = new File([b], 'oche-bilder.jpg', { type: 'image/jpeg' });
    try { if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = file.name; a.click(); toast('Bild gespeichert.');
  },
  manual: () => { manual = true; cam.searching = false; cam.state = 'bereit'; shown = ''; render(); },
  auto: () => { manual = false; camMsg = ''; cam.search(); shown = ''; render(); }, camoff: () => { cam.stop(); render(); },
  camback: () => { cam.stop(); window.speechSynthesis?.cancel(); view = 'main'; render(); },
  refine: () => toast(cam.refine() ? 'Ausgerichtet. Liegen die Linien auf den Drähten?' : 'Das Board wurde nicht erkannt. Zieh die Kreise näher an die richtigen Stellen.'),
  camgo: () => { if (!cam.inFrame) return toast('Alle vier gelben Kreise müssen im Bild sein. Zoom etwas heraus oder verschieb das Bild.'); if (!cam.start()) return toast('Die Punkte liegen nicht in der richtigen Reihenfolge.'); camMsg = 'Merkt sich das leere Board …'; view = 'main'; render(); },
  stats: openStats, back: () => { view = 'main'; render(); }, sort: b => { sortBy = b.k; render(); },
  undo: () => act({ op: 'undo', gid: room.gid }), next: () => act({ op: 'next', gid: room.gid, turn: S.turn }),
  quit: () => openSheet('quit'), 'quit!': () => { closeSheet(); act({ op: 'quit' }); },
  voice: () => { voice = !voice; store.set('voice', voice); if (!voice) window.speechSynthesis?.cancel(); render(); },
  slot: b => { if (S.winner !== null) return; const i = +b.i; openSheet('dart', S.darts[i] ? i : S.wait ? 0 : S.darts.length); },
  board: (_, e) => {
    const pl = room.players[S.cur]; if (S.winner !== null || !(isHost() || room.boards === 'one' || pl.dev === me)) return;
    const r = e.target.closest('svg').getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 456 - 228, y = (e.clientY - r.top) / r.height * 456 - 228;
    act({ op: 'dart', gid: room.gid, d: { ...scoreAt(x, y), x, y } });
  },
  mult: b => { mult = +b.m; drawSheet(); }, num: b => setDart(+b.n, b.m !== undefined ? +b.m : mult),
  rm: () => { const f = sheetFor; closeSheet(); act({ op: 'edit', gid: room.gid, turn: f.turn, i: f.i, d: null }); }, close: closeSheet,
};
document.addEventListener('click', e => {
  if (e.target === sheet) return closeSheet();
  const b = e.target.closest('[data-a]'); if (b && !b.disabled) on[b.dataset.a]?.(b.dataset, e);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheetFor) closeSheet(); });
document.addEventListener('change', e => { if (e.target.id === 'share') { share = e.target.checked; store.set('share', share); } if (e.target.id === 'devs') { shown = ''; openCamera(e.target.value); } });
document.addEventListener('submit', e => {
  e.preventDefault(); const i = e.target.querySelector('input'), v = i.value.trim(); if (!v) return;
  if (e.target.dataset.f === 'add') { i.value = ''; act({ op: 'add', name: v }); document.getElementById('name')?.focus(); } else joinRoom(cleanCode(v));
});

/* ---------- Start ---------- */
const boot = () => {
  const code = cleanCode(location.hash.slice(1));
  if (code.length === 5 && code !== room.code) joinRoom(code);
  else if (code.length === 5) { openRoom(code); }
  else { delete room.code; changed(); }
};
addEventListener('DOMContentLoaded', () => { boot(); flush(); });
addEventListener('hashchange', () => { const c = cleanCode(location.hash.slice(1)); if (c.length === 5 && c !== room.code) joinRoom(c); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
window.oche = { cam, get room() { return room; }, get S() { return S; } };
