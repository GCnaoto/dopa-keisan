'use strict';

// 他のGitHub Pagesアプリのキャッシュと区別する。配信ファイルの更新時は版を上げる。
const prefix='dopa-keisan:'+self.registration.scope+':';
const cacheName=prefix+'v1';
const assets=[
  './','style.css','sprites.js','battle.js','game.js','manifest.webmanifest',
  'meadow.png','sunset.png','ice.png','battle.mp3','fonts/lilita.ttf','fonts/mochiy.ttf',
  'icons/icon-192.png','icons/icon-512.png','icons/maskable-512.png',
  'icons/apple-touch-icon.png','icons/favicon.png'
];

self.addEventListener('install',event=>{
  // 全ステージの素材がそろってから新しい版を有効にする。
  event.waitUntil(caches.open(cacheName).then(cache=>
    cache.addAll(assets.map(path=>new Request(path,{cache:'reload'})))
  ));
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const names=await caches.keys();
    await Promise.all(names.filter(n=>n.startsWith(prefix)&&n!==cacheName).map(n=>caches.delete(n)));
    await self.clients.claim();
  })());
});

/** <summary>音楽の途中から再生するリクエストには、保存した曲の該当バイトだけを返す。</summary> */
async function musicRange(response,range) {
  const match=/^bytes=(\d+)-(\d*)$/.exec(range);
  if(!match) return response;
  const data=await response.blob();
  const start=Number(match[1]);
  const end=match[2]?Math.min(Number(match[2]),data.size-1):data.size-1;
  if(start>end) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.size}});
  return new Response(data.slice(start,end+1,data.type),{status:206,headers:{
    'Accept-Ranges':'bytes','Content-Length':String(end-start+1),
    'Content-Range':'bytes '+start+'-'+end+'/'+data.size
  }});
}

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||!request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async()=>{
    // index.html を直接開いた場合もホーム画面と同じ入り口を使う。
    const key=request.url.split('?')[0]===self.registration.scope+'index.html'
      ? self.registration.scope : request;
    const response=await caches.match(key,{cacheName,ignoreSearch:true});
    if(!response) return fetch(request);
    const range=request.headers.get('Range');
    if(range && request.destination==='audio') return musicRange(response,range);
    return response;
  })());
});
