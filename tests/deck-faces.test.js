const test=require('node:test'),assert=require('node:assert/strict');
test('coincident horizontal panel triangles keep the better normal and their source owner',async()=>{
 const {cleanDeckFaces}=await import('../cad-workbench/static/deck-faces.js');
 const pos=[0,18.8,0,1,18.8,0,1,18.8,1,0,18.8,0,1,18.8,0,1,18.8,1];
 const normals=[1,0,0,1,0,0,1,0,0,0,-127,0,0,-127,0,0,-127,0];
 const runs=[6,1,9,2],ix=[0,1,2,5,4,3,0,1,2],tree=[[],[0,1,'PANEL 1'],[0,2,'SCTN 1']];
 const kinds=[1,1,1,1,1,1],result=cleanDeckFaces(runs,pos,normals,kinds,ix,tree);
 assert.deepEqual([...result.indices],[5,4,3,0,1,2]);
 assert.deepEqual(result.runs,[3,1,6,2]);
 assert.equal(cleanDeckFaces(runs,pos,normals,kinds.map(()=>6),ix,tree),null);
});
