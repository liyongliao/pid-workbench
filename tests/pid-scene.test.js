const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/pid-scene.js'),'utf8');
const scene=vm.runInNewContext(source+'\nPidScene');
function cad(handle,entity,layer,overrides={}){
 return {handle,entity,layer,tag:'',name:'',attributes:[],texts:[],...overrides}
}
function stroke(d,x,y,w,h){
 return {tagName:'path',style:{fill:'none'},getBBox:()=>({x,y,width:w,height:h}),getAttribute:()=>d}
}
const frame=[0,0,100,80];
test('one tagged run spans a bend and stops at a tee',()=>{
 const items=['a','b','c','d'].map(h=>cad(h,'LINE','PROCESS'));
 items.push(cad('tag','INSERT','SYM',{attributes:[{key:'LN_TAG',value:'L-12'}],bounds:[3,.3,3,.4]}));
 const paths=new Map([
  ['a',[stroke('M 1 1 l 7 0 m 1 0 l 1 0',1,1,9,0)]],
  ['b',[stroke('M 10 1 l 0 5',10,1,0,5)]],
  ['c',[stroke('M 10 6 l 0 5',10,6,0,5)]],
  ['d',[stroke('M 10 6 l 3 0',10,6,3,0)]]
 ]);
 const objects=scene.assemble({items},paths,frame);
 assert.deepEqual([...objects.get('tag').linked].sort(),['a','b']);
 assert.equal(objects.get('a').paths[0].length,2);
 assert.equal(objects.get('c').run,undefined);
});
test('equidistant line labels remain unbound',()=>{
 const items=[cad('a','LINE','PROCESS'),cad('b','LINE','PROCESS'),cad('tag','INSERT','SYM',{attributes:[{key:'LN_TAG',value:'L-12'}],bounds:[4,2,2,0]})];
 const paths=new Map([['a',[stroke('M 1 1 l 8 0',1,1,8,0)]],['b',[stroke('M 1 3 l 8 0',1,3,8,0)]]]);
 assert.equal(scene.assemble({items},paths,frame).get('tag').linked.length,0);
});
test('a schedule entry and an untagged exact text resolve to a single cooler on the sheet',()=>{
 const items=[cad('header','INSERT','SYM',{tag:'CW-01',name:'冷却器',attributes:[{key:'EQ_TAG',value:'CW-01'}],bounds:[20,1,4,1]}),
 cad('caption','TEXT','TEXT',{texts:['CW-01'],bounds:[49,43,2,1]})];
 const objects=scene.assemble({items},new Map(),frame);
 assert.equal(objects.get('caption').family,'exchanger');
 assert.equal(objects.get('header').annotation,true);
 assert.deepEqual([...objects.get('header').linked],['caption']);
});
test('top nozzle raises the outlet through a bend and both sockets of an inline valve',()=>{
 const items=[
  cad('shell','LWPOLYLINE','EQP'),
  cad('vessel','TEXT','TAG',{tag:'V-01',name:'容器',bounds:[41,37,6,1]}),
  cad('top','INSERT','EQP',{block:'NOZZLE',bounds:[43.8,24.65,.4,0]}),
  cad('up','LINE','PROCESS'),cad('across','LINE','PROCESS'),
  cad('valve','INSERT','SYM',{block:'BALLF',bounds:[54.55,19.8,.9,.4]}),
  cad('out','LINE','PROCESS'),cad('crossing','LINE','PROCESS')
 ];
 const paths=new Map([
  ['shell',[stroke('M 40 25 l 8 0 0 25 -8 0 Z',40,25,8,25)]],
  ['up',[stroke('M 44 24.49 l 0 -4.49',44,20,0,4.49)]],
  ['across',[stroke('M 44.14 20 l 10.46 0',44.14,20,10.46,0)]],
  ['out',[stroke('M 55.4 20 l 12.6 0',55.4,20,12.6,0)]],
  ['crossing',[stroke('M 60 16 l 0 9',60,16,0,9)]]
 ]);
 const objects=scene.assemble({items},paths,frame);
 const top=scene.vesselLayout(objects.get('vessel')).top;
 assert.equal(objects.get('vessel').upright,true);
 assert.equal(objects.get('top').portSide,'top');
 assert.ok(objects.get('out').elevation>top);
 assert.equal(objects.get('out').elevation,objects.get('valve').elevation);
 assert.deepEqual(Array.from(objects.get('valve').sockets,s=>s.other).sort(),['across','out']);
 assert.equal(objects.get('crossing').elevation,undefined);
});
test('an inline valve over an unbroken CAD centerline creates a gap on that exact pipe',()=>{
 const items=[cad('main','LINE','PROCESS'),cad('v','INSERT','SYM',{block:'BALLF',bounds:[9.6,9.79,.8,.42]}),cad('unknown','INSERT','SYM',{block:'V802',bounds:[9.6,11.5,.8,.4]})];
 const paths=new Map([['main',[stroke('M 1 10 l 26 0',1,10,26,0)]]]);
 const objects=scene.assemble({items},paths,frame);
 assert.equal(objects.get('main').cuts.length,1);
 assert.equal(objects.get('v').hostPipe,'main');
 assert.equal(objects.get('unknown').connected,undefined);
});
test('source centerline restores a terminal hidden by a dashed stroke',()=>{
 const items=[cad('in','LINE','PROCESS'),cad('out','LINE','PROCESS'),
  cad('valve','INSERT','SYM',{block:'BALLF',bounds:[14.6,7.8,.8,.4]})];
 const paths=new Map([['in',[stroke('M 1 8 L 12 8',1,8,11,0)]],['out',[stroke('M 17 8 L 22 8',17,8,5,0)]]]);
 const centerlines={in:[[1,8],[14.6,8]],out:[[15.4,8],[22,8]]};
 const valve=scene.assemble({items,centerlines},paths,frame).get('valve');
 assert.equal(valve.sockets.length,2);
 assert.ok(Math.abs(valve.span-.8)<.001);
});
test('adjacent inline symbols meet at one face with independent handles',()=>{
 const items=[cad('in','LINE','PROCESS'),cad('out','LINE','PROCESS'),
  cad('a','INSERT','SYM',{block:'BALLF',bounds:[10,7.8,1,.4]}),
  cad('b','INSERT','SYM',{block:'GATE',bounds:[11,7.8,1,.4]})];
 const paths=new Map([['in',[stroke('M 1 8 L 10 8',1,8,9,0)]],['out',[stroke('M 12 8 L 18 8',12,8,6,0)]]]);
 const o=scene.assemble({items},paths,frame);
 assert.equal(o.get('a').sockets[1].other,'b');
 assert.equal(o.get('b').sockets[1].other,'a');
 assert.deepEqual(o.get('a').sockets[1].point,o.get('b').sockets[1].point);
});

function pressureSheet(options={}){
 const items=[
  cad('main','LINE','PROCESS'),
  cad('leg','LINE','LDL7A'),
  cad('bend',options.cubic?'LWPOLYLINE':'LINE','SYM'),
  cad('g','INSERT','SYM',{block:options.panel?'TAG_IN2':'TAG_IN1',tag:'PI-100',bounds:[29,19,2,2]})
 ];
 const paths=new Map([
  ['main',[stroke('M 10 10 L 50 10',10,10,40,0)]],
  ['leg',[stroke('M 24 10 L 24 20',24,10,0,10)]],
  ['bend',[stroke('M 24 20 L 29 20',24,20,5,0)]]
 ]);
 if(options.cubic){
  const bend=stroke('M 24 20 c 1 0 4 0 5 0',24,20,5,0);
  bend.childElementCount=0;bend.hasAttribute=()=>false;
  bend.getTotalLength=()=>5;
  bend.getPointAtLength=length=>{options.cubic.push(length);return {x:24+length,y:20}};
  paths.set('bend',[bend]);
  items.push(cad('far','LWPOLYLINE','SYM'));
  const far=stroke('M 60 60 c 0 2 1 2 2 0 c 1 -2 4 -2 6 0',60,58,8,4);
  far.getTotalLength=()=>{throw Error('Unrelated curve sampled')};paths.set('far',[far]);
 }
 if(options.crossing){
  items.push(cad('other','LINE','PROCESS'));
  paths.set('other',[stroke('M 20 6 L 28 14',20,6,8,8)])
 }
 if(options.exploded){
  items.pop();
  items.push(cad('ring','CIRCLE','SYM',{bounds:[29,19,2,2]}),
   cad('fn','TEXT','TEXT',{texts:['PG'],bounds:[29.7,19.4,.6,.3]}),
   cad('num','TEXT','TEXT',{texts:['2104'],bounds:[29.6,20.2,.8,.3]}))
 }
 return scene.assemble({items},paths,frame,null,!!options.staticCache)
}
test('a field gauge follows the CAD impulse line and elbow to the center of the process takeoff',()=>{
 const gauge=pressureSheet().get('g');
 assert.equal(gauge.tap.other,'main');
 assert.deepEqual([...gauge.tap.evidence],['bend','leg']);
 assert.deepEqual([...gauge.tap.point],[-26,1,-30]);
});
test('a cubic impulse leader samples only its two native endpoint tangents',()=>{
 const measured=[];
 const gauge=pressureSheet({cubic:measured}).get('g');
 assert.equal(gauge.tap.other,'main');
 assert.deepEqual([...gauge.tap.evidence],['bend','leg']);
 assert.equal(measured.length,4);
 assert.equal(measured[0],0);assert.equal(measured[3],5);
 assert.ok(measured[1]>0&&measured[2]>measured[1]&&Math.abs(measured[1]+measured[2]-5)<1e-10);
});
test('a panel symbol and a tap ending at an ambiguous crossing do not create a field gauge',()=>{
 assert.equal(pressureSheet({panel:true}).get('g').tap,undefined);
 assert.equal(pressureSheet({crossing:true}).get('g').tap,undefined);
});
test('an exploded pressure symbol retains its loop, outline, and takeoff',()=>{
 const gauge=pressureSheet({exploded:true}).get('fn');
 assert.equal(gauge.label,'PG-2104');
 assert.deepEqual([...gauge.outline],['ring','num']);
 assert.equal(gauge.tap.other,'main');
});
test('a local pressure gauge can tap pneumatic tubing without connecting the air line to a process valve',()=>{
 const items=[cad('air','LINE','PNEUMATIC_LDL7A'),cad('unused','LINE','PNEUMATIC_LDL7A'),cad('leg','LINE','LDL7A'),
  cad('g','INSERT','SYM',{block:'IB01S',attributes:[{key:'FNC',value:'PI'}],bounds:[19,17,2,2]})];
 const paths=new Map([
  ['air',[stroke('M 10 10 L 30 10',10,10,20,0)]],
  ['unused',[stroke('M 10 3 L 30 3',10,3,20,0)]],
  ['leg',[stroke('M 20 10 L 20 17',20,10,0,7)]]
 ]);
 const objects=scene.assemble({items},paths,frame);
 assert.equal(objects.get('g').tap.other,'air');
 assert.equal(objects.get('air').description,'仪表气管');
 assert.equal(objects.has('unused'),false);
});

test('off-sheet flow uses a unique direction note, line number and open pipe end',()=>{
 const pipe=cad('pipe','LINE','PROCESS');
 const tag=cad('tag','INSERT','SYM',{attributes:[{key:'LN_TAG',value:'8-WC-11'}],bounds:[87,20.1,3,.2]});
 const edge=cad('edge','TEXT','TEXT',{position:[96,20]});
 const note=cad('note','TEXT','TEXT',{position:[91,20.6]});
 const data={items:[pipe,tag,edge,note],references:[{handle:'edge',code:'P-02'}],texts:[{handle:'note',text:'FROM COOLER',zh:'来自 冷却器'}]};
 const paths=new Map([['pipe',[stroke('M 65 20 l 28 0',65,20,28,0)]]]);
 const link=scene.assemble(data,paths,frame).get('pipe').offSheet[0];
 assert.equal(link.from,true);assert.equal(link.ref,'P-02');assert.equal(link.text,'冷却器');
 data.items.push(cad('second','TEXT','TEXT',{position:[91,19.4]}));
 data.texts.push({handle:'second',text:'TO VENT'});
 assert.equal(scene.assemble(data,paths,frame).get('pipe').offSheet,undefined);
});

test('reviewed AI geometry is anchored to its source handle without changing the original diagram',()=>{
 const items=[cad('aa','INSERT','EQ',{block:'SPECIAL01',tag:'PK01',bounds:[45,38,4,2]})];
 const parts={aa:['设备','assembly',[['box',0,0,0,1,.4,.5]]]};
 assert.equal(scene.assemble({items},new Map(),frame).has('aa'),false);
 const model=scene.assemble({items},new Map(),frame,{parts}).get('aa');
 assert.equal(model.x,-3);assert.equal(model.z,-1);
 assert.equal(model.geometry[0][0],'box');assert.equal(model.label,'PK01')
});

test('AI suggestions leave process topology and instrument leads intact, including old drafts',()=>{
 const items=[cad('run','LINE','PROCESS'),cad('lead','LINE','LDL7A'),cad('end','INSERT','SYM',{block:'CAP',bounds:[9.8,1.8,.4,.4]})];
 const paths=new Map([['run',[stroke('M 1 2 l 9 0',1,2,9,0)]],['lead',[stroke('M 5 2 l 0 3',5,2,0,3)]]]);
 const auto=scene.assemble({items},paths,frame);
 const enhanced=scene.assemble({items},paths,frame,{parts:{run:['管线','pipe'],lead:['管线','pipe'],end:['阀门','plug']}});
 assert.deepEqual(enhanced.get('run'),auto.get('run'));
 assert.equal(enhanced.has('lead'),false);
 assert.equal(enhanced.get('end').family,'cap');
});

test('trace crosses valve sockets and a tee without traversing an interior crossing',()=>{
 const items=['in','out','branch','crossing'].map(h=>cad(h,'LINE','PROCESS'));
 items.push(cad('valve','INSERT','SYM',{block:'BALLF',bounds:[9.6,9.8,.8,.4]}));
 const lines=new Map([['in',[stroke('M 1 10 L 9.6 10',1,10,8.6,0)]],['out',[stroke('M 10.4 10 L 35 10',10.4,10,24.6,0)]],
  ['branch',[stroke('M 22 10 L 22 19',22,10,0,9)]],['crossing',[stroke('M 18 6 L 18 13',18,6,0,7)]]]);
 const objects=scene.assemble({items},lines,frame);
 assert.deepEqual([...scene.traceFlow(objects,scene.flowGraph(objects),'in')].sort(),['branch','in','out','valve']);
});
test('a four-ended intersection and a vessel do not join unrelated circuits during tracing',()=>{
 const coords=[[4,10,10,10],[10,10,16,10],[10,4,10,10],[10,10,10,16]];
 const items=coords.map((_,i)=>cad('p'+i,'LINE','PROCESS'));
 const lines=new Map(coords.map(([x,y,a,b],i)=>['p'+i,[stroke('M '+x+' '+y+' L '+a+' '+b,x,y,a-x,b-y)]]));
 const paths=scene.assemble({items},lines,frame);
 assert.deepEqual([...scene.traceFlow(paths,scene.flowGraph(paths),'p0')],['p0']);
 const nodes=new Map([['tank',{handle:'tank',kind:'设备'}],['n1',{handle:'n1',vessel:'tank'}],['n2',{handle:'n2',vessel:'tank'}]]);
 assert.deepEqual([...scene.traceFlow(nodes,scene.flowGraph(nodes),'n1')],['n1','tank']);
});
test('verified loose CAD line-number text supplies the source pipe tag',()=>{
 const items=[cad('p','LINE','PROCESS'),cad('l','TEXT','TEXT',{bounds:[4,10.2,3,.4]})];
 const data={items,objectIndex:{objects:{l:{kind:'管线标注',title:'6"-WF-10108-E5AZ'}}}};
 const objects=scene.assemble(data,new Map([['p',[stroke('M 1 10 L 18 10',1,10,17,0)]]]),frame);
 assert.equal(objects.get('p').label,'6"-WF-10108-E5AZ');
});

test('an authored assembly reports drawing-bore and direction and stops at a machine boundary',()=>{
 const sceneData={
  bodies:[['pump','pump']],pipes:[['p',[],'4"','FG'],['q',[],'4"','FG'],['other',[],'2"','DO']],
  fittings:[['v','ball']],bore:{v:'4"'},nozzles:{'q/0':['pump'],'other/0':['pump']},
  instruments:[['g','PI-1',[0,0],'q']],ports:[['p',[],[],'FROM','入口','X-1','text','ref']]
 };
 const routing={nodes:new Map(),tees:[],seats:new Map([['v',{left:'p',right:'q'}]])};
 const {objects,edges}=scene.assemblyFlow(sceneData,routing);
 assert.deepEqual([...scene.traceFlow(objects,edges,'p')].sort(),['g','p','pump','q','v']);
 assert.equal(objects.get('p').offSheet[0].refHandle,'ref');assert.equal(objects.get('v').size,'4"');
});

test('a CAD outline reused by an equipment body cannot join pipes through its graphic strokes',()=>{
 const data={pipes:[['outline'],['main'],['inlet']],bodies:[['outline','horizontal']],fittings:[],instruments:[],ports:[],
  nozzles:{'inlet/0':['outline']}};
 const {edges,objects}=scene.assemblyFlow(data,{seats:new Map(),nodes:new Map([['p',[{id:'outline'},{id:'main'}]]]),tees:[['outline','main']]});
 assert.equal(objects.get('outline').kind,'设备');
 assert.deepEqual([...scene.traceFlow(objects,edges,'main')],['main']);
 assert.deepEqual([...scene.traceFlow(objects,edges,'inlet')],['inlet','outline']);
});

test('drawing-index valve families survive automatic assembly and keep two-port plug valves distinct from end plugs',()=>{
 const families={'截止阀':'globe','蝶阀':'butterfly','针阀':'needle','安全阀':'psv','控制阀':'actuated','旋塞阀':'plugValve'};
 const items=Object.keys(families).map((title,index)=>cad('v'+index,'INSERT','SYM',{block:'NATIVE',bounds:[3*index+4,12,1,.5]}));
 const index=Object.fromEntries(items.map((item,i)=>[item.handle,{kind:'阀门',title:Object.keys(families)[i]}]));
 const objects=scene.assemble({items,objectIndex:{objects:index}},new Map(),frame);
 for(const {handle} of items)assert.equal(objects.get(handle).family,families[index[handle].title]);
});

test('two-point paths include every equally short branch and stop at the selected endpoint',()=>{
 const joins={in:['a','b','spur'],a:['out'],b:['out'],out:['after'],spur:[],after:[]};
 const objects=new Map(Object.entries(joins).map(([id,others])=>[id,{handle:id,joins:others.map(other=>({other}))}]));
 objects.set('tag',{family:'label',linked:['after','out']});
 const edges=scene.flowGraph(objects),path=scene.flowPath(objects,edges,'in','tag');
 assert.deepEqual([...path.handles].sort(),['a','b','in','out']);assert.equal(path.steps,2);assert.equal(path.multiple,true);
 const fromTag=scene.flowPath(objects,edges,'tag','a');
 assert.deepEqual([...fromTag.handles],['out','a']);assert.equal(fromTag.multiple,false);
 assert.equal(scene.flowPath(objects,edges,'missing','out'),null)
});

test('two-point selection accepts equipment as an endpoint without crossing its other nozzle',()=>{
 const objects=new Map([['pump',{handle:'pump',kind:'动力设备'}],['in',{handle:'in',vessel:'pump'}],['out',{handle:'out',vessel:'pump'}]]);
 const edges=scene.flowGraph(objects);
 assert.deepEqual([...scene.flowPath(objects,edges,'pump','out').handles],['pump','out']);
 assert.deepEqual([...scene.flowPath(objects,edges,'in','pump').handles],['in','pump']);
 assert.equal(scene.flowPath(objects,edges,'in','out'),null);
});

test('a shared valve flange connects two source fittings without an intervening pipe handle',()=>{
 const data={pipes:[['inlet'],['outlet']],fittings:[['v1','ball'],['v2','check']],bodies:[],instruments:[],ports:[]};
 const seats=new Map([['v1',{left:'inlet',right:'v2'}],['v2',{left:'v1',right:'outlet'}]]);
 const {objects,edges}=scene.assemblyFlow(data,{nodes:new Map(),seats});
 const path=scene.flowPath(objects,edges,'inlet','outlet');
 assert.deepEqual([...path.handles],['inlet','v1','v2','outlet']);assert.equal(path.steps,3);assert.equal(path.multiple,false);
});

test('source pipe numbers and equipment dimensions are available without building a GPU scene',()=>{
 const record=scene.assemblyRecords({
  pipes:[['p',[],'',''],['unknown',[],'','']],numbers:{p:'1/2"-CI-36012-A4AZ',unknown:'预留'},
  bodies:[['motor','pump',1,2,3,4,'P-101']],dimensions:{motor:[.8,2.5,'T/T']},fittings:[],instruments:[['g','PI-12']]
 });
 assert.equal(record.get('p').number,'1/2"-CI-36012-A4AZ');assert.equal(record.get('p').size,'1/2"');
 assert.equal(record.get('p').service,'CI');assert.equal(record.get('unknown').size,undefined);
 assert.equal(record.get('motor').kind,'动力设备');assert.equal(record.get('motor').name,'P-101');
 assert.deepEqual(record.get('motor').dimensions,[.8,2.5,'T/T']);assert.equal(record.get('g').name,'PI-12')
});

test('schematic eligibility excludes catalogues, equipment layouts and schedule sheets',()=>{
 const pump=new Map([['p',{kind:'设备',family:'pump'}]]),labels=new Map([['l',{kind:'管线标注',family:'label'}]]);
 assert.equal(scene.hasSchematic({title:'底层甲板设备布置'},pump),false);
 assert.equal(scene.hasSchematic({title:'井口',texts:[{text:'FLOWLINE AND INSTRUMENT SCHEDULE'}]},pump),false);
 assert.equal(scene.hasSchematic({title:'井口'},labels),false);
 assert.equal(scene.hasSchematic({title:'工艺流程图'},pump),true);
 assert.equal(scene.hasSchematic({title:'管道和仪表图'},new Map([['p',{family:'pipe',paths:[[[1,1,1],[2,1,1]]]}]])),true)
});

test('verified valve specifications override routed bore and keep the original text handle',()=>{
 const recipe={fittings:[['v','ball']],bore:{v:'3"'},pipes:[],bodies:[],instruments:[]};
 const drawing={items:[{handle:'v',attributes:[]}],objectIndex:{objects:{v:{kind:'阀门',labels:[{handle:'spec',role:'spec',text:'3/4"',association:'CAD 双向句柄'}]}}}};
 const valve=scene.assemblyRecords(recipe,drawing).get('v');
 assert.equal(valve.size,'3/4"');assert.equal(valve.connectionSize,'3"');assert.equal(valve.valveSize.entries[0].handle,'spec');
 drawing.objectIndex.objects.v.labels[0]={handle:'spec',role:'spec',text:'1 1/2"BS8EXI',association:'源管段端点与图面位置'};
 assert.equal(scene.assemblyRecords(recipe,drawing).get('v').size,'1 1/2"')
});

test('positional marks, conflicting nominal sizes, state attributes and paired PSV sizes never set a single valve diameter',()=>{
 const note=(text,association)=>({role:'spec',handle:'s',text,association});
 assert.equal(scene.valveSizeRecord({labels:[note('3"CS2CX','图面位置')]}).size,null);
 assert.equal(scene.valveSizeRecord({labels:[note('1"','CAD 双向句柄'),note('2"','CAD 双向句柄')]}).size,null);
 assert.equal(scene.valveSizeRecord(null,{handle:'x',attributes:[{key:'VSIZE',value:'FC'},{key:'PSV_SIZ',value:'1 1/2"x3"'}]}),null);
});

test('split native tag fields retain the full physical valve tag and specialised operator',()=>{
 const items=['v1','v2','v3'].map((h,i)=>cad(h,'INSERT','AS_PIPE',{bounds:[3*i+3,7,1,.4]}));
 const objects=scene.assemble({items,objectIndex:{objects:{
  v1:{kind:'阀门',title:'开关阀',tag:'BDV-2502A'},
  v2:{kind:'阀门',title:'开关阀',tag:'SDV-2502A'},
  v3:{kind:'阀门',title:'压力控制阀',tag:'PCV-301'}
 }}},new Map(),frame);
 assert.equal(objects.get('v1').family,'bdv');assert.equal(objects.get('v2').family,'sdv');assert.equal(objects.get('v3').family,'actuated');
 assert.equal(objects.get('v1').label,'BDV-2502A')
});

test('equipment placement preserves full interior curve samples without measuring them before use',()=>{
 const items=[
  cad('p','TEXT','TEXT',{tag:'P-312',name:'泵',bounds:[24,23,1,1]}),
  cad('shell','LWPOLYLINE','EQUIP'),cad('inner','LWPOLYLINE','EQUIP'),cad('other','CIRCLE','EQUIP')
 ];
 const shell=stroke('M 20 20 L 30 20 L 30 28 L 20 28 L 20 20',20,20,10,8);
 const inner=stroke('M 20 20 c 2 1 3 2 3 3 c -1 -1 -2 -1 -3 -3',20,20,3,3);
 const other=stroke('M 80 60 c 0 2 1 2 2 0 c 0 -2 -1 -2 -2 0',80,58,2,4);
 let calls=0;
 inner.getTotalLength=()=>8;
 inner.getPointAtLength=d=>{calls++;return {x:20+Math.min(d,8-d)*.75,y:20+Math.min(d,8-d)*.75}};
 other.getTotalLength=()=>{throw Error('Curve outside equipment bounds sampled')};
 const paths=new Map([['shell',[shell]],['inner',[inner]],['other',[other]]]);
 const equipment=scene.assemble({items},paths,frame).get('p');
 assert.deepEqual([...equipment.outline],['shell','inner']);assert.equal(calls,0);
 const detail=equipment.body.lines.find(line=>line.handle==='inner');
 const original=detail.pts;
 assert.ok(original.length>4);assert.equal(calls,original.length);assert.equal(original,detail.pts);
 assert.deepEqual([...original[0]],[...original.at(-1)]);
});

test('static sampled curves reuse native coordinates across handles and independently transform each sheet',()=>{
 const shape='M 12 10 c 4 0 20 8 50 0';
 function read({d=shape,handle='shared',frame=[0,0,100,80],length=50,cache=true,css='' }={}){
  let calls=0;
  const path=stroke(d,12,10,50,8);path.childElementCount=0;path.hasAttribute=()=>false;path.style.d=css;
  path.getTotalLength=()=>length;
  path.getPointAtLength=u=>{calls++;return {x:12+u,y:10+Math.sin(u/length*Math.PI)*8}};
  const data={items:[cad(handle,'LWPOLYLINE','PROCESS')]};
  const pipe=scene.assemble(data,new Map([[handle,[path]]]),frame,null,cache).get(handle);
  return {points:pipe.paths[0],calls};
 }
 const first=read();assert.equal(first.points.length,81);assert.equal(first.calls,81);
 first.points[0][0]=999;
 const translated=read({handle:'other',frame:[2,1,200,160]});
 assert.equal(translated.calls,0);assert.deepEqual([...translated.points[0]],[-45,1,-35.5]);
 const smaller=read({frame:[2,1,400,320]});
 assert.equal(smaller.calls,smaller.points.length);assert.ok(smaller.calls<81);
 assert.equal(read({length:49}).calls,81);
 assert.equal(read({d:'M 12 10 c 4 1 20 8 50 0'}).calls,81);
 assert.equal(read({cache:false}).calls,81);
 assert.equal(read({css:'path("M 0 0 L 4 5")'}).calls,81);
 const source='M 24 20 c 1 0 4 0 5 0',endCalls=[];
 assert.ok(read({d:source,length:5}).calls>4);
 assert.equal(pressureSheet({cubic:endCalls,staticCache:true}).get('g').tap.other,'main');
 assert.equal(endCalls.length,4);
 pressureSheet({cubic:endCalls,staticCache:true});assert.equal(endCalls.length,4);
 assert.equal(read().calls,0);
 // Oversized source strings and many distinct small curves cannot pin old geometry.
 for(const suffix of ['a','b']){
  const large=shape+' '.repeat(145000)+(suffix==='a'?'':' ');
  assert.equal(read({d:large}).calls,81);
 }
 assert.equal(read().calls,81);
 for(let i=0;i<161;i++)read({d:'M 12 10 c 4 0 '+(30+i)+' 8 50 0'});
 assert.equal(read().calls,81);
});
test('printed PRP pipe identifiers need source handles, including placeholders and N2',async()=>{
 const items=[cad('near','LINE','AS_PIPE'),cad('actual','LINE','AS_PIPE')];
 for(const [handle,text] of [['number','1"-N2-38051-A2AG'],['draft','X"-WS-40021 -A0GZ'],['spec','1"BS2CSI']]){
  items.push(cad(handle,'TEXT','AS_LAB',{texts:[text],bounds:[4,2,2,0]}))
 }
 const paths=new Map([['near',[stroke('M 1 2 l 8 0',1,2,8,0)]],['actual',[stroke('M 1 9 l 8 0',1,9,8,0)]]]);
 const objects=scene.assemble({platform:'PRP',items},paths,frame);
 assert.equal(objects.get('number').linked.length,0);assert.equal(objects.get('draft').sourcePipeLabel,true);
 assert.equal(scene.prpPipeNumber({entity:'TEXT',texts:['1″–N2–38051–A2AG']}),'1″–N2–38051–A2AG');
 assert.equal(scene.prpPipeNumber(items.at(-1)),undefined);assert.equal(objects.get('near').lineTags,undefined);
 const proof=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/prp-pipe-links.js'));
 const {applyLinks,localPipe}=await import('data:text/javascript;base64,'+proof.toString('base64'));
 applyLinks({labels:{number:{text:'1"-N2-38051-A2AG',segment:'actual'},draft:{text:'X"-WS-40021 -A0GZ',segment:null}},segments:{actual:['number']},geometry:{actual:{points:[[0,0],[2,0]]}}},objects);
 assert.deepEqual([...objects.get('number').linked],['actual']);assert.equal(objects.get('actual').label,'1"-N2-38051-A2AG');
 assert.equal(objects.get('near').lineTags,undefined);assert.equal(objects.get('draft').linked.length,0);
 assert.deepEqual(localPipe('actual','1"-N2-38051-A2AG',[[0,0],[2,0],[2,1]]).paths,[[[-5,1,2.5],[5,1,2.5],[5,1,-2.5]]]);
});
