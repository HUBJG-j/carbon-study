// A versioned allowlist. Never store an API response, a material, a pairing code or a credential.
const name = 'cml-shell-__CML_BUILD__'
const shell = ['/', '/mark.svg', '/offline.html', /*__CML_ENTRY__*/]
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async()=>{
      const cache=await caches.open(name)
      await cache.addAll(shell.map(p=>new Request(p,{credentials:'omit',cache:p==='/'?'reload':'default'})))
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (e) => e.waitUntil((async()=>{
  await self.clients.claim()
  for(const k of await caches.keys()){
    if(k.startsWith('cml-shell-')&&k!==name)await caches.delete(k)
  }
})()))
self.addEventListener('fetch', (e) => {
  const req = e.request,
    u = new URL(req.url)
  if (req.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  if (!shell.includes(u.pathname)||u.search||req.headers.has('range')) return
  e.respondWith((async()=>{
    const cache=await caches.open(name)
    const cached=await cache.match(u.pathname)
    if(cached)return cached
    try{return await fetch(req)}catch{
      if(req.mode==='navigate')return (await cache.match('/offline.html'))||Response.error()
      return Response.error()
    }
  })())
})
