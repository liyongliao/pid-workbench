const test=require('node:test');
const assert=require('node:assert/strict');
const {decode,selection}=require('../cad-workbench/static/pid-legend.js');

const catalog={
 classes:{D10:'Class 600 RF'},valves:{2:'球阀'},ends:{R:'突面',Z:'承插焊',S:'螺纹'},
 special:{F:'全通径',R:'缩径'},service:{WF:'消防水'},systems:{1:'井口及管汇'},insulation:{PP:'人员防护'},
 newService:{WF:'淡水'},newSystems:{10:'井口'},ratings:{G:'Class 2500'},materials:{SI:'S31803'},
 allowance:{0:'0 mm'},requirements:{Z:'无特殊要求'},newInsulation:{H:'保温',T:'电伴热'},
 manualService:{WF:'淡水'},manualSystems:{10:'井口'},manualRatings:{E:'Class 900'},
 manualMaterials:{'5A':'双相不锈钢'},manualRequirements:{Z:'无特殊要求'}
};
test('阀门按字段位置解释端面、特殊型式及异端连接',()=>{
 const fields=decode('15D10-2R',catalog).fields;
 assert.deepEqual(fields.map(f=>f.code),['15','D10','2','R']);
 assert.equal(fields.at(-1).meaning,'突面');
 assert.equal(decode('15D10-2RR',catalog).fields.at(-1).meaning,'缩径');
 const mixed=decode('1 1/2"D10-2ZFOS',catalog).fields;
 assert.equal(mixed[0].meaning,'公称管径 1 1/2 英寸');
 assert.deepEqual(mixed.slice(-3).map(f=>f.meaning),['承插焊','全通径','螺纹']);
 assert.match(decode('15D10B-2R',catalog).fields[1].meaning,/未列/);
 assert.equal(decode('2"10-2R',catalog),null);
});
test('阀门旁的独立规格保留原代号，图例只解释已核实的字段',()=>{
 const raw='4"BE8EJFI';
 const record={kind:'阀门',title:'球阀',labels:[{text:raw},{text:'FB'}]};
 assert.deepEqual(selection({attributes:[]},{kind:'阀门'},record).tags,[raw]);
 assert.deepEqual(decode('4"',catalog).fields,[{name:'公称尺寸',code:'4"',meaning:'公称管径 4 英寸'}]);
 const fields=decode(raw,catalog).fields;
 assert.deepEqual(fields.map(f=>f.code),['4"','BE8EJFI']);
 assert.match(fields[1].meaning,/未核实/);
 assert.equal(decode('FB',catalog).fields[0].meaning,'FULL BORE · 全通径');
});
test('管线编号结构选取对应版本，同一代码按本版查表',()=>{
 const old=decode('200-WF-1-001-D10-PP',catalog);
 assert.equal(old.fields[1].meaning,'消防水');assert.equal(old.fields[3].code,'001');
 const current=decode('10" - WF - 10 001 - G1SI0Z - HT40',catalog);
 assert.equal(current.source,'new');assert.equal(current.fields[1].meaning,'淡水');assert.equal(current.fields.at(-1).meaning,'40 ℃');
 const manual=decode('6"-WF-10108-E5AZ',catalog);
 assert.equal(manual.source,'manual');assert.equal(manual.fields[5].meaning,'双相不锈钢');
});
test('图元优先使用自身 CAD 属性，管段保留所有候选编号',()=>{
 assert.deepEqual(selection({tag:'other',attributes:[{key:'VA_TAG',value:'15D10-2R'}]},{kind:'阀门'}).tags,['15D10-2R']);
 assert.deepEqual(selection({attributes:[]},{kind:'管线',lineTags:['a','b','a']}).tags,['a','b']);
 assert.deepEqual(selection({attributes:[]},{kind:'管线',label:'附近编号'}).tags,[]);
 assert.equal(selection({attributes:[]},{kind:'设备'}),null);
});

test('tagged valves retain independent source size and bore markings',()=>{
 const entry=selection({attributes:[{key:'VA_TAG',value:'SDV-1100'}]},null,
  {kind:'阀门',title:'阀门',labels:[{text:'4"'},{text:'FB'},{text:'4"'}]});
 assert.deepEqual(entry.tags,['SDV-1100']);
 assert.deepEqual(entry.marks,['4"','FB']);
});

test('PRP 查阅使用盖章图例，并将字母规格的图纸实例与逐位解码分开',()=>{
 const project={...catalog,classes:{D10:'PRP 等级'},marks:{FC:'故障关'},functions:{SDV:'关断阀'},
  compact:{CB8ERW:{count:3,examples:[{drawing:'d080',handle:'EA42'}],types:['止回阀']}}};
 const c={...catalog,platforms:{PRP:project}};
 assert.equal(decode('15D10-2R',c,'PRP').fields[1].meaning,'PRP 等级');
 assert.equal(decode('FB',c,'PRP').source,'prp');
 assert.match(decode('FB',c,'PRP').fields[0].meaning,/未列/);
 assert.equal(decode('FC',c,'PRP').fields[0].meaning,'故障关');
 const spec=decode('2″ CB8ERW',c,'PRP');
 assert.deepEqual(spec.fields.map(f=>f.code),['2"','CB8ERW','CB8ERW']);
 assert.equal(spec.count,3);assert.equal(decode('CB8ERW',c,'PRP').examples[0].handle,'EA42');
 assert.equal(decode('SDV-2501A',c,'PRP').page,1);
 assert.equal(decode('FB',catalog,'PRP'),null);
});
test('分段阀位号与旁注点击归属同一阀体，独立规格可按原图查阅',()=>{
 const body={kind:'阀门',title:'开关阀',tag:'SDV-2501A',labels:[
  {handle:'46E5',text:'SDV',role:'function'},{handle:'46E6',text:'2501',role:'loop'},
  {handle:'46E7',text:'A',role:'suffix'},{handle:'46E8',text:'FC',role:'state'},
  {handle:'EE97',text:'20"',role:'spec'}]};
 assert.deepEqual(selection({},null,body,'46E6').tags,['SDV-2501A']);
 assert.deepEqual(selection({},null,body,'46E7').marks,['FC','20"']);
 assert.equal(selection({},null,body,'46E5').focus,'SDV-2501A');
 assert.equal(selection({},null,body,'46E8').focus,'FC');
 assert.deepEqual(selection({entity:'MTEXT',texts:['FB']},null,null),{tags:['FB'],kind:'原图标注'});
 assert.equal(selection({entity:'TEXT',texts:['2501']},null,null),null);
});

test('PRP matches full-width inputs and drills into codes for the requested recorded size',()=>{
 const {normalize,sizeSpecs}=require('../cad-workbench/static/pid-legend.js');
 const book={compact:{BE8EJFI:{count:24,types:['球阀'],sizes:{'4"':{count:8},'6"':{count:16}}},
  BS8EMI:{count:3,types:['球阀'],sizes:{'3/4"':{count:3}}}}};
 const c={platforms:{PRP:book}};
 assert.equal(decode('４″ＢＥ８ＥＪＦＩ',c,'PRP').count,8);
 assert.equal(normalize('1½″'),'1 1/2"');assert.equal(normalize('１－１／２ 吋'),'1 1/2"');
 assert.deepEqual(sizeSpecs('４寸ＢＥ８',book).map(i=>[i.label,i.count]),[['4"BE8EJFI',8]]);
 assert.deepEqual(sizeSpecs('３／４″',book).map(i=>i.code),['BS8EMI']);
 assert.equal(sizeSpecs('６″ＢＥ８ＥＪＦＩ',book),null);assert.deepEqual(sizeSpecs('８″',book),[]);
});
test('engineering annotations retain order, gauge reference, and unresolved sizes',()=>{
 const c={platforms:{PRP:{}}};
 assert.deepEqual(decode('12″×16″',c,'PRP').fields.map(f=>f.code),['12"','16"']);
 for(const label of ['300lb','SIZE: HOLD 1','(FIRE)','SP: 950kPaG'])assert.equal(decode(label,c,'PRP').source,'drawing');
 assert.equal(decode('SP: 950kPaG',c,'PRP').fields[0].meaning,'原图标为表压');
 assert.equal(decode('SP: 50kPa',c,'PRP').fields[0].meaning,'原图给出的压力');
 assert.equal(decode('4"×8"',catalog,'CEPD'),null);
 assert.equal(decode('SP: HOLD1',c,'PRP').fields[0].name,'设定值');
 assert.equal(decode('SP: 38°C',c,'PRP').fields[0].code,'38 °C');
 assert.deepEqual(decode('SIZE: 1"X2" SP: 1380 kPaG (FIRE)',c,'PRP').fields.map(f=>f.code),['1"','2"','1380 kPaG','(FIRE)']);
 assert.equal(require('../cad-workbench/static/pid-legend.js').isAnnotation('SIZE: 4"X6"'),true);
 const record={kind:'保护元件',title:'爆破片',tag:'PSE-2501A',labels:[{text:'(FIRE)',role:'condition',sourceRole:'XIA',association:'CAD 双向句柄',handle:'B'}]};
 const choice=selection({block:'RDISK-C'},null,record,'B');
 assert.equal(choice.focus,'(FIRE)');assert.deepEqual([...choice.sourceRoles.get('(FIRE)')],['XIA']);assert.equal(choice.symbol,'爆破片');
});
test('a generic cylinder-operated CAD symbol retains both published variants',()=>{
 const {symbolMatch}=require('../cad-workbench/static/pid-legend.js');
 const types=['Single acting (spring opposed) cylinder operated valve','Double acting cylinder operated valve'];
 const book={symbols:{[types[0]]:'单作用弹簧复位气缸阀',[types[1]]:'双作用气缸阀','Pressure safety valve (spring operated)':'弹簧式压力安全阀'}};
 assert.deepEqual(symbolMatch({symbol:'开关阀',block:'asdv2-c'},book).symbols,types);
 assert.equal(symbolMatch({symbol:'开关阀',block:'asdv2-c'},book).comparison,true);
 assert.equal(symbolMatch({symbol:'开关阀',block:'unknown'},book),null);
 assert.deepEqual(symbolMatch({symbol:'安全阀',block:'apsv1-c'},book).symbols,['Pressure safety valve (spring operated)']);
});

test('SC sample connections use only the two PRP source pages and preserve unverified numeric suffixes',()=>{
 const sample={code:'SC',meaning:'取样接口',english:'SAMPLE CONNECTION',labels:['SC1','SC2'],pages:[1,3],suffixNote:'数字待核'};
 const c={...catalog,platforms:{PRP:{sampleConnection:sample}}};
 for(const raw of ['SC','SC1','SC2','ＳＣ１']){
  const entry=decode(raw,c,'PRP');
  assert.deepEqual(entry.pages,[1,3]);assert.equal(entry.fields[0].meaning,'SAMPLE CONNECTION · 取样接口');
  assert.equal(entry.fields.length,raw==='SC'?1:2);
  if(raw!=='SC')assert.equal(entry.fields[1].meaning,'数字待核');
 }
 for(const raw of ['SC3','SC01','CC-C','SC-C','PSC1-C','SC-1','1"SC1'])
  assert.notEqual(decode(raw,c,'PRP')?.title,'取样接口标注',raw);
 assert.equal(decode('SC1',c,'CEPD'),null);
 assert.equal(decode('SC1',{platforms:{PRP:{}}},'PRP'),null);
 const text={entity:'TEXT',texts:['SC2']};
 assert.deepEqual(selection(text,null,null,null,'PRP'),{tags:['SC2'],kind:'原图标注'});
 assert.equal(selection(text,null,null,null,'CEPD'),null);
});

test('decimal inch lookup is exact and retains raw drawing tags and non-inch quantities',()=>{
 const legend=require('../cad-workbench/static/pid-legend.js');
 const book={compact:{BS2CSI:{count:5,sizes:{'1/2"':{count:2},'3/4"':{count:3}}}},symbols:{}};
 const c={...catalog,platforms:{PRP:book}};
 for(const q of ['0.5英寸',".50''",'０．５＂','1/2 in.','½″']){
  assert.equal(legend.isSize(q),true);assert.equal(legend.normalize(q),'1/2"');
  assert.equal(legend.sizeSpecs(q,book)[0].count,2);
  assert.equal(legend.decode(q,c,'PRP').markKind,'尺寸');
 }
 assert.deepEqual(legend.sizeSpecs('0.3英寸',book),[]);
 assert.equal(legend.decode('.3"BS2CSI',c,'PRP').count,0);
 assert.equal(legend.normalize('0.333333″'),'333333/1000000"');
 assert.equal(legend.normalize('11/2"'),'5 1/2"');
 assert.equal(legend.normalize('1.5"-IA-SS-01'),'1.5"-IA-SS-01');
 assert.equal(legend.normalize('SIZE: .5"×1.5"'),'SIZE: 1/2"X1 1/2"');
 for(const q of ['0.5′','1/0"','0.5','SP: 0.5 kPaG'])assert.equal(legend.isSize(q),false);
 assert.equal(legend.decode('1/0"',c,'PRP'),null);
 assert.equal(legend.decode('HH: -0.3 °C',c,'PRP').fields[1].code,'-0.3 °C');
 assert.deepEqual(legend.selection({entity:'TEXT',texts:['0.50"BS2CSI']},null,null,null,'PRP').tags,['0.50"BS2CSI']);
});

test('PRP 原编号保留级别及前导零，分支仪表和未编号待定项可查',()=>{
 const c={platforms:{PRP:{service:{DC:'闭式排放'},classes:{},insulation:{}}}};
 const line=decode('3/4"-DC-06054-B5AZ',c,'PRP');
 assert.deepEqual(line.fields.map(f=>f.code),['3/4"','DC','06054','B5AZ']);
 assert.equal(line.fields[1].meaning,'闭式排放');
 assert.equal(decode('X"-N2-66054-B5AZ',c,'PRP').fields[0].meaning,'原图尺寸待定');
 assert.equal(decode('LCP-3702A/B',c,'PRP').fields.at(-1).code,'3702A/B');
 assert.equal(decode('SIZE: HOLD',c,'PRP').fields[0].code,'HOLD');
 assert.equal(decode('SIZE: HOLD?',c,'PRP'),null);
});

test('PRP 圆内已拼成的位号与双向取样标注可直接查图例',()=>{
 const item={entity:'INSERT',block:'SC-C'};
 assert.deepEqual(selection(item,null,{kind:'仪表',title:'PIT-4010C',labels:[]},'1','PRP').tags,['PIT-4010C']);
 assert.equal(selection(item,null,{kind:'仪表',title:'仪表',labels:[]},'1','PRP'),null);
 const field={handle:'B',text:'SC1',sourceRole:'XVT',association:'CAD 双向句柄'};
 const choice=selection(item,null,{kind:'CAD 符号',title:'未判型符号',labels:[field]},'B','PRP');
 assert.equal(choice.kind,'取样接口');assert.deepEqual(choice.tags,['SC1']);
 assert.ok(choice.attribution.get('SC1').has('CAD 双向句柄'));
});

test('平台采用所选标准，默认旧 ASME；PRP 专用表支持多位阀体及叠加特征',()=>{
 const modern='10"-WF-10001-G1SI0Z';
 assert.equal(decode(modern,catalog,'WHPB'),null);
 assert.equal(decode(modern,catalog,'WHPB','new').source,'new');
 assert.equal(decode('15D10-2R',catalog,'WHPB','new'),null);
 const fields={'阀门类型':{B:'球阀'},'压力':{E:'等级'},'阀体材料':{'10':'超级双相不锈钢'},'内件':{E:'双相不锈钢'},'连接方式':{J:'RTJ'},'特征':{F:'通径',I:'防火'}};
 const c={...catalog,platforms:{PRP:{valveNumberFields:fields}}};
 const result=decode('4"BE10EJFI',c,'PRP');
 assert.equal(result.source,'valve-number');
 assert.deepEqual(result.fields.slice(2).map(f=>f.meaning),['球阀','等级','超级双相不锈钢','双相不锈钢','环连接面法兰（RTJ）','通径','防火']);
 assert.equal(decode('4"BE10EJFI',c,'WHPB'),null);
 const unlisted=decode('BA1CRF1',c,'PRP').fields;
 assert.equal(unlisted.find(f=>f.name==='阀门类型').meaning,'球阀');
 assert.match(unlisted.at(-1).meaning,/未列/);
});

test('PRP 编号表的连接方式翻译保留缩写及两端的连接含义',()=>{
 const c={platforms:{PRP:{valveNumberFields:{'连接方式':{R:'RF',F:'FF',X:'SW',B:'BW×NPT',N:'RTJ×NPT',M:'特殊连接，见原表备注 1'}}}}};
 for(const [code,meaning] of Object.entries({
  R:'突面法兰（RF）',F:'平面法兰（FF）',X:'承插焊（SW）',
  B:'对焊 × 美制管螺纹（BW × NPT）',N:'环连接面法兰 × 美制管螺纹（RTJ × NPT）',
  M:'特殊连接，见原表备注 1'
 })){
  const result=decode('3"BA1C'+code,c,'PRP', 'prp');
  assert.deepEqual(result.fields.find(f=>f.name==='连接方式'),{name:'连接方式',code,meaning});
 }
});
