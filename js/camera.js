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
    this.size();
    this.state = 'bereit'; this.paused = true;
    this.timer = setInterval(() => this.tick(), 100);
  }
  stop() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null; this.det = null; this.state = 'aus'; this.paused = true; this.searching = false; this.seen = null;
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
  get lens() { return { f: 0.85 * Math.max(this.w, this.h) * this.zoom, cx: (this.vw / 2 - this.sx) / this.k, cy: (this.vh / 2 - this.sy) / this.k }; }

  // Automatik: Board suchen, Anweisungen melden, bei ruhigem Bild von selbst starten
  search() { this.det = null; this.paused = true; this.searching = true; this.state = 'sucht'; this.seen = null; this.hits = 0; this.n = 0; this.crop(1, 0, 0); }
  look() {
    const q = locate(this.grab(), this.w, this.h), last = this.seen;
    this.seen = null;
    if (!q.ok) { this.hits = 0; return this.onEvent({ type: 'guide', code: q.code }); }
    const d = new Detector(this.w, this.h, q.pts, this.lens);
    this.seen = this.pts = q.pts;
    const code = d.s * this.k < 0.85 ? 'far' : d.slant < 0.2 ? 'flat' : d.slant > 0.9 ? 'steep' : 'hold';
    if (code !== 'hold') { this.hits = 0; return this.onEvent({ type: 'guide', code }); }
    const still = last && q.pts.every((p, i) => Math.hypot(p[0] - last[i][0], p[1] - last[i][1]) < 4 * d.s + 2);
    this.hits = still ? this.hits + 1 : 0;
    if (this.hits < 2) return this.onEvent({ type: 'guide', code });
    // so weit heranzoomen, wie Board samt steckender Pfeile ins Bild passen (nie über die echte Auflösung hinaus)
    const box = Array.from({ length: 24 }, (_, i) => polar(R.edge, i * 15)).flatMap(([x, y]) => [d.out(x, y, 0), d.out(x, y, 150)]);
    const xs = box.map(p => p[0]), ys = box.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const z = Math.max(1, Math.min(MAX_ZOOM, this.vw / this.w, this.w / (x1 - x0), this.h / (y1 - y0)));
    this.crop(z, ((x0 + x1) / 2 - this.w / z / 2) * this.vw / this.w, ((y0 + y1) / 2 - this.h / z / 2) * this.vh / this.h);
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
  tick() {
    if (this.video.videoWidth && (this.video.videoWidth !== this.vw || this.video.videoHeight !== this.vh)) {
      const auto = this.searching || this.state === 'aktiv';
      this.size(); this.det = null; this.paused = true; this.state = 'bereit';
      if (auto) this.search();
      return this.onEvent({ type: 'rotated' });
    }
    if (this.searching) { if (this.video.readyState >= 2 && !document.hidden && this.n++ % 4 === 3) this.look(); return; }
    if (this.paused || !this.det || this.video.readyState < 2 || document.hidden) return;
    const e = this.det.process(this.grab());
    if (e) this.onEvent(e);
  }
}
