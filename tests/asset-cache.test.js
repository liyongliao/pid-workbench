const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {gzipSync}=require('node:zlib');

test('unchanged geometry survives parallel loads and renewed logins; new hashes fetch independently',async t=>{
 const stores=new Map(),requests=[];
 const url='/api/platforms/l/';
 const data=new Map([['big',Buffer.alloc(17*1024*1024,65)]]);
 const storage={
  async keys(){return [...stores.keys()]},
  async delete(name){return stores.delete(name)},
  async open(name){
   if(!stores.has(name)){
    const records=new Map();
    stores.set(name,{
     async put(key,response){records.set(key,await response.blob())},
     async match(key){if(records.has(key))return new Response(records.get(key))},
     async keys(){return [...records.keys()]},async delete(key){return records.delete(key)}
    })
   }
   return stores.get(name)
  }
 };
 const original={};
 for(const key of ['location','caches','fetch'])original[key]=Object.getOwnPropertyDescriptor(globalThis,key);
 t.after(()=>{for(const [key,descriptor] of Object.entries(original)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]}});
 Object.assign(globalThis,{location:{origin:'https://viewer.example'},caches:storage,fetch:async address=>{
  if(address==='/api/health')return Response.json({instance:'library'});
  const target=new URL(address);
  assert.equal(target.searchParams.get('pack'),'gzip');
  const id=target.pathname.split('/').pop();requests.push(id);
  return new Response(gzipSync(data.get(id)||Buffer.from(id)),{headers:{'Content-Type':'application/gzip','Cache-Control':'private, immutable'}})
 }});
 const source=readFileSync(require.resolve('../cad-workbench/static/asset-cache.js'),'utf8');
 const load=pass=>import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')+'#'+pass);
 const session={authenticated:true,role:'editor',login:'test',teams:['A'],csrf:'first'};
 const first=await load(1);
 await first.initAssetCache(session);
 const hashes=['big',...Array.from({length:200},(_,i)=>String(i))];
 await Promise.all(hashes.map(async id=>{
  const bytes=await (await first.cachedAsset(url+id)).arrayBuffer();
  assert.equal(bytes.byteLength,(data.get(id)||Buffer.from(id)).length)
 }));
 const next=await load(2);
 await next.initAssetCache({...session,csrf:'second'});
 for(const id of hashes)assert.ok((await next.cachedAsset(url+id)).ok);
 assert.deepEqual(requests.slice().sort(),hashes.slice().sort());
 assert.equal(await (await next.cachedAsset(url+'changed')).text(),'changed');
 assert.equal(requests.length,hashes.length+1);
 await next.initAssetCache({...session,login:'other'});
 await next.cachedAsset(url+'changed');
 assert.equal(requests.length,hashes.length+2)
});
