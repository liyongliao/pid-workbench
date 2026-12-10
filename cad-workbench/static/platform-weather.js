import * as T from 'three';

export const weatherPresets={
 clear:{label:'晴天',sky:0xc4d5df,fog:0xb7c4c9,near:250,far:3000,sun:2.6,ambient:.55,env:.78,horizon:1},
 cloud:{label:'阴天',sky:0xa4afb6,fog:0xadb7bc,near:95,far:1050,sun:.66,ambient:1.15,env:.63,horizon:.55},
 fog:{label:'海雾',sky:0xb4c2c5,fog:0xb4c2c5,near:5,far:125,sun:.42,ambient:1.08,env:.50,horizon:.28},
 rain:{label:'降雨',sky:0x798894,fog:0x83919b,near:16,far:245,sun:.48,ambient:.84,env:.48,horizon:.27},
 night:{label:'夜间',sky:0x162333,fog:0x1c2b3b,near:24,far:370,sun:.22,ambient:.26,env:.14,horizon:.045}
};

export function createRain(sky,bounds,cover=null){
 // Tapered streaks keep a subpixel drop visible at both overview and deck scale.
 const count=7600,geometry=new T.InstancedBufferGeometry(),seeds=new Float32Array(count*4);
 for(let i=0;i<seeds.length;i++)seeds[i]=Math.random();
 geometry.setAttribute('position',new T.Float32BufferAttribute([-1,0,0,1,0,0,-1,1,0,1,1,0],3));
 geometry.setIndex([0,1,2,2,1,3]);geometry.setAttribute('dropSeed',new T.InstancedBufferAttribute(seeds,4));
 geometry.instanceCount=count;
 const material=new T.ShaderMaterial({
  transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
  uniforms:{clock:{value:0},intensity:{value:.45},viewport:{value:new T.Vector2(1,1)},windSpeed:{value:8},roof:{value:bounds?.max.y??0},
   footprint:{value:new T.Vector4(bounds?.min.x??0,bounds?.min.z??0,bounds?.max.x??0,bounds?.max.z??0)},...(sky||{}),...(cover?.uniforms||{})},
  vertexShader:`attribute vec4 dropSeed;uniform float clock,roof,windSpeed,intensity;uniform vec2 viewport;uniform vec4 footprint;
   varying float opacity,side,along;
   ${sky?'uniform highp sampler3D skyVolume;uniform vec3 skyOrigin,skySpan;':''}
   ${cover?'uniform sampler2D rainRoofMap;uniform vec4 roofArea;uniform vec2 roofHeights;':''}
   void main(){
    float seed=dropSeed.w;
    float layer=seed<.70?1.:2.25;
    vec3 span=vec3(26.,20.,26.)*layer;
    vec3 velocity=vec3(-windSpeed*.53,-(8.5+4.*seed),-windSpeed*.19);
    vec3 gust=vec3(.08,0.,.03)*windSpeed*sin(clock*.81+dropSeed.x*6.28);
    vec3 p=cameraPosition+mod(dropSeed.xyz*span-cameraPosition+velocity*clock+gust,span)-span*.5;
    bool outside=any(lessThan(p.xz,footprint.xy))||any(greaterThan(p.xz,footprint.zw));
    float openSky=outside?1.:step(roof,p.y);
    ${cover?`vec2 roofUV=vec2(p.x-roofArea.x,roofArea.y-p.z)*roofArea.zw;
      openSky=1.;
      if(all(greaterThanEqual(roofUV,vec2(0.)))&&all(lessThanEqual(roofUV,vec2(1.)))){
       vec2 bytes=floor(texture(rainRoofMap,roofUV).rg*255.+.5);
       float code=dot(bytes,vec2(256.,1.));
       if(code>.5)openSky=step(roofHeights.x+(code-1.)*roofHeights.y/65534.+.04,p.y);
      }`:''}
    ${sky?`vec3 uvw=(p.xzy-skyOrigin)/skySpan;
      if(any(lessThan(uvw.xy,vec2(0.)))||any(greaterThan(uvw.xy,vec2(1.)))||uvw.z>=1.)openSky=1.;
      if(all(greaterThanEqual(uvw,vec3(0.)))&&all(lessThanEqual(uvw,vec3(1.))))
       openSky=smoothstep(.83,.97,texture(skyVolume,uvw).r);`:''}
    vec3 tail=p-velocity*(.023+.018*seed+.012*intensity);
    vec4 headClip=projectionMatrix*viewMatrix*vec4(p,1.),tailClip=projectionMatrix*viewMatrix*vec4(tail,1.);
    along=position.y;side=position.x;
    vec2 dir=(tailClip.xy/max(.01,tailClip.w)-headClip.xy/max(.01,headClip.w))*viewport;
    vec2 across=vec2(-dir.y,dir.x)/max(.001,length(dir));
    gl_Position=mix(headClip,tailClip,along);
    gl_Position.xy+=across*side*(1.05+.55*seed)*gl_Position.w/viewport;
    float distanceToEye=length(p-cameraPosition);
    opacity=openSky*(.48+.48*seed)*(.60+.40*intensity)*smoothstep(.4,1.5,distanceToEye)
      *(1.-smoothstep(10.*layer,17.*layer,distanceToEye));
   }`,
  fragmentShader:`varying float opacity,side,along;
   void main(){float coverage=(1.-side*side)*mix(1.,.10,along);
    gl_FragColor=vec4(.72,.81,.88,opacity*coverage);
    #include <colorspace_fragment>
   }`
 });
 const rain=new T.Mesh(geometry,material);rain.frustumCulled=false;rain.renderOrder=2;return rain
}

// Longitude wraps at the cloud map seam. Elevation compresses distant cloud layers at the horizon.
function cloudNoise(x,y,period){
 const ix=Math.floor(x),iy=Math.floor(y);
 let fx=x-ix,fy=y-iy;fx*=fx*(3-2*fx);fy*=fy*(3-2*fy);
 function hash(i,j){
  let h=Math.imul((i%period+period)%period,374761393)+Math.imul(j,668265263);
  h=Math.imul(h^(h>>>13),1274126177);return (h>>>0)/4294967295
 }
 const a=hash(ix,iy),b=hash(ix+1,iy),c=hash(ix,iy+1),d=hash(ix+1,iy+1);
 return (a+(b-a)*fx)*(1-fy)+(c+(d-c)*fx)*fy
}
// Preserve the original coastal cloud shapes and sun direction on a rainy day.
// Compress the direct solar peak, keeping broad skylight reflections on wet steel.
function rainPanorama(sky){
 const {data:source,width,height}=sky.image,w=768,h=384,rgba=new Uint16Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4,j=(Math.floor(y*height/h)*width+Math.floor(x*width/w))*4;
  const r=T.DataUtils.fromHalfFloat(source[j]),g=T.DataUtils.fromHalfFloat(source[j+1]),b=T.DataUtils.fromHalfFloat(source[j+2]);
  const l=.2126*r+.7152*g+.0722*b,overcast=.085+.69*l/(.68+l);
  rgba[i]=T.DataUtils.toHalfFloat(overcast*.85+.035*Math.min(r,1.));
  rgba[i+1]=T.DataUtils.toHalfFloat(overcast*.94+.035*Math.min(g,1.));
  rgba[i+2]=T.DataUtils.toHalfFloat(overcast*1.06+.035*Math.min(b,1.));rgba[i+3]=0x3c00;
 }
 const texture=new T.DataTexture(rgba,w,h,T.RGBAFormat,T.HalfFloatType);
 texture.mapping=T.EquirectangularReflectionMapping;texture.wrapS=T.RepeatWrapping;
 texture.minFilter=texture.magFilter=T.LinearFilter;texture.flipY=sky.flipY;
 texture.needsUpdate=true;return texture
}
export function weatherSky(weather,sun=new T.Vector3(-.48,.85,.54).normalize(),coast=null){
 if(weather==='rain'&&coast)return rainPanorama(coast);
 const canvas=document.createElement('canvas');canvas.width=768;canvas.height=384;
 const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(canvas.width,canvas.height);
 const night=weather==='night',clear=weather==='clear';
 const top=night?[9,19,43]:clear?[47,111,173]:[106,124,143];
 const horizon=night?[45,59,76]:clear?[215,227,224]:[181,193,198];
 for(let y=0;y<canvas.height;y++){
  const elevation=(.5-y/canvas.height)*Math.PI,up=Math.sin(elevation),ce=Math.cos(elevation);
  const depth=Math.pow(Math.max(0,up),.55),cy=9/(.32+Math.max(0,up));
  for(let x=0;x<canvas.width;x++){
   const u=x/canvas.width,angle=(u-.5)*Math.PI*2;
   const n=.55*cloudNoise(u*12,cy,12)+.27*cloudNoise(u*24,cy*2,24)+.13*cloudNoise(u*48,cy*4,48)+.05*cloudNoise(u*96,cy*8,96);
   const coverage=Math.max(0,Math.min(1,(n-(clear?.49:.32))*4))*Math.min(1,Math.max(0,up)*12);
   const facing=Math.max(0,ce*(Math.cos(angle)*sun.x+Math.sin(angle)*sun.z)+up*sun.y);
   const glow=(night?.32:clear?1:.17)*(Math.pow(facing,22)*24+Math.pow(facing,4300)*240)*(1-coverage*.85);
   const shade=night?20+n*36:105+n*190;
   const i=4*(y*canvas.width+x);
   for(let c=0;c<3;c++)pixels.data[i+c]=((1-depth)*horizon[c]+depth*top[c])*(1-coverage)+shade*coverage+glow*(1-c*.16);
   pixels.data[i+3]=255
  }
 }
 ctx.putImageData(pixels,0,0);
 const texture=new T.CanvasTexture(canvas);texture.wrapS=T.RepeatWrapping;texture.mapping=T.EquirectangularReflectionMapping;texture.colorSpace=T.SRGBColorSpace;return texture
}
