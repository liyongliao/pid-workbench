import * as T from 'three';
import {graphicsContext,mobileGraphics} from './graphics-context.js';
import {SceneLight} from './scene-light.js';
import {observeRenderSize} from './render-size.js';
import {buildSheet,loadBlocks} from './pid-blocks.js';
import {OrbitControls} from './OrbitControls.js';

const axisUp=new T.Vector3(0,1,0);
// Preserve the selected object's material across the face. Amber concentrates at
// the silhouette while exposed bolts and lettering retain their own highlights.
const selectionPaint=new T.ShaderMaterial({
 transparent:true,depthWrite:false,side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2,
 vertexShader:`varying vec3 N,V;void main(){
  vec4 p=vec4(position,1.);vec3 n=normal;
  #ifdef USE_INSTANCING
   mat3 m=mat3(instanceMatrix);
   n=m*(n/max(vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])),vec3(1e-12)));
   p=instanceMatrix*p;
  #endif
  p=modelViewMatrix*p;V=-p.xyz;N=normalMatrix*n;
  gl_Position=projectionMatrix*p;
 }`,
 fragmentShader:`varying vec3 N,V;void main(){
  float edge=1.-abs(dot(normalize(N),normalize(V)));
  gl_FragColor=vec4(1.,.29,.012,.075+.80*pow(edge,2.6));
  #include <colorspace_fragment>
 }`
});
selectionPaint.userData.shared=true;

export class ModelView{
 constructor(canvas,pick,changed,graphicsChanged){
  this.renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance'});
  this.canvas=canvas;this.pick=pick;
  this.lifecycle=new AbortController();
  const signal=this.lifecycle.signal;
  this.graphics=graphicsContext(this.renderer,signal,lost=>{
   if(lost){cancelAnimationFrame(this.frame);this.frame=0}
   else{this.light.restoreEnvironment();this.invalidate()}
   graphicsChanged?.(this)
  });
  this.labelLayer=document.createElement('div');this.labelLayer.className='model-labels';canvas.after(this.labelLayer);this.onChange=changed;this.scene=new T.Scene();
  this.camera=new T.PerspectiveCamera(36,1,.02,5000);
  this.control=new OrbitControls(this.camera,canvas);this.control.enableDamping=false;
  this.control.addEventListener('change',()=>this.invalidate());
  this.control.addEventListener('start',()=>{this.sheetFit=false});
  this.light=new SceneLight(this);
  this.root=new T.Group();this.overlay=new T.Group();this.scene.add(this.root,this.overlay);
  this.grid=new T.GridHelper(220,44,0xb5b4ad,0xd1cfc9);this.grid.material.transparent=true;this.grid.material.opacity=.15;this.scene.add(this.grid);
  this.bounds=new T.Box3();this.ray=new T.Raycaster();this.selected=null;
  this.observer=observeRenderSize(canvas,()=>this.invalidate());
  let down=null;
  canvas.addEventListener('pointerdown',e=>{down=e.button===0?[e.clientX,e.clientY]:null},{signal});
  canvas.addEventListener('pointerup',e=>{
   if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return;
   down=null;const r=canvas.getBoundingClientRect();
   this.ray.setFromCamera(new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),this.camera);
   const hits=this.ray.intersectObjects([...this.overlay.children,...this.root.children],true);
   for(const hit of hits){
    const obj=hit.object;if(obj.isInstancedMesh&&obj.userData.ids){this.pick(obj.userData.ids[hit.instanceId]);break}
    if(obj.userData.id!=null){this.pick(obj.userData.id);break}

   }
  },{signal});
  canvas.addEventListener('dblclick',()=>this.focus(),{signal});
 }
 setActive(active){
  this.inactive=!active;
  if(active){this.graphics.resume();this.invalidate();return}
  cancelAnimationFrame(this.frame);this.frame=0;
  if(mobileGraphics())this.graphics.suspend()
 }
 dispose(){
  if(this.lifecycle.signal.aborted)return;
  this.lifecycle.abort();cancelAnimationFrame(this.frame);this.frame=0;
  this.sheetVersion=(this.sheetVersion||0)+1;this.sheet?.assetRestore?.abort();
  this.observer.disconnect();this.control.dispose();this.light.dispose();
  this.disposeChildren(this.scene);this.labelLayer.remove();this.sheet=null;
  this.renderer.dispose();
  if(!this.graphics.lost)this.renderer.forceContextLoss()
 }
 invalidate(){
  if(this.frame||this.inactive||this.lifecycle.signal.aborted||this.graphics.lost)return;
  this.frame=requestAnimationFrame(()=>{
   this.frame=0;const w=this.canvas.clientWidth,h=this.canvas.clientHeight;if(!w||!h)return;
   const resized=this.width!==w||this.height!==h;
   const ratio=Math.min(2,devicePixelRatio||1);
   if(resized||ratio!==this.renderer.getPixelRatio()){this.renderer.setDrawingBufferSize(w,h,ratio);this.width=w;this.height=h}
   if(resized&&this.sheetFit&&this.sheet?.inferredRouting)this.fitSheet(this.sheet.viewIndex);
   this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.light.prepare();
   this.renderer.render(this.scene,this.camera);this.positionLabels(w,h);this.onChange();
  });
 }
 positionLabels(w,h){
  const placed=[];
  for(const label of this.labelLayer.querySelectorAll('button')){
   const p=label.anchor.clone().project(this.camera),x=(p.x*.5+.5)*w,y=(.5-p.y*.5)*h;
   label.hidden=(label.leader&&this.sheet?.views?.[this.sheet.viewIndex]?.connections===false)||Math.abs(p.z)>1||x<0||x>w||y<0||y>h;
   if(label.leader)label.leader.style.display='none';
   if(label.hidden)continue;
   const half=Math.min(label.offsetWidth*.5,w*.5),lh=label.offsetHeight;
   const edge=Math.min(4,w*.5-half);
   const clampX=at=>Math.max(half+edge,Math.min(w-half-edge,at));
   const home=clampX(x),overlaps=(bx,by)=>placed.some(b=>
    Math.abs(b.x-bx)<b.half+half+3&&by>b.top-2&&by-lh<b.bottom+2);
   let cx=home,cy=null,cost=Infinity;
   const columns=[home];
   if(label.leader)for(const b of placed)columns.push(clampX(b.x-b.half-half-4),clampX(b.x+b.half+half+4));
   for(const bx of new Set(columns)){
    // A clear label can sit at its anchor, or directly above/below an occupied row.
    const rows=[y];
    if(label.leader)for(const b of placed)if(Math.abs(b.x-bx)<b.half+half+3)rows.push(b.top-3,b.bottom+lh+3);
    for(const row of rows){
     const by=Math.max(lh+3,Math.min(h-29,row));
     const distance=(bx-home)**2*1.55+(by-y)**2;
     if(distance<cost&&!overlaps(bx,by)){cx=bx;cy=by;cost=distance}
    }
    if(cost===0)break
   }
   label.hidden=cy===null;if(label.hidden)continue;
   label.style.left=cx+'px';label.style.top=cy+'px';
   placed.push({x:cx,half,top:cy-lh,bottom:cy});
   if(label.leader){
    for(const [attr,value] of Object.entries({x1:x,y1:y,x2:Math.max(cx-half,Math.min(cx+half,x)),y2:Math.max(cy-lh,Math.min(cy,y))}))label.leader.setAttribute(attr,value);
    label.leader.style.display=''
   }
  }
 }
 disposeChildren(group){
  for(const child of [...group.children]){
   child.traverse(o=>{
    if(o.geometry&&!o.userData.borrowedGeometry&&!o.geometry.userData.shared)o.geometry.dispose();
    if(o.material)for(const material of [].concat(o.material))if(!material.userData.shared)material.dispose();
    if(o.isInstancedMesh)o.dispose()
   });
   group.remove(child);
  }
 }
 clear(){this.sheet?.assetRestore?.abort();this.assetBindings=new Map();this.light.set('sheet');this.labelLayer.replaceChildren();delete this.labelLayer.dataset.sheetLayout;this.sheetVersion=(this.sheetVersion||0)+1;this.sheet=null;this.sheetFit=false;this.fitPoints=null;this.disposeChildren(this.root);this.disposeChildren(this.overlay);this.selected=null;this.bounds.makeEmpty();this.invalidate()}
 cameraAt(box,angle=1){
  if(box.isEmpty())return;
  const center=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3());
  const distance=Math.max(size.length()*.77,Math.max(...size.toArray())/(1.25*Math.max(.38,this.canvas.clientWidth/Math.max(this.canvas.clientHeight,1))),.7);
  const dir=angle===1?new T.Vector3(1,.66,1.28).normalize():this.camera.position.clone().sub(this.control.target).normalize();
  this.camera.position.copy(center).addScaledVector(dir,distance*1.85);this.control.target.copy(center);
  this.camera.near=Math.max(.006,distance/9000);this.camera.far=Math.max(1800,distance*40);this.camera.updateProjectionMatrix();this.control.update();this.invalidate()
 }
 reset(viewIndex=this.sheet?.viewIndex??0){
  if(!this.sheet||this.bounds.isEmpty()){this.cameraAt(this.bounds);return}
  this.sheetFit=true;this.fitSheet(viewIndex);this.invalidate()
 }
 fitSheet(viewIndex){
  this.sheet.viewIndex=viewIndex;
  const view=this.sheet.views?.[viewIndex];
  const bounds=view?.min?new T.Box3(new T.Vector3(...view.min),new T.Vector3(...view.max)):this.bounds;
  const center=bounds.getCenter(new T.Vector3()),dir=new T.Vector3(...(view?.direction||this.sheet.direction||[.78,.98,1.05])).normalize();
  const right=new T.Vector3().crossVectors(axisUp,dir).normalize(),up=new T.Vector3().crossVectors(dir,right);
  const aspect=Math.max(.15,this.canvas.clientWidth/Math.max(this.canvas.clientHeight,1)),tan=Math.tan(this.camera.fov*Math.PI/360);
  const exact=!view?.min&&this.fitPoints;
  const corners=exact?null:this.corners(bounds),point=new T.Vector3();
  const margin=this.fitPoints?1.15:1.08,horizontal=margin/(aspect*tan),vertical=margin/tan;
  let left=Infinity,rightmost=-Infinity,bottom=Infinity,top=-Infinity;
  let plusX=-Infinity,minusX=-Infinity,plusY=-Infinity,minusY=-Infinity;
  // The four sides of the perspective frustum are linear bounds. Track their extrema in a single pass.
  const count=exact?exact.length/3:corners.length;
  for(let i=0;i<count;i++){
   const p=exact?point.fromArray(exact,i*3):corners[i];
   const x=p.dot(right),y=p.dot(up),z=p.dot(dir);
   left=Math.min(left,x);rightmost=Math.max(rightmost,x);bottom=Math.min(bottom,y);top=Math.max(top,y);
   plusX=Math.max(plusX,z+horizontal*x);minusX=Math.max(minusX,z-horizontal*x);
   plusY=Math.max(plusY,z+vertical*y);minusY=Math.max(minusY,z-vertical*y)
  }
  if(exact)center.addScaledVector(right,(left+rightmost)/2-center.dot(right)).addScaledVector(up,(bottom+top)/2-center.dot(up));
  const ox=center.dot(right)*horizontal,oy=center.dot(up)*vertical;
  const distance=Math.max(2,Math.max(plusX-ox,minusX+ox,plusY-oy,minusY+oy)-center.dot(dir));
  this.camera.position.copy(center).addScaledVector(dir,distance);this.control.target.copy(center);this.control.update()
 }
 corners(bounds){
  const points=[];
  for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z])
   points.push(new T.Vector3(x,y,z));
  return points
 }
 focus(){this.sheetFit=false;if(this.overlay.children.length){this.cameraAt(new T.Box3().setFromObject(this.overlay),0);return}if(this.selected!=null){const box=new T.Box3();this.root.traverse(o=>{if(o.userData.id===this.selected)box.expandByObject(o)});this.cameraAt(box,0)}}
 pieceFor(target){
  if(this.sheet?.pieces.has(target))return target;
  const aliases=this.sheet?.byId.get(target)?.linked;
  return aliases?.length===1&&this.sheet.pieces.has(aliases[0])?aliases[0]:null
 }
 highlight(id,trace=null){
  if(!this.sheet)return;
  this.selected=id;this.disposeChildren(this.overlay);
  const resolve=key=>{
   if(this.sheet.pieces.has(key))return [key];
   return this.sheet.byId.get(key)?.linked||[]
  };
  const object=this.sheet.byId.get(id);
  const refs=trace||((object?.linked?.length?object.linked:object?.run)||[id]);
  const batches=new Map();
  for(const key of new Set(refs.flatMap(resolve)))for(const part of this.sheet.pieces.get(key)||[]){
   if(!batches.has(part.g))batches.set(part.g,[]);
   batches.get(part.g).push({key,matrix:part.matrix})
  }
  for(const [geometry,parts] of batches){
   const mesh=new T.InstancedMesh(geometry,selectionPaint,parts.length);
   mesh.userData.borrowedGeometry=true;mesh.userData.ids=parts.map(p=>p.key);
   parts.forEach((p,i)=>mesh.setMatrixAt(i,p.matrix));
   this.overlay.add(mesh)
  }
  this.invalidate();return this.overlay.children.length>0
 }
 addSheetLabels(){
  if(!this.sheet.labels?.length)return;
  const ns='http://www.w3.org/2000/svg',leaders=document.createElementNS(ns,'svg');leaders.setAttribute('aria-hidden','true');this.labelLayer.append(leaders);
  const order=this.sheet.inferredRouting?1:-1;
  for(const {id,pickId,tag,anchor,ref,connection} of [...this.sheet.labels].sort((a,b)=>order*(Number(!!a.connection)-Number(!!b.connection)))){
   const label=document.createElement('button');label.type='button';label.textContent=tag;
   if(connection){
    label.className='pipe-end';const sheet=document.createElement('small');sheet.textContent=ref;label.append(sheet);
    label.leader=document.createElementNS(ns,'line');leaders.append(label.leader)
   }
   label.anchor=anchor;label.onclick=()=>this.pick(pickId||id,connection?[tag,ref].filter(Boolean).join(' · '):null);this.labelLayer.append(label)
  }
 }
 async authoredSheet(drawing,assembly=null){
  this.clear();const version=this.sheetVersion;
  const {build:builder,families}=globalThis.PidProject.loadAssembly(drawing,assembly);
  const [build,blocks]=await Promise.all([builder,loadBlocks(families)]);
  if(this.sheetVersion!==version)return;
  this.sheet=build(this.root,drawing,blocks,assembly);
  this.addSheetLabels();
  this.bounds.setFromObject(this.root);this.grid.position.set(0,-.14,0);
  if(this.sheet.inferredRouting){
   this.labelLayer.dataset.sheetLayout='piping';
   const count=this.root.children.reduce((n,mesh)=>n+8*mesh.count,this.sheet.labels.length);
   this.fitPoints=new Float32Array(3*count);
   const corners=new Map(),matrix=new T.Matrix4(),point=new T.Vector3();let offset=0;
   for(const mesh of this.root.children){
    const g=mesh.geometry;
    if(!corners.has(g)){g.computeBoundingBox();corners.set(g,this.corners(g.boundingBox))}
    for(let i=0;i<mesh.count;i++){
     mesh.getMatrixAt(i,matrix);
     for(const corner of corners.get(g)){
      point.copy(corner).applyMatrix4(matrix).toArray(this.fitPoints,offset);offset+=3
     }
    }
   }
   for(const label of this.sheet.labels){label.anchor.toArray(this.fitPoints,offset);offset+=3}
  }
  this.light.dirty=true;this.reset();return !this.bounds.isEmpty()
 }
 async schematic(objects){
  this.clear();const version=this.sheetVersion;
  const families=new Set(objects.map(e=>e.family));
  if(objects.some(e=>e.kind==='阀门'||e.kind==='设备'))families.add('flange');
  if(families.has('meteringpump'))families.add('pump');
  const blocks=await loadBlocks(families);if(this.sheetVersion!==version)return;
  this.sheet=buildSheet(this.root,objects,blocks);this.light.dirty=true;this.addSheetLabels();
  for(const e of objects.filter(o=>o.kind==='设备'&&!o.annotation&&o.family!=='skid').sort((a,b)=>(b.span||0)-(a.span||0)).slice(0,10)){
   const label=document.createElement('button');label.type='button';label.textContent=e.label;label.title=e.description;
   label.anchor=new T.Vector3(e.x,e.labelHeight,e.z);label.onclick=()=>this.pick(e.handle);this.labelLayer.append(label)
  }
  this.bounds.setFromObject(this.root);this.grid.position.set(0,-.14,0);
  this.reset();return !this.bounds.isEmpty()
 }
}
