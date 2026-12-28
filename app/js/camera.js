// Kamera öffnen, Bilder holen, Erkennung takten, Kalibrierung speichern
import { Detector, refine } from './vision.js';
import { validQuad, polar, R } from './board.js';
import { locate } from './locate.js';
const KEY = 'oche.cal', SIZE = 960;
export const MAX_ZOOM = 4;

export class Camera {
  constructor(video, onEvent) {
    this.video = video; this.onEvent = onEvent;
    this.cv = document.createElement('canvas');
    this.ctx = this.cv.getContext('2d', { willReadFrequently: true });
    this.state = 'aus'; this.pts = null; this.det = null; this.paused = true; this.searching = false;
  }
  async open(deviceId) {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'Insecure' });
    const video = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
    if (deviceId) video.deviceId = { exact: deviceId }; else video.facingMode = { ideal: 'environment' };
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    this.video.srcObject = this.stream;
    this.stream.getVideoTracks()[0].addEventListener('ended', () => { this.stop(); this.onEvent({ type: 'lost' }); });
    await this.video.play();
    this.track = this.stream.getVideoTracks()[0]; this.hw = 1; this.wish = null; this.home = null;
    const z = this.track.getCapabilities?.().zoom; // echter Kamera-Zoom, falls das Gerät ihn anbietet
    this.hwRange = z && z.max > 1 && z.min <= 1 ? { min: Math.max(0.5, z.min), max: Math.min(8, z.max) } : null;
    this.size();
    this.state = 'bereit'; this.paused = true;
    this.timer = setInterval(() => this.tick(), 100);
  }
  stop() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null; this.det = this.old = null; this.resumed = 0; this.state = 'aus'; this.paused = true; this.searching = false; this.seen = null;
  }
  async list() {
    return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
  }
  get deviceId() { return this.stream?.getVideoTracks()[0].getSettings().deviceId; }
  size() {
    const v = this.video, k = Math.min(1, SIZE / Math.max(v.videoWidth, v.videoHeight));
    this.w = this.cv.width = Math.round(v.videoWidth * k); this.h = this.cv.height = Math.round(v.videoHeight * k);
    this.vw = v.videoWidth; this.vh = v.videoHeight;
    this.zoom = 1; this.sx = this.sy = 0; // Ausschnitt: linke obere Ecke in Videopixeln
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(`${KEY}.${this.w}x${this.h}`) || localStorage.getItem(KEY)); } catch { /* egal */ }
    if (saved?.w === this.w && saved.h === this.h && validQuad(saved.pts)) {
      this.pts = saved.pts;
      if (saved.zoom >= 1 && saved.zoom <= MAX_ZOOM) Object.assign(this, { zoom: saved.zoom, sx: saved.sx, sy: saved.sy });
    }
    else {
      const r = Math.min(this.w, this.h) * 0.36, a = [9, 99, 189, 279].map(d => d * Math.PI / 180);
      this.pts = a.map(t => [this.w / 2 + r * Math.sin(t), this.h / 2 - r * Math.cos(t)]);
    }
  }
  // Videopixel je Bildpunkt im Ausschnitt
  get k() { return this.vw / this.zoom / this.w; }
  draw(g) { g.drawImage(this.video, this.sx, this.sy, this.w * this.k, this.h * this.k, 0, 0, this.w, this.h); }
  // Ausschnitt ändern; die Kalibrierpunkte bleiben dabei auf derselben Stelle des Boards
  crop(zoom, sx, sy) {
    const old = this.pts.map(([x, y]) => [this.sx + x * this.k, this.sy + y * this.k]);
    this.zoom = Math.max(1, Math.min(MAX_ZOOM, zoom));
    this.sx = Math.max(0, Math.min(this.vw - this.w * this.k, sx)); this.sy = Math.max(0, Math.min(this.vh - this.h * this.k, sy));
    this.pts = old.map(([x, y]) => [(x - this.sx) / this.k, (y - this.sy) / this.k]);
  }
  zoomAt(zoom, x, y) { // der Punkt x,y bleibt unter dem Finger
    const px = this.sx + x * this.k, py = this.sy + y * this.k, k = this.vw / Math.max(1, Math.min(MAX_ZOOM, zoom)) / this.w;
    this.crop(zoom, px - x * k, py - y * k);
  }
  pan(dx, dy) { this.crop(this.zoom, this.sx - dx * this.k, this.sy - dy * this.k); }
  get inFrame() { return this.pts.every(([x, y]) => x >= 0 && y >= 0 && x <= this.w && y <= this.h); }
  grab() { this.draw(this.ctx); return this.ctx.getImageData(0, 0, this.w, this.h).data; }
  refine() { const r = refine(this.grab(), this.w, this.h, this.pts); if (r.score > 0.2 && validQuad(r.pts)) { this.pts = r.pts; return true; } return false; }
  // Zoom während der automatischen Suche
  get searchRange() { return this.hwRange || { min: 1, max: MAX_ZOOM }; }
  get searchValue() { return this.hwRange ? this.hw : this.zoom; }
  searchZoom(z, x = this.w / 2, y = this.h / 2) {
    this.seen = null; this.hits = 0;
    if (!this.hwRange) { this.zoomAt(z, x, y); return this.keepView(); }
    this.hw = Math.max(this.hwRange.min, Math.min(this.hwRange.max, z)); this.wish = this.hw; this.applyHw();
  }
  async applyHw() { // immer nur eine Anfrage gleichzeitig, der letzte Wunsch zählt
    if (this.busy) return; this.busy = true;
    try { while (this.wish !== null) { const zoom = this.wish; this.wish = null; await this.track.applyConstraints({ advanced: [{ zoom }] }); } }
    catch { this.hwRange = null; this.hw = 1; this.wish = null; }
    this.busy = false;
  }
  keepView() { this.home = { zoom: this.zoom, sx: this.sx, sy: this.sy }; }
  get lens() { return { f: 0.85 * Math.max(this.w, this.h) * this.zoom * this.hw, cx: (this.vw / 2 - this.sx) / this.k, cy: (this.vh / 2 - this.sy) / this.k }; }

  // Automatik: Board suchen, Anweisungen melden, bei ruhigem Bild von selbst starten
  search() {
    // Bisherigen Stand aufheben: steht die Kamera noch gleich, geht es damit weiter (sonst würden steckende Pfeile als leeres Board gelten)
    this.old = this.det && (Date.now() - (this.resumed || 0) > 15000 ? (this.again = 0) : ++this.again) < 3 ? { det: this.det, pts: this.pts, zoom: this.zoom, sx: this.sx, sy: this.sy, src: this.source(this.pts) } : null;
    this.det = null; this.paused = true; this.searching = true; this.state = 'sucht'; this.seen = null; this.hits = 0; this.n = 0; const v = this.home || { zoom: 1, sx: 0, sy: 0 }; this.crop(v.zoom, v.sx, v.sy); }
  source(pts) { return pts.map(([x, y]) => [this.sx + x * this.k, this.sy + y * this.k]); }
  look() {
    const q = locate(this.grab(), this.w, this.h), last = this.seen;
    this.seen = null;
    if (!q.ok) { this.hits = 0; return this.onEvent({ type: 'guide', code: q.code }); }
    const d = new Detector(this.w, this.h, q.pts, this.lens);
    this.seen = this.pts = q.pts;
    const code = d.s * this.k < (this.zoom > 1 ? 0.5 : 0.85) ? 'far' : d.slant < 0.2 ? 'flat' : d.slant > 0.9 ? 'steep' : 'hold';
    if (code !== 'hold') { this.hits = 0; return this.onEvent({ type: 'guide', code }); }
    const still = last && q.pts.every((p, i) => Math.hypot(p[0] - last[i][0], p[1] - last[i][1]) < 4 * d.s + 2);
    this.hits = still ? this.hits + 1 : 0;
    if (this.hits < 2) return this.onEvent({ type: 'guide', code });
    const o = this.old, now = this.source(q.pts);
    if (o && now.every((p, i) => Math.hypot(p[0] - o.src[i][0], p[1] - o.src[i][1]) < 9 * this.vw / this.w)) {
      Object.assign(this, { zoom: o.zoom, sx: o.sx, sy: o.sy, pts: o.pts, seen: o.pts, det: o.det, old: null, resumed: Date.now(), searching: false, paused: false, state: 'aktiv' });
      this.det.prev = this.det.wait = null; this.det.stable = 0;
      return this.onEvent({ type: 'found', again: true });
    }
    // so weit heranzoomen, wie Board samt steckender Pfeile ins Bild passen (nie über die echte Auflösung hinaus)
    const box = Array.from({ length: 24 }, (_, i) => polar(R.edge, i * 15)).flatMap(([x, y]) => [d.out(x, y, 0), d.out(x, y, 150)]);
    const xs = box.map(p => this.sx + p[0] * this.k), ys = box.map(p => this.sy + p[1] * this.k), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const z = Math.max(1, Math.min(MAX_ZOOM, Math.max(this.zoom, this.vw / this.w), this.vw / (x1 - x0), this.vh / (y1 - y0)));
    this.crop(z, (x0 + x1) / 2 - this.vw / z / 2, (y0 + y1) / 2 - this.vh / z / 2);
    if (!this.refine() || !this.inFrame || !this.start()) { this.search(); return this.onEvent({ type: 'guide', code: 'unclear' }); }
    this.seen = this.pts;
    this.onEvent({ type: 'found' });
  }
  start() {
    if (!validQuad(this.pts)) return false;
    try { localStorage.setItem(`${KEY}.${this.w}x${this.h}`, JSON.stringify({ w: this.w, h: this.h, pts: this.pts, zoom: this.zoom, sx: this.sx, sy: this.sy })); } catch { /* egal */ }
    this.det = new Detector(this.w, this.h, this.pts, this.lens);
    this.paused = false; this.searching = false; this.state = 'aktiv';
    return true;
  }
  // Die letzten zehn ausgewerteten Bilder merken (nur auf diesem Gerät), um Fehler zeigen zu können
  keep(text, tip) {
    const c = document.createElement('canvas'); c.width = this.w; c.height = this.h;
    c.getContext('2d').drawImage(this.cv, 0, 0); const q = { c, text: `${new Date().toTimeString().slice(0, 8)} ${text}`, tip };
    if (text === 'ready') { this.base = q; this.shots = []; } else this.shots = [...(this.shots || []), q].slice(-9); // das leere Board bleibt immer dabei
  }
  async sheet() {
    if (this.stream) { this.grab(); this.keep(`jetzt, ${this.state}, Stand 2, Pfeile ${this.det?.darts ?? '-'}, ${Math.round(this.ms || 0)} ms, Zoom ${this.zoom.toFixed(1)}`); }
    const s = [...(this.base ? [this.base] : []), ...(this.shots || [])]; if (!s.length) return null;
    const w = Math.max(...s.map(q => q.c.width)), h = Math.max(...s.map(q => q.c.height)) + 34, o = document.createElement('canvas');
    o.width = w * 2; o.height = h * Math.ceil(s.length / 2); const g = o.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, o.width, o.height); g.font = '22px sans-serif';
    s.forEach((q, i) => { const x = i % 2 * w, y = (i >> 1) * h; g.drawImage(q.c, x, y + 34); g.fillStyle = '#fff'; g.fillText(`${i + 1}. ${q.text}${q.tip ? ', Pixel ' + q.tip.map(Math.round) : ''}`, x + 8, y + 25); });
    return new Promise(f => o.toBlob(f, 'image/jpeg', 0.92));
  }
  tick() {
    if (this.video.videoWidth && (this.video.videoWidth !== this.vw || this.video.videoHeight !== this.vh)) {
      const auto = this.searching || this.state === 'aktiv'; this.home = null;
      this.size(); this.det = null; this.paused = true; this.state = 'bereit';
      if (auto) this.search();
      return this.onEvent({ type: 'rotated' });
    }
    if (this.searching) { if (this.video.readyState >= 2 && !document.hidden && this.n++ % 4 === 3) this.look(); return; }
    if (this.paused || !this.det || this.video.readyState < 2 || document.hidden) return;
    const t = performance.now(), e = this.det.process(this.grab()), note = this.det.note;
    this.ms = Math.max(performance.now() - t, (this.ms || 0) * 0.98); // längste Rechenzeit der letzten Sekunden
    // Auch still Verworfenes festhalten, jeden Grund aber nur einmal je Pfeil, sonst verdrängt es die übrigen Bilder
    if (e) this.told = []; else if (note && !(this.told ||= []).includes(note)) { this.told.push(note); this.keep('nicht gezählt: ' + note); }
    if (e) { this.keep(e.type === 'dart' ? `Pfeil: ${e.m}x${e.n} bei ${e.x.toFixed(0)},${e.y.toFixed(0)} mm` : e.type, e.tip); this.onEvent(e); }
  }
}
