const LegendPanel=(()=>{
 const base='/project-legends/';
 const books={old:'旧 ASME 图例',new:'新项目图例 REV0',manual:'人工汉化 PDF',prp:'PRP 盖章图例','valve-number':'海油阀门命名编号对照表'};
 const standard=p=>S.capabilities?.legendStandards?.[p]||'old';
 const pageTitles={
  old:['编号、介质与管道等级','设备符号','仪表工艺连接'],
  new:['管线编号与材料等级','阀门、管件及设备','仪表符号与识别字母','仪表典型连接'],
  manual:['管线、设备及缩写','阀门、管件及设备','仪表与逻辑符号','仪表工艺连接']
 };
 const groups=[
  ['旧 ASME · 阀门型式','valves'],['旧 ASME · 端部连接','ends'],['旧 ASME · 特殊型式','special'],
  ['旧 ASME · 管道等级','classes'],['旧 ASME · 介质','service'],['旧 ASME · 系统','systems'],['旧 ASME · 绝热','insulation'],
  ['新项目 · 介质','newService'],['新项目 · 系统','newSystems'],['新项目 · 压力等级','ratings'],['新项目 · 材料','materials'],
  ['新项目 · 裕量','allowance'],['新项目 · 特殊要求','requirements'],['新项目 · 绝热与伴热','newInsulation'],
  ['人工汉化版 · 材料及明细','manualMaterials'],['人工汉化版 · 特殊要求','manualRequirements'],
  ['人工汉化版 · 压力等级','manualRatings'],['人工汉化版 · 介质','manualService'],['人工汉化版 · 系统','manualSystems'],
  ['设备符号','equipmentSymbols'],['仪表及连接','connections'],['阀门功能位号','functions'],['中英文阀门符号','symbols']
 ];
 let pending,bookRevision;
 function catalog(){
  const revision=S.capabilities?.legendRevision;
  if(!pending||revision!==bookRevision){
   bookRevision=revision;
   const request=api(base+'catalog.json').catch(e=>{if(pending===request)pending=null;throw e});
   pending=request;
  }
  return pending;
 }
 function pageLink(book,page,label){
  return '<a href="'+base+book+'.pdf#page='+page+'" target="_blank" rel="noopener">'+esc(label)+'</a>';
 }
 function symbol(type){
  if(!/^[1-7]$/.test(type||''))return '';
  return '<span class="legend-symbol legend-v'+type+'" title="人工汉化 PDF 第 2 页对应阀型示例" role="img" aria-label="阀型示例"></span>';
 }
 const prpGroups=[['阀门型式','valves'],['端部连接','ends'],['特殊型式','special'],['管道等级','classes'],['介质','service'],['系统','systems'],['绝热','insulation'],['图纸标注','marks'],['功能代号','functions'],['阀门与保护元件图符','symbols'],['管件图符','fittingSymbols']];
 function projectSymbol(book,code){
  const url=book?.symbolImages?.[code];
  return url?.startsWith('data:image/png;base64,')?'<img class="prp-legend-symbol" alt="'+esc(book.symbols[code]+' · PRP 盖章图例原符号')+'" src="'+url+'">':''
 }
 function result(data,project,fields,caption){
  const type=fields.find(f=>['阀门型式','阀门类型'].includes(f.name));
  const name=type?.meaning&&!type.meaning.includes('未列')?type.meaning:data.title;
  const glyph=type&&(data.source==='old'?symbol(type.code):projectSymbol(project,Object.keys(project?.symbols||{}).find(k=>project.symbols[k]===name)));
  const fieldRows=fields.map(f=>'<div><dt>'+esc(f.name)+'</dt><dd><b>'+esc(f.code)+'</b> '+esc(f.meaning)+'</dd></div>').join('');
  return '<section class="legend-result"><div class="legend-summary"><strong>'+esc(caption||name)+'</strong>'+(glyph||'')+'</div><dl>'+fieldRows+'</dl>'+(data.note?'<p>'+esc(data.note)+'</p>':'')+'</section>';
 }
 function explanations(values,book,platform,heading){
  const selected=standard(platform),project=selected==='prp'?book.platforms?.PRP:null;
  const entries=[],links=new Map();
  for(const raw of values){
   const data=PidLegend.decode(raw,book,platform,selected);
   if(!data)continue;
   const fields=data.fields.filter(f=>f.name!=='同号图形'&&(f.name!=='原图代号'||data.source!=='valve-number'));
   if(!fields.length)continue;
   entries.push({raw,data,fields});
   if(data.source!=='drawing'){
    const page=data.page||1,original=project?.pages?.find(p=>p.page===page);
    const label=books[data.source]+' · '+(data.source==='prp'&&original?'原册第 '+original.originalPage+' 页':'第 '+page+' 张');
    links.set(data.source+page,pageLink(data.source,page,label+' ↗'));
   }
  }
  const rows=entries.filter(entry=>!PidLegend.isSize(entry.raw)||!entries.some(other=>
   other!==entry&&other.fields.length>1&&other.fields.some(f=>f.name==='公称尺寸'&&f.code===entry.fields[0].code)));
  const title=PidLegend.normalize(heading);
  return rows.map(e=>result(e.data,project,e.fields,rows.length>1&&PidLegend.normalize(e.raw)!==title?e.raw:null)).join('')+
   [...links.values()].join('　');
 }
 async function detail(host,choice){
  if(!host||!choice)return;
  const platform=S.drawing.platform,values=[...new Map([choice.focus,...choice.tags,...(choice.marks||[])].filter(Boolean).map(raw=>[PidLegend.normalize(raw),raw])).values()];
  const initial=choice.focus||values[0]||choice.symbol||'';
  try{
   const book=await catalog();if(!host.isConnected)return;
   const heading=host.parentElement.querySelector('.object-tag')?.textContent;
   let html=explanations(values,book,platform,heading);
   if(!html&&choice.symbol&&standard(platform)==='prp'){
    const project=book.platforms?.PRP;
    const match=Object.entries(project?.symbols||{}).find(([,name])=>name===choice.symbol);
    if(match)html='<div class="legend-summary"><strong>'+esc(match[1])+'</strong>'+projectSymbol(project,match[0])+'</div>';
   }
   if(!html){host.replaceChildren();return}
   host.innerHTML='<div class="legend-heading"><h3>图例释义</h3><button type="button">查图例</button></div>'+html;
   host.querySelector('button').onclick=()=>open(initial,platform);
  }catch{if(host.isConnected){host.innerHTML='<button type="button">重新载入图例释义</button>';host.firstChild.onclick=()=>detail(host,choice)}}
 }
 function glossary(c,q,platform){
  const chosen=standard(platform),prp=chosen==='prp',book=prp?c.platforms?.PRP:c;
  if(!book)return '<p>PRP 图例资料未载入。</p>';
  const norm=PidLegend.normalize(q),words=norm.replace(/[\s-]/g,'');let matches=0;
  const includes=value=>{
   const text=PidLegend.normalize(value);return text.includes(norm)||(words&&text.replace(/[\s-]/g,'').includes(words))
  };
  const fields=Object.keys(book.valveNumberFields||{}).map(name=>['阀门编号 · '+name,name]);
  const html=(prp?[...fields,...prpGroups]:groups.filter(([name,key])=>chosen==='old'?(name.startsWith('旧 ASME')||['equipmentSymbols','connections'].includes(key)):chosen==='new'?(name.startsWith('新项目')||key==='functions'):name.startsWith('人工汉化版')||key==='symbols')).map(([name,key])=>{
   const figures=prp&&(key==='symbols'||key==='fittingSymbols');
   const table=(figures?book.symbols:(book.valveNumberFields?.[key]||book[key]))||{};
   const entries=Object.entries(table).map(([code,label])=>[code,key==='连接方式'?PidLegend.connectionMeaning(label):label]).filter(([code,label])=>
    (!figures||(book.symbolGroups?.[code]==='管件')===(key==='fittingSymbols'))&&(!q||[code,label,name].some(includes)));
   matches+=entries.length;
   if(!entries.length)return '';
   return '<details'+(q?' open':'')+'><summary>'+esc(name)+' <small>'+entries.length+'</small></summary><dl>'+
    entries.map(([code,label])=>{
     return '<div><dt>'+esc(code)+'</dt><dd>'+esc(label)+(figures?projectSymbol(book,code):'')+'</dd></div>';
    }).join('')+'</dl></details>';
  }).join('');
  return matches?html:'<p>当前图例未收录此项。</p>';
 }
 function sources(c,platform){
  if(standard(platform)==='prp'){
   const book=c.platforms?.PRP;if(!book)return '<p>PRP 图例资料未载入。</p>';
   return '<section><h3>'+esc(book.title)+'</h3>'+ (book.valveNumberFields?pageLink('valve-number',1,'海油阀门命名编号对照表 ↗'):'')+'<div class="legend-pages">'+book.pages.map(p=>pageLink('prp',p.page,p.drawing+' · '+p.title+' · 原册第 '+p.originalPage+' 页 ↗')).join('')+'</div></section>'
  }
  return Object.entries(pageTitles).filter(([key])=>key===standard(platform)).map(([key,titles])=>'<section><h3>'+books[key]+'</h3><div class="legend-pages">'+titles.map((v,i)=>pageLink(key,i+1,(i+1)+' · '+v+' ↗')).join('')+'</div></section>').join('');
 }
 async function open(initial='',platform=S.drawing?.platform||S.platform){
  modal([platform,books[standard(platform)]].filter(Boolean).join(' · '),
   '<div id="legendGuide" class="legend-guide"><div class="legend-nav"><button type="button" data-mode="lookup" aria-pressed="true">编号与符号</button><button type="button" data-mode="source" aria-pressed="false">图例原页</button></div><label><span class="legend-search-label">查编号、符号或中文名称</span><input type="search"></label><div data-body aria-live="polite"></div></div>');
  const guide=$('#legendGuide'),input=guide.querySelector('input'),body=guide.querySelector('[data-body]');
  let mode='lookup',book;
  input.value=initial;
  function draw(){
   if(!book)return;
   const q=input.value.trim();
   body.innerHTML=mode==='source'?sources(book,platform):(q&&explanations([q],book,platform)||glossary(book,q,platform));
  }
  guide.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>{
   mode=button.dataset.mode;input.closest('label').hidden=mode!=='lookup';
   guide.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
   draw();
  });
  input.oninput=draw;if(!initial)input.focus();
  async function read(){
   body.textContent='正在读取图例…';
   try{book=await catalog();if(guide.isConnected)draw()}
   catch{body.innerHTML='<button type="button">重新载入图例</button>';body.firstChild.onclick=read}
  }
  await read();
 }
 return {open,detail,invalidate:()=>{pending=null}};
})();
