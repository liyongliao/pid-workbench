const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
function load(name){
 const file=path.join(__dirname,'../cad-workbench/static',name);
 return import('data:text/javascript;base64,'+fs.readFileSync(file).toString('base64'))
}

test('CAD deck finish follows horizontal plates while rails and painted pipes keep their own finishes',async()=>{
 const {cadFinishFamilies,cadVertexFinishes}=await load('cad-finishes.js');
 const tree=[[-1,4,'/DESI'],[0,1,'PANEL 1 of FRMWORK','',[0,4,0,4,4.02,2]],
  [0,2,'HANDRAIL 1'],[0,3,'ELBOW 3 of BRANCH'],[0,4,'FLANGE 4 of BRANCH']];
 const rgb=new Uint8Array([55,112,42,55,112,42,161,161,161,198,15,6]);
 assert.deepEqual([...cadVertexFinishes(cadFinishFamilies(tree),[1,1,2,2,3,3,4,4],[0,1,2,3],rgb,1)],[1,2,3,6]);
});

test('only the installed lamp diffuser provides light',async()=>{
 const {findFixtures}=await load('platform-fixtures.js');
 const b=[8,3,10,9,3.1,10.2];
 const tree=[[-1,8,'model'],[0,4,'/吊装线型灯-MD'],[1,4,'/LIG-123456'],
  [2,3,'BOX 1 of TMPLATE',null,b],[2,4,'PYRAMID 2 of TMPLATE',null,b],
  [0,8,'/吊装线型灯支架'],[5,8,'/LIG-123457'],[6,7,'PYRAMID 2 of TMPLATE',null,b],[6,8,'BOX 1',null,b]];
 const result=findFixtures(tree);
 assert.deepEqual([...result.lenses],[4]);assert.equal(result.fixtures[0].node,4);
 assert.equal(result.fixtures[0].x,8.5)
});

test('named handles inherit paint while adjacent steel and unrelated wheels keep their finish',async()=>{
 const {paintSafetyNodes}=await load('safety-paint.js');
 const tree=[[-1,4,'model'],[0,2,'/6寸阀门手柄__04'],[1,2,'mesh'],[0,3,'/法兰'],[0,4,'/DC-WHEEL-50KG']];
 const color=new Uint8Array(27).fill(81),finish=new Uint8Array(9).fill(3);
 paintSafetyNodes(tree,[3,2,6,3,9,4],Uint32Array.from({length:9},(_,i)=>i),color,null,finish);
 assert.deepEqual([...finish],[12,12,12,3,3,3,3,3,3]);
 assert.notDeepEqual([...color.slice(0,3)],[81,81,81]);assert.ok(color.slice(9).every(v=>v===81))
});

test('split wheel hoops and their spokes are painted, the valve body stays steel',async()=>{
 const {paintSafetyNodes}=await load('safety-paint.js');
 const xyz=[],ix=[],runs=[];
 function grid(m,n,point){
  const base=xyz.length/3;
  for(let j=0;j<=m;j++)for(let i=0;i<=n;i++)xyz.push(...point(j,i));
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
   const a=base+j*(n+1)+i;ix.push(a,a+n+1,a+1,a+1,a+n+1,a+n+2)
  }
  runs.push(ix.length,0)
 }
 const span=.16,tube=.012;
 for(const side of [0,Math.PI])grid(24,10,(j,i)=>{
  const az=side+j*Math.PI/24,el=i*Math.PI/5,r=span+tube*Math.cos(el);
  return [.3+tube*Math.sin(el),.6+r*Math.cos(az),r*Math.sin(az)]
 });
 grid(2,8,(j,i)=>[.3+.008*Math.sin(i*Math.PI/4),.6+(j-1)*span,.008*Math.cos(i*Math.PI/4)]);
 const bodyStart=xyz.length/3;
 grid(8,8,(j,i)=>[.16*Math.cos(i*Math.PI/4),.16*Math.sin(i*Math.PI/4),j*.04-.16]);
 const tree=[[-1,0,'VALVE 1 of BRANCH /example','组',[-.16,-.16,-.172,.312,.772,.172]]];
 const finish=new Uint8Array(xyz.length/3).fill(3);
 paintSafetyNodes(tree,runs,ix,new Uint8Array(xyz.length),xyz,finish);
 assert.ok(finish.slice(0,bodyStart).every(v=>v===12));
 assert.ok(finish.slice(bodyStart).every(v=>v===3))
});

test('landing markings get priority only on their coincident supporting deck',async()=>{
 const {deckMarkings,markingVertices,markingMaterial}=await load('deck-markings.js');
 const rows=[
  [-1,5,'/SAFEHEL','组',null],
  [0,1,'BOX 1 of STRUCTURE 2 of ZONE /SAFEHEL','构件',[2,5,2,5,5.01,6]],
  [0,2,'CYLINDER 1 of STRUCTURE 2 of ZONE /SAFEHEL','构件',[1,5,1,8,5.01,8]],
  [0,3,'BOX 1 of EQUIPMENT /HELICOPTER','构件',[2,5,2,4,5.01,4]],
  [0,4,'PANEL 1 of SBFRAMEWORK /飞机甲板系带','构件',[0,5,0,10,5.01,10]],
  [0,5,'BOX 2 of STRUCTURE 2 of ZONE /SAFEHEL','构件',[12,5,2,15,5.01,6]]
 ];
 const {marks,supports}=deckMarkings(rows);
 assert.deepEqual([...marks],[1,2]);assert.deepEqual([...supports.get(4)],[1,2]);
 const indices=Uint32Array.from([2,0,1,5,4,3]);
 assert.deepEqual([...markingVertices(marks,[3,1,6,4],indices,6)],[1,1,1,0,0,0]);
 assert.equal(markingVertices(marks,[6,4],indices,6),null);
 const material=markingMaterial({clone:()=>({}),customProgramCacheKey:()=>'base',onBeforeCompile(shader){shader.vertexShader='// base\n'+shader.vertexShader}});
 const shader={vertexShader:'#include <common>\n#include <project_vertex>'};material.onBeforeCompile(shader);
 assert.match(shader.vertexShader,/\.006\/eyeHeight/);assert.match(shader.vertexShader,/^\/\/ base/);assert.match(shader.vertexShader,/deckMark/);assert.equal(material.customProgramCacheKey(),'base/deck-markings')
});

test('small pans preserve the directional shadow grid through geometry updates',async()=>{
 const T=await load('three.core.min.js'),vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/scene-light.js'),'utf8')
  .replace(/^import [^\n]+;$/gm,'').replace('export class SceneLight','class SceneLight');
 const SceneLight=vm.runInNewContext(source+'\nSceneLight',{T});
 const light=Object.create(SceneLight.prototype),sun=new T.DirectionalLight();
 const target=new T.Vector3(164,36,-129),camera=new T.PerspectiveCamera();
 Object.assign(light,{mode:'platform',dir:new T.Vector3(-.48,.85,.54).normalize(),sun,lamps:[],
  fixtureUniforms:{fixturePower:{value:0},fixtureMap:{value:null}},
  rainSurface:{wetReady:{value:0},wetScene:{value:null},wetDepth:{value:null}},
  shadowRight:new T.Vector3(),shadowUp:new T.Vector3(),shadowAnchor:new T.Vector3(),
  view:{camera,control:{target},renderer:{shadowMap:{}}}});
 sun.shadow.mapSize.set(2048,2048);
 const world=new T.Vector3(166,35.308,-128);let first;
 for(let i=0;i<14;i++){
  target.x+=.037;camera.position.copy(target).add(new T.Vector3(11,8,14));
  light.dirty=true;light.prepare();
  sun.updateMatrixWorld();sun.target.updateMatrixWorld();sun.shadow.updateMatrices(sun);
  const uv=world.clone().applyMatrix4(sun.shadow.matrix).multiplyScalar(2048);
  if(!first)first=uv;
  else for(const axis of ['x','y']){
   const delta=uv[axis]-first[axis];assert.ok(Math.abs(delta-Math.round(delta))<1e-7)
  }
 }
});

test('zoom returns to the same shadow footprints and blends smoothly inside and across each transition',async()=>{
 const T=await load('three.core.min.js'),vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/scene-light.js'),'utf8')
  .replace(/^import [^\n]+;$/gm,'').replace('export class SceneLight','class SceneLight');
 const SceneLight=vm.runInNewContext(source+'\nSceneLight',{T,setTimeout:()=>0,clearTimeout:()=>{}});
 const light=Object.create(SceneLight.prototype),sun=new T.DirectionalLight();
 const target=new T.Vector3(164,36,-129),camera=new T.PerspectiveCamera();
 Object.assign(light,{mode:'platform',dir:new T.Vector3(-.48,.85,.54).normalize(),sun,sunIntensity:3,lamps:[],
  fixtureUniforms:{fixturePower:{value:0},fixtureMap:{value:null}},
  rainSurface:{wetReady:{value:0},wetScene:{value:null},wetDepth:{value:null}},
  shadowRight:new T.Vector3(),shadowUp:new T.Vector3(),shadowAnchor:new T.Vector3(),
  view:{scene:new T.Scene(),camera,control:{target},renderer:{shadowMap:{}}}});
 sun.shadow.mapSize.set(2048,2048);
 function weights(desired){
  camera.position.copy(target);camera.position.z+=desired/.68;light.prepare();
  const lights=[sun,...(light.wideSun?.visible?[light.wideSun]:[])],result=new Map();
  for(const l of lights)result.set(l.shadow.camera.right,l.intensity/light.sunIntensity);
  assert.ok(Math.abs([...result.values()].reduce((a,b)=>a+b,0)-1)<1e-9);
  return result
 }
 for(const boundary of [8,16,32,64,128]){
  const initial=weights(boundary*.937);
  let previous=weights(boundary*.85);
  assert.equal(previous.size,1);
  for(let i=851;i<=1020;i++){
   const next=weights(boundary*i/1000);
   for(const radius of new Set([...previous.keys(),...next.keys()]))
    assert.ok(Math.abs((next.get(radius)||0)-(previous.get(radius)||0))<.014);
   previous=next
  }
  assert.equal(previous.size,1);assert.deepEqual(weights(boundary*.937),initial)
 }
});

test('pixel density observer re-arms for the new display and releases listeners',async()=>{
 const vm=require('node:vm'),callbacks=new Set(),observers=[],queries=[];
 class ResizeObserver{
  constructor(callback){this.callback=callback;observers.push(this)}
  observe(canvas){this.canvas=canvas}
  disconnect(){this.canvas=null}
 }
 const context={ResizeObserver,devicePixelRatio:1,matchMedia:query=>{
  queries.push(query);return {
   addEventListener(event,fn){callbacks.add(fn)},
   removeEventListener(event,fn){callbacks.delete(fn)}
  }
 }};
 const js=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/render-size.js'),'utf8')
  .replace('export function','function');
 const observe=vm.runInNewContext(js+'\nobserveRenderSize',context);
 let renders=0;const surface={},listener=observe(surface,()=>renders++);
 assert.equal(observers[0].canvas,surface);
 const changed=[...callbacks][0];callbacks.delete(changed);context.devicePixelRatio=2;changed();
 assert.deepEqual(queries,['(resolution: 1dppx)','(resolution: 2dppx)']);assert.equal(renders,1);
 listener.disconnect();assert.equal(callbacks.size,0);assert.equal(observers[0].canvas,null)
});

test('software deck smoothing uses a single detected context and releases each resized frame texture',async()=>{
 const vm=require('node:vm'),T=await load('three.core.min.js');
 const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/software-antialias.js'),'utf8')
  .replace(/^import [^\n]+;$/gm,'').replaceAll('export ','');
 for(const [name,expected] of [['ANGLE Metal Renderer: Apple M1 Pro',false],['ANGLE (Google, SwiftShader Device)',true],['',false]]){
  let probes=0,released=0;
  const gl={getParameter:()=>name,getExtension:key=>key==='WEBGL_lose_context'?{loseContext(){released++}}:name?{UNMASKED_RENDERER_WEBGL:1}:null};
  const document={createElement:()=>({getContext(){probes++;return gl}})};
  const {detect,Filter}=vm.runInNewContext(source+'\n({detect:softwareMultisampling,Filter:SoftwareEdgeFilter})',{T,document});
  assert.equal(detect(),expected);assert.equal(detect(),expected);assert.equal(probes,1);assert.equal(released,1);
  if(!expected)continue;
  const filter=new Filter(),copies=[];
  const renderer={domElement:{width:320,height:180},autoClear:true,copyFramebufferToTexture(tex){copies.push(tex)},
   render(){assert.equal(this.autoClear,false)}};
  filter.apply(renderer);filter.apply(renderer);assert.equal(copies[0],copies[1]);assert.equal(renderer.autoClear,true);
  let freed=0;copies[0].addEventListener('dispose',()=>freed++);
  renderer.domElement.width=640;filter.apply(renderer);assert.equal(freed,1);assert.notEqual(copies[0],copies[2]);
  assert.equal(filter.texel.value.x,1/640);copies[2].addEventListener('dispose',()=>freed++);filter.dispose();assert.equal(freed,2)
 }
});

test('a missing sky volume uses roof geometry and restores renderer state after the temporary pass',async()=>{
 const vm=require('node:vm'),T=await load('three.core.min.js');
 const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/rain-cover.js'),'utf8')
  .replace(/^import [^\n]+;$/gm,'').replace('export class','class');
 const RainCover=vm.runInNewContext(source+'\nRainCover',{T});
 const cover=new RainCover(new T.Box3(new T.Vector3(20,-5,-90),new T.Vector3(100,60,-50)));
 assert.equal(cover.target.width,256);assert.equal(cover.target.height,128);
 assert.deepEqual(cover.uniforms.roofArea.value.toArray(),[20,-50,1/80,1/40]);
 const group=new T.Group();group.position.set(3,4,5);
 const sourceMesh=new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial());
 const ghost=sourceMesh.clone();ghost.userData.ghostOnly=true;group.add(sourceMesh,ghost);
 const originalTarget={},clearColor=new T.Color(0x45768a);
 let active=originalTarget,alpha=.4,color=clearColor.clone(),seen=0,fail=false;
 const renderer={shadowMap:{needsUpdate:true},autoClear:false,getRenderTarget:()=>active,setRenderTarget(v){active=v},
  getClearColor(out){out.copy(color)},getClearAlpha:()=>alpha,setClearColor(c,a){color.set(c);alpha=a},
  render(scene){assert.equal(active,cover.target);assert.equal(this.shadowMap.needsUpdate,false);seen=scene.children.length;
   if(seen){const item=scene.children[0];assert.equal(item.geometry,sourceMesh.geometry);assert.deepEqual(item.matrix.elements,sourceMesh.matrixWorld.elements)}
   if(fail)throw Error('frame interrupted')}};
 const view={renderer,groups:[group]};
 cover.update(view);assert.equal(seen,1);assert.equal(cover.scene.children.length,0);
 group.visible=false;cover.update(view);assert.equal(seen,0);
 fail=true;assert.throws(()=>cover.update(view),/frame interrupted/);
 assert.equal(active,originalTarget);assert.equal(alpha,.4);assert.ok(color.equals(clearColor));
 assert.equal(renderer.autoClear,false);assert.equal(renderer.shadowMap.needsUpdate,true);
 let freed=0;cover.target.addEventListener('dispose',()=>freed++);cover.dispose();assert.equal(freed,1)
});
