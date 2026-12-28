// Kamera öffnen, Bilder holen, Erkennung takten, Kalibrierung speichern
import { Detector, refine } from './vision.js';
import { validQuad } from './board.js';
const KEY = 'oche.cal', SIZE = 960;
export const MAX_ZOOM = 4;

export class Camera {
  constructor(video, onEvent) {
    this.video = video; this.onEvent = onEvent;
    this.cv = document.createElement('canvas');
    this.ctx = this.cv.getContext('2d', { willReadFrequently: true });
    this.state = 'aus'; this.pts = null; this.det = null; this.paused = true;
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
    this.stream = null; this.det = null; this.state = 'aus'; this.paused = true;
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
  start() {
    if (!validQuad(this.pts)) return false;
    try { localStorage.setItem(`${KEY}.${this.w}x${this.h}`, JSON.stringify({ w: this.w, h: this.h, pts: this.pts, zoom: this.zoom, sx: this.sx, sy: this.sy })); } catch { /* egal */ }
    this.det = new Detector(this.w, this.h, this.pts);
    this.paused = false; this.state = 'aktiv';
    return true;
  }
  tick() {
    if (this.video.videoWidth && (this.video.videoWidth !== this.vw || this.video.videoHeight !== this.vh)) {
      this.size(); this.det = null; this.paused = true; this.state = 'bereit';
      return this.onEvent({ type: 'rotated' });
    }
    if (this.paused || !this.det || this.video.readyState < 2 || document.hidden) return;
    const e = this.det.process(this.grab());
    if (e) this.onEvent(e);
  }
}
