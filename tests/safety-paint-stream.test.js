const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/safety-paint.js'));
const paint=import('data:text/javascript;base64,'+source.toString('base64'));

function chunk(tilt=0){
 const xyz=[],indices=[],runs=[],cs=Math.cos(tilt),sn=Math.sin(tilt);
 const ranges=[];
 function surface(rings,sides,point){
  const first=xyz.length/3;
  for(let j=0;j<=rings;j++)for(let k=0;k<sides;k++){
   const [x,y,z]=point(j/rings,k*2*Math.PI/sides);
   xyz.push(x*cs-y*sn,x*sn+y*cs,z)
  }
  for(let j=0;j<rings;j++)for(let k=0;k<sides;k++){
   const a=first+j*sides+k,b=first+j*sides+(k+1)%sides;
   indices.push(a,b,a+sides,b,b+sides,a+sides)
  }
  runs.push(indices.length,0);ranges.push([first,xyz.length/3]);
  return ranges.length-1
 }
 return {
  half(start,offset=0){return surface(12,12,(j,k)=>{
   const angle=start+j*Math.PI,r=.30+.016*Math.cos(k);
   return [offset+.016*Math.sin(k),r*Math.cos(angle),r*Math.sin(angle)]
  })},
  spoke(){return surface(1,16,(j,k)=>[.016*Math.cos(k),((2*j-1)*.3-.016*Math.sin(k))/Math.SQRT2,((2*j-1)*.3+.016*Math.sin(k))/Math.SQRT2])},
  spokeCap(sign){return surface(1,16,(j,k)=>[j*.016*Math.cos(k),(sign*.3-j*.016*Math.sin(k))/Math.SQRT2,(sign*.3+j*.016*Math.sin(k))/Math.SQRT2])},
  flange(){return surface(2,20,(j,k)=>[-.4+.19*(j===.5),.20*Math.cos(k),.20*Math.sin(k)])},
  async check(box,expected){
   const {paintSafetyNodes}=await paint;
   const finish=new Uint8Array(xyz.length/3).fill(3),color=new Uint8Array(xyz.length).fill(84);
   paintSafetyNodes([[-1,0,'VALVE 4 of BRANCH /sample','group',box]],runs,indices,color,xyz,finish);
   ranges.forEach(([start,end],i)=>assert.ok(finish.slice(start,end).every(value=>value===(expected.includes(i)?12:3)),`fragment ${i}`))
  }
 }
}

test('each hoop half can stream by itself on the valve extremity, without dyeing internal seals or flanges',async()=>{
 const box=[-.6,-.40,-.40,.016,.40,.40];
 for(const start of [0,Math.PI]){
  const tile=chunk(),rim=tile.half(start);
  tile.flange();tile.half(start,-.27);
  await tile.check(box,[rim])
 }
});

test('both inclined half-hoops and their diameter spoke receive paint when the valve body projects past them',async()=>{
 const tile=chunk(Math.PI/12),a=tile.half(0),b=tile.half(Math.PI),spoke=tile.spoke();tile.flange();
 await tile.check([-1,-1,-1,1,1,1],[a,b,spoke])
});

test('a separately streamed capped spoke receives paint in either run order',async()=>{
 for(const order of [1,-1]){
  const tile=chunk(),a=tile.spokeCap(order),b=tile.spoke(),c=tile.spokeCap(-order);tile.flange();
  await tile.check([-.6,-.40,-.40,.016,.40,.40],[a,b,c])
 }
});
