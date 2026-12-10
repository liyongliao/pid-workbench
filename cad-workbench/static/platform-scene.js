import {cachedAsset} from './asset-cache.js';
import * as T from 'three';
import {industrialMaterial} from './industrial-surfaces.js';

function unpack(buffer,material){
 const headerSize=new DataView(buffer).getUint32(0,true);
 const descriptions=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,headerSize)));
 let offset=4+Math.ceil(headerSize/4)*4;
 const group=new T.Group();
 for(const {vertices,indices,mode,alpha,finishes,nodes} of descriptions){
  const g=new T.BufferGeometry(),n=vertices*3;
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(buffer,offset,n),3));offset+=n*4;
  g.setAttribute('normal',new T.BufferAttribute(new Int8Array(buffer,offset,n),3,true));offset+=Math.ceil(n/4)*4;
  g.setAttribute('color',new T.BufferAttribute(new Uint8Array(buffer,offset,n),3,true));offset+=Math.ceil(n/4)*4;
  g.setIndex(new T.BufferAttribute(new Uint32Array(buffer,offset,indices),1));offset+=indices*4;
  if(mode===4){
   const kinds=new Uint8Array(vertices);
   let start=0;
   for(let i=0;i<(finishes?.length||0);i+=2){kinds.fill(finishes[i+1],start,finishes[i]);start=finishes[i]}
   g.setAttribute('finishKind',new T.BufferAttribute(kinds,1))
  }
  const m=material(mode,alpha),obj=mode===4?new T.Mesh(g,m):new T.LineSegments(g,m);
  obj.userData.sourceRuns=nodes;obj.castShadow=mode===4&&alpha>=.9;obj.receiveShadow=mode===4;group.add(obj);
 }
 if(offset!==buffer.byteLength)throw Error('模型分块数据长度不符');
 return group
}

export async function openPlatform(view,id,signal,addButton,progress,manifest=null,overviewBounds=null){
 const url='/api/platforms/'+id+'/';
 if(!manifest){
  const response=await fetch(url+'index.json',{signal});
  if(!response.ok)throw Error('平台模型目录读取失败');
  manifest=await response.json()
 }
 const {version,skylight}=manifest;signal.throwIfAborted();
 // An empty tile is just the four-byte length and the padded [] header.
 const tiles=(manifest.tiles||[]).filter(t=>t.low?.bytes>8||t.full?.bytes>8);
 if(version!==1||!tiles.length)throw Error('平台模型目录无效');
 const root=new T.Group(),materials=new Map(),detail=new Map(),overviews=new Map();
 const plane=new T.Plane(new T.Vector3(0,-1,0),0);
 const bounds=new T.Box3();
 for(const tile of tiles){tile.box=new T.Box3(new T.Vector3(...tile.min),new T.Vector3(...tile.max));bounds.union(tile.box);tile.lingerBox=tile.box.clone().expandByScalar(1);tile.detailRange=Math.max(16,tile.box.min.distanceTo(tile.box.max)*1.5)}
 const presets=globalThis.PidProject?.views?.[id] || (overviewBounds?{overview:["水上总览"],all:["全模型"]}:{all:["全模型"]});
 let cut=null,timer=0,busy=false,changed=false,ready=false,disposed=false;
 const controller=new AbortController();let stream=new AbortController(),sky=null;
 let firstResolve,firstReject,finishOverview;
 function beginOverview(){view.overviewPending=new Promise(resolve=>{finishOverview=resolve})}
 beginOverview();
 function overviewFinished(complete){
  finishOverview?.(complete);finishOverview=null;
  // A late play click must see the same failure as one made while streaming.
  if(complete||disposed)view.overviewPending=null
 }
 const firstGeometry=new Promise((resolve,reject)=>{firstResolve=resolve;firstReject=reject});
 // Disposal can happen while the sky texture is still loading.
 firstGeometry.catch(()=>{});
 const pending=[...tiles],failed=new Map(),hasDetail=tiles.some(t=>t.full);
 let workers=0,reorder=true,lastOrder=0,detailError='';

 // clear() also releases partial loads and removes all platform-only render state.
 function dispose(){
  if(disposed)return;disposed=true;overviewFinished(false);controller.abort();stream.abort();firstReject(new DOMException('已取消','AbortError'));clearTimeout(timer);signal.removeEventListener('abort',dispose);
  view.scene.remove(root);
  for(const group of [...overviews.values(),...detail.values()])view.detachPlatformGroup?.(group);
  view.light.setRainVolume(null,null);
  root.traverse(o=>o.geometry?.dispose());root.clear();for(const m of materials.values())m.dispose();
  sky?.skyVolume.value.dispose();detail.clear();overviews.clear();view.renderer.localClippingEnabled=false;if(view.grid)view.grid.visible=true;
  view.camera.fov=36;view.camera.updateProjectionMatrix();view.invalidate()
 }
 view.platformDispose=dispose;signal.addEventListener('abort',dispose,{once:true});
 if(view.grid)view.grid.visible=false;view.scene.add(root);view.renderer.localClippingEnabled=true;
 if(skylight&&Math.max(...skylight.size)<=view.renderer.getContext().getParameter(WebGL2RenderingContext.MAX_3D_TEXTURE_SIZE)){
  try{
   const response=await cachedAsset(url+skylight.asset,{signal:controller.signal});
   if(!response.ok)throw Error('甲板采光数据读取失败');
   const data=await response.arrayBuffer();controller.signal.throwIfAborted();
   if(data.byteLength!==skylight.size.reduce((n,v)=>n*v,1))throw Error('甲板采光数据不完整');
   const texture=new T.Data3DTexture(new Uint8Array(data),...skylight.size);
   texture.format=T.RedFormat;texture.minFilter=texture.magFilter=T.LinearFilter;texture.unpackAlignment=1;texture.needsUpdate=true;
   sky={skyVolume:{value:texture},skyOrigin:{value:new T.Vector3(...skylight.origin)},skySpan:{value:new T.Vector3(...skylight.size).multiplyScalar(skylight.step)}}
  }catch(error){controller.signal.throwIfAborted();console.warn('使用基础天空光',error)}
 }
 view.light.setRainVolume(sky,bounds);
 function material(mode,alpha){
  const key=mode+'/'+alpha;
  if(!materials.has(key)){
   const options={vertexColors:true,transparent:alpha<1,opacity:alpha,depthWrite:alpha>=1,clippingPlanes:[view.presetPlane,view.plane].filter(Boolean)};
   materials.set(key,mode===4?industrialMaterial({...options,clipShadows:true,side:T.DoubleSide},null,sky,view.light):new T.LineBasicMaterial(options))
  }
  return materials.get(key)
 }
 async function get(entry,requestSignal){
  const res=await cachedAsset(url+entry.asset,{signal:requestSignal});
  if(!res.ok)throw Error('平台模型分块读取失败');
  const buffer=await res.arrayBuffer();requestSignal.throwIfAborted();
  if(buffer.byteLength!==entry.bytes)throw Error('平台模型分块不完整');
  const group=unpack(buffer,material);view.attachPlatformGroup?.(group);return group
 }
 // Geometry on the far side of a preset cut cannot contribute any fragments.
 // Use the render layer so the physical roof remains available to the rain pass.
 function updateCutLayer(tile,group){
  const outside=!view.explode&&cut!==null&&(plane.normal.y>0?tile.max[1]<cut-.01:tile.min[1]>cut+.01);
  if(Boolean(group.userData.outsidePreset)===outside)return;
  group.userData.outsidePreset=outside;
  for(const mesh of group.children){
   if(outside)mesh.layers.disable(0);else mesh.layers.enable(0)
  }
 }
 function updateCutLayers(){
  for(const [tile,group] of overviews)updateCutLayer(tile,group);
  for(const [tile,group] of detail)updateCutLayer(tile,group)
 }
 view.platformBoundsChanged=updateCutLayers;
 function applyCut(height,normal){
  if(cut===height&&(height===null||plane.normal.y===normal))return;
  const attach=(cut===null)!==(height===null);
  cut=height;plane.normal.set(0,normal,0);plane.constant=height===null?0:-normal*height;
  view.presetPlane=height===null?null:plane;updateCutLayers();
  if(attach){
   const planes=[view.presetPlane,view.plane].filter(Boolean);
   for(const m of [...materials.values(),view.ghostPaint,view.ghostPen,view.outlines?.material]){
    if(m){m.clippingPlanes=planes;m.needsUpdate=true}
   }
  }
  view.light.dirty=true
 }
 // The displaced ocean mesh supplies the moving waterline in overview.
 const presetHeight=name=>name==='overview'?(view.light.referenceOcean?null:0):presets[name]?.[3]??null;
 view.refreshWaterline=()=>{
  if(view.light.preset==='overview')applyCut(presetHeight('overview'),1)
 };
 function environment(name){
  view.light.set('platform',name);
  applyCut(presetHeight(name),name==='overview'?1:-1)
 }
 view.platformEnvironment=environment;
 // Sweep a preset cut out through the model bounds before bringing the next cut in.
 view.blendPlatformEnvironment=(from='all',to='all',t)=>{
  const name=t<.5?from:to;
  if(view.light.preset!==name)view.light.set('platform',name);
  const height=presetHeight(name);
  const visibility=from===to?1:1-T.MathUtils.smoothstep(t<.5?t:1-t,.10,.50);
  const normal=name==='overview'?1:-1;
  const outside=normal>0?bounds.min.y-1:bounds.max.y+1;
  applyCut(height===null||visibility===0?null:T.MathUtils.lerp(outside,height,visibility),normal)
 };
 function presetCamera(name,aspect=view.canvas.clientWidth/Math.max(1,view.canvas.clientHeight)){
  const target=new T.Vector3(),offset=new T.Vector3();
  if(name==='overview'&&overviewBounds&&(id==='k'||!presets[name][1])){
   const box=new T.Box3(new T.Vector3(...overviewBounds.min),new T.Vector3(...overviewBounds.max));
   // Center the orbit on the working decks. Fit the mast and crane around that pivot.
   if(presets[name][1])target.fromArray(presets[name][1]);else box.getCenter(target);
   const direction=new T.Vector3(.92,.43,1);
   const fit=view.fitCamera(box,direction,aspect,target);
   return {...fit,up:[0,1,0]}
  }
  if(name==='all'){
   bounds.getCenter(target);
   const halfFov=42*Math.PI/360;
   const limitingAngle=Math.min(halfFov,Math.atan(Math.tan(halfFov)*Math.max(.1,aspect)));
   offset.set(.78,.54,1).normalize().multiplyScalar(bounds.getSize(new T.Vector3()).length()*.53/Math.sin(limitingAngle))
  }else{
   // The K valve camera is inside the pipe bay, clear of its support columns.
   const fit=id==='k'&&name==='pipe'?1:Math.max(1,1.15/aspect);
   target.fromArray(presets[name][1]);offset.fromArray(presets[name][2]).multiplyScalar(fit)
  }
  return {eye:offset.add(target).toArray(),target:target.toArray(),up:[0,1,0],fov:42}
 }
 function preset(name){
  view.platformEnvironment(name);
  view.camera.near=.025;view.camera.far=6000;view.camera.updateProjectionMatrix();
  view.setCamera(presetCamera(name));schedule()
 }
 function schedule(){
  reorder=true;
  if(!ready||disposed||view.inactive||!hasDetail)return;
  changed=true;if(!timer&&!busy)timer=setTimeout(refine,50)
 }
 async function refine(){
  timer=0;if(disposed||busy||view.inactive)return;
  busy=true;
  try{
   changed=false;
   view.camera.updateMatrixWorld();
   const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(view.camera.projectionMatrix,view.camera.matrixWorldInverse));
   const target=view.control.target;
   const focus=view.iso>=0?view.tree[view.iso][4]:null;
   const focusBox=focus?new T.Box3(new T.Vector3(...focus.slice(0,3)),new T.Vector3(...focus.slice(3))):null;
   const near=[];
   for(const tile of tiles){
    if(!overviews.has(tile)||!tile.full||(view.wireOnly&&view.iso<0))continue;
    if(focusBox&&!tile.box.intersectsBox(focusBox))continue;
    if(cut!==null&&(plane.normal.y>0?tile.max[1]<cut:tile.min[1]>=cut))continue;
    const loaded=detail.has(tile),distance=tile.box.distanceToPoint(view.camera.position);
    if(!view.full&&distance>=tile.detailRange)continue;
    if(!frustum.intersectsBox(loaded?tile.lingerBox:tile.box))continue;
    const score=(distance+1.5*tile.box.distanceToPoint(target))*(loaded?.82:1);
    near.push({tile,score})
   }
   near.sort((a,b)=>a.score-b.score);
   let bytes=0;const wanted=[];
   for(const {tile} of near){if(wanted.length>=4)break;if(bytes+tile.full.bytes>140*1048576)continue;wanted.push(tile);bytes+=tile.full.bytes}
   for(const [tile,part] of detail)if(!wanted.includes(tile)){
    view.detachPlatformGroup?.(part);root.remove(part);part.traverse(o=>o.geometry?.dispose());detail.delete(tile);overviews.get(tile).visible=true;view.light.dirty=true;view.invalidate()
   }
   for(const tile of wanted){
    if(changed||disposed)break;if(detail.has(tile))continue;
    const part=await get(tile.full,stream.signal);updateCutLayer(tile,part);root.add(part);detail.set(tile,part);overviews.get(tile).visible=false;view.light.dirty=true;view.invalidate()
   }
   if(detailError){detailError='';report()}
  }catch(e){if(!disposed&&e.name!=='AbortError'){detailError='部分精细几何暂未载入';report()}}
  finally{busy=false;if(changed)schedule()}
 }
 for(const [name,[title]] of Object.entries(presets))addButton(name,title,()=>preset(name),aspect=>presetCamera(name,aspect));
 view.platformRefine=schedule;preset(presets.overview?'overview':'all');
 function report(){
  const attemptsFailed=[...failed.values()].filter(n=>n>=2).length;
  view.platformHasErrors=Boolean(attemptsFailed||detailError);
  progress(overviews.size,tiles.length,[attemptsFailed?'有 '+attemptsFailed+' 个分块读取失败':'',detailError].filter(Boolean).join(' · '))
 }
 function prioritize(){
  if(!reorder||performance.now()-lastOrder<180&&lastOrder)return;
  reorder=false;lastOrder=performance.now();
  view.camera.updateMatrixWorld();
  const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(view.camera.projectionMatrix,view.camera.matrixWorldInverse));
  const eye=view.camera.position,target=view.control.target;
  const score=new Map(pending.map(t=>{
   const visible=frustum.intersectsBox(t.box)&&(cut===null||(plane.normal.y>0?t.max[1]>=cut:t.min[1]<=cut));
   return [t,(visible?0:1e7)+t.box.distanceToPoint(target)*2+t.box.distanceToPoint(eye)]
  }));
  pending.sort((a,b)=>score.get(a)-score.get(b))
 }
 async function load(){
  workers++;
  try{
   while(pending.length&&!disposed&&!view.inactive&&!stream.signal.aborted){
    prioritize();
    const tile=pending.shift(),requestSignal=stream.signal;
    try{
     const part=await get(tile.low,requestSignal);
     updateCutLayer(tile,part);root.add(part);overviews.set(tile,part);failed.delete(tile);view.light.rainGeometryChanged?.();
     if(!ready&&part.children.some(mesh=>mesh.geometry.index?.count)){
      ready=true;firstResolve()
     }
     if(overviews.size%24===0||!pending.length){view.light.dirty=true;if(ready&&hasDetail&&!timer&&!busy)timer=setTimeout(refine,100)}
     report();view.invalidate()
    }catch(error){
     if(disposed)return;
     if(requestSignal.aborted){pending.unshift(tile);return}
     const tries=(failed.get(tile)||0)+1;failed.set(tile,tries);
     if(tries<2)pending.push(tile);
     report()
    }
   }
  }finally{
   workers--;
   if(!workers&&!pending.length)overviewFinished(overviews.size===tiles.length);
   if(!workers&&!pending.length&&!ready&&!disposed)firstReject(Error('未能读取平台几何，请重试'));
   pump()
  }
 }
 function pump(){
  if(disposed||view.inactive||stream.signal.aborted)return;
  while(workers<3&&pending.length)void load()
 }
 view.retryPlatform=()=>{
  for(const [tile,tries] of failed){
   if(tries<2)continue;
   failed.delete(tile);pending.push(tile)
  }
  if(pending.length&&!finishOverview)beginOverview();
  detailError='';reorder=true;report();pump();schedule()
 };
 view.setPlatformActive=active=>{
  if(!active){view.overviewEpoch=(view.overviewEpoch||0)+1;stream.abort();clearTimeout(timer);timer=0;return}
  if(stream.signal.aborted)stream=new AbortController();
  reorder=true;report();pump();schedule()
 };
 pump();
 try{await firstGeometry}catch(error){dispose();throw error}
}
