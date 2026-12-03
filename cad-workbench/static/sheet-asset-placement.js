import * as T from 'three';
import {displayRegions,cutGeometry} from './display-geometry.js';

export function assetDisplayUrl(ref){
 const query=new URLSearchParams({model:ref.model,node:String(ref.node)});
 if(ref.digest)query.set('v',ref.digest);
 const profile=globalThis.PidProject?.displayCuts?.[ref.digest];
 // Older saved bindings only have the root node. The exported range and
 // source tree are checked again when the geometry is available.
 if(profile?.nodes.some(n=>n.node>=ref.node&&(!Number.isInteger(ref.stop)||n.node<=ref.stop)))query.set('sourceRuns','1');
 return '/api/nwd/asset.glb?'+query;
}

// The asset endpoint exports one centered mesh in its source units, with separate primitives for surface, line and point geometry.
function readGeometry(buffer,ref){
 const bytes=new DataView(buffer);
 if(bytes.getUint32(0,true)!==0x46546c67||bytes.getUint32(4,true)!==2)throw Error('无法读取资产几何格式');
 const headerLength=bytes.getUint32(12,true);
 const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,headerLength)));
 const dataStart=28+headerLength,group=new T.Group();
 const source=json.nodes?.[0]?.extras;
 if(!source||source.node!==ref.node||!source.digest||ref.digest&&source.digest!==ref.digest)throw Error('源模型版本或节点已变化，请重新选用');
 group.userData.digest=source.digest;
 const regions=displayRegions(source,globalThis.PidProject?.displayCuts?.[source.digest]);
 if(regions)for(const [node,boxes] of regions){
  if(node<source.node||node>source.sourceNodeRange[1])regions.delete(node);
  else regions.set(node,boxes.map(b=>b.map((v,i)=>v-source.origin[i%3])));
 }
 function attribute(id){
  const a=json.accessors[id],v=json.bufferViews[a.bufferView];
  const Type=({5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[a.componentType];
  const size=({SCALAR:1,VEC3:3,VEC4:4})[a.type],start=dataStart+(v.byteOffset||0)+(a.byteOffset||0);
  if(!size||!Type)throw Error('资产包含未支持的几何属性');
  const stride=v.byteStride/Type.BYTES_PER_ELEMENT||size;
  if(stride===size)return new T.BufferAttribute(new Type(buffer,start,a.count*size),size,!!a.normalized);
  const data=new Type(a.count*size);
  const source=new Type(buffer,start,(a.count-1)*stride+size);
  for(let i=0;i<a.count;i++)data.set(source.subarray(i*stride,i*stride+size),i*size);
  return new T.BufferAttribute(data,size,!!a.normalized)
 }
 try{
  for(const p of json.meshes[0].primitives){
   const g=new T.BufferGeometry();
   g.setAttribute('position',attribute(p.attributes.POSITION));g.setIndex(attribute(p.indices));
   const mode=p.mode??4,hasColor=p.attributes.COLOR_0!=null;
   if(regions?.size){
    const {sourceRuns,sourceTolerance}=p.extras;
    const pos=g.attributes.position,cut=cutGeometry(regions,sourceRuns,pos.array,g.index.array,mode===4?3:mode===1?2:1,sourceTolerance);
    if(cut){
     if(!cut.indices.length){g.dispose();continue}
     g.setIndex(new T.BufferAttribute(cut.indices,1));
     // Unused panel vertices still share this buffer. Fit to the kept faces.
     const point=new T.Vector3();g.boundingBox=new T.Box3();
     for(const i of cut.indices)g.boundingBox.expandByPoint(point.fromBufferAttribute(pos,i));
     g.boundingSphere=g.boundingBox.getBoundingSphere(new T.Sphere());
    }
   }
   if(hasColor)g.setAttribute('color',attribute(p.attributes.COLOR_0));
   const factor=json.materials?.[p.material]?.pbrMetallicRoughness?.baseColorFactor||[1,1,1,1];
   const settings={color:new T.Color().fromArray(factor),vertexColors:hasColor,transparent:factor[3]<1,opacity:factor[3]};
   let obj;
   if(mode===4){
    if(p.attributes.NORMAL!=null)g.setAttribute('normal',attribute(p.attributes.NORMAL));else g.computeVertexNormals();
    obj=new T.Mesh(g,new T.MeshStandardMaterial({...settings,roughness:.55,metalness:.32,side:T.DoubleSide}));
   }else if(mode===1)obj=new T.LineSegments(g,new T.LineBasicMaterial(settings));
   else if(mode===0)obj=new T.Points(g,new T.PointsMaterial({...settings,size:.012}));
   else throw Error('未支持的模型图元');
   group.add(obj)
  }
 }catch(error){dispose(group);throw error}
 return group
}
function dispose(group){for(const obj of group.children){obj.geometry.dispose();obj.material.dispose()}}
export function placeAsset(view,id,target,buffer,ref){
 const group=readGeometry(buffer,ref),source=new T.Box3().setFromObject(group),destination=new T.Box3();
 const sheet=view.sheet,original=view.assetBindings.get(id)?.original||sheet.pieces.get(id);
 for(const {g,matrix} of original||[]){
  if(!g.boundingBox)g.computeBoundingBox();
  destination.union(g.boundingBox.clone().applyMatrix4(matrix))
 }
 const to=destination.getSize(new T.Vector3()),from=source.getSize(new T.Vector3());
 const ratio=Math.min(...['x','y','z'].filter(k=>from[k]>1e-8&&to[k]>1e-8).map(k=>to[k]/from[k]));
 if(destination.isEmpty()||source.isEmpty()||!Number.isFinite(ratio)||ratio<=0||!group.children.some(o=>o.isMesh)){
  dispose(group);throw Error('当前图元或源模型缺少可试配的实体')
 }
 view.assetBindings.get(id)?.restore();
 const masked=[],zero=new T.Matrix4().makeScale(0,0,0);
 for(const mesh of view.root.children){
  if(!mesh.isInstancedMesh)continue;
  let changed=false;
  mesh.userData.ids?.forEach((handle,i)=>{
   if(handle!==id)return;
   const originalMatrix=new T.Matrix4();mesh.getMatrixAt(i,originalMatrix);
   masked.push([mesh,i,originalMatrix]);mesh.setMatrixAt(i,zero);changed=true
  });
  if(changed)mesh.instanceMatrix.needsUpdate=true
 }
 const translation=destination.getCenter(new T.Vector3()).addScaledVector(source.getCenter(new T.Vector3()),-ratio);
 group.position.copy(translation);group.scale.setScalar(ratio);group.updateMatrixWorld(true);
 for(const obj of group.children)obj.userData.id=id;
 view.root.add(group);
 const pieces=group.children.filter(o=>o.isMesh).map(o=>({g:o.geometry,matrix:o.matrixWorld.clone()}));
 sheet.pieces.set(id,pieces);
 view.assetBindings.set(id,{id,target,ref:{...ref,digest:group.userData.digest},original,restore(){
  for(const [mesh,i,matrix] of masked){mesh.setMatrixAt(i,matrix);mesh.instanceMatrix.needsUpdate=true}
  sheet.pieces.set(id,original);view.root.remove(group);dispose(group);view.assetBindings.delete(id);view.invalidate()
 }});
 view.invalidate()
}
