// Some exported panels contain both windings of a horizontal triangle, one
// with side-wall normals. The display material already renders both sides.
export function cleanDeckFaces(runs,positions,normals,kinds,indices,tree){
 const removed=new Set(),ends=[];
 let start=0;
 for(let r=0;r<runs.length;r+=2){
  const end=runs[r];
  if(/^PANEL\b/i.test(tree[runs[r+1]]?.[2]||'')){
   const seen=new Map();
   for(let at=start;at<end;at+=3){
    const a=indices[at],b=indices[at+1],c=indices[at+2];
    if(kinds[a]!==1||kinds[b]!==1||kinds[c]!==1)continue;
    const height=positions[3*a+1];
    if(positions[3*b+1]!==height||positions[3*c+1]!==height)continue;
    const corners=[a,b,c].map(i=>positions[3*i]+','+positions[3*i+2]).sort();
    const key=height+';'+corners.join(';');
    const score=Math.abs(normals[3*a+1])+Math.abs(normals[3*b+1])+Math.abs(normals[3*c+1]);
    const previous=seen.get(key);
    if(previous&&score<=previous.score){removed.add(at);continue}
    if(previous)removed.add(previous.at);
    seen.set(key,{at,score})
   }
  }
  ends.push(end-removed.size*3,runs[r+1]);start=end
 }
 if(!removed.size)return null;
 const kept=new Uint32Array(indices.length-removed.size*3);
 let write=0;
 for(let at=0;at<indices.length;at+=3){
  if(removed.has(at))continue;
  kept[write++]=indices[at];kept[write++]=indices[at+1];kept[write++]=indices[at+2]
 }
 return {indices:kept,runs:ends}
}
