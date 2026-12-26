// Wersję podnieś przy każdej zmianie plików, żeby telefon pobrał nowe.
const V='kalorie-serie-v71';
const FILES=['./','index.html','team.mjs','gyms.mjs','gymmap.mjs','leaflet.mjs','leaflet.css','scanner.mjs','exercises.mjs','timer.mjs','progress.mjs','rest.mjs','advisor.mjs','zxing.mjs','supabase.mjs','config.js','manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png','icon-maskable-512.png','logo.svg','regulamin.html'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
// Najpierw sieć (zawsze najnowsza wersja), bez internetu z pamięci telefonu.
function fresh(req,key){
  const net=fetch(req,{cache:'no-cache'}).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(x=>x.put(key||req,c))}return res});
  const slow=new Promise(ok=>setTimeout(ok,4000)).then(()=>caches.match(key||req,{ignoreSearch:true}));
  return Promise.race([net.catch(()=>caches.match(key||req,{ignoreSearch:true})),slow.then(m=>m||net)]);
}
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);
  if(u.origin===location.origin){e.respondWith(fresh(r,r.mode==='navigate'?'index.html':null));return}
  if(/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)){
    e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{const c=res.clone();caches.open(V).then(x=>x.put(r,c));return res})));
  }
});
// Powiadomienia push (np. ktoś z ekipy opublikował trening)
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch{d={body:e.data&&e.data.text()}}
  e.waitUntil(self.registration.showNotification(d.title||'Gruszczyńscy',{body:d.body||'',icon:'icon-192.png',badge:'icon-192.png',tag:d.tag,data:{url:d.url||'./'}}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const url=new URL((e.notification.data&&e.notification.data.url)||'./',self.registration.scope).href;
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    for(const c of list){if('focus' in c){if(c.navigate)c.navigate(url);return c.focus()}}
    return clients.openWindow(url);
  }));
});
