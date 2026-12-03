const test=require('node:test'),assert=require('node:assert/strict');
const {decode,instrumentParameter,selection}=require('../cad-workbench/static/pid-legend.js');

test('instrument readings retain literal field order, unit, signed reading and blank or HOLD status',()=>{
 for(const [raw,key,last] of [['HH: 1050 kPa(G)','HH:1050KPAG','表压'],['H: 1050kPa','H:1050KPA','未标注'],
  ['REF:0mm','REF:0MM','长度'],['H: −40°C','H:-40°C','温度'],['ON: HOLD 04','ON:HOLD04','待定'],['OFF:','OFF:','未填写']]){
  const result=decode(raw,{},'PRP');assert.equal(result.source,'drawing');assert.equal(result.key,key);
  assert.deepEqual(result.fields.map(f=>f.name),['图纸字段','原图值']);
  assert.equal(result.fields[1].code,raw.split(':')[1].trim());assert.ok(result.fields[1].meaning.includes(last));
 }
 const mif=instrumentParameter(String.raw`H: 55\M+5A1E3C`);assert.equal(mif.fields[1].code,'55°C');assert.ok(mif.note.includes('CAD'));
 for(const raw of ['H: stop','BHH:1050kPaG','TO LL: -20mm','REF: 0 m extra'])assert.equal(instrumentParameter(raw),null);
 assert.equal(decode('HH: 1050kPaG',{},'CEPD'),null);
});
test('opening the original instrument field keeps the selected reading and bilateral source role',()=>{
 const labels=[{handle:'A',text:'H: 700kPaG',role:'instrumentParameter',sourceRole:'XIA',association:'CAD 双向句柄'},
  {handle:'B',text:'L: 500kPaG',role:'instrumentParameter',sourceRole:'XIA',association:'CAD 双向句柄'}];
 const item={handle:'I',entity:'INSERT',attributes:[]},record={kind:'仪表',title:'PIC-4001',tag:'PIC-4001',labels};
 const picked=selection(item,null,record,'B','PRP');
 assert.equal(picked.focus,labels[1].text);assert.deepEqual(picked.tags,['PIC-4001']);
 assert.deepEqual(picked.marks,labels.map(l=>l.text));assert.deepEqual([...picked.sourceRoles.get(labels[1].text)],['XIA']);
 const unowned=selection({entity:'TEXT',texts:['HH:'],attributes:[]},null,null,'C','PRP');
 assert.equal(unowned.kind,'仪表参数标注');assert.equal(unowned.symbol,undefined);
});
