// Immutable geometry is scoped to the current library and authenticated session.
let cachePromise=null,writers=0;
const maxChunk=16*1024*1024,capacity=192;
export async function initAssetCache(session){
 if(!session.authenticated||!globalThis.caches)return;
 try{
  const response=await fetch('/api/health');if(!response.ok)return;
  const health=await response.json(),prefix='pid-assets-v1-'+health.instance+'-',name=prefix+session.csrf;
  for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==name)await caches.delete(key);
  cachePromise=caches.open(name).catch(()=>null)
 }catch{cachePromise=null}
}
async function storeChunk(cache,key,response){
 let size=0;
 try{
  const body=response.body.pipeThrough(new TransformStream({transform(chunk,controller){
   size+=chunk.byteLength;
   if(size>maxChunk){controller.error(new RangeError('分块超出缓存上限'));return}
   controller.enqueue(chunk)
  }}));
  const headers=new Headers(response.headers);
  for(const name of ['content-encoding','content-length','vary'])headers.delete(name);
  await cache.put(key,new Response(body,{headers}));
  const keys=await cache.keys();
  await Promise.all(keys.slice(0,Math.max(0,keys.length-capacity)).map(old=>cache.delete(old)))
 }catch{ /* The caller can render the network response even when storage is full. */ }
 finally{writers--}
}
export async function cachedAsset(url,options={}){
 const key=new URL(url,location.origin).href;
 const cache=await cachePromise;
 if(cache){
  let hit;try{hit=await cache.match(key)}catch{}
  options.signal?.throwIfAborted();
  if(hit)return hit
 }
 const response=await fetch(url,options);
 if(cache&&response.ok&&response.body&&!options.signal?.aborted&&writers<3&&
    Number(response.headers.get('Content-Length'))<=maxChunk&&typeof TransformStream!=='undefined'){
  writers++;void storeChunk(cache,key,response.clone())
 }
 return response
}
