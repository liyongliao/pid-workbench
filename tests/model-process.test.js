const {test}=require('node:test');
const assert=require('node:assert/strict');

test('pipe trace keeps explicit branches and model order without joining adjacent numbered lines', async()=>{
 const {pipeOf,pipeBranches}=await import('../cad-workbench/static/model-process.js');
 const tree=[
  [-1,7,'site'],[0,6,'/P-1'],[1,3,'/P-1/B2A'],[2,3,'VALVE 1'],
  [1,5,'BRANCH 1 of PIPE /P-1'],[4,5,'ELBOW 1'],[1,6,'/P-10/B1'],[0,7,'P-1']
 ];
 const children=new Map([[0,[1,7]],[1,[2,4,6]],[2,[3]],[4,[5]]]);
 assert.equal(pipeOf(tree,children,3),1);
 assert.equal(pipeOf(tree,children,5),1);
 assert.equal(pipeOf(tree,children,7),-1);
 assert.deepEqual(pipeBranches(tree,children,1).map(b=>[b.node,b.members]),[[2,[3]],[4,[5]]]);
});
