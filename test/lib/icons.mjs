// App-Symbol aus dem Simulator-Board erzeugen
import fs from 'node:fs'; import zlib from 'node:zlib'; import { camera, board } from './sim.js';
for (const n of [192, 512]) {
  const im = board(camera(n, n, [0, 0.01, 385])), raw = Buffer.alloc(n * (n * 3 + 1));
  for (let y = 0; y < n; y++) for (let x = 0; x < n * 3; x++) raw[y * (n * 3 + 1) + 1 + x] = Math.round(im[y * n * 3 + x]);
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8); o.writeUInt32BE(d.length); o.writeUInt32BE(zlib.crc32(b), 4); return Buffer.concat([o.subarray(0, 4), b, o.subarray(4)]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(n); h.writeUInt32BE(n, 4); h[8] = 8; h[9] = 2;
  fs.writeFileSync(`app/icon-${n}.png`, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
