const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {recordKey,storeFor}=require('../cad-workbench/static/review-notes.js');
function storage(){
 const values=new Map();
 return {get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,
  setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
}
test('notes use the same named-account and shared-session boundaries as local model bindings',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/sheet-asset-bindings.js'),'utf8');
 const {localAccountStorage}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 global.window={localStorage:storage(),sessionStorage:storage()};
 try{
  const drawing={id:'d084',drawingDigest:'abc',revision:0},owner={authenticated:true,login:'QA-A'};
  const key=recordKey(drawing,'121BA'),note={status:'followup',checked:['121BB'],text:'QA'};
  const shelf=(user=owner,library='vault')=>storeFor(localAccountStorage(library,user));
  assert.equal(shelf().read(key),null);assert.equal(shelf().list().size,0);
  shelf().change(key,null,note);
  for(const other of [shelf({...owner,login:'QA-B'}),shelf(owner,'other'),shelf({authenticated:true,csrf:'session1'})])
   assert.equal(other.list().size,0);
  for(const sheet of [{...drawing,revision:1},{...drawing,drawingDigest:'changed'},{...drawing,id:'d085'}])
   assert.equal(shelf().read(recordKey(sheet,'121BA')),null);
  assert.equal(recordKey({...drawing,drawingDigest:null},'121BA'),null);
  assert.equal(shelf().read(recordKey(drawing,'121BB')),null);
  const shared=shelf({authenticated:true,csrf:'session1'});shared.change(key,null,note);
  assert.equal(shelf({authenticated:true,csrf:'session2'}).list().size,0);
  assert.throws(()=>shelf().change(key,null,note),/已在另一处更改/);
  shelf().change(key,note,null);assert.equal(shelf().list().size,0);
  shelf().change(key,null,note);assert.deepEqual(shelf().read(key),note);
  window.localStorage.setItem=()=>{throw new Error('quota')};
  assert.throws(()=>shelf().change(key,note,{...note,text:'edit'}),/quota/);
  assert.deepEqual(shelf().read(key),note);
 }finally{delete global.window}
});
