// Nur für Browsertests: ersetzt die Kamera durch das simulierte Bild
import { camera, board, addDart, frame, rng } from './sim.js';
const W = 960, H = 720, r = rng(5), cam = camera(W, H, [330, -120, 520]), bg = board(cam);
let img = bg.slice(); const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
const draw = () => g.putImageData(new ImageData(frame(img, r, 4), W, H), 0, 0); draw(); setInterval(draw, 60);
navigator.mediaDevices.getUserMedia = async () => c.captureStream(15);
const wait = ms => new Promise(f => setTimeout(f, ms));
window.fake = { cam, wait,
  async dart(x, y) { img = img.slice(); addDart(img, cam, { x, y, lean: [.05, -.1], flight: [30, 60, 190], shadow: [.35, .5] }); await wait(1300); },
  async pull() { const h = img.slice(); for (let y = 200; y < H; y++) for (let x = 300; x < 700; x++) for (let k = 0; k < 3; k++) h[(y * W + x) * 3 + k] = [190, 140, 115][k]; img = h; await wait(600); img = bg.slice(); await wait(1500); } };
