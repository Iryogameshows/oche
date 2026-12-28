// Kleiner lokaler Server zum Testen: node serve.mjs  ->  http://localhost:5178
import http from 'node:http'; import fs from 'node:fs/promises'; import path from 'node:path';
const root = path.resolve(import.meta.dirname), T = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
http.createServer(async (q, r) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') { r.writeHead(302, { location: '/app/' }); return r.end(); } if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root + path.sep)) { r.writeHead(403); return r.end(); }
  try { const b = await fs.readFile(f); r.writeHead(200, { 'content-type': (T[f.split('.').pop()] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store' }); r.end(b); } catch { r.writeHead(404); r.end(); }
}).listen(5178, '127.0.0.1');
