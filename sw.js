// Оболочка приложения открывается и без связи. Данные сюда не попадают.
const C = 'tren-shell'; // 2026-12-24: пакетный каталог и IndexedDB
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(['./', 'energy.js', 'technogym.js', 'inbody.js', 'manifest.webmanifest', 'icon-180.png', 'zxing-browser.min.js']))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/photo/') || /\/technogym\/(catalog\.json|packs\/)/.test(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(C), old = await c.match(e.request, { ignoreSearch: true });
    const fallback = old || (e.request.mode === 'navigate' && u.pathname === new URL('index.html',self.registration.scope).pathname ? await c.match('./') : null);
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!fallback) return net;
    net.catch(() => {});
    return Promise.race([net.catch(() => fallback), new Promise(r => setTimeout(r, 3000, fallback))]);
  })());
});
