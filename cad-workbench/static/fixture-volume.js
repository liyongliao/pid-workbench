import * as T from 'three';

// Bake downward light falloff in world space. One trilinear sample lights a surface
// regardless of camera distance or the number of fixtures in the overview.
export function fixtureVolume(fixtures,mask){
 const bounds=new T.Box3();
 for(const f of fixtures)if(!mask?.[f.node])bounds.expandByPoint(f);
 if(bounds.isEmpty())return null;
 bounds.expandByVector(new T.Vector3(8,6,8));
 const span=bounds.getSize(new T.Vector3());
 const cell=Math.max(.75,span.x/127,span.y/127,span.z/127);
 const [width,height,depth]=span.toArray().map(n=>Math.ceil(n/cell));
 const bytes=new Uint8Array(width*height*depth),origin=bounds.min;
 for(const f of fixtures){
  if(mask?.[f.node])continue;
  const x0=(f.x-origin.x)/cell-.5,y0=(f.y-origin.y)/cell-.5,z0=(f.z-origin.z)/cell-.5;
  const radius=7/cell;
  for(let y=Math.max(0,Math.ceil(y0-5/cell));y<=Math.min(height-1,Math.floor(y0+.6/cell));y++){
   const drop=(y0-y)*cell;
   for(let z=Math.max(0,Math.ceil(z0-radius));z<=Math.min(depth-1,Math.floor(z0+radius));z++){
    for(let x=Math.max(0,Math.ceil(x0-radius));x<=Math.min(width-1,Math.floor(x0+radius));x++){
     const lateral=((x-x0)**2+(z-z0)**2)*cell*cell;
     const spread=1.6+Math.max(0,drop)*.85;
     const falloff=Math.max(0,1-lateral/(spread*spread))**2*Math.max(0,1-Math.abs(drop)/5);
     const offset=x+width*(y+height*z);
     bytes[offset]=Math.min(255,bytes[offset]+Math.round(230*falloff))
    }
   }
  }
 }
 const texture=new T.Data3DTexture(bytes,width,height,depth);
 texture.format=T.RedFormat;texture.minFilter=texture.magFilter=T.LinearFilter;
 texture.unpackAlignment=1;texture.needsUpdate=true;
 return {texture,origin,span:new T.Vector3(width,height,depth).multiplyScalar(cell)}
}
