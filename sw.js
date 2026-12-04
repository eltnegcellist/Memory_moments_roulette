const CACHE='baby-roulette-pages-v1.5.0-notice-20261205';
const ASSETS=["./","./index.html","./reset.html","./style.css?v=audit-settings-20261202","./deluxe.css?v=1.3.0-release-20261109","./features.css?v=audit-settings-20261202","./share-studio.css?v=audit-settings-20261202","./i18n.js?v=audit-experiment-20261202","./navigation.js?v=audit-settings-20261202","./app.js?v=audit-experiment-20261202","./wheel.js?v=photo-wheel-20261117-e","./deck.js?v=remove-duplicate-notice-20261205","./deluxe.js?v=fortune-l10n-20261120-b","./mp4-duration-fix.js?v=audit-offline-media-20261202","./media-save.js?v=audit-offline-media-20261202","./features.js?v=audit-settings-20261202","./shared-html-i18n.js?v=audit-offline-media-20261202","./share-studio.js?v=audit-settings-20261202","./hidden-settings.js?v=1.3.0-release-20261109","./manifest.intl.webmanifest?v=audit-offline-media-20261202","./manifest.webmanifest?v=audit-offline-media-20261202","./icons/memory-roulette-omikuji.png?v=memorybrand3"];
const scope=new URL(self.registration.scope);
if(!scope.pathname.endsWith('/'))scope.pathname+='/';
const indexUrl=new URL('index.html',scope);
const resetUrl=new URL('reset.html',scope);
const resetRoute=new URL('reset',scope);
const inScope=url=>url.origin===scope.origin&&url.pathname.startsWith(scope.pathname);
const htmlResponse=response=>/^text\/html(?:\s*;|\s*$)/i.test(response.headers?.get('Content-Type')||'');

async function precache(){
  // Static hosts can redirect these two documents to their clean URLs.
  const documents=new Map([[indexUrl.href,scope.href],[resetUrl.href,resetRoute.href]]);
  const assets=ASSETS.map(asset=>new URL(asset,scope));
  const requests=assets.filter(url=>!documents.has(url.href))
    .map(url=>new Request(url,{cache:'reload',redirect:'error'}));
  const pages=await Promise.all(Array.from(documents,async ([original,canonical])=>{
    const response=await fetch(new Request(original,{cache:'reload',mode:'same-origin'}));
    if(!response.ok||!htmlResponse(response)||(response.url!==original&&response.url!==canonical)){
      throw new Error('Unexpected precache document: '+original);
    }
    // Offline navigation requires a response without the redirected flag.
    if(!response.redirected)return [original,response];
    const headers=new Headers(response.headers);
    headers.delete('Content-Encoding');
    headers.delete('Content-Length');
    return [original,new Response(response.body,{headers})];
  }));
  const cache=await caches.open(CACHE);
  await cache.addAll(requests);
  await Promise.all(pages.map(([url,response])=>cache.put(url,response)));
}

self.addEventListener('install',event=>{
  event.waitUntil(precache().then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(
    keys.filter(key=>key.startsWith('baby-roulette-pages-')&&key!==CACHE).map(key=>caches.delete(key))
  )).then(()=>self.clients.claim()));
});
async function offlineResponse(request,url){
  const cache=await caches.open(CACHE);
  const exact=await cache.match(request);
  if(exact)return exact;
  if(request.mode!=='navigate'||(request.destination&&request.destination!=='document'))return Response.error();
  let destination;
  if(url.pathname===resetUrl.pathname||url.pathname===resetRoute.pathname)destination=resetUrl;
  else if(url.pathname===scope.pathname||url.pathname===indexUrl.pathname)destination=indexUrl;
  else return Response.error();
  return await cache.match(destination.href)||Response.error();
}
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url);
  if(!inScope(url))return;
  const response=fetch(request).then(result=>{
    // Pages can return the HTML shell for a missing non-document resource.
    if(request.mode!=='navigate'&&htmlResponse(result))return Response.error();
    return result;
  });
  event.waitUntil(response.then(result=>{
    if(!result.ok||result.redirected||result.status===206||!result.url||!inScope(new URL(result.url)))return;
    const copy=result.clone();
    return caches.open(CACHE).then(cache=>cache.put(request,copy));
  }).catch(()=>{}));
  event.respondWith(response.catch(()=>offlineResponse(request,url)));
});
