import * as T from 'three';

// Values follow the platform finish catalogue. They describe the rendering
// finish; the source CAD colour and engineering properties stay independent.
const response=[
 [.48,.18],[.63,.19],[.34,.12],[.31,.79],[.58,.38],[.29,.76],
 [.43,.12],[.45,.18],[.39,.19],[.38,.15],[.34,.13],[.34,.13],
 [.32,.13],[.76,.03],[.32,.10],[.38,.13],[.23,.03],[.75,.04],
 [.79,.02],[.12,.38],[.27,.78],[.58,.63]
];
const maps={steel:{value:null},enamel:{value:null},deck:{value:null}};
const listeners=new Set();
export function prepareSurfaces(renderer,invalidate){
 listeners.add(invalidate);
 if(listeners.size===1){
  const loader=new T.TextureLoader();
  for(const [name,uniform] of Object.entries(maps)){
   const texture=loader.load('/appearance/'+name+'.webp',loaded=>{
    if(uniform.value===loaded)for(const render of listeners)render()
   });
   texture.wrapS=texture.wrapT=T.RepeatWrapping;
   texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
   uniform.value=texture
  }
 }
 return ()=>{
  if(!listeners.delete(invalidate)||listeners.size)return;
  for(const uniform of Object.values(maps)){uniform.value?.dispose();uniform.value=null}
 }
}

export function industrialMaterial(options={},family=0,sky=null,light=null,cadPalette=false){
 const mixed=family===null;
 const mat=new T.MeshStandardMaterial({...options,metalness:.25,roughness:.45});
 mat.dithering=true;
 mat.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{steelARH:maps.steel,enamelARH:maps.enamel,deckARH:maps.deck});
  if(sky)Object.assign(shader.uniforms,sky);
  if(light)Object.assign(shader.uniforms,light.rainSurface,light.fixtureUniforms,{lampPower:light.lampPower,rainWetness:light.wetness});
  shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
   varying vec3 finishPoint,finishNormal;
   varying float vFinish;
   ${mixed?'attribute float finishKind;':''}`)
   .replace('#include <worldpos_vertex>',`#include <worldpos_vertex>
    vec4 surfacePos=vec4(transformed,1.);
    #ifdef USE_INSTANCING
     surfacePos=instanceMatrix*surfacePos;
    #endif
    finishPoint=(modelMatrix*surfacePos).xyz;
    finishNormal=inverseTransformDirection(transformedNormal,viewMatrix);
    vFinish=${mixed?'finishKind':Number(family).toFixed(1)};`);
  // Deck corners share vertices with vertical returns. Use one clip-space
  // offset over the whole plate so the bias cannot taper away across a face.
  if(mixed)shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
   if(finishKind==1.0){
    float unitBias=12.0/16777216.0;
    gl_Position.z-=unitBias*gl_Position.w;
   }`);
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <common>',`#include <common>
    varying vec3 finishPoint,finishNormal;
    varying float vFinish;
    uniform sampler2D steelARH,enamelARH,deckARH;
    ${light?'uniform float lampPower,rainWetness,fixturePower,rainClock,rainDetail,hasRainRoof;uniform sampler2D rainRoofMap;uniform vec4 roofArea;uniform vec2 roofHeights;uniform highp sampler3D fixtureMap;uniform vec3 fixtureOrigin,fixtureSpan;':''}
    ${sky?'uniform highp sampler3D skyVolume;uniform vec3 skyOrigin,skySpan;':''}
    ${light?`uniform sampler2D wetScene,wetDepth;
    uniform vec2 wetCamera;uniform mat4 wetProjection;uniform float wetReady;
    float rainHash(vec2 p){vec3 h=fract(p.xyx*vec3(.1031,.1030,.0973));h+=dot(h,h.yzx+33.33);return fract((h.x+h.y)*h.z);}
    float wetNoise(vec2 p){
     vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
     return mix(mix(rainHash(i),rainHash(i+vec2(1,0)),f.x),mix(rainHash(i+vec2(0,1)),rainHash(i+1.),f.x),f.y);
    }
    vec2 rippleSlope(vec2 p,float clock){
     vec2 cell=floor(p);float seed=rainHash(cell);
     float t=clock*(.85+.6*seed)+seed*11.;
     vec2 origin=.26+.48*vec2(rainHash(cell+floor(t)*.71),rainHash(cell+floor(t)*1.37+2.));
     vec2 d=fract(p)-origin;float r=length(d),age=fract(t);
     float ring=r-age*.26;
     float aa=max(.001,fwidth(p.x)+fwidth(p.y));
     float amp=exp(-1250.*ring*ring)*sin(135.*ring)*(1.-age)*smoothstep(.01,.12,age);
     return d/max(.005,r)*amp*(1.-smoothstep(.025,.16,aa));
    }
    float eyeDepth(float d){return wetCamera.x*wetCamera.y/(wetCamera.y-d*(wetCamera.y-wetCamera.x));}
    vec4 wetReflection(vec3 p,vec3 dir){
     float prev=.1;
     for(int i=0;i<22;i++){
      float dist=.18+.10*float(i)+.084*float(i*i);
      vec4 clip=wetProjection*vec4(p+dir*dist,1.);
      vec2 st=clip.xy/clip.w*.5+.5;
      if(clip.w<=0.||any(lessThanEqual(st,vec2(0.)))||any(greaterThanEqual(st,vec2(1.))))break;
      float gap=clip.w-eyeDepth(texture2D(wetDepth,st).r);
      if(gap>=0.&&gap<.12+(dist-prev)*1.4){
       float lo=prev,hi=dist;
       for(int j=0;j<4;j++){
        float t=.5*(lo+hi);vec4 q=wetProjection*vec4(p+dir*t,1.);st=q.xy/q.w*.5+.5;
        if(q.w>eyeDepth(texture2D(wetDepth,st).r))hi=t;else lo=t;
       }
       vec2 border=min(st,1.-st);
       return vec4(texture2D(wetScene,st).rgb,smoothstep(.005,.075,min(border.x,border.y))*(1.-smoothstep(25.,40.,dist)));
      }
      prev=dist;
     }
     return vec4(0.);
    }`:''}
    vec2 finishResponse(int i){
     ${response.map(([r,m],i)=>'if(i=='+i+')return vec2('+r.toFixed(2)+','+m.toFixed(2)+');').join('\n')}
     return vec2(.5,.15);
    }`)
   .replace('#include <color_fragment>',`#include <color_fragment>
    int finish=int(floor(vFinish+.5));
    bool deck=finish==1, metallic=finish==3||finish==5||finish==20||finish==21;
    ${cadPalette?`if(finish!=12){
      float lum=dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
      diffuseColor.rgb=.012+mix(vec3(lum),diffuseColor.rgb,.83)*(metallic?.62:.49);
    }`:''}
    vec3 face=cross(dFdx(finishPoint),dFdy(finishPoint));
    bool flatPlate=(deck||finish==6||finish==0)&&abs(face.y)>.9999*length(face);
    vec3 an=flatPlate?vec3(0.,1.,0.):abs(normalize(finishNormal));vec2 uv;
    if(an.y>max(an.x,an.z))uv=finishPoint.xz;
    else uv=an.z>an.x?finishPoint.xy:finishPoint.zy;
    vec3 grain;
    if(deck||finish==4) grain=texture2D(deckARH,uv*1.7).rgb;
    else if(metallic&&max(an.x,max(an.y,an.z))>.997)grain=texture2D(steelARH,uv*vec2(1.4,2.7)).rgb;
    else if(metallic){
     // Blend the grain around a curved pipe, and keep deck plates planar.
     vec3 w=an*an;w*=w;w/=max(.001,w.x+w.y+w.z);
     vec2 scale=vec2(1.4,2.7);
     grain=texture2D(steelARH,finishPoint.zy*scale).rgb*w.x
          +texture2D(steelARH,finishPoint.xz*scale).rgb*w.y
          +texture2D(steelARH,finishPoint.xy*scale).rgb*w.z;
    }
    else grain=texture2D(enamelARH,uv*2.8).rgb;
    float edge=1.,weld=0.,seam=0.,coatingVariation=0.;
    if(deck&&an.y>.8){
     vec2 pp=finishPoint.xz;pp.x+=mod(floor(pp.y/2.9),2.)*2.1;
     vec2 e=(.5-abs(fract(pp/vec2(4.2,2.9))-.5))*vec2(4.2,2.9);
     edge=min(e.x,e.y);float foot=max(fwidth(pp.x),fwidth(pp.y)),aa=max(.002,foot);
     float near=1.-smoothstep(.018,.15,foot);
     vec2 cell=floor(pp/vec2(4.2,2.9));
     float plateTint=fract(sin(dot(cell,vec2(12.71,73.21)))*4375.18)-.5;
     float coating=texture2D(enamelARH,pp*.19).r;
     coatingVariation=.075*plateTint+.15*(coating-.5);
     seam=(1.-smoothstep(.006,.011+aa,edge))*near;
     weld=(1.-smoothstep(.002,.009+aa,abs(edge-.018)))*near;
    }
    float detail=(finish==19||finish==16)?.03:(deck?.46:metallic?.36:.19);
    float patina=deck?(1.-smoothstep(.015,.16,edge))*smoothstep(.47,.74,grain.r):0.;
    diffuseColor.rgb*=1.+(grain.r-.50)*detail-seam*.42+weld*.17+coatingVariation;
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.12,.068,.033),patina*.16);
    vec2 surfaceResponse=finishResponse(finish);
    float relief=grain.b*(deck?.0045:metallic?.0009:.0006)+weld*.002;`)
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
    roughnessFactor=clamp(surfaceResponse.x+(grain.g-.5)*(deck?.44:.31)+patina*.09-weld*.07,.12,.94);`)
   .replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
    metalnessFactor=surfaceResponse.y;`)
   .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
    if(flatPlate)normal=normalize(mat3(viewMatrix)*vec3(0.,sign(face.y),0.));
    vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition);
    vec3 rx=cross(sy,normal),ry=cross(normal,sx);float det=dot(sx,rx);
    // Height derivatives on coplanar panels magnify subpixel motion into moving highlights.
    // The coating and seams keep their colour and roughness variation on these flat faces.
    if(!flatPlate && abs(det)>1e-11)normal=normalize(abs(det)*normal-sign(det)*(dFdx(relief)*rx+dFdy(relief)*ry));`);
  if(light)shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
    if(fixturePower>0.){
     vec3 uv=(finishPoint-fixtureOrigin)/fixtureSpan;
     if(all(greaterThanEqual(uv,vec3(0.)))&&all(lessThanEqual(uv,vec3(1.))))
      totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.,.81,.55)*fixturePower*texture(fixtureMap,uv).r*(.25+.75*max(0.,normalize(finishNormal).y));
    }
    if(finish==22)totalEmissiveRadiance+=lampPower*vec3(2.6,2.19,1.53);`)
   .replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
    float wet=rainWetness*smoothstep(.40,.92,normalize(finishNormal).y);
    ${sky?`vec3 wetUV=(finishPoint.xzy+vec3(0.,0.,.65)-skyOrigin)/skySpan;
      if(all(greaterThanEqual(wetUV,vec3(0.)))&&all(lessThanEqual(wetUV,vec3(1.))))
       wet*=smoothstep(.78,.98,texture(skyVolume,wetUV).r);`:''}
    if(hasRainRoof>.5&&wet>0.){
     vec2 st=vec2(finishPoint.x-roofArea.x,roofArea.y-finishPoint.z)*roofArea.zw;
     if(all(greaterThanEqual(st,vec2(0.)))&&all(lessThanEqual(st,vec2(1.)))){
      vec2 bytes=floor(texture2D(rainRoofMap,st).rg*255.+.5);
      float roofCode=dot(bytes,vec2(256.,1.));
      if(roofCode>.5)wet*=step(roofHeights.x+(roofCode-1.)*roofHeights.y/65534.-.16,finishPoint.y);
     }
    }
    float puddle=0.;
    if(rainDetail>.5&&wet>0.){
     vec2 q=finishPoint.xz;
     float low=.56*wetNoise(q*.61)+.28*wetNoise(q*1.93+12.)+.16*wetNoise(q*5.3)+.05*(grain.b-.5);
     puddle=wet*smoothstep(.69-.34*wet,.73-.34*wet,low);
    }
    roughnessFactor=mix(mix(roughnessFactor,.21,wet*.70),.055,puddle);
    diffuseColor.rgb*=1.-.15*wet-.19*puddle;`);
  if(light)shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
    if(puddle>.005){
     vec2 q=finishPoint.xz;
     vec2 tilt=rippleSlope(q*1.8,rainClock)+.55*rippleSlope(q*2.93+5.71,rainClock*1.14);
     normal=normalize(normal+mat3(viewMatrix)*vec3(tilt.x,0.,tilt.y)*(.065+.08*wet)*puddle);
    }`).replace('#include <opaque_fragment>',`
    if(wetReady>.5&&puddle>.005){
     vec3 n=inverseTransformDirection(normal,viewMatrix),eye=normalize(cameraPosition-finishPoint);
     vec4 hit=wetReflection(finishPoint+vec3(0.,.045,0.),reflect(-eye,n));
     float fresnel=.025+.975*pow(1.-clamp(dot(n,eye),0.,1.),5.);
     outgoingLight=mix(outgoingLight,hit.rgb,puddle*hit.a*(.16+.84*fresnel));
    }
    #include <opaque_fragment>`);
  if(sky)shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
    vec3 uvw=(finishPoint.xzy+vec3(0.,0.,.72)-skyOrigin)/skySpan;
    float openness=1.;
    if(all(greaterThanEqual(uvw,vec3(0.)))&&all(lessThanEqual(uvw,vec3(1.))))openness=texture(skyVolume,uvw).r;
    reflectedLight.indirectDiffuse*=mix(vec3(.27,.32,.38),vec3(1.),openness);
    reflectedLight.indirectSpecular*=mix(.38,1.,openness);`);
 };
 mat.customProgramCacheKey=()=>'industrial-4/'+family+'/'+Boolean(sky)+'/'+Boolean(light)+'/'+cadPalette;
 return mat
}

const shared=new Map();
export function sheetMaterial(family,vertexColors){
 const key=family+'/'+vertexColors;
 if(!shared.has(key)){
  const mat=industrialMaterial({vertexColors,side:T.DoubleSide},family);
  mat.userData.shared=true;shared.set(key,mat)
 }
 return shared.get(key)
}
