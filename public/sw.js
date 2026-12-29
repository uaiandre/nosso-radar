/* Cache somente de arquivos estáticos da mesma pasta (inclui só as 3 artes fixas dos gatos). Nunca API, sessão ou avatars. */
const CACHE = 'nosso-radar-shell-v1';
const root = new URL('./', self.registration.scope);
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([root.href,new URL('icon.svg',root).href]))); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key=>key.startsWith('nosso-radar-shell-')&&key!==CACHE).map(key=>caches.delete(key))))); });
self.addEventListener('fetch', event => {
  const req=event.request, url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==root.origin||!url.pathname.startsWith(root.pathname)||req.headers.has('authorization')||url.search) return;
  const rel=url.pathname.slice(root.pathname.length);
  const allowed=req.mode==='navigate'&&(rel===''||rel==='index.html')||/^(assets\/|fonts\/)/.test(rel)||/^(icon(?:-192|-512)?\.(svg|png)|manifest\.webmanifest|cidade-sp\.svg|pets\/(?:saturno|lua|orion)\.png)$/.test(rel);
  if(!allowed)return;
  event.respondWith(fetch(req).then(response=>{if(response.ok&&response.type==='basic'){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(req,copy));}return response;}).catch(()=>caches.match(req).then(cached=>cached||(req.mode==='navigate'?caches.match(root.href):undefined)).then(cached=>cached||Response.error())));
});
