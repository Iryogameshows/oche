// Erst Netz, bei Funkloch der gespeicherte Stand
const C = 'oche-1', F = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'fonts/sans.woff2', 'fonts/cond.woff2',
  'js/app.js', 'js/board.js', 'js/game.js', 'js/vision.js', 'js/locate.js', 'js/stats.js', 'js/config.js', 'js/camera.js', 'js/net.js', 'js/peerjs.min.js'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(F))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('oche-') && n !== C).map(n => caches.delete(n)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const q = r.clone(); caches.open(C).then(c => c.put(e.request, q)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
