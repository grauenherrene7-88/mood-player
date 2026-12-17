// 曲調プレイヤー：アプリ本体をキャッシュしてオフラインで開けるようにする
const CACHE = 'mood-player-v1.3.0';
const FILES = ['./', 'index.html', 'app.js', 'jsmediatags.min.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, {ignoreSearch: true}).then(hit => hit ||
      fetch(req).catch(() => req.mode === 'navigate' ? caches.match('index.html') : Response.error()))
  );
});
