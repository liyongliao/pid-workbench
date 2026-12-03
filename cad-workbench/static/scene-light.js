import * as T from 'three';
import {createOcean} from './ocean.js';
import {HDRLoader} from './appearance/HDRLoader.js';
import {weatherPresets,createRain} from './platform-weather.js';
import {RainCover} from './rain-cover.js';
import {prepareSurfaces} from './industrial-surfaces.js';

function studioReflection(pmrem){
 const room=new T.Scene();room.background=new T.Color(.17,.19,.22);
 const geometry=new T.PlaneGeometry();
 const lamps=[];
 function panel(x,y,z,w,h,r,g,b){
  const mat=new T.MeshBasicMaterial({color:new T.Color(r,g,b),side:T.DoubleSide});
  const plane=new T.Mesh(geometry,mat);plane.position.set(x,y,z);plane.scale.set(w,h,1);
  plane.lookAt(0,0,0);room.add(plane);lamps.push(mat)
 }
 panel(-5,4,3,4,8,3.2,3.05,2.8);panel(4,1,-4,2,7,2.3,2.8,3.1);
 panel(0,6,0,9,4,1.65,1.74,1.9);panel(3,-2,4,8,2,.055,.065,.075);
 const env=pmrem.fromScene(room,.04);geometry.dispose();for(const m of lamps)m.dispose();return env
}

function sunlight(){
 const light=new T.DirectionalLight();
 light.castShadow=true;light.shadow.autoUpdate=false;
 light.shadow.mapSize.set(2048,2048);light.shadow.bias=-.00008;light.shadow.radius=1.6;
 return light
}

function waterShadow(){
 const material=new T.ShadowMaterial({opacity:.18,depthWrite:false});
 // ShadowMaterial multiplies all shadow maps. During a zoom transition both
 // maps represent one sun, so weight their occlusion by the same light energy.
 material.onBeforeCompile=shader=>{
  const mask=T.ShaderChunk.shadowmask_pars_fragment.replace(
   /shadow \*= (receiveShadow \? getShadow\( directionalShadowMap[^;]+);/,
   `#if NUM_DIR_LIGHT_SHADOWS == 2
    shadow -= (1.0 - ($1)) * directionalLights[i].color.r / max(1e-6, directionalLights[0].color.r + directionalLights[1].color.r);
    #else
    shadow *= $1;
    #endif`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmask_pars_fragment>',mask)
 };
 return material
}

export class SceneLight{
 constructor(view){
  this.view=view;this.mode='sheet';this.preset='';this.dirty=true;
  this.weather='clear';this.lampsOn=true;this.fixtures=[];this.lamps=[];
  this.lampPower={value:1};this.wetness={value:0};
  const {renderer,scene}=view;
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
  this.sun=sunlight();
  this.hemi=new T.HemisphereLight(0xdaedff,0x6f716b,.55);
  scene.add(this.hemi,this.sun,this.sun.target);
  this.dir=new T.Vector3(-.48,.85,.54).normalize();
  this.shadowRight=new T.Vector3();this.shadowUp=new T.Vector3();this.shadowAnchor=new T.Vector3();
  this.pmrem=new T.PMREMGenerator(renderer);this.studio=studioReflection(this.pmrem);
  this.releaseSurfaces=prepareSurfaces(renderer,()=>view.invalidate());
  this.floor=new T.Mesh(new T.PlaneGeometry(1600,1600),new T.MeshStandardMaterial({color:0xbfc7c6,roughness:.89,metalness:.03}));
  this.floor.rotation.x=-Math.PI/2;this.floor.position.y=-.18;this.floor.receiveShadow=true;scene.add(this.floor);
  this.lifecycle=new AbortController();
  document.addEventListener('visibilitychange',()=>{
   if(!document.hidden&&!view.inactive&&this.rain?.visible)view.invalidate()
  },{signal:this.lifecycle.signal});
  this.set('sheet')
 }
 stopRainFrame(){clearTimeout(this.rainFrame);this.rainFrame=0}
 dispose(){
  if(this.lifecycle.signal.aborted)return;
  this.lifecycle.abort();this.stopRainFrame();clearTimeout(this.rainCoverTimer);this.rainCover?.dispose();clearTimeout(this.releaseShadow);
  this.view.scene.environment=null;this.view.scene.background=null;
  this.ocean?.dispose();this.sun.shadow.dispose();this.wideSun?.shadow.dispose();
  this.coast?.dispose();this.studio.dispose();this.pmrem.dispose();this.sky?.dispose();
  this.releaseSurfaces()
 }
 restoreEnvironment(){
  // PMREM targets contain rendered pixels. Three restores textures with an image
  // source automatically, but these two reflections must be baked again.
  this.studio.dispose();this.coast?.dispose();this.pmrem.dispose();
  this.pmrem=new T.PMREMGenerator(this.view.renderer);
  this.studio=studioReflection(this.pmrem);this.coast=null;
  if(this.sky){
   this.coast=this.pmrem.fromEquirectangular(this.sky);
   this.ocean?.setSky(this.sky,this.coast.texture)
  }
  this.rainCoverDirty=true;this.set(this.mode,this.preset)
 }
 async loadCoast(){
  if(this.sky||this.loading)return;
  this.loading=true;
  try{
   const sky=await new HDRLoader().loadAsync('/appearance/coastal-day.hdr');
   if(this.lifecycle.signal.aborted){sky.dispose();return}
   sky.mapping=T.EquirectangularReflectionMapping;this.sky=sky;
   if(!this.view.graphics?.lost){
    this.coast=this.pmrem.fromEquirectangular(sky);
    this.ocean?.setSky(sky,this.coast.texture)
   }
   const {data,width,height}=sky.image;
   let peak=0,index=0;
   for(let i=0;i<width*height;i++){
    const value=T.DataUtils.fromHalfFloat(data[4*i+1]);
    if(value>peak){peak=value;index=i}
   }
   const az=((index%width+.5)/width-.5)*Math.PI*2,el=(.5-(Math.floor(index/width)+.5)/height)*Math.PI;
   this.coastDir=new T.Vector3(Math.cos(az)*Math.cos(el),Math.sin(el),Math.sin(az)*Math.cos(el));
   if(this.mode==='platform'||this.mode==='model')this.set(this.mode,this.preset)
  }catch(err){console.warn('海面日光环境未载入',err)}
  finally{this.loading=false}
 }
 makeWater(){
  this.ocean=createOcean(()=>this.view.invalidate());
  this.water=this.ocean.group;this.view.scene.add(this.water);
  const catcher=new T.Mesh(new T.PlaneGeometry(500,500),waterShadow());
  catcher.receiveShadow=true;catcher.rotation.x=-Math.PI/2;catcher.position.set(120,.12,-105);this.water.add(catcher)

 }
 setFixtures(fixtures){
  this.fixtures=fixtures;
  for(const lamp of this.lamps)this.view.scene.remove(lamp);
  this.lamps=Array.from({length:Math.min(4,fixtures.length)},()=>{
   const lamp=new T.PointLight(0xffedce,0,10,2);
   this.view.scene.add(lamp);return lamp
  });
  this.lampEye=null
 }
 setWeather(weather,lampsOn=this.lampsOn){
  if(!Object.hasOwn(weatherPresets,weather))return;
  this.weather=weather;this.lampsOn=lampsOn;this.lampEye=null;this.set(this.mode,this.preset)
 }
 setRainVolume(sky,bounds){
  if(this.rain){
   this.view.scene.remove(this.rain);this.rain.geometry.dispose();this.rain.material.dispose();this.rain=null
  }
  clearTimeout(this.rainCoverTimer);this.rainCover?.dispose();this.rainCover=null;
  this.rainSky=sky;this.rainBounds=bounds
 }
 rainGeometryChanged(){
  if(!this.rainCover)return;
  clearTimeout(this.rainCoverTimer);
  if(!this.rain?.visible){this.rainCoverDirty=true;return}
  this.rainCoverTimer=setTimeout(()=>{
   this.rainCoverDirty=true;
   if(this.rain?.visible&&!this.view.inactive)this.view.invalidate()
  },300)
 }
 set(mode,preset=''){
  this.mode=mode;this.preset=preset;this.dirty=true;
  const {scene,renderer}=this.view,platform=mode==='platform',outdoor=platform||mode==='model';
  const climate=weatherPresets[this.weather],clear=this.weather==='clear';
  if(outdoor)this.loadCoast();
  if(platform&&!this.water)this.makeWater();
  if(this.water)this.water.visible=platform&&preset!=='all';
  this.floor.visible=mode==='sheet';
  scene.environment=(outdoor&&this.coast?this.coast:this.studio).texture;
  scene.environmentIntensity=outdoor?climate.env:.96;
  scene.background=outdoor&&clear&&this.sky?this.sky:new T.Color(outdoor?climate.sky:0xd5dedf);
  scene.backgroundBlurriness=outdoor?.035:0;scene.backgroundIntensity=.90;
  scene.fog=outdoor?((preset!=='all'||!clear)?new T.Fog(climate.fog,climate.near,climate.far):null):mode==='sheet'?new T.FogExp2(0xd5dedf,.0033):null;
  this.sun.color.set(outdoor?(this.weather==='night'?0xadc9fc:clear?0xffe5c6:0xe1eaff):0xffebd6);
  this.sunIntensity=outdoor?climate.sun:2.45;this.hemi.intensity=outdoor?climate.ambient:.48;
  renderer.toneMappingExposure=mode==='model'?.85:outdoor?.93:1;
  this.ocean?.setWeather(climate,this.weather);
  this.lampPower.value=outdoor&&this.lampsOn?1:0;
  this.wetness.value=outdoor&&this.weather==='rain'?1:0;
  if(this.wetness.value&&!this.rain){
   const bounds=this.rainBounds??this.view.rootBox;
   if(!this.rainSky&&bounds&&this.view.groups){this.rainCover=new RainCover(bounds);this.rainCoverDirty=true}
   this.rain=createRain(this.rainSky,bounds,this.rainCover);scene.add(this.rain)
  }
  if(this.rain)this.rain.visible=Boolean(this.wetness.value);
  this.stopRainFrame();
  this.view.invalidate()
 }
 updateFixtures(){
  if(!this.lamps.length)return;
  const view=this.view,eye=view.camera.position,enabled=this.lampPower.value&&!view.explode&&!view.wireOnly;
  if(!enabled){for(const lamp of this.lamps)lamp.intensity=0;this.lampEye=null;return}
  if(!this.dirty&&this.lampEye&&this.lampEye.distanceToSquared(eye)<.16)return;
  (this.lampEye??=new T.Vector3()).copy(eye);
  const near=[],limit=this.lamps.length+1;
  for(const f of this.fixtures){
   if(view.mask?.[f.node]||view.plane?.distanceToPoint(f)<-.05||view.presetPlane?.distanceToPoint(f)<-.05)continue;
   const d=(f.x-eye.x)**2+(f.y-eye.y)**2+(f.z-eye.z)**2;
   if(d>30**2||(near.length===limit&&d>=near.at(-1).d))continue;
   near.push({f,d});near.sort((a,b)=>a.d-b.d);if(near.length>limit)near.pop()
  }
  this.lamps.forEach((lamp,i)=>{
   const item=near[i];
   if(!item){lamp.intensity=0;return}
   const distance=Math.sqrt(item.d),nextDistance=near[this.lamps.length]?Math.sqrt(near[this.lamps.length].d):32;
   // The fourth and fifth fixtures exchange places with zero contribution at
   // the boundary. Moving around a column cannot switch a bright light in one frame.
   lamp.intensity=(this.weather==='clear'?9:18)*T.MathUtils.smoothstep(nextDistance-distance,0,1.8)
    *(1-T.MathUtils.smoothstep(distance,22,30));
   lamp.position.set(item.f.x,item.f.y,item.f.z)
  })
 }
 prepare(){
  const view=this.view,c=view.control.target;
  this.updateFixtures();
  if(this.rain?.visible){
   if(this.rainCoverDirty&&this.rainCover){this.rainCover.update(view);this.rainCoverDirty=false}
   this.rain.material.uniforms.clock.value=(performance.now()%3600000)/1000;
   if(!this.rainFrame&&!document.hidden&&!view.inactive&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    this.rainFrame=setTimeout(()=>{this.rainFrame=0;if(!view.inactive&&!document.hidden)view.invalidate()},66)
   }
  }
  // Keep both projections on stable world grids. Adjacent zoom levels overlap
  // so an imperceptible dolly cannot replace every receiver's shadow at once.
  const maxRadius=this.mode==='sheet'?90:185;
  const desired=T.MathUtils.clamp(view.camera.position.distanceTo(c)*.68,6,maxRadius);
  const level=Math.ceil(Math.log2(desired)*2);
  const narrow=Math.min(maxRadius,2**(level/2)),wide=Math.min(maxRadius,2**((level+1)/2));
  const blend=wide===narrow?0:T.MathUtils.smoothstep(desired/narrow,.88,1);
  const direction=this.mode==='platform'&&this.coastDir?this.coastDir:this.dir;
  const dirty=this.dirty||this.shadowDirection!==direction;
  const both=blend>0&&blend<1;
  if(both&&!this.wideSun){
   this.wideSun=sunlight();this.wideSun.visible=false;
   view.scene.add(this.wideSun,this.wideSun.target)
  }
  this.sun.intensity=this.sunIntensity*(both?1-blend:1);
  this.shadowRadius=blend===1?wide:narrow;
  this.placeShadow(this.sun,this.shadowRadius,direction,dirty);
  if(this.wideSun){
   if(both){
    if(!this.wideSun.visible)clearTimeout(this.releaseShadow);
    this.wideSun.color.copy(this.sun.color);this.wideSun.intensity=this.sunIntensity*blend;
    this.placeShadow(this.wideSun,wide,direction,dirty||!this.wideSun.visible)
   }else if(this.wideSun.visible){
    // Briefly keep the map for a reversed scroll, then release its GPU buffers.
    this.releaseShadow=setTimeout(()=>{
     const s=this.wideSun.shadow;s.dispose();s.map=null;s.mapPass=null
    },1500)
   }
   this.wideSun.visible=both
  }
  this.shadowDirection=direction;this.dirty=false
 }
 placeShadow(light,radius,direction,dirty){
  const c=this.view.control.target,shadow=light.shadow;
  const right=this.shadowRight.crossVectors(shadow.camera.up,direction).normalize();
  const up=this.shadowUp.crossVectors(direction,right);
  const texel=2*radius/shadow.mapSize.x,grid=texel*16;
  const snap=(n,step)=>Math.round(n/step)*step;
  const anchor=this.shadowAnchor.copy(right).multiplyScalar(snap(c.dot(right),grid))
   .addScaledVector(up,snap(c.dot(up),grid))
   .addScaledVector(direction,snap(c.dot(direction),1));
  if(!dirty&&radius===shadow.camera.right&&light.target.position.distanceToSquared(anchor)<1e-10)return;
  light.target.position.copy(anchor);light.position.copy(anchor).addScaledVector(direction,200);
  Object.assign(shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius,near:.2,far:420+radius});
  shadow.normalBias=T.MathUtils.clamp(texel*.5,.003,.045);
  shadow.camera.updateProjectionMatrix();shadow.needsUpdate=true;this.view.renderer.shadowMap.needsUpdate=true
 }
}
