const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const text=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/display-geometry.js'),'utf8').replace(/export function/g,'function');
const {cutGeometry,displayRegions}=vm.runInNewContext(text+'\n;({cutGeometry,displayRegions})');
const index={digest:'source',tree:'tree'};
const profile={...index,nodes:[{node:9,boxes:[[0,0,0,1,1,.01]]}]};
const regions=displayRegions(index,profile);

test('cuts only complete primitives in the specified source node and keeps LOD/pick runs aligned',()=>{
 const points=Float32Array.from([0,0,0,1,0,0,0,1,0,0,0,.5]);
 const triangles=Uint32Array.from([0,1,2,0,1,3,0,1,2]);
 const result=cutGeometry(regions,[3,9,6,9,9,7],points,triangles,3,.0001,[3,4,8]);
 assert.deepEqual([...result.indices],[0,1,3,0,1,2]);
 assert.deepEqual([...result.runs],[3,9,6,7]);
 assert.deepEqual([...result.tileIds],[4,8]);
 assert.deepEqual([...triangles],[0,1,2,0,1,3,0,1,2]);
 assert.equal(displayRegions({...index,tree:'other'},profile),null);
 assert.equal(displayRegions({...index,digest:'another source'},profile),null);
 assert.equal(cutGeometry(regions,[3,7],points,triangles.subarray(0,3),3),null);
});

test('quantized non-indexed outlines disappear at the same spatial tolerance as surfaces',()=>{
 const lines=Float32Array.from([0,0,-.0004,1,0,0,0,0,0,1,0,.5]);
 const result=cutGeometry(regions,[4,9],lines,null,2,.0006);
 assert.deepEqual([...result.indices],[2,3]);
 assert.deepEqual([...result.runs],[2,9]);
 assert.equal(result.tileIds,null);
});

test('reusable assets keep the precision of each original page when the exported mesh merges runs',()=>{
 const p=Float32Array.from([0,0,-.0004,1,0,0,0,1,0]);
 const result=cutGeometry(regions,[3,9,6,9],p,Uint32Array.from([0,1,2,0,1,2]),3,[.0001,.0006]);
 assert.deepEqual([...result.indices],[0,1,2]);
 assert.deepEqual([...result.runs],[3,9]);
});
