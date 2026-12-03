const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/sheet-asset-bindings.js'),'utf8');
function storage(){
 const entries=new Map();
 return {get length(){return entries.size},key:i=>[...entries.keys()][i],getItem:k=>entries.get(k)||null,
  setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
}
test('local reuse isolates source revisions, drawings, named accounts, shared sessions and CAD handles',async()=>{
 const {bindingsFor}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 global.window={localStorage:storage(),sessionStorage:storage()};
 const draw={id:'d1',drawingDigest:'drawing1',revision:2},auth={authenticated:true,login:'alice'};
 const ref={model:'g',node:9,digest:'a'.repeat(64),name:'valve'};
 const shelf=(library='v',user=auth,sheet=draw)=>bindingsFor(library,user,sheet);
 shelf().set('A',ref);shelf().set('B',{...ref,node:10});
 assert.equal(shelf().all().length,2);
 for(const other of [shelf('other'),shelf('v',{...auth,login:'bob'}),shelf('v',auth,{...draw,id:'d2'}),
  shelf('v',auth,{...draw,drawingDigest:'new'}),shelf('v',auth,{...draw,sheetModel:{id:7}}),shelf('v',auth,{...draw,revision:3})])
  assert.equal(other.all().length,0);
 const nextVersion=shelf('v',auth,{...draw,revision:3});
 assert.equal(nextVersion.previous().length,2);
 assert.equal(shelf('other').previous().length,0);
 nextVersion.previous().find(row=>row.handle==='A').remove();
 assert.equal(shelf().get('A'),null);assert.equal(shelf().get('B').node,10);
 const guest=csrf=>shelf('v',{authenticated:true,role:'viewer',csrf});
 guest('first').set('A',ref);assert.deepEqual(guest('first').get('A'),ref);
 assert.equal(guest('second').get('A'),null);assert.equal(shelf().get('A'),null);
 delete global.window
});
