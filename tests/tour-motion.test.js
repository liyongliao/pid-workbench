const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const dir=path.join(__dirname,'../cad-workbench/static');
const source=fs.readFileSync(path.join(dir,'tour.js'),'utf8')
 .replace(/^import .*;$/gm,'').replace(/^export function /gm,'function ');
const core=import('data:text/javascript;base64,'+fs.readFileSync(path.join(dir,'three.core.min.js')).toString('base64'));
async function loadTour(globals={}){
 const {Vector3,Spherical,MathUtils}=await core;
 return vm.runInNewContext(source+'\n({createTour,orbitRoute,requestTourFullscreen})',{Vector3,Spherical,MathUtils,structuredClone,...globals})
}

test('reduced-motion tours hold each shot, preserve its remaining pause time and restore focus',async()=>{
 const motion={matches:true,addEventListener(){}},elements=new Map(),listeners={};
 const document={getElementById:element,addEventListener(type,fn){listeners[type]=fn},body:{classList:{add(){},remove(){}}}};
 function element(id){
  if(!elements.has(id))elements.set(id,{id,style:{setProperty(k,v){this[k]=v}},classList:{toggle(){},remove(){},add(){}},addEventListener(){},isConnected:true,getClientRects:()=>[{}],focus(){document.activeElement=this},querySelector:element});
  return elements.get(id)
 }
 let now=0,timer=null,frames=0,pose={target:[0,0,0],eye:[2,3,4],up:[0,1,0],fov:42};
 const view={control:{enabled:true},cameraState:()=>pose,setCamera(c){pose=c}};
 const {createTour}=await loadTour({document,localStorage:{getItem:()=>null},
  matchMedia:()=>motion,performance:{now:()=>now},setTimeout(fn,delay){timer={fn,delay};return 1},clearTimeout(){timer=null},
  requestAnimationFrame(){frames++;return 2},cancelAnimationFrame(){}});
 element('compactTools').focus();
 const tour=createTour(view,new Map(),[],'g','test',()=>{},'G');
 tour.start();assert.equal(timer.delay,6000);assert.equal(frames,0);assert.equal(document.activeElement.id,'pauseFilm');
 now=1000;element('pauseFilm').onclick();assert.equal(timer,null);
 now=3500;element('pauseFilm').onclick();assert.equal(timer.delay,5000);
 now=8500;timer.fn();assert.equal(element('filmCount').textContent,'1 / 1');assert.equal(frames,0);
 listeners.keydown({key:'Tab',shiftKey:true,preventDefault(){}});assert.equal(document.activeElement.id,'exitFilm');
 listeners.keydown({key:'Escape',preventDefault(){},stopImmediatePropagation(){}});
 assert.equal(timer,null);assert.equal(view.control.enabled,true);assert.equal(document.activeElement.id,'compactTools');
});

test('the panorama route keeps position and velocity through the overhead view and the loop seam',async()=>{
 const {Vector3}=await core,{orbitRoute}=await loadTour();
 const poses=[[[137,30,-110],[115,57,135]],[[137,34,-110],[0,170,.01]],[[138,36,-111],[50,25,55]]];
 const stops=poses.map(([target,offset])=>({seconds:15,camera:{target,up:[0,1,0],fov:42,eye:target.map((n,i)=>n+offset[i])}}));
 const route=orbitRoute(stops),dt=.0001;
 const eye=(i,t)=>new Vector3().fromArray(route.sample(i,t).eye);
 for(let i=0;i<route.shots.length;i++){
  const next=(i+1)%route.shots.length,end=eye(i,1),start=eye(next,0);
  assert.ok(end.distanceTo(start)<1e-8,'position at join '+i);
  const incoming=end.clone().sub(eye(i,1-dt/route.shots[i].seconds)).divideScalar(dt);
  const outgoing=eye(next,dt/route.shots[next].seconds).sub(start).divideScalar(dt);
  assert.ok(incoming.distanceTo(outgoing)<.001,'speed and direction at join '+i)
 }
 stops[1].detailMove=true;
 const close=orbitRoute(stops);
 const original=new Vector3().fromArray(stops[1].camera.eye),radius=original.distanceTo(new Vector3().fromArray(stops[1].camera.target));
 for(let i=0;i<=60;i++){
  const pose=close.sample(2,i/60);
  assert.ok(original.distanceTo(new Vector3().fromArray(pose.eye))<radius*.05);
  assert.deepEqual(Array.from(pose.target),stops[1].camera.target)
 }
});

test('system fullscreen is requested inside the play gesture and an existing fullscreen session is preserved',async()=>{
 let calls=0,finish;
 const document={documentElement:{requestFullscreen(){calls++;return new Promise(resolve=>{finish=resolve})}}};
 const {requestTourFullscreen:request}=await loadTour({document});
 const pending=request();assert.equal(calls,1);
 finish();assert.equal(await pending,true);
 document.fullscreenElement=document.documentElement;assert.equal(request(),null);assert.equal(calls,1);
 document.fullscreenElement=null;document.documentElement.requestFullscreen=()=>Promise.reject(Error('denied'));
 assert.equal(await request(),false);
});
