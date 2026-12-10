import * as T from 'three';
import {fixtureVolume} from './fixture-volume.js';
import {createOcean} from './ocean.js';
import {HDRLoader} from './appearance/HDRLoader.js';
import {weatherPresets,createRain,weatherSky} from './platform-weather.js';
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
  this.wideLighting=false;this.enhancedEnvironment=false;
  this.fixtureUniforms={fixtureMap:{value:null},fixtureOrigin:{value:new T.Vector3()},fixtureSpan:{value:new T.Vector3(1,1,1)},fixturePower:{value:0}};
  this.sea={height:1.8,wind:8,rain:45};
  this.rainSurface={wetScene:{value:null},wetDepth:{value:null},wetCamera:{value:new T.Vector2()},wetProjection:{value:new T.Matrix4()},wetReady:{value:0},rainClock:{value:0},rainDetail:{value:0},rainRoofMap:{value:null},roofArea:{value:new T.Vector4()},roofHeights:{value:new T.Vector2()},hasRainRoof:{value:0}};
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
   if(!document.hidden&&!view.inactive&&(this.rain?.visible||this.enhancedEnvironment&&this.water?.visible))view.invalidate()
  },{signal:this.lifecycle.signal});
  this.set('sheet')
 }
 stopRainFrame(){clearTimeout(this.rainFrame);this.rainFrame=0}
 dispose(){
  if(this.lifecycle.signal.aborted)return;
  this.releaseOceanLayer();this.lifecycle.abort();this.stopRainFrame();clearTimeout(this.rainCoverTimer);this.rainCover?.dispose();clearTimeout(this.releaseShadow);
  this.view.scene.environment=null;this.view.scene.background=null;
  this.wetTarget?.dispose();this.ocean?.dispose();this.sun.shadow.dispose();this.wideSun?.shadow.dispose();
  this.coast?.dispose();this.studio.dispose();this.pmrem.dispose();this.sky?.dispose();
  this.fixtureUniforms.fixtureMap.value?.dispose();this.weatherSky?.dispose();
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
  this.referenceOcean?.restore();this.rainCoverDirty=true;this.set(this.mode,this.preset)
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
  catcher.receiveShadow=true;catcher.rotation.x=-Math.PI/2;catcher.position.set(120,.12,-105);this.water.add(catcher);this.waterShadow=catcher

 }
 setFixtures(fixtures){
  this.fixtures=fixtures;
  for(const lamp of this.lamps)this.view.scene.remove(lamp);
  this.lamps=Array.from({length:Math.min(4,fixtures.length)},()=>{
   const lamp=new T.PointLight(0xffedce,0,10,2);
   this.view.scene.add(lamp);return lamp
  });
  this.lampEye=null;if(this.wideLighting)this.refreshFixtureVolume()
 }
 refreshFixtureVolume(){
  const uniforms=this.fixtureUniforms;
  uniforms.fixtureMap.value?.dispose();uniforms.fixtureMap.value=null;
  if(this.wideLighting){
   const field=fixtureVolume(this.fixtures,this.view.mask);
   if(field){
    uniforms.fixtureMap.value=field.texture;uniforms.fixtureOrigin.value=field.origin;uniforms.fixtureSpan.value=field.span
   }
  }
  this.dirty=true;this.view.invalidate()
 }
 setWideLighting(enabled){
  this.wideLighting=enabled;this.lampEye=null;this.refreshFixtureVolume()
 }
 releaseOceanLayer(){
  this.oceanLoad?.abort();this.oceanLoad=null;
  this.referenceOcean?.dispose();this.referenceOcean=null
 }
 async setEnhancedEnvironment(enabled){
  this.releaseOceanLayer();
  this.enhancedEnvironment=false;this.view.refreshWaterline?.();
  if(!enabled){this.set(this.mode,this.preset);return}
  const load=new AbortController();this.oceanLoad=load;
  const failed=message=>{
   if(load.signal.aborted)return;
   this.releaseOceanLayer();this.enhancedEnvironment=false;this.view.refreshWaterline?.();this.set(this.mode,this.preset);
   this.view.environmentChanged?.(message+' 已使用轻量渲染。')
  };
  try{
   const {createOceanLayer}=await import('./web-ocean-layer.js');
   load.signal.throwIfAborted();
   const layer=createOceanLayer(this.view);
   this.referenceOcean=layer;this.enhancedEnvironment=true;this.view.scene.add(layer.mesh);this.view.refreshWaterline?.();
   this.set(this.mode,this.preset);this.view.environmentChanged?.()
  }catch(error){if(!load.signal.aborted){console.error(error);failed(error.message)}}
 }
 setSea(key,value){
  this.sea[key]=value;this.applySea();this.view.invalidate()
 }
 applySea(){
  const enhanced=this.enhancedEnvironment;
  const rainy=this.weather==='rain';
  this.wetness.value=(this.mode==='model'||this.mode==='platform')&&rainy?this.sea.rain/100:0;
  this.rainSurface.rainDetail.value=enhanced?1:0;
  if(rainy&&this.view.scene.fog){
   const density=T.MathUtils.clamp(this.wetness.value*.7+this.sea.wind/65*.3,0,1);
   this.view.scene.fog.far=T.MathUtils.lerp(1700,205,density);
   this.sunIntensity=T.MathUtils.lerp(1.65,.33,density);
   this.view.scene.environmentIntensity=T.MathUtils.lerp(.88,.56,density)
  }
  if(this.rain){
   this.rain.visible=this.wetness.value>0;
   this.rain.geometry.instanceCount=Math.round(this.rain.geometry.getAttribute('dropSeed').count*this.wetness.value);
   this.rain.material.uniforms.intensity.value=this.wetness.value;
   this.rain.material.uniforms.windSpeed.value=this.sea.wind
  }
  this.referenceOcean?.setConditions(this.sea);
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
  this.rainSurface.hasRainRoof.value=0;this.rainSurface.rainRoofMap.value=null;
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
  if(outdoor&&(platform||this.enhancedEnvironment)&&!this.water)this.makeWater();
  if(this.water){
   this.water.visible=platform&&preset!=='all'||outdoor&&this.enhancedEnvironment;
   this.water.position.set(0,0,0);
   if(!platform&&this.view.rootBox){
    const box=this.view.rootBox,center=box.getCenter(new T.Vector3());
    this.water.position.set(center.x-100,box.min.y>0?box.min.y:Math.min(0,box.max.y),center.z+105)
   }
   this.ocean.mesh.visible=!this.enhancedEnvironment;
   this.waterShadow.visible=!this.enhancedEnvironment
  }
  if(this.referenceOcean)this.referenceOcean.mesh.visible=outdoor;
  this.floor.visible=mode==='sheet';
  scene.environment=(outdoor&&this.coast?this.coast:this.studio).texture;
  scene.environmentIntensity=outdoor?climate.env:.96;
  scene.background=outdoor&&clear&&this.sky?this.sky:new T.Color(outdoor?climate.sky:0xd5dedf);
  if(outdoor&&this.enhancedEnvironment){
   if(!clear&&(this.skyWeather!==this.weather||this.skyDirection!==(this.coastDir||this.dir))){
    this.weatherSky?.dispose();this.skyDirection=this.coastDir||this.dir;this.weatherSky=weatherSky(this.weather,this.skyDirection,this.sky);this.skyWeather=this.weather
   }
   if(!clear)scene.background=scene.environment=this.weatherSky
  }
  scene.backgroundBlurriness=outdoor?.035:0;scene.backgroundIntensity=.90;
  scene.fog=outdoor?((preset!=='all'||!clear)?new T.Fog(climate.fog,climate.near,climate.far):null):mode==='sheet'?new T.FogExp2(0xd5dedf,.0033):null;
  this.sun.color.set(outdoor?(this.weather==='night'?0xadc9fc:clear?0xffe5c6:0xe1eaff):0xffebd6);
  this.sunIntensity=outdoor?climate.sun:2.45;this.hemi.intensity=outdoor?climate.ambient:.48;
  renderer.toneMappingExposure=mode==='model'?.85:outdoor?.93:1;
  this.ocean?.setWeather(climate,this.weather);
  this.referenceOcean?.setWeather(scene.background?.isTexture?scene.background:null,climate,this.coastDir||this.dir,this.weather);
  this.lampPower.value=outdoor&&this.lampsOn?1:0;
  if(outdoor&&this.weather==='rain'&&!this.rain){
   const bounds=this.rainBounds??this.view.rootBox;
   if(!this.rainSky&&bounds&&this.view.groups){this.rainCover=new RainCover(bounds);this.rainCoverDirty=true;
    for(const [name,uniform] of Object.entries(this.rainCover.uniforms))this.rainSurface[name].value=uniform.value;
    this.rainSurface.hasRainRoof.value=1}
   this.rain=createRain(this.rainSky,bounds,this.rainCover);scene.add(this.rain)
  }
  this.applySea();
  this.stopRainFrame();
  this.view.invalidate()
 }
 updateFixtures(){
  if(!this.lamps.length)return;
  const view=this.view,eye=view.camera.position,enabled=!this.wideLighting&&this.lampPower.value&&!view.explode&&!view.wireOnly;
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
 // Capture the visible pipework and its depth once for both decks. Reuse the capture
 // at a stationary viewpoint and let the material animate the film independently.
 captureWetScene(){
  const view=this.view,u=this.rainSurface;
  u.wetReady.value=0;
  if(!this.enhancedEnvironment||this.wetness.value<=0){
   this.wetTarget?.dispose();this.wetTarget=null;u.wetScene.value=u.wetDepth.value=null;return
  }
  const gl=view.renderer,camera=view.camera;
  // Distant wet steel already reflects the weather sky. Reserve the second CAD
  // pass for nearby geometry where railings and equipment can be resolved.
  if(view.rootBox?.distanceToPoint(camera.position)>50)return;
  const width=Math.max(1,Math.min(720,Math.round(gl.domElement.width*.5)));
  const height=Math.max(1,Math.round(width*gl.domElement.height/Math.max(1,gl.domElement.width)));
  camera.updateMatrixWorld();
  const projection=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const now=performance.now();
  if(!this.wetTarget||width!==this.wetTarget.width||height!==this.wetTarget.height){
   this.wetTarget?.dispose();
   this.wetTarget=new T.WebGLRenderTarget(width,height,{depthTexture:new T.DepthTexture(width,height)});
   this.wetStamp=-Infinity
  }
  const age=now-this.wetStamp;
  if(age>650||age>=125&&(this.dirty||!u.wetProjection.value.equals(projection))){
   const previous=gl.getRenderTarget(),rainVisible=this.rain.visible,shadow=gl.shadowMap.needsUpdate;
   try{
    this.rain.visible=false;u.wetScene.value=u.wetDepth.value=null;
    gl.shadowMap.needsUpdate=false;gl.setRenderTarget(this.wetTarget);gl.render(view.scene,camera)
   }finally{
    gl.setRenderTarget(previous);gl.shadowMap.needsUpdate=shadow;this.rain.visible=rainVisible
   }
   u.wetProjection.value.copy(projection);u.wetCamera.value.set(camera.near,camera.far);this.wetStamp=now
  }
  u.wetScene.value=this.wetTarget.texture;u.wetDepth.value=this.wetTarget.depthTexture;u.wetReady.value=1
 }
 prepare(){
  const view=this.view,c=view.control.target;
  const oceanMotion=this.enhancedEnvironment&&this.water?.visible&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(this.referenceOcean?.mesh.visible){
   try{this.referenceOcean.update(this.ocean.mesh,oceanMotion)}
   catch(error){console.error(error);this.setEnhancedEnvironment(false);view.environmentChanged?.('海面绘制中断，已使用轻量渲染。')}
  }
  if(oceanMotion&&!this.rainFrame&&!document.hidden&&!view.inactive){
   this.rainFrame=setTimeout(()=>{this.rainFrame=0;if(!view.inactive&&!document.hidden)view.invalidate()},1000/24)
  }
  this.fixtureUniforms.fixturePower.value=this.fixtureUniforms.fixtureMap.value&&this.lampPower.value&&!view.explode&&!view.wireOnly?(this.weather==='clear'?.5:1.75):0;
  this.updateFixtures();
  if(this.rain?.visible){
   if(this.rainCoverDirty&&this.rainCover){this.rainCover.update(view);this.rainCoverDirty=false}
   const clock=matchMedia('(prefers-reduced-motion: reduce)').matches?0:performance.now()/1000;
   this.rain.material.uniforms.clock.value=this.rainSurface.rainClock.value=clock;
   view.renderer.getDrawingBufferSize(this.rain.material.uniforms.viewport.value);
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
  const direction=(this.mode==='platform'||this.enhancedEnvironment)&&this.coastDir?this.coastDir:this.dir;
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
  this.captureWetScene();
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
