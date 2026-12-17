// Cache the public shell only. Private course data and actions always require a live server.
const name = 'cml-shell-1'
self.addEventListener('install', (e) =>
  e.waitUntil(
    caches
      .open(name)
      .then((c) => c.addAll(['/mark.svg', '/offline.html']))
      .then(() => self.skipWaiting()),
  ),
)
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  const req = e.request,
    u = new URL(req.url)
  if (req.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  if (req.mode === 'navigate') e.respondWith(fetch(req).catch(() => caches.match('/offline.html')))
})
