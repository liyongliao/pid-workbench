const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const dir=path.join(__dirname,'../cad-workbench/static');
const core=import('data:text/javascript;base64,'+fs.readFileSync(path.join(dir,'three.core.min.js')).toString('base64'));
const source=fs.readFileSync(path.join(dir,'platform-scene.js'),'utf8').replace(/^import .*;$/gm,'').replace('export async function','async function');

// A small native line tile with the same padded arrays as an exported model.
function lineTile(y){
 const header=Buffer.from(JSON.stringify([{vertices:2,indices:2,mode:1,alpha:1,nodes:[2,0]}]));
 const start=4+Math.ceil(header.length/4)*4;
 const buffer=new ArrayBuffer(start+24+8+8+8);
 new DataView(buffer).setUint32(0,header.length,true);
 new Uint8Array(buffer,4,header.length).set(header);
 new Float32Array(buffer,start,6).set([0,y,0,1,y,0]);
 new Uint32Array(buffer,start+40,2).set([0,1]);
 return buffer
}

test('a failed overview stays incomplete until retry and the section follows recovered tiles and exploded geometry',async()=>{
 const T=await core;
 const parts=new Map([[0,lineTile(0)],[5,lineTile(5)],[11,lineTile(11)]]);
 const tiles=[...parts].map(([y,buffer])=>({min:[0,y,0],max:[1,y,0],low:{asset:String(y),bytes:buffer.byteLength}}));
 const presets={overview:['Overview',[0,0,0],[0,1,3]],lower:['Lower',[0,5,0],[0,1,3],5],all:['All']};
 const controller=new AbortController(),groups=new Map();
 let failed=true,release,attempts=0;
 async function cachedAsset(url){
  const y=Number(url.split('/').at(-1));
  if(y===11){
   attempts++;
   if(failed)return {ok:false};
   await new Promise(resolve=>{release=resolve})
  }
  return {ok:true,arrayBuffer:async()=>parts.get(y)}
 }
 const open=vm.runInNewContext(source+'\nopenPlatform',{T,PidProject:{views:{k:presets}},cachedAsset,AbortController,DOMException,TextDecoder,performance,setTimeout,clearTimeout});
 const view={scene:new T.Scene(),camera:new T.PerspectiveCamera(),control:{target:new T.Vector3()},renderer:{},light:{set(){},setRainVolume(){}},
  canvas:{clientWidth:800,clientHeight:600},setCamera(){},invalidate(){},attachPlatformGroup(group){
   groups.set(group.children[0].geometry.attributes.position.getY(0),group)
  }};
 await open(view,'k',controller.signal,()=>{},()=>{},{version:1,tiles});
 try{
  assert.equal(await view.overviewPending,false);assert.equal(attempts,2);
  assert.equal(view.platformHasErrors,true);
  view.platformEnvironment('lower');failed=false;view.retryPlatform();
  const recovery=view.overviewPending;
  assert.ok(recovery);assert.equal(attempts,3);release();
  assert.equal(await recovery,true);assert.equal(view.overviewPending,null);assert.equal(view.platformHasErrors,false);
  const above=groups.get(11).children[0],onPlane=groups.get(5).children[0];
  assert.equal(above.layers.test(view.camera.layers),false);assert.equal(above.visible,true);
  assert.equal(onPlane.layers.test(view.camera.layers),true);
  view.explode=1;view.platformBoundsChanged();assert.equal(above.layers.test(view.camera.layers),true);
  view.explode=0;view.platformBoundsChanged();assert.equal(above.layers.test(view.camera.layers),false);
  view.platformEnvironment('all');assert.equal(above.layers.test(view.camera.layers),true);
 }finally{controller.abort()}
});
