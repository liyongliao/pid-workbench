const {test}=require('node:test');
const assert=require('node:assert/strict');
const {groups,specMark}=require('../cad-workbench/static/legend-instances.js');
const {symbolMatch}=require('../cad-workbench/static/pid-legend.js');

test('symbol lookup includes loose geometry and preserves cylinder subtype uncertainty',()=>{
 const spring='Pressure safety valve (spring operated)';
 const single='Single acting (spring opposed) cylinder operated valve',double='Double acting cylinder operated valve';
 const catalog={symbols:{[spring]:'弹簧式压力安全阀',[single]:'单作用气缸阀',[double]:'双作用气缸阀','Ball valve':'球阀'}};
 const drawings=[{id:'d080',rows:[
  {handle:'1',title:'球阀'},{handle:'2',title:'安全阀',block:'apsv1-c'},
  {handle:'3',title:'安全阀',block:'not-classified'},{handle:'4',title:'开关阀',block:'ASDV22-C'}]}];
 assert.deepEqual(groups(drawings,'Ball valve',catalog,symbolMatch).exact[0].rows.map(r=>r.handle),['1']);
 assert.deepEqual(groups(drawings,spring,catalog,symbolMatch).exact[0].rows.map(r=>r.handle),['2']);
 for(const code of [single,double]){
  const found=groups(drawings,code,catalog,symbolMatch);
  assert.deepEqual(found.exact,[]);
  assert.deepEqual(found.comparison[0].rows.map(r=>r.handle),['4']);
 }
});
test('a specification link retains its own text handle and distinguishes an independent original',()=>{
 const atlas={specs:new Map([['d080',new Map([['F',{owner:'A',basis:'CAD 双向句柄'}]])]])};
 const exact=specMark('d080',{handle:'F',kind:'阀门'},atlas);
 assert.equal(exact.handle,'F');assert.match(exact.kind,/阀体 A.*双向句柄/);
 assert.match(specMark('d081',{handle:'F',kind:'原图标注'},atlas).kind,/独立.*待核/);
});
test('fitting locations distinguish flange and blind flange, and keep spectacle position unresolved',()=>{
 const {link}=require('../cad-workbench/static/legend-instances.js');
 const open='Open spectacle blind',closed='Closed spectacle blind';
 const symbols={Flange:'法兰','Blind flange':'盲法兰',[open]:'开启状态眼镜盲板',[closed]:'关闭状态眼镜盲板'};
 const book={symbols,symbolGroups:Object.fromEntries(Object.keys(symbols).map(k=>[k,'管件']))};
 const drawings=[{id:'d109',rows:[{handle:'F',title:'法兰',block:'FLG-C'},
  {handle:'B',title:'盲法兰',block:'BFLG-C'},{handle:'S',title:'眼镜盲板',block:'SPEB1-C'}]}];
 global.esc=String;
 for(const code of Object.keys(symbols))assert.match(link(book,code),/data-symbol-kind="fittings"/);
 assert.equal(link(book,'unknown'),'');assert.equal(groups(drawings,'Flange',book,symbolMatch).exact[0].rows[0].handle,'F');
 assert.equal(groups(drawings,'Blind flange',book,symbolMatch).exact[0].rows[0].handle,'B');
 for(const code of [open,closed]){
  const {exact,comparison}=groups(drawings,code,book,symbolMatch);
  assert.deepEqual(exact,[]);assert.deepEqual(comparison[0].rows.map(r=>r.handle),['S']);
 }
});
test('completion of a background legend refresh retains the open symbol locations and focused owner',()=>{
 const {refresh}=require('../cad-workbench/static/legend-instances.js');
 const bookGroup={open:false},trigger={focus:()=>{trigger.restored=true}};
 const prior={dataset:{legendSymbol:'Flange'},contains:el=>el===trigger,parentElement:{closest:()=>bookGroup}};
 const next={dataset:{legendSymbol:'Flange'},replaceWith:el=>{next.restored=el}};
 const host={querySelectorAll:()=>host.drawn?[next]:[prior]};
 const previous=global.document;global.document={activeElement:trigger};
 try{
  refresh(host,()=>{host.drawn=true});
  assert.equal(next.restored,prior);assert.equal(bookGroup.open,true);assert.equal(trigger.restored,true)
 }finally{global.document=previous}
});
