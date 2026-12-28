// Kamera öffnen, Bilder holen, Erkennung takten, Kalibrierung speichern
import { Detector, refine } from './vision.js';
import { validQuad } from './board.js';
const KEY = 'oche.cal', SIZE = 960;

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
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* egal */ }
    if (saved?.w === this.w && saved.h === this.h && validQuad(saved.pts)) this.pts = saved.pts;
    else {
      const r = Math.min(this.w, this.h) * 0.36, a = [9, 99, 189, 279].map(d => d * Math.PI / 180);
      this.pts = a.map(t => [this.w / 2 + r * Math.sin(t), this.h / 2 - r * Math.cos(t)]);
    }
  }
  grab() { this.ctx.drawImage(this.video, 0, 0, this.w, this.h); return this.ctx.getImageData(0, 0, this.w, this.h).data; }
  refine() { const r = refine(this.grab(), this.w, this.h, this.pts); if (r.score > 0.2 && validQuad(r.pts)) { this.pts = r.pts; return true; } return false; }
  start() {
    if (!validQuad(this.pts)) return false;
    try { localStorage.setItem(KEY, JSON.stringify({ w: this.w, h: this.h, pts: this.pts })); } catch { /* egal */ }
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
