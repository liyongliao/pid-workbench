// WebGL implementation of Noniv/web-ocean's JONSWAP spectrum, choppy
// displacement and inverse FFT (MIT, see LICENSE). All passes share the CAD context.
import * as T from 'three';

export const lengths=[1103,211.3,39.7,7.43];
const size=128,stages=7;
const header=`precision highp float;
precision highp int;
uniform highp sampler2D source;
const int N=${size};
const vec4 lengths=vec4(${lengths.map(v=>v.toFixed(2)).join(',')});
const float pi=3.14159265359;
int band(ivec2 tile){return tile.x+2*tile.y;}
vec2 cmul(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
vec2 waveNumber(ivec2 p,int c){return vec2((p+N/2)%N-N/2)*(2.*pi/lengths[c]);}
float omega(float k){return sqrt(9.81*k+.000074*k*k*k);}
`;
const spectrum=`
uniform float wind,height;
out vec4 result;
uint hash(uint n){
 uint s=n*747796405u+2891336453u;
 uint w=((s>>((s>>28u)+4u))^s)*277803737u;
 return (w>>22u)^w;
}
float rand(uint n){return (float(hash(n)>>8u)+.5)/16777216.;}
vec2 gaussian(uint seed){
 float a=2.*pi*rand(seed*2u+18u+hash(seed));
 return sqrt(-2.*log(rand(seed*2u+17u)))*vec2(cos(a),sin(a));
}
float jonswap(float w,float peak,float alpha,float gamma){
 float d=(w-peak)/((w<=peak?.07:.09)*peak);
 return alpha*96.2361/pow(w,5.)*exp(-1.25*pow(peak/w,4.))*pow(gamma,exp(-.5*d*d));
}
float amplitude(vec2 k,int c){
 float kl=length(k),dk=2.*pi/lengths[c];
 float low=c==0?dk*.5:dk*6.;
 float high=c==3?dk*float(N)*.49:12.*pi/lengths[min(c+1,3)];
 if(kl<low||kl>=high)return 0.;
 float w=omega(kl),angle=atan(k.y,k.x),energy=0.;
 if(wind>.1){
  float peak=22.*pow(96.2361/(wind*90000.),1./3.),ratio=w/peak;
  float beta=ratio<.95?2.61*pow(ratio,1.3):ratio<1.6?2.28*pow(ratio,-1.3):pow(10.,-.4+.8393*pow(ratio,-1.134));
  float theta=mod(angle-radians(118.)+pi,2.*pi)-pi;
  float sech=1./cosh(clamp(beta*theta,-20.,20.));
  energy=jonswap(w,peak,.076*pow(wind*wind/(90000.*9.81),.22),3.3)*beta/(2.*tanh(beta*pi))*sech*sech;
 }
 float peak=sqrt(9.81*2.*pi/120.);
 float alpha=pow(height*.25,2.)*5.*pow(peak,4.)/96.2361*(1.-.287*log(6.));
 energy+=jonswap(w,peak,alpha,6.)*sqrt(48.25)/(2.*sqrt(pi))*pow(abs(cos((angle-radians(94.))*.5)),96.);
 return .5*dk*sqrt(energy*exp(-kl*kl*.00000144)*(9.81+.000222*kl*kl)/(2.*w*kl));
}
void main(){
 ivec2 pixel=ivec2(gl_FragCoord.xy),p=pixel%N,m=(N-p)%N;
 int c=band(pixel/N);vec2 k=waveNumber(p,c);
 uint seed=7919u+uint(c)*1000003u;
 vec2 a=gaussian(seed+uint(p.y*N+p.x))*amplitude(k,c);
 vec2 b=gaussian(seed+uint(m.y*N+m.x))*amplitude(-k,c);
 result=vec4(a,b.x,-b.y);
}`;
const evolve=`
uniform float clock;
out vec4 result;
int reverseIndex(int i){
 int j=0;
 for(int bit=0;bit<${stages};bit++){j=(j<<1)|(i&1);i>>=1;}
 return j;
}
void main(){
 ivec2 pixel=ivec2(gl_FragCoord.xy),tile=pixel/N;
 ivec2 p=ivec2(reverseIndex(pixel.x%N),reverseIndex(pixel.y%N));
 vec2 k=waveNumber(p,band(tile));float kl=length(k);
 vec4 h0=texelFetch(source,tile*N+p,0);
 float phase=floor(omega(kl)*600./(2.*pi))*(2.*pi/600.)*clock;
 vec2 e=vec2(cos(phase),sin(phase)),h=cmul(h0.xy,vec2(e.x,-e.y))+cmul(h0.zw,e);
 vec2 iH=vec2(-h.y,h.x)*1.25/max(.00001,kl);
 vec2 dx=iH*k.x,dz=iH*k.y;
 result=vec4(h,dx+vec2(-dz.y,dz.x));
}`;
const butterfly=`
uniform int span,axis;
out vec4 result;
void main(){
 ivec2 pixel=ivec2(gl_FragCoord.xy),p=pixel;
 int j=p[axis]%span,halfSpan=span/2,offset=j%halfSpan;
 p[axis]+=offset-j;
 vec4 a=texelFetch(source,p,0);p[axis]+=halfSpan;
 vec4 b=texelFetch(source,p,0);
 float phi=2.*pi*float(offset)/float(span);
 vec2 w=vec2(cos(phi),sin(phi));if(j>=halfSpan)w=-w;
 result=a+vec4(cmul(b.xy,w),cmul(b.zw,w));
}`;
// Each cascade gets a one-texel periodic border for native bilinear sampling.
const assemble=`
layout(location=0) out vec4 displacement;
layout(location=1) out vec4 gradient;
vec3 field(ivec2 tile,ivec2 p){return texelFetch(source,tile*N+(p+N)%N,0).zxw;}
void main(){
 ivec2 pixel=ivec2(gl_FragCoord.xy),tile=pixel/(N+2),p=pixel%(N+2)-1;
 float spacing=lengths[band(tile)]/float(N);
 vec3 x=(field(tile,p+ivec2(1,0))-field(tile,p-ivec2(1,0)))/ (2.*spacing);
 vec3 z=(field(tile,p+ivec2(0,1))-field(tile,p-ivec2(0,1)))/ (2.*spacing);
 displacement=vec4(field(tile,p),.5*(x.z+z.x));
 gradient=vec4(x.y,z.y,x.x,z.z);
}`;
export function createWaveField(renderer){
 if(!renderer.extensions.has('EXT_color_buffer_float'))throw Error('当前设备不支持浮点波场。');
 const scene=new T.Scene(),camera=new T.Camera();
 function pass(fragment,uniforms={}){
  return new T.RawShaderMaterial({glslVersion:T.GLSL3,uniforms:{source:{value:null},...uniforms},
   depthTest:false,depthWrite:false,blending:T.NoBlending,
   vertexShader:'in vec3 position;void main(){gl_Position=vec4(position.xy,0.,1.);}',
   fragmentShader:header+fragment});
 }
 function target(n,linear=false){
  const filter=linear?T.LinearFilter:T.NearestFilter;
  return new T.WebGLRenderTarget(n,n,{count:linear?2:1,type:T.HalfFloatType,depthBuffer:false,minFilter:filter,magFilter:filter});
 }
 const seed=target(2*size),ping=target(2*size),pong=target(2*size),maps=target(2*(size+2),true);
 const init=pass(spectrum,{wind:{value:8},height:{value:1.8}}),advance=pass(evolve,{clock:{value:0}});
 const fft=pass(butterfly,{span:{value:0},axis:{value:0}}),finish=pass(assemble);
 const quad=new T.Mesh(new T.PlaneGeometry(2,2),init);quad.frustumCulled=false;scene.add(quad);
 let dirty=true,last=-Infinity,time=0;
 function draw(material,output,source=null){
  quad.material=material;material.uniforms.source.value=source;
  renderer.setRenderTarget(output);renderer.render(scene,camera);
 }
 return {maps,size,
  setConditions({height,wind}){
   if(height!==init.uniforms.height.value||wind!==init.uniforms.wind.value)dirty=true;
   init.uniforms.height.value=height;init.uniforms.wind.value=wind;
  },
  update(now,animate){
   if(!dirty&&(!animate||now-last<1000/24))return;
   if(animate&&Number.isFinite(last))time=(time+Math.min(.15,(now-last)/1000))%600;
   const previous=renderer.getRenderTarget(),shadow=renderer.shadowMap.needsUpdate;
   try{
    renderer.shadowMap.needsUpdate=false;
    if(dirty)draw(init,seed);
    advance.uniforms.clock.value=time;draw(advance,ping,seed.texture);
    let read=ping,write=pong;
    for(let axis=0;axis<2;axis++){
     fft.uniforms.axis.value=axis;
     for(let span=2;span<=size;span*=2){
      fft.uniforms.span.value=span;draw(fft,write,read.texture);[read,write]=[write,read];
     }
    }
    draw(finish,maps,read.texture);dirty=false;last=now;
   }finally{renderer.setRenderTarget(previous);renderer.shadowMap.needsUpdate=shadow}
  },
  restore(){dirty=true},
  dispose(){for(const t of [seed,ping,pong,maps,init,advance,fft,finish,quad.geometry])t.dispose()}
 };
}
