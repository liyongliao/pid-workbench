const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const {readFileSync}=require('node:fs');
const program=readFileSync(require.resolve('../cad-workbench/static/print-sheets.js'),'utf8');

test('prepare waits for each vector page, reuses the exact print style, and resumes at a failed sheet',async()=>{
 const paint='stroke: #000; fill: none;';
 const path=(d,handle,layer,style)=>'<path d="'+d+'" data-handle="'+handle+'" data-layer="'+layer+'" style="'+style+'" />';
 const shape=path('M0 0 L10 10','F','LINE',paint), custom=path('M8 0 L9 9','B','LINE','fill: blue;');
 const source='<svg xmlns="http://www.w3.org/2000/svg" width="841mm" height="594mm" viewBox="0 0 1000 700">'+
  '<defs><style>.C1 {'+paint+'}</style></defs><g>'+path('M0 0 L500 350','A','BORD',paint)+shape+custom+'</g></svg>';
 const rows=['sheet-a','sheet-b','sheet-c'].map(id=>({id,code:id,title:id}));
 const elements=new Map(['#status','#retry','#print','main'].map(key=>[key,{children:[],append(child){this.children.push(child)}}]));
 const blobs=new Map(),calls=[],paperPaths=[];
 let printed=0;
 const document={
  body:{append(){},classList:{add(){}}},querySelector:key=>elements.get(key),
  createElementNS(ns){return {namespaceURI:ns,classList:{add(){}},setAttribute(key,value){
   this[key]=value;if(key==='viewBox')this.viewBox={baseVal:{x:0,y:0,width:1000,height:700}};
  },append(line){paperPaths.push(line.d)},remove(){}}},
  createElement(tag){assert.equal(tag,'article');return {append(img){this.img=img}}}
 };
 const fetch=async url=>{
  const id=url.split('/')[2];calls.push(id);
  return {ok:id!=='sheet-b'||calls.filter(x=>x===id).length>1,text:async()=>source};
 };
 const done=Promise.withResolvers();
 const status=elements.get('#status');
 Object.defineProperty(status,'textContent',{set(text){if(text.includes('无法读取'))done.resolve()}});
 vm.runInNewContext(program,{document,window:{print(){printed++}},location:{hash:'#job'},
  sessionStorage:{getItem:()=>JSON.stringify({rows,version:'original'})},fetch,Blob,AbortController,
  Image:class{async decode(){}},URL:{createObjectURL(blob){const id='blob:'+blobs.size;blobs.set(id,blob);return id}},
  cadSheetFrame:()=>[10,20,500,350]});
 await done.promise;
 assert.equal(elements.get('main').children.length,1);
 await elements.get('#retry').onclick();
 assert.deepEqual(calls,['sheet-a','sheet-b','sheet-b','sheet-c']);
 assert.deepEqual(paperPaths,['M0 0 L500 350','M0 0 L500 350','M0 0 L500 350']);
 assert.equal(printed,1);
 const pages=elements.get('main').children;
 assert.deepEqual(pages.map(page=>page.img.alt),rows.map(row=>row.id+' · '+row.id));
 const svg=await blobs.get(pages[0].img.src).text();
 assert.ok(svg.includes('viewBox="9 19 502 352"'));
 assert.ok(svg.includes('<path d="M0 0 L10 10" class="C1" />'));
 assert.ok(svg.includes(custom));
});
