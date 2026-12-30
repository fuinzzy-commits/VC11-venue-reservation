// PWA Service Worker：静态资源 network-first，离线回退缓存；API 请求永不缓存
const CACHE = 'vc11-static-v3';
const ASSETS = ['/', '/index.html', '/css/style.css', '/js/app.js', '/vendor/vue.global.js', '/manifest.json', '/icons/icon.svg', '/img/sports-scene.svg'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // 动态数据不缓存
  e.respondWith(
    fetch(req)
      .then((r) => {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return r;
      })
      .catch(() => caches.match(req).then((m) => m || caches.match('/index.html')))
  );
});
