const test=require('node:test');
const assert=require('node:assert/strict');
const {infer,addFiles,transfer}=require('../cad-workbench/static/drawing-import.js');

test('prefills full drawing numbers and platforms using the supplied filename',()=>{
 assert.deepEqual(infer('MD(DD)-DWG-PRP-PR-2501 FILTER SCRUBBER A REV10.dwg'),{code:'MD(DD)-DWG-PRP-PR-2501',platform:'PRP',title:'FILTER SCRUBBER A REV10'});
 assert.equal(infer('自定义电机房.dwg').title,'自定义电机房');
 assert.equal(infer('WHPF-PR-4602(2) 管线.dwg').code,'WHPF-PR-4602(2)');
});

test('matches a filename alias to a platform offered by this library and retains the printed drawing number',()=>{
 const file={name:'MD-DWG-WPE-PR-4010 生产气.dwg',size:40},rows=[];
 addFiles(rows,[file],{aliases:{WPE:'WHPE'}});
 assert.equal(rows[0].platform,'WHPE');
 assert.equal(rows[0].code,'MD-DWG-WPE-PR-4010');
 assert.equal(infer(file.name).platform,'WPE');
 assert.equal(infer('CEP-PR-1001 总图.dwg',{WPE:'WHPE'}).platform,'CEP');
});

test('limits parallel sends, continues on one failure and retries just failed files with the same request ID',async()=>{
 const files=Array.from({length:6},(_,i)=>({name:'PRP-PR-100'+i+'.dwg',lastModified:9,size:20}));
 const rows=[];assert.deepEqual(addFiles(rows,files),[]);
 const received=[];let active=0,peak=0;
 await transfer(rows,async(row,progress)=>{
  active++;peak=Math.max(active,peak);try{
   await new Promise(resolve=>setTimeout(resolve,4));progress(18);
   if(row.file===files[2])throw Error('短暂中断');received.push(row.file.name);return {id:'j'+row.code};
  }finally{active--}
 },3,()=>{});
 assert.equal(peak,3);assert.equal(received.length,5);const retryId=rows[2].requestId;
 await transfer(rows,async(row)=>{assert.equal(row.requestId,retryId);received.push(row.file.name);return {id:'retry'}},3,()=>{});
 assert.equal(received.length,6);assert.equal(rows.filter(r=>r.phase==='accepted').length,6);
});

test('rejects wrong type and oversize DWGs, preserves distinct inputs with equal metadata',()=>{
 const one={name:'A-1 drawing.dwg',size:25,lastModified:120},other={...one},rows=[];
 assert.equal(addFiles(rows,[one,one,other,{name:'a.pdf',size:10},{name:'x.dwg',size:64*1024**2+1}],{platform:'试验区'}).length,2);
 assert.equal(rows.length,2);assert.equal(rows[0].platform,'试验区');assert.notEqual(rows[0].requestId,rows[1].requestId);
});

test('checks the same minimum DWG header size as the upload endpoint',()=>{
 const rows=[];
 const files=[1,5,6].map(size=>({name:'sample-'+size+'.dwg',size}));
 assert.equal(addFiles(rows,files).length,2);
 assert.deepEqual(rows.map(row=>row.file.size),[6]);
});

test('keeps confirmed duplicates out of retries and the list of new background jobs',async()=>{
 const rows=[];
 addFiles(rows,['new','existing','queued','retry'].map(name=>({name:name+'.dwg',size:80})));
 const responses=[{id:'job-one'},{duplicate:'present'},{duplicate:'processing'}];
 await transfer(rows,async row=>{
  if(row===rows[3])throw Error('中断');
  return responses[rows.indexOf(row)];
 },3,()=>{});
 assert.deepEqual(rows.map(row=>[row.phase,row.job,row.duplicate]),[
  ['accepted','job-one',undefined],['accepted',undefined,'present'],
  ['accepted',undefined,'processing'],['failed',undefined,undefined]
 ]);
 await transfer(rows,async row=>{assert.equal(row,rows[3]);return {id:'job-two'}},3,()=>{});
 assert.deepEqual(rows.map(r=>r.job).filter(Boolean),['job-one','job-two']);
});
