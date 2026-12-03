const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
global.PidLegend=require('../cad-workbench/static/pid-legend.js');
const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/pipe-locations.js'));
const loaded=import('data:text/javascript;base64,'+source.toString('base64'));
const number='1/2"-AI-4-018-A6';
const make=(id,flow,ref)=>({numbers:{[id]:number},ports:[[id,null,null,flow,null,null,null,ref]],aliases:{}});
const target={fromRefs:[{handle:'A',unique:true}],backRefs:[{handle:'B',unique:true}],hits:[]};
test('only distinct reciprocal source ports with opposing arrows confirm a crossing',async()=>{
 const {locations}=await loaded,origin=make('p','TO','A'),end=make('q','FROM','B');
 assert.equal(locations(target,origin,'p',end,number)[0].rank,0);
 assert.equal(locations(target,origin,'p',make('q','TO','B'),number)[0].role,'两端方向待核');
 end.numbers.q2=number;end.ports.push(['q2',null,null,'FROM',null,null,null,'B']);
 assert.deepEqual(locations(target,origin,'p',end,number).map(s=>s.rank),[1,1]);
 assert.equal(locations({...target,sameNumber:true},origin,'p',end,number)[0].rank,3)
});
test('an ambiguous drawing reference, a loose annotation or a text mention cannot prove a crossing',async()=>{
 const {locations}=await loaded,origin=make('p','FROM','A'),end=make('q','TO','B');
 const related={...target,fromRefs:[{handle:'A',unique:false}],hits:[{handle:'label',role:'label'},{handle:'note',role:'mention'}]};
 end.aliases.label='q';
 const sites=locations(related,origin,'p',end,number);
 assert.deepEqual(sites.map(s=>s.role),['接口图号相符 · 接续待核','文字提及']);
 assert.equal(locations(target,origin,'unattached text',end,number)[0].rank,1);
 assert.equal(locations({...target,backRefs:[]},origin,'unattached text',end,number)[0].rank,2)
});
test('PRP crossing positions retain only reciprocal printed pipe numbers with a visible source centerline',async()=>{
 const {sourceNumbers}=await loaded;
 const old={numbers:{a:number,b:number},aliases:{label:'b'},ports:[['a',null,null,'TO']]};
 const links={labels:{label:{text:number,segment:'a'},oneWay:{text:number,segment:null},dot:{text:number,segment:'zero'}},geometry:{a:{points:[[0,0],[1,0]]},zero:{short:true}}};
 assert.deepEqual(sourceNumbers(old,links),{numbers:{a:number},aliases:{label:'a'},ports:old.ports});
 assert.deepEqual(sourceNumbers(old,null).numbers,{});
});
