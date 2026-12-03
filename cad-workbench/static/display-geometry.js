// Project-scoped cutaways apply to submitted primitives in the selected source node.
export function displayRegions(index,profile){
 if(!profile||profile.digest!==index.digest||profile.tree!==index.tree)return null;
 const regions=new Map();
 for(const {node,boxes} of profile.nodes||[]){
  if(Number.isInteger(node)&&node>=0&&Array.isArray(boxes)&&boxes.length&&boxes.every(b=>
    Array.isArray(b)&&b.length===6&&b.every(Number.isFinite)&&b[0]<=b[3]&&b[1]<=b[4]&&b[2]<=b[5]))regions.set(node,boxes)
 }
 return regions.size?regions:null
}

export function cutGeometry(regions,runs,position,index,width,tolerance=.0001,tileIds=null){
 if(!regions)return null;
 let affected=false;
 for(let r=1;r<runs.length;r+=2)if(regions.has(runs[r])){affected=true;break}
 if(!affected)return null;
 const removed=[],nextRuns=[],tiles=[];
 let start=0,dropped=0;
 for(let r=0;r<runs.length;r+=2){
  const end=runs[r],id=runs[r+1],boxes=regions.get(id),before=dropped;
  const slack=typeof tolerance==='number'?tolerance:tolerance[r/2];
  if(boxes)for(let face=start;face<end;face+=width){
   const inside=boxes.some(b=>{
    for(let j=face;j<face+width;j++){
     const p=3*(index?index[j]:j);
     if(position[p]<b[0]-slack||position[p]>b[3]+slack||
        position[p+1]<b[1]-slack||position[p+1]>b[4]+slack||
        position[p+2]<b[2]-slack||position[p+2]>b[5]+slack)return false
    }
    return true
   });
   if(inside){
    if(removed.length&&removed.at(-1)===face)removed[removed.length-1]=face+width;
    else removed.push(face,face+width);
    dropped+=width
   }
  }
  if(end-start>dropped-before){
   nextRuns.push(end-dropped,id);if(tileIds)tiles.push(tileIds[r/2])
  }
  start=end
 }
 if(!dropped)return null;
 const kept=new Uint32Array(start-dropped);
 let from=0,write=0;
 for(let k=0;k<=removed.length;k+=2){
  const to=k===removed.length?start:removed[k];
  if(index)kept.set(index.subarray(from,to),write);
  else for(let j=from;j<to;j++)kept[write+j-from]=j;
  write+=to-from;from=removed[k+1]
 }
 return {indices:kept,runs:Uint32Array.from(nextRuns),tileIds:tileIds?Uint32Array.from(tiles):null}
}
