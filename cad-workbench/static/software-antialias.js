import * as T from 'three';

let softwareMSAA;
export function softwareMultisampling(){
 if(softwareMSAA!==undefined)return softwareMSAA;
 // SwiftShader's multisampled depth lets underlying beams show through
 // coplanar paint. Select the raster mode before creating the viewer context.
 const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
 const gl=canvas.getContext('webgl2',{antialias:false,depth:false,powerPreference:'high-performance'});
 const info=gl?.getExtension('WEBGL_debug_renderer_info');
 softwareMSAA=Boolean(info&&/swiftshader/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
 gl?.getExtension('WEBGL_lose_context')?.loseContext();
 return softwareMSAA
}

export class SoftwareEdgeFilter{
 constructor(){
  this.scene=new T.Scene();this.camera=new T.Camera();this.texel={value:new T.Vector2()};
  this.source={value:null};
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const material=new T.ShaderMaterial({uniforms:{source:this.source,texel:this.texel},
   depthTest:false,depthWrite:false,blending:T.NoBlending,toneMapped:false,
   vertexShader:`varying vec2 uvScreen;
    void main(){gl_Position=vec4(position.xy,0.,1.);uvScreen=position.xy*.5+.5;}`,
   fragmentShader:`uniform sampler2D source;uniform vec2 texel;varying vec2 uvScreen;
    float edgeLuma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
    void main(){
     vec4 center=texture2D(source,uvScreen);
     vec2 dx=vec2(texel.x,0.),dy=vec2(0.,texel.y);
     vec4 left=texture2D(source,uvScreen-dx),right=texture2D(source,uvScreen+dx);
     vec4 below=texture2D(source,uvScreen-dy),above=texture2D(source,uvScreen+dy);
     float l=edgeLuma(left.rgb),r=edgeLuma(right.rgb),b=edgeLuma(below.rgb),t=edgeLuma(above.rgb);
     vec2 gradient=vec2(r-l,t-b);float mainAxis=max(abs(gradient.x),abs(gradient.y));
     float diagonal=min(abs(gradient.x),abs(gradient.y))/max(.001,mainAxis);
     float weight=.72*smoothstep(.045,.16,mainAxis)*smoothstep(.12,.7,diagonal);
     gl_FragColor=center;
     if(weight>0.){
      vec2 offset=.65*texel*normalize(gradient);
      vec4 edge=.5*(texture2D(source,uvScreen+offset)+texture2D(source,uvScreen-offset));
      gl_FragColor=mix(center,edge,weight);
     }
     // An isolated lit sample in a uniform area retains partial coverage.
     // Genuine lines have at least one lit neighbour and retain their weight.
     float high=max(max(l,r),max(b,t)),low=min(min(l,r),min(b,t));
     float point=smoothstep(.06,.16,edgeLuma(center.rgb)-high)*(1.-smoothstep(.006,.025,high-low));
     gl_FragColor=mix(gl_FragColor,.25*(left+right+above+below),.75*point);
    }`});
  this.quad=new T.Mesh(geometry,material);this.quad.frustumCulled=false;this.scene.add(this.quad)
 }
 apply(renderer){
  const {width,height}=renderer.domElement;
  let texture=this.source.value;
  if(!texture||texture.image.width!==width||texture.image.height!==height){
   texture?.dispose();texture=new T.FramebufferTexture(width,height);
   texture.magFilter=texture.minFilter=T.LinearFilter;this.source.value=texture;this.texel.value.set(1/width,1/height)
  }
  // Copy the displayed frame after exposure and color conversion. The pass
  // filters high-contrast diagonals and isolated samples in uniform areas.
  renderer.copyFramebufferToTexture(texture);
  const clear=renderer.autoClear;renderer.autoClear=false;
  try{renderer.render(this.scene,this.camera)}finally{renderer.autoClear=clear}
 }
 dispose(){this.source.value?.dispose();this.quad.geometry.dispose();this.quad.material.dispose()}
}
