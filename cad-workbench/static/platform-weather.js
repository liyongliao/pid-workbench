import * as T from 'three';

export const weatherPresets={
 clear:{label:'晴天',sky:0xc4d5df,fog:0xb7c4c9,near:250,far:3000,sun:2.6,ambient:.55,env:.78,horizon:1},
 cloud:{label:'阴天',sky:0xa4afb6,fog:0xadb7bc,near:95,far:1050,sun:.66,ambient:1.15,env:.63,horizon:.55},
 fog:{label:'海雾',sky:0xb4c2c5,fog:0xb4c2c5,near:5,far:125,sun:.42,ambient:1.08,env:.50,horizon:.28},
 rain:{label:'降雨',sky:0x798894,fog:0x83919b,near:16,far:245,sun:.48,ambient:.84,env:.48,horizon:.27},
 night:{label:'夜间',sky:0x162333,fog:0x1c2b3b,near:24,far:370,sun:.22,ambient:.26,env:.14,horizon:.045}
};

export function createRain(sky,bounds,cover=null){
 const count=720,geometry=new T.BufferGeometry(),points=new Float32Array(count*6),ends=new Float32Array(count*2);
 for(let i=0;i<count;i++){
  const seed=[Math.random()*36,Math.random()*22,Math.random()*36];
  points.set(seed,i*6);points.set(seed,i*6+3);ends[i*2+1]=1
 }
 geometry.setAttribute('position',new T.BufferAttribute(points,3));
 geometry.setAttribute('dropEnd',new T.BufferAttribute(ends,1));
 const material=new T.ShaderMaterial({
  transparent:true,depthWrite:false,
  uniforms:{clock:{value:0},roof:{value:bounds?.max.y??0},
   footprint:{value:new T.Vector4(bounds?.min.x??0,bounds?.min.z??0,bounds?.max.x??0,bounds?.max.z??0)},...(sky||{}),...(cover?.uniforms||{})},
  vertexShader:`attribute float dropEnd;uniform float clock,roof;uniform vec4 footprint;varying float opacity;
   ${sky?'uniform highp sampler3D skyVolume;uniform vec3 skyOrigin,skySpan;':''}
   ${cover?'uniform sampler2D rainRoofMap;uniform vec4 roofArea;uniform vec2 roofHeights;':''}
   void main(){
    vec3 span=vec3(36.,22.,36.);
    vec3 p=cameraPosition+mod(position-cameraPosition+vec3(-1.8,-10.,.4)*clock,span)-span*.5;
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
    opacity=openSky*(1.-smoothstep(12.,19.,length(p-cameraPosition)));
    p+=dropEnd*vec3(.052,.31,-.012);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
   }`,
  fragmentShader:`varying float opacity;void main(){gl_FragColor=vec4(.61,.73,.81,opacity*.49);
   #include <colorspace_fragment>
  }`
 });
 const lines=new T.LineSegments(geometry,material);lines.frustumCulled=false;lines.renderOrder=2;
 return lines
}
