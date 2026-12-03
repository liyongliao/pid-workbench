// Paint the display buffers; source geometry and engineering colours stay intact.
export const safetyRed=0xc52119;
const safetyTag=/^\/?(?:[\w]+[-_])?(?:SDV|BDV|PSV)[-_ ]*\d+/i;
const handleName=/手轮|阀柄|阀门?手柄|手动阀把手|hand[-_ ]?wheel|(?:valve[-_ ]*(?:handle|lever)|(?:handle|lever)[-_ ]*(?:of[-_ ]*)?valve)/i;
const manualValve=/(?:球阀|闸阀|截止阀|蝶阀|旋塞阀|\bVALVE\b|(?:BALL|GATE|GLOBE|BUTTERFLY)[_-]VALVE)/i;
const masks=new WeakMap();
const red=[16,8,0].map(shift=>{const c=((safetyRed>>shift)&255)/255;return Math.round(255*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4))});
function maskFor(tree){
 if(masks.has(tree))return masks.get(tree);
 const mask=new Uint8Array(tree.length);
 for(let i=0;i<tree.length;i++){
  const [parent,,name]=tree[i];
  if(safetyTag.test(name)||handleName.test(name)){mask.fill(1,i,tree[i][1]+1);i=tree[i][1]}
  else if(mask[parent]===2||manualValve.test(name))mask[i]=2
 }
 masks.set(tree,mask);return mask
}
function paintVertex(i,rgb,kinds){
 rgb[3*i]=red[0];rgb[3*i+1]=red[1];rgb[3*i+2]=red[2];if(kinds)kinds[i]=12
}

// An AVEVA VALVE may combine the operator, stem and pressure body in one
// source node. Inspect the silhouette at each end of the complete source box.
// A wheel leaves the interior of its rim open; a flange covers that annulus.
function operatorFace(box,xyz,indices,spans){
 let best=null;
 for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
  const a=(axis+1)%3,b=(axis+2)%3,depth=box[axis+3]-box[axis];
  if(depth<.005)continue;
  const edge=sign>0?box[axis+3]:box[axis],cut=depth*.19;
  const rim=[Infinity,Infinity,-Infinity,-Infinity],neck=rim.slice();
  let nRim=0,nNeck=0,nearest=Infinity;
  for(const [from,to] of spans)for(let k=from;k<to;k++){
   const i=3*indices[k],d=sign*(edge-xyz[i+axis]);nearest=Math.min(nearest,d);
   let rect;
   if(d<=cut){rect=rim;nRim++}else if(d<=depth*.38){rect=neck;nNeck++}else continue;
   const x=xyz[i+a],y=xyz[i+b];
   if(x<rect[0])rect[0]=x;if(x>rect[2])rect[2]=x;
   if(y<rect[1])rect[1]=y;if(y>rect[3])rect[3]=y
  }
  if(nRim<12||nearest>cut*.25)continue;
  // Long cylindrical stems often have vertices only at their two ends.
  // Intersect the triangles with a section through the neck.
  const plane=edge-sign*depth*.32;
  for(const [from,to] of spans)for(let k=from;k<to;k+=3){
   for(let j=0;j<3;j++){
    const u=3*indices[k+j],v=3*indices[k+(j+1)%3];
    const u0=xyz[u+axis],v0=xyz[v+axis];
    if((u0<plane)===(v0<plane))continue;
    const t=(plane-u0)/(v0-u0),x=xyz[u+a]+t*(xyz[v+a]-xyz[u+a]),y=xyz[u+b]+t*(xyz[v+b]-xyz[u+b]);
    neck[0]=Math.min(neck[0],x);neck[2]=Math.max(neck[2],x);
    neck[1]=Math.min(neck[1],y);neck[3]=Math.max(neck[3],y);nNeck++
   }
  }
  if(nNeck<3)continue;
  const w=rim[2]-rim[0],h=rim[3]-rim[1],long=Math.max(w,h),short=Math.min(w,h);
  const neckWidth=Math.max(neck[2]-neck[0],neck[3]-neck[1]);
  if(short<.002||long<cut*1.7||long<neckWidth*1.75)continue;
  const lever=long>short*2.4&&neckWidth<long*.35&&cut<long*.2;
  if(!lever){
   if(short<long*.77||cut>long*.42)continue;
   const cx=(rim[0]+rim[2])/2,cy=(rim[1]+rim[3])/2;
   const occupied=new Uint8Array(12),sx=[],sy=[];
   for(let j=0;j<12;j++){
    const angle=(j+.31)*Math.PI/6;sx.push(cx+Math.cos(angle)*w*.36);sy.push(cy+Math.sin(angle)*h*.36)
   }
   let hit=0;
   for(const [from,to] of spans)for(let k=from;k<to&&hit<5;k+=3){
    const i=indices[k]*3,j=indices[k+1]*3,l=indices[k+2]*3;
    if([i,j,l].some(p=>sign*(edge-xyz[p+axis])>cut))continue;
    const x=xyz[i+a],y=xyz[i+b],ux=xyz[j+a]-x,uy=xyz[j+b]-y,vx=xyz[l+a]-x,vy=xyz[l+b]-y;
    const det=ux*vy-uy*vx;if(Math.abs(det)<1e-12)continue;
    for(let u=0;u<12;u++)if(!occupied[u]){
     const dx=sx[u]-x,dy=sy[u]-y,p=(dx*vy-dy*vx)/det,q=(ux*dy-uy*dx)/det;
     if(p>=0&&q>=0&&p+q<=1){occupied[u]=1;hit++}
    }
   }
   if(hit>=5)continue
  }
  const score=long/Math.max(neckWidth,cut);
  if(!best||score>best.score)best={axis,sign,edge,cut,score}
 }
 return best
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit=(v,length)=>v.map(n=>n/length);

// The native spatial tiles can stream the hoop and the spokes independently.
// An open half-torus has two circular end sections whose centres are the ends
// of a wheel diameter. Use those sections to fit its plane at any orientation.
function halfHoop(piece,xyz,indices){
 const {from,to,dim}=piece;
 const extent=Math.max(...dim);
 if(to-from<60||Math.min(...dim)>extent*.58||extent<.003)return;
 const vertices=new Set();
 for(let k=from;k<to;k++)vertices.add(indices[k]);
 // A cylinder wall or a triangulated flat cap has at most about one face per vertex.
 if((to-from)/3<vertices.size*1.35)return;
 let max=0;for(const id of vertices)max=Math.max(max,id);
 const stride=max+1,edges=new Set();
 for(let k=from;k<to;k+=3)for(let j=0;j<3;j++){
  const a=indices[k+j],b=indices[k+(j+1)%3],key=Math.min(a,b)*stride+Math.max(a,b);
  if(!edges.delete(key))edges.add(key)
 }
 const neighbors=new Map();
 for(const edge of edges){
  const a=Math.floor(edge/stride),b=edge%stride;
  if(!neighbors.has(a))neighbors.set(a,[]);
  if(!neighbors.has(b))neighbors.set(b,[]);
  neighbors.get(a).push(b);neighbors.get(b).push(a)
 }
 if(!neighbors.size||[...neighbors.values()].some(n=>n.length!==2))return;
 const pos=id=>[xyz[3*id],xyz[3*id+1],xyz[3*id+2]],loops=[];
 while(neighbors.size){
  if(loops.length===2)return;
  let id=neighbors.keys().next().value;
  const loop=[];
  while(neighbors.has(id)){
   loop.push(id);
   const next=neighbors.get(id);neighbors.delete(id);id=neighbors.has(next[0])?next[0]:next[1]
  }
  if(loop.length<4)return;
  loops.push(loop)
 }
 if(loops.length!==2)return;
 const centres=loops.map(loop=>{
  const c=[0,0,0];for(const id of loop)for(let a=0;a<3;a++)c[a]+=xyz[3*id+a]/loop.length;
  return c
 });
 const diameter=centres[1].map((v,a)=>v-centres[0][a]),radius=Math.hypot(...diameter)/2;
 if(radius<extent*.37||radius>extent*.61)return;
 const axis=unit(diameter,2*radius),center=centres[0].map((v,a)=>v+diameter[a]/2);
 let thickness=0,normal=null,maxProjection=0;
 for(const id of loops[0]){
  const offset=pos(id).map((v,a)=>v-centres[0][a]);
  thickness=Math.max(thickness,Math.hypot(...offset));
  const along=dot(offset,axis),projected=offset.map((v,a)=>v-along*axis[a]),len=Math.hypot(...projected);
  if(len>maxProjection){maxProjection=len;normal=unit(projected,len)}
 }
 if(thickness<radius*.016||thickness>radius*.2||maxProjection<thickness*.85)return;
 // Fit every source vertex to a circular tube. Flanges, discs, rounded body
 // shoulders and straight pipe walls cannot satisfy this surface equation.
 for(const id of vertices){
  const i=3*id,x=xyz[i]-center[0],y=xyz[i+1]-center[1],z=xyz[i+2]-center[2];
  const depth=x*normal[0]+y*normal[1]+z*normal[2];
  const radial=Math.sqrt(Math.max(0,x*x+y*y+z*z-depth*depth));
  if(Math.abs(Math.hypot(radial-radius,depth)-thickness)>thickness*.22)return
 }
 return {center,normal,radius,thickness}
}

function wheelSpoke(piece,hoop,xyz,indices){
 const {center,normal,radius,thickness}=hoop;
 let far=0,direction;
 for(let k=piece.from;k<piece.to;k++){
  const id=indices[k]*3,x=xyz[id]-center[0],y=xyz[id+1]-center[1],z=xyz[id+2]-center[2];
  const depth=x*normal[0]+y*normal[1]+z*normal[2];if(Math.abs(depth)>thickness*1.2)return false;
  const rr=x*x+y*y+z*z-depth*depth;
  if(rr>far){far=rr;direction=[x-depth*normal[0],y-depth*normal[1],z-depth*normal[2]]}
 }
 if(far<(radius*.65)**2||far>(radius+1.12*thickness)**2)return false;
 const across=[normal[1]*direction[2]-normal[2]*direction[1],normal[2]*direction[0]-normal[0]*direction[2],normal[0]*direction[1]-normal[1]*direction[0]];
 const tolerance=2.3*thickness*Math.sqrt(far);
 for(let k=piece.from;k<piece.to;k++){
  const id=indices[k]*3;
  if(Math.abs((xyz[id]-center[0])*across[0]+(xyz[id+1]-center[1])*across[1]+(xyz[id+2]-center[2])*across[2])>tolerance)return false
 }
 return true
}

// A tile can contain a single spoke and its two round end caps, with the hoop
// in the next tile. Require the narrow rod to terminate at both cap centres
// and lie on a valve extremity. Solid discs and body cylinders fail these tests.
function paintCappedSpoke(box,pieces,xyz,indices,rgb,kinds){
 let painted=false;
 for(const rod of pieces){
  if(rod.to-rod.from<24)continue;
  const center=rod.lo.map((v,a)=>(v+rod.hi[a])/2);
  for(let axis=0;axis<3;axis++){
   const thickness=rod.dim[axis]/2,a=(axis+1)%3,b=(axis+2)%3;
   const diameter=Math.hypot(rod.dim[a],rod.dim[b]);
   if(thickness<.0001||thickness>diameter*.052||diameter<Math.max(box[a+3]-box[a],box[b+3]-box[b])*.47)continue;
   if(Math.min(Math.abs(box[axis]-rod.lo[axis]),Math.abs(box[axis+3]-rod.hi[axis]))>thickness*.22)continue;
   const caps=pieces.filter(p=>p!==rod&&Math.max(...p.dim)<=2.3*thickness&&Math.abs((p.lo[axis]+p.hi[axis])/2-center[axis])<thickness*.12);
   for(let i=0;i<caps.length;i++)for(let j=i+1;j<caps.length;j++){
    const u=caps[i],v=caps[j],ends=[u,v].map(p=>p.lo.map((x,k)=>(x+p.hi[k])/2));
    if(ends[0].some((x,k)=>Math.abs((x+ends[1][k])/2-center[k])>thickness*.24))continue;
    const radius=Math.hypot(ends[1][a]-ends[0][a],ends[1][b]-ends[0][b])/2;
    if(Math.abs(2*radius-diameter)>thickness*2.4)continue;
    const normal=[0,0,0];normal[axis]=1;
    if(!wheelSpoke(rod,{center,normal,radius,thickness},xyz,indices))continue;
    for(const p of [rod,u,v,...pieces.filter(p=>isWheelHub(p,center,thickness))])for(let k=p.from;k<p.to;k++)paintVertex(indices[k],rgb,kinds);
    painted=true
   }
  }
 }
 return painted
}

function isWheelHub(piece,center,thickness){
 return piece.lo.every((v,a)=>Math.max(Math.abs(v-center[a]),Math.abs(piece.hi[a]-center[a]))<thickness*2.2)
}

function paintSplitHoops(box,pieces,xyz,indices,rgb,kinds){
 let painted=false;
 for(const piece of pieces){
  const hoop=halfHoop(piece,xyz,indices);if(!hoop)continue;
  const {center,normal,thickness}=hoop;
  const spokes=pieces.filter(p=>p!==piece&&wheelSpoke(p,hoop,xyz,indices));
  // An isolated rim must sit on an outer face of this valve. This excludes
  // internal toroidal seals when their own chunk has no operator geometry.
  if(!spokes.some(p=>Math.hypot(...p.dim)>hoop.radius*.68)){
   const alignment=normal.map(Math.abs),axis=alignment.indexOf(Math.max(...alignment));
   if(Math.abs(normal[axis])<.97||Math.min(Math.abs(center[axis]-box[axis]),Math.abs(box[axis+3]-center[axis]))>thickness*1.45)continue
  }
  const hubs=pieces.filter(p=>isWheelHub(p,center,thickness));
  for(const p of [piece,...spokes,...hubs])for(let k=p.from;k<p.to;k++)paintVertex(indices[k],rgb,kinds);
  painted=true
 }
 return painted
}
// PDMS commonly stores a handwheel as two half-tori, two crossing spokes and
// separate end caps. The valve bounds may extend past the wheel at its flanges.
function paintWheel(box,spans,xyz,indices,rgb,kinds){
 const pieces=spans.map(([from,to])=>{
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let k=from;k<to;k++){
   const i=indices[k]*3;
   for(let a=0;a<3;a++){const v=xyz[i+a];if(v<lo[a])lo[a]=v;if(v>hi[a])hi[a]=v}
  }
  return {from,to,lo,hi,dim:hi.map((h,i)=>h-lo[i])}
 });
 if(paintSplitHoops(box,pieces,xyz,indices,rgb,kinds))return true;
 const cappedSpoke=paintCappedSpoke(box,pieces,xyz,indices,rgb,kinds);
 for(const piece of pieces){
  const {from,to,lo,hi,dim}=piece;
  if(to-from<48)continue;
  const axis=dim.indexOf(Math.min(...dim)),a=(axis+1)%3,b=(axis+2)%3;
  const long=Math.max(dim[a],dim[b]),short=Math.min(dim[a],dim[b]),thick=dim[axis];
  if(thick<.001||thick>long*.20||short<long*.44)continue;
  const half=Math.abs(short/long-.5)<.075;
  if(!half&&short<long*.90)continue;
  // A cylindrical flange rim has two axial layers. A bent round tube has
  // intermediate samples at multiple depths around the tube cross section.
  let layers=0;
  for(let k=from;k<to;k++)layers|=1<<Math.min(7,Math.max(0,Math.floor((xyz[indices[k]*3+axis]-lo[axis])*8/thick)));
  if(!(layers&0x7e))continue;
  const radius=long/2,center=lo.map((v,j)=>(v+hi[j])/2),narrow=dim[a]<dim[b]?a:b;
  for(const end of half?[lo[narrow],hi[narrow]]:[center[narrow]]){
   center[narrow]=end;
   const radial=k=>Math.hypot(xyz[k*3+a]-center[a],xyz[k*3+b]-center[b]);
   let tube=true;
   for(let k=from;k<to&&tube;k++){
    const r=radial(indices[k]);tube=r>=radius*.67&&r<=radius*1.055
   }
   if(!tube)continue;
   const coplanar=pieces.filter(p=>p.lo[axis]>=lo[axis]-thick*.18&&p.hi[axis]<=hi[axis]+thick*.18);
   // Confirm that an actual spoke runs inside this ring.
   if(!coplanar.some(p=>{
    if(p===piece)return false;
    let inner=Infinity,outer=0;
    for(let k=p.from;k<p.to;k++){const r=radial(indices[k]);inner=Math.min(inner,r);outer=Math.max(outer,r)}
    // A spoke can span a diameter with vertices only at its far ends.
    const mid=Math.hypot((p.lo[a]+p.hi[a])/2-center[a],(p.lo[b]+p.hi[b])/2-center[b]);
    return outer>radius*.67&&outer<radius*1.06&&(inner<radius*.25||mid<radius*.18)&&Math.min(p.dim[a],p.dim[b])<radius*1.8
   }))continue;
   for(const p of coplanar)for(let k=p.from;k<p.to;k++)if(radial(indices[k])<=radius*1.06)paintVertex(indices[k],rgb,kinds);
   return true
  }
 }
 return cappedSpoke
}
export function paintValveOperator(box,xyz,indices,rgb,kinds,spans=[[0,indices.length]]){
 if(!box||paintWheel(box,spans,xyz,indices,rgb,kinds))return;
 const face=operatorFace(box,xyz,indices,spans);if(!face)return;
 const {axis,sign,edge,cut}=face;
 for(const [from,to] of spans)for(let k=from;k<to;k+=3){
  const a=indices[k],b=indices[k+1],c=indices[k+2];
  if(sign*(edge-xyz[a*3+axis])<=cut&&sign*(edge-xyz[b*3+axis])<=cut&&sign*(edge-xyz[c*3+axis])<=cut){
   paintVertex(a,rgb,kinds);paintVertex(b,rgb,kinds);paintVertex(c,rgb,kinds)
  }
 }
}
export function paintSafetyNodes(tree,runs,indices,rgb,xyz,kinds){
 const mask=maskFor(tree),groups=new Map();
 for(let i=0,start=0;i<runs.length;i+=2){
  const end=runs[i],node=runs[i+1];
  if(mask[node]===1)for(let k=start;k<end;k++)paintVertex(indices[k],rgb,kinds);
  else if(mask[node]===2&&xyz){
   if(!groups.has(node))groups.set(node,[]);groups.get(node).push([start,end])
  }
  start=end
 }
 for(const [node,spans] of groups)paintValveOperator(tree[node][4],xyz,indices,rgb,kinds,spans)
}
