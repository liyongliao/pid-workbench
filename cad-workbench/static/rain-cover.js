import * as T from 'three';

// Where no baked sky volume exists, sample the highest real surface at each
// horizontal position. A crane only shelters the area under its own geometry.
export class RainCover{
 constructor(bounds){
  const min=bounds.min,max=bounds.max,spanX=Math.max(.01,max.x-min.x),spanZ=Math.max(.01,max.z-min.z);
  const scale=256/Math.max(spanX,spanZ);
  this.target=new T.WebGLRenderTarget(Math.max(1,Math.round(spanX*scale)),Math.max(1,Math.round(spanZ*scale)),
   {minFilter:T.NearestFilter,magFilter:T.NearestFilter,stencilBuffer:false});
  this.uniforms={rainRoofMap:{value:this.target.texture},roofArea:{value:new T.Vector4(min.x,max.z,1/spanX,1/spanZ)},
   roofHeights:{value:new T.Vector2(min.y,Math.max(.01,max.y-min.y))}};
  this.material=new T.ShaderMaterial({uniforms:{roofHeights:this.uniforms.roofHeights},
   side:T.DoubleSide,toneMapped:false,blending:T.NoBlending,
   vertexShader:`varying float height;void main(){
    vec4 world=modelMatrix*vec4(position,1.);height=world.y;gl_Position=projectionMatrix*viewMatrix*world;
   }`,
   fragmentShader:`uniform vec2 roofHeights;varying float height;void main(){
    float code=1.+floor(.5+65534.*clamp((height-roofHeights.x)/roofHeights.y,0.,1.));
    gl_FragColor=vec4(floor(code/256.),mod(code,256.),0.,255.)/255.;
   }`});
  const x=(min.x+max.x)/2,z=(min.z+max.z)/2;
  this.camera=new T.OrthographicCamera(-spanX/2,spanX/2,spanZ/2,-spanZ/2,.1,max.y-min.y+2);
  this.camera.position.set(x,max.y+1,z);this.camera.up.set(0,0,-1);this.camera.lookAt(x,min.y,z);
  this.scene=new T.Scene();this.clearColor=new T.Color()
 }
 update(view){
  const renderer=view.renderer,scene=this.scene;
  for(const group of view.groups){
   if(!group.visible||group.parent?.visible===false)continue;
   group.updateWorldMatrix(true,true);
   for(const source of group.children){
    if(!source.isMesh||!source.visible||source.userData.ghostOnly||source.material.opacity<.85||!source.geometry.drawRange.count)continue;
    const mesh=new T.Mesh(source.geometry,this.material);mesh.matrixAutoUpdate=false;mesh.matrix.copy(source.matrixWorld);scene.add(mesh)
   }
  }
  const previous=renderer.getRenderTarget(),alpha=renderer.getClearAlpha(),clear=renderer.autoClear;
  const shadow=renderer.shadowMap.needsUpdate;renderer.getClearColor(this.clearColor);
  try{
   renderer.shadowMap.needsUpdate=false;renderer.autoClear=true;renderer.setRenderTarget(this.target);renderer.setClearColor(0,0);
   renderer.render(scene,this.camera)
  }finally{
   renderer.setRenderTarget(previous);renderer.setClearColor(this.clearColor,alpha);renderer.autoClear=clear;renderer.shadowMap.needsUpdate=shadow;
   scene.clear()
  }
 }
 dispose(){this.target.dispose();this.material.dispose()}
}
