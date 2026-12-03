// Source paint solids may share both faces with a deck panel. Establish display
// priority from the named marking group and its actual supporting plate.
export function deckMarkings(tree){
 const candidates=[],panels=[],marks=new Set(),supports=new Map();
 for(let i=0;i<tree.length;i++){
  const [,end,name,,b]=tree[i];
  if(!b||end!==i)continue;
  const depth=b[4]-b[1];if(depth<0||depth>.05)continue;
  if(/\b(?:BOX|CYLINDER|EXTRUSION|PANEL)\b.*\bof\b.*\bZONE\s+\/(?:SAFEHELI?|HELI[-_ ]?MARKINGS?)\b/i.test(name)&&!/\bEQUIPMENT\b/i.test(name))candidates.push([i,b]);
  else if(/^PANEL\b.*(?:飞机甲板|直升机甲板|HELI[-_ ]?DECK)/i.test(name))panels.push([i,b])
 }
 for(const [id,b] of candidates){
  for(const [panel,p] of panels){
   if(Math.abs(b[4]-p[4])>.002||b[0]<p[0]-.002||b[3]>p[3]+.002||b[2]<p[2]-.002||b[5]>p[5]+.002)continue;
   marks.add(id);
   if(!supports.has(panel))supports.set(panel,new Set());
   supports.get(panel).add(id)
  }
 }
 return {marks,supports}
}

export function markingVertices(marks,runs,indices,vertices){
 if(!marks.size)return null;
 let flags=null;
 for(let i=0,start=0;i<runs.length;i+=2){
  const end=runs[i];if(marks.has(runs[i+1])){
   flags??=new Uint8Array(vertices);
   for(let k=start;k<end;k++)flags[indices[k]]=1
  }
  start=end
 }
 return flags
}

export function markingMaterial(base){
 const result=base.clone();
 result.onBeforeCompile=function(shader,renderer){
  base.onBeforeCompile.call(this,shader,renderer);
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute float deckMark;')
   .replace('#include <project_vertex>',`#include <project_vertex>
    float eyeHeight=cameraPosition.y-(modelMatrix*vec4(transformed,1.)).y;
    if(deckMark>.5 && eyeHeight>0.){
     // Intersect the viewing ray with a parallel plane 6 mm above the paint.
     // Screen coordinates stay on the exact source outline, also at grazing
     // angles where a vertical offset alone gives almost no depth clearance.
     float rayFraction=min(.1,.006/eyeHeight);
     vec4 lifted=projectionMatrix*vec4(mvPosition.xyz*(1.-rayFraction),1.);
     gl_Position.z=min(gl_Position.z/gl_Position.w,lifted.z/lifted.w)*gl_Position.w;
     gl_Position.z-=gl_Position.w*(6./16777216.);
    }`)
 };
 result.customProgramCacheKey=()=>base.customProgramCacheKey()+'/deck-markings';
 return result
}
