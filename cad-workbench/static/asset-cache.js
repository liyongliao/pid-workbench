// Only content-addressed geometry reaches this cache. The catalog and current
// scene are fetched after authentication on every visit.
let cache=null,legacy=null;

export async function initAssetCache(session){
 cache=null;legacy=null;
 if(!session.authenticated)return;
 try{
  const storage=globalThis.caches;
  if(!storage)return;
  const response=await fetch('/api/health');
  if(!response.ok)return;
  const {instance}=await response.json();
  if(!instance)return;
  const identity=JSON.stringify([session.role,session.login||'',(session.teams||[]).slice().sort()]);
  const prefix='pid-assets-v2-'+instance+'-',oldPrefix='pid-assets-v1-'+instance+'-';
  const name=prefix+encodeURIComponent(identity);
  cache=await storage.open(name);
  // Reuse completed downloads from the old cache on the first upgrade.
  const oldName=oldPrefix+session.csrf;
  for(const key of await storage.keys()){
   if(key===oldName&&session.csrf)legacy=await storage.open(key);
   else if((key.startsWith(prefix)&&key!==name)||key.startsWith(oldPrefix))await storage.delete(key)
  }
 }catch{ /* The browser HTTP cache remains available when site storage is disabled. */ }
}

function unpack(response){
 if(response.headers.get('Content-Type')!=='application/gzip')return response;
 return new Response(response.body.pipeThrough(new DecompressionStream('gzip')))
}

async function save(cache,key,blob){
 const store=()=>cache.put(key,new Response(blob));
 try{await store()}catch(error){
  if(error.name==='QuotaExceededError'){
   // Evict only under actual storage pressure. K alone has over 1,900 chunks.
   const oldest=(await cache.keys()).slice(0,16);
   await Promise.all(oldest.map(request=>cache.delete(request)));
   await store()
  }else throw error
 }
}

export async function cachedAsset(url,options={}){
 const current=cache;
 if(!current)return fetch(url,options);
 const key=new URL(url,location.origin);
 if(typeof DecompressionStream==='function')key.searchParams.set('pack','gzip');
 try{
  const hit=await current.match(key.href)||await legacy?.match(new URL(url,location.origin).href);
  if(hit){options.signal?.throwIfAborted();return unpack(hit)}
 }catch(error){if(options.signal?.aborted)throw error}
 const response=await fetch(key.href,options);
 if(response.status!==200||response.redirected||!response.headers.get('Cache-Control')?.includes('immutable'))return response;
 // A Blob can be shared by storage and the renderer without teeing a large
 // decoded stream. Awaiting the write also bounds writers by loader concurrency.
 const blob=await response.blob();
 options.signal?.throwIfAborted();
 try{await save(current,key.href,blob)}catch{ /* A full or disabled cache must not prevent rendering. */ }
 return unpack(new Response(blob))
}
