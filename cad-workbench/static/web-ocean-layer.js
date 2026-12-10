import * as T from 'three';
import {createWaveField,lengths} from './web-ocean/wave-field.js';

export function createOceanLayer(view){
 const field=createWaveField(view.renderer);
 const uniforms={...T.UniformsUtils.clone(T.UniformsLib.fog),
  displacements:{value:field.maps.textures[0]},slopes:{value:field.maps.textures[1]},
  skyMap:{value:null},hasSky:{value:false},horizon:{value:new T.Color()},
  sunDir:{value:new T.Vector3()},sunPower:{value:1},ambient:{value:1},wind:{value:8}};
 const sampling=`const vec4 patchLength=vec4(${lengths.map(x=>x.toFixed(2)).join(',')});
  vec2 tileUV(vec2 world,int i){
   vec2 tile=vec2(i%2,i/2);
   return (tile*(${field.size}.+2.)+1.5+fract(world/patchLength[i])*${field.size}.)/(2.*(${field.size}.+2.));
  }`;
 const material=new T.ShaderMaterial({
  uniforms,fog:true,side:T.DoubleSide,
  vertexShader:`
   #include <common>
   #include <fog_pars_vertex>
   uniform sampler2D displacements;
   varying vec3 worldPoint;varying vec2 seaPoint;
   ${sampling}
   void main(){
    vec3 p=(modelMatrix*vec4(position,1.)).xyz;seaPoint=p.xz;
    float distanceToEye=length(cameraPosition-p);
    for(int i=0;i<4;i++){
     float geometryWeight=1.-smoothstep(patchLength[i]*4.,patchLength[i]*12.,distanceToEye);
     p+=texture2D(displacements,tileUV(seaPoint,i)).xyz*geometryWeight;
    }
    worldPoint=p;vec4 mvPosition=viewMatrix*vec4(p,1.);
    gl_Position=projectionMatrix*mvPosition;
    #include <fog_vertex>
   }`,
  fragmentShader:`
   #include <common>
   #include <fog_pars_fragment>
   uniform sampler2D slopes,skyMap;uniform bool hasSky;
   uniform vec3 horizon,sunDir;uniform float sunPower,ambient,wind;
   varying vec3 worldPoint;varying vec2 seaPoint;
   ${sampling}
   void main(){
    vec4 grad=vec4(0.);
    float footprint=max(length(dFdx(seaPoint)),length(dFdy(seaPoint)));
    for(int i=0;i<4;i++){
     float weight=1.-smoothstep(.6,2.4,footprint*(${field.size}./patchLength[i]));
     grad+=texture2D(slopes,tileUV(seaPoint,i))*weight;
    }
    vec2 slope=grad.xy/max(vec2(.18),1.+grad.zw);
    vec3 n=normalize(vec3(-slope.x,1.,-slope.y)),eye=normalize(cameraPosition-worldPoint);
    float facing=clamp(dot(n,eye),0.,1.);
    vec3 ray=reflect(-eye,n);ray.y=max(.008,ray.y);
    vec3 sky=hasSky?texture2D(skyMap,equirectUv(normalize(ray))).rgb:horizon;
    float fresnel=.02+.98*pow(1.-clamp(.65*facing+.35*max(0.,eye.y),0.,1.),5.);
    vec3 water=mix(vec3(.012,.053,.064)*ambient,sky*.85,fresnel);
    vec3 h=normalize(sunDir+eye);
    vec2 mismatch=h.xz/max(.08,h.y)+slope;
    float variance=.0025+.00018*min(50.,wind)+.14*dot(fwidth(slope),fwidth(slope));
    water+=vec3(1.,.86,.65)*sunPower*exp(-.5*dot(mismatch,mismatch)/variance);
    float foam=(1.-smoothstep(.22,.67,(1.+grad.z)*(1.+grad.w)))*.8;
    water=mix(water,vec3(.69,.74,.75)*ambient,foam);
    gl_FragColor=vec4(water,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`
 });
 const geo=new T.PlaneGeometry(2,2,192,192);
 const pos=geo.attributes.position;
 // Keep dense geometry around the entire platform, then stretch toward the horizon.
 function stretch(v){
  const a=Math.abs(v),outer=Math.max(0,(a-.75)/.25);
  return Math.sign(v)*(224*a+16000*outer*outer);
 }
 for(let i=0;i<pos.count;i++)pos.setXYZ(i,stretch(pos.getX(i)),0,-stretch(pos.getY(i)));
 const mesh=new T.Mesh(geo,material);mesh.frustumCulled=false;mesh.raycast=()=>{};
 return {mesh,
  setConditions(sea){field.setConditions(sea);uniforms.wind.value=sea.wind},
  setWeather(map,climate,direction,weather){
   uniforms.skyMap.value=map;uniforms.hasSky.value=!!map;uniforms.horizon.value.set(climate.fog);
   uniforms.sunDir.value.copy(direction);uniforms.sunPower.value=weather==='clear'?climate.sun*.65:weather==='night'?.002:climate.sun*.10;
   uniforms.ambient.value=climate.env;
  },
  update(waterMesh,animate){
   // Both meshes stay fixed in project coordinates throughout the tour.
   waterMesh.getWorldPosition(mesh.position);
   field.update(performance.now(),animate);
  },
  restore:field.restore,
  dispose(){mesh.removeFromParent();geo.dispose();material.dispose();field.dispose()}
 };
}
