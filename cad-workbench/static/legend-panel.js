const LegendPanel=(()=>{
 const base='/project-legends/';
 const books={old:'旧 ASME 图例',new:'新项目图例 REV0',manual:'人工汉化 PDF',prp:'PRP 盖章图例'};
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
 let pending,bookRevision,currentSpecs;
 function catalog(){
  const revision=S.capabilities?.legendRevision;
  if(!pending||revision!==bookRevision){
   bookRevision=revision;
   const request=api(base+'catalog.json').catch(e=>{if(pending===request)pending=null;throw e});
   pending=request;
  }
  return pending;
 }
 async function currentBook(book){
  const installed=book.platforms?.PRP;
  if(!installed)return book;
  const key=JSON.stringify([libraryUpdates.version,S.capabilities?.legendRevision]);
  if(currentSpecs?.key!==key){
   const request=api('/api/prp-specs').catch(error=>{if(currentSpecs?.request===request)currentSpecs=null;throw error});
   currentSpecs={key,request};
  }
  const counts=await currentSpecs.request;
  const compact={};
  for(const code of new Set([...Object.keys(installed.compact||{}),...Object.keys(counts)])){
   const review=installed.compact?.[code]||{},live=counts[code];
   const sizes=Object.fromEntries(Object.entries(live?.sizes||{}).map(([size,count])=>[size,{count}]));
   compact[code]={...review,count:live?.count||0,sizes,examples:[],typeExample:live?.hasExample?review.typeExample:null};
  }
  return {...book,platforms:{...book.platforms,PRP:{...installed,compact,currentCounts:true}}};
 }
 document.addEventListener('toggle',event=>{
  const section=event.target;
  if(section.matches?.('details[data-legend-symbol]'))LegendInstances.show(section,catalog);
 },true);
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
 function association(choice,raw){
  const sources=choice?.attribution?.get(raw);
  const roles=[...(choice?.sourceRoles?.get(raw)||[])],parts=[];
  for(const note of sources||[]){
   const basis=note.includes('源管段端点')?'管段端点匹配':/邻近|图面位置|失效|推断/.test(note)?'位置推断':'归属依据';
   parts.push(basis+' · '+note)
  }
  if(roles.length)parts.push('源字段 '+roles.join('、'));
  return parts.length?'<p class="legend-association">'+esc(parts.join(' · '))+'</p>':'';

 }
 function occurrences(raw,kind){
  if(!kind)return '';
  const title=kind==='原文'?'查找整条相同的原图标注':kind==='标注系列'?'查找本系列原图标注':kind==='标注'?'查找相同原图标注':kind==='仪表参数'?'查找相同字段和读数':'在 PRP 图纸中查同'+kind;
  return '<details class="legend-occurrences" data-find-valve-mark="'+esc(raw)+'" data-mark-kind="'+kind+'"><summary>'+title+'</summary><div data-occurrences aria-live="polite"></div></details>';
 }
 function result(data,raw,project,choice){
  const type=data.fields.find(f=>f.name==='阀门型式');
  const observed=data.observedTypes?.length===1&&data.typeExample?data.observedTypes[0]:null;
  const shape=project&&Object.keys(project.symbols||{}).find(k=>project.symbols[k]===(type?.meaning||observed));
  const link=e=>'<button class="details-link" data-open="'+esc(e.drawing)+'" data-handle="'+esc(e.handle)+'">'+esc(e.code)+' · '+esc(e.label||e.handle)+' ↗</button>';
  const exampleLinks=(data.examples||[]).map(link).join('');
  const valveCode=data.fields.some(f=>f.name==='原图代号');
  const liveKind=data.markKind==='仪表参数'?data.markKind:project&&(data.markKind||(valveCode?'规格':data.title==='功能位号'?'位号':'原文'));
  const sourceLinks=data.source==='drawing'?'':(data.pages||[data.page]).map(page=>{
   const entry=project?.pages?.find(r=>r.page===page);
   const title=data.source==='prp'?'PRP 盖章图例 · 原册第 '+(entry?.originalPage??page+3)+' 页'+(data.pages&&entry?' · '+entry.title:''):books[data.source]+' · 第 '+page+' 张';
   return pageLink(data.source,page,title+' ↗');
  }).join('　');
  return '<section class="legend-result"><div class="legend-summary"><strong>'+esc(raw)+'</strong><span>'+esc(data.title)+'</span>'+(data.source==='prp'?(observed&&choice?.symbol===observed?'':projectSymbol(project,shape)):symbol(type?.code))+'</div>'+association(choice,raw)+'<dl>'+
   data.fields.map(f=>'<div><dt>'+esc(f.name)+'</dt><dd><b>'+esc(f.code)+'</b><span>'+esc(f.meaning)+'</span>'+(f.name==='同号图形'&&data.typeExample?' '+link(data.typeExample):'')+'</dd></div>').join('')+
   '</dl>'+(data.note?'<p>'+esc(data.note)+'</p>':'')+sourceLinks+
   (data.source==='prp'&&valveCode?sourceNotes():'')+LegendInstances.link(project,shape)+occurrences(raw,liveKind)+(liveKind==='尺寸'?occurrences(raw,'原文'):'')+(!liveKind&&exampleLinks?'<details><summary>'+esc(data.scope||'同号原图示例')+' · '+esc(data.count)+' 处</summary><div class="legend-examples">'+exampleLinks+'</div></details>':'')+'</section>';
 }
 function sourceNotes(){
  const notes=S.drawing?.objectIndex?.legendNotes?.filter(note=>note.topic==='valveEnds'&&note.text&&note.handles?.length);
  if(!notes?.length)return '';
  return '<details class="legend-source-notes"><summary>本图端部连接说明</summary>'+notes.map(note=>
   '<p>'+esc(note.text)+'</p><button type="button" class="details-link" data-open="'+esc(S.drawing.id)+'" data-handle="'+esc(note.handles[0])+'">定位原图注释 ↗</button>'
  ).join('')+'</details>'
 }
 function drawingSymbol(host,item,title){
  const record=S.drawing.objectIndex?.objects?.[item.handle];
  const handles=item.entity==='CIRCLE'&&record?.kind==='阀门'
   ?record.members.filter(h=>h===item.handle||['LINE','LWPOLYLINE','HATCH','POLYLINE'].includes(S.itemsByHandle?.get(h)?.entity))
   :[item.handle];
  const paths=handles.flatMap(h=>S.pathsByHandle?.get(h)||[]).filter(p=>p.tagName.toLowerCase()==='path');
  if(!paths.length)return;
  const boxes=paths.map(p=>p.getBBox()),x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
  const w=Math.max(...boxes.map(b=>b.x+b.width))-x,h=Math.max(...boxes.map(b=>b.y+b.height))-y,pad=Math.max(w,h)*.12;
  if(!pad)return;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox',[x-pad,y-pad,w+2*pad,h+2*pad].join(' '));svg.setAttribute('aria-label','所选'+title+'的 CAD 原图符号');svg.setAttribute('role','img');
  for(const p of paths){const copy=p.cloneNode(false);copy.removeAttribute('id');copy.removeAttribute('data-handle');copy.classList.remove('linked-highlight');svg.append(copy)}
  const figure=document.createElement('figure'),caption=document.createElement('figcaption');figure.className='legend-source-shape';caption.textContent='原图符号 · '+title;
  figure.append(svg,caption);host.append(figure);
 }
 function candidateList(host,choice){
  if(!choice.candidates?.length)return;
  const group=document.createElement('section');group.className='legend-candidates';
  const title=document.createElement('h4');title.textContent='按图面位置找到的候选阀门';group.append(title);
  const note=document.createElement('p');note.textContent='位置推定 · '+[...new Set(choice.candidates.map(c=>c.association))].filter(Boolean).join('、')+'。规格保留在原图文字上。';group.append(note);
  const source=S.clickedHandle;
  if(CandidateComparison.available(source)){
   const compare=document.createElement('button');compare.type='button';compare.dataset.compareMark=source;
   compare.textContent='在图上对照';compare.onclick=()=>CandidateComparison.open(source);group.append(compare);
  }
  for(const candidate of choice.candidates){
   const o=S.drawing.objectIndex.objects[candidate.handle];if(!o)continue;
   const button=document.createElement('button');button.type='button';button.className='details-link';button.dataset.valveCandidate=candidate.handle;
   button.textContent='定位 '+(o.tag||o.title)+' · '+candidate.handle+' ↗';button.onclick=()=>selectItem(candidate.handle,true);group.append(button);
  }
  host.append(group);
  ReviewNotes.editor(group,S.drawing,source,choice.candidates);
 }
 async function detail(host,choice,item){
  if(!host||!choice)return;
  const platform=S.drawing.platform,values=[...new Set([choice.focus,...choice.tags,...(choice.marks||[])].filter(Boolean))];
  const initial=choice.focus||values[0]||choice.symbol||'';
  host.innerHTML='<div class="legend-heading"><h3>图例释义</h3><button type="button" data-guide>查图例</button></div><div data-symbol></div><div data-explanation aria-live="polite">正在读取图例…</div>';
  const body=host.querySelector('[data-explanation]');
  const symbolHost=host.querySelector('[data-symbol]');
  if(choice.marks&&item)drawingSymbol(symbolHost,item,choice.kind);
  candidateList(symbolHost,choice);
  const guideButton=host.querySelector('[data-guide]');
  guideButton.onclick=()=>open(initial,platform);
  try{
   const originalFields=platform==='PRP'&&values.some(v=>PidLegend.instrumentParameter(v));
   const c=await catalog().catch(error=>{if(originalFields)return {};throw error});if(!body.isConnected)return;
   const project=platform==='PRP'?c.platforms?.PRP:null;
   if(platform==='PRP'&&!project&&!originalFields){body.textContent='当前资料盘尚未载入 PRP 图例。';return}
   if(!choice.marks&&choice.kind==='管线'&&values.length>1){
    body.textContent='此管段关联多个编号，选择原图编号查阅。';
    const list=document.createElement('div');list.className='legend-examples';body.append(list);
    for(const raw of values){const b=document.createElement('button');b.type='button';b.className='details-link';b.textContent=raw;b.onclick=()=>open(raw,platform);list.append(b)}
    return
   }
   let info='';
   if(project){
    const match=PidLegend.symbolMatch(choice,project);
    if(choice.evidence&&!choice.candidates?.length)info+='<p class="legend-association">'+(['原图标注','仪表参数标注'].includes(choice.kind)?'标注来源':'型式来源')+' · '+esc(choice.evidence)+'</p>';
    if(match){
     if(!values.length&&!match.comparison&&match.symbols.length===1){
      const symbolName=project.symbols[match.symbols[0]];
      guideButton.title='查看盖章图例中的'+symbolName;
      guideButton.onclick=()=>open(symbolName,platform);
     }
     info+='<section class="legend-figures"><h4>'+(match.comparison?'同族图例 · 型式待核对':'盖章图例对照')+'</h4>'+
      (match.note?'<p>'+esc(match.note)+'</p>':'')+
      match.symbols.map(en=>'<figure>'+projectSymbol(project,en)+'<figcaption>'+esc(project.symbols[en])+'<small>'+esc(en)+'</small></figcaption></figure>'+LegendInstances.link(project,en)).join('')+
      pageLink('prp',1,'351-4-AA-GEN-001 · 原册第 4 页 ↗')+'</section>'
    }
   }else if(platform!=='PRP'){
    const matches=Object.entries(c.symbols||{}).filter(([en,zh])=>choice.symbol===zh||choice.symbol===en);
    if(matches.length)info='<p>'+matches.map(([en,zh])=>esc(en+' · '+zh)).join('、')+' · '+pageLink('manual',2,'符号原页 ↗')+'</p>'
   }
   if(choice.ambiguous&&!choice.candidates?.length)info+='<p class="legend-association">'+(choice.kind==='仪表参数标注'?'源记录未指向唯一仪表，当前选中参数原文。':'此处规格标注的阀门归属有歧义，当前选中原图文字。')+'</p>';
   if(!values.length&&!info)info='<p>'+esc(choice.marks?'此构件未关联到规格或位号。':'此管段未关联到唯一编号。')+'</p>';
   body.innerHTML=info+values.map(raw=>{
    const decoded=PidLegend.decode(raw,c,platform);
    if(!decoded&&platform==='PRP'&&['管线','管线标注'].includes(choice.kind)&&PidScene.prpPipeNumber({entity:'TEXT',texts:[raw]})){
     const note=PidLegend.normalize(raw).startsWith('X"')?' · 原图尺寸栏为 X，未给出数值':'';
     return '<p><strong>'+esc(raw)+'</strong> · 原图管线编号'+note+'</p>'+occurrences(raw,'原文')
    }
    return decoded?result(decoded,raw,project,choice):'<p><strong>'+esc(raw)+'</strong> · 原图标注，此处含义待核</p>'+association(choice,raw)+occurrences(raw,project?'原文':null);
   }).join('');
  }catch{body.textContent='图例资料暂未载入，可通过“查图例”重试。'}
 }
 function glossary(c,q,platform){
  const prp=platform==='PRP',book=prp?c.platforms?.PRP:c;
  if(!book)return '<p>PRP 图例资料未载入。</p>';
  const norm=PidLegend.normalize(q),words=norm.replace(/[\s-]/g,'');let matches=0;
  const includes=value=>{
   const text=PidLegend.normalize(value);return text.includes(norm)||(words&&text.replace(/[\s-]/g,'').includes(words))
  };
  const html=(prp?prpGroups:groups).map(([name,key])=>{
   const figures=prp&&(key==='symbols'||key==='fittingSymbols');
   const entries=Object.entries((figures?book.symbols:book[key])||{}).filter(([code,label])=>
    (!figures||(book.symbolGroups?.[code]==='管件')===(key==='fittingSymbols'))&&(!q||[code,label,name].some(includes)));
   matches+=entries.length;
   if(!entries.length)return '';
   return '<details'+(q?' open':'')+'><summary>'+esc(name)+' <small>'+entries.length+'</small></summary><dl>'+
    entries.map(([code,label])=>{
     const figure=figures?code:prp&&key==='valves'?Object.keys(book.symbols).find(k=>book.symbols[k]===label):null;
     return '<div><dt>'+esc(code)+'</dt><dd>'+esc(label)+(figures?projectSymbol(book,code):!prp&&key==='valves'?symbol(code):'')+LegendInstances.link(prp?book:null,figure)+'</dd></div>';
    }).join('')+'</dl></details>';
  }).join('');
  let specs='';
  if(prp){
   const entries=Object.entries(book.compact||{}).filter(([code,e])=>(!book.currentCounts||e.count>0)&&(!q||[code,...(e.types||[])].some(includes)));
   if(entries.length){
    matches+=entries.length;
    const listTitle=book.currentCounts?'本平台图纸规格代号':'图例编制时的规格代号';
    specs='<details'+(q?' open':'')+'><summary>'+listTitle+' <small>'+entries.length+'</small></summary><dl>'+entries.map(([code,e])=>
     '<div><dt><button class="details-link" data-spec="'+esc(code)+'">'+esc(code)+'</button></dt><dd>'+esc((e.types||[]).join('、')||'原图代号')+' · '+esc(e.count)+' 处</dd></div>').join('')+'</dl></details>';
   }
  }
  return matches?html+specs:'<p>没有找到对应条目，可打开图例原页核对。</p>';
 }
 function sizeResults(entries){
  if(!entries?.length)return '';
  return '<section><h3>本平台同尺寸规格 · '+entries.length+' 种</h3><dl>'+entries.map(e=>
   '<div><dt><button type="button" class="details-link" data-spec="'+esc(e.label)+'">'+esc(e.label)+'</button></dt><dd>'+
   esc((e.types||[]).join('、'))+' · '+esc(e.count)+' 处</dd></div>').join('')+'</dl></section>'
 }
 function sources(c,platform){
  if(platform==='PRP'){
   const book=c.platforms?.PRP;if(!book)return '<p>PRP 图例资料未载入。</p>';
   return '<section><h3>'+esc(book.title)+'</h3><div class="legend-pages">'+book.pages.map(p=>pageLink('prp',p.page,p.drawing+' · '+p.title+' · 原册第 '+p.originalPage+' 页 ↗')).join('')+'</div></section>'
  }
  return Object.entries(pageTitles).map(([key,titles])=>'<section><h3>'+books[key]+'</h3><div class="legend-pages">'+titles.map((v,i)=>pageLink(key,i+1,(i+1)+' · '+v+' ↗')).join('')+'</div></section>').join('')+
   '<section><h3>汉化对照记录</h3>'+c.checks.map(([topic,notes])=>'<p><strong>'+esc(topic)+'</strong><br>'+esc(notes)+'</p>').join('')+'</section>';
 }
 function pendingAnnotations(sheet){
  const index=sheet.objectIndex,ambiguous=new Set(index.ambiguous||[]);
  return sheet.items.flatMap(item=>{
   const h=item.handle;
   if(index.owners[h]||!['TEXT','MTEXT'].includes(item.entity))return [];
   const record=index.objects[h],text=(item.texts||[]).join(' ').trim();
   if(!text||record?.kind==='仪表参数标注'||!(record?.kind==='原图标注'||ambiguous.has(h)||PidLegend.isSampleLabel(text,sheet.platform)))return [];
   const candidates=index.candidates?.[h]?.length||0;
   const reason=candidates?candidates+' 处位置候选':ambiguous.has(h)?'归属有歧义':record?.evidence||'缺少所属记录';
   return [{handle:h,text,reason,role:record?.sourceRole||''}];
  });
 }
 function reviewLinks(sheet,rows,notes){
  return '<div class="legend-review-list">'+rows.map(r=>{
   const note=notes?.get(ReviewNotes.recordKey(sheet,r.handle));
   return '<button class="link-card" data-open="'+esc(sheet.id)+'" data-handle="'+esc(r.handle)+'"><span>'+esc(r.text)+'<small>'+esc([r.role,r.reason,note&&'本机笔记 · '+ReviewNotes.stateLabels[note.status]].filter(Boolean).join(' · '))+'</small></span><small>CAD '+esc(r.handle)+' ↗</small></button>';
  }).join('')+'</div>';
 }
 function filterReview(sheets,query,candidatesOnly,noteMode,notes){
  const terms=PidLegend.normalize(query).split(' ').filter(Boolean);
  return sheets.flatMap(sheet=>{
   const drawing=PidLegend.normalize([sheet.id,sheet.code,sheet.title].join(' '));
   const rowTerms=terms.filter(term=>!drawing.includes(term));
   const rows=sheet.rows.filter(r=>{
    if(candidatesOnly&&!r.reason.includes('位置候选'))return false;
    const note=notes?.get(ReviewNotes.recordKey(sheet,r.handle));
    if(noteMode&&(!note||!r.reason.includes('位置候选')||(noteMode==='followup'&&note.status!=='followup')))return false;
    if(!rowTerms.length)return true;
    const fields=PidLegend.normalize([r.handle,r.text,r.role,r.reason,noteMode&&note?.text].join(' '));
    return rowTerms.every(term=>fields.includes(term));
   });
   return rows.length?[{...sheet,rows}]:[];
  });
 }
 const valveFilters=[['all','全部'],['tag','有位号'],['spec','有规格'],['shape','仅有图形']];
 const folded=value=>PidLegend.normalize(value).replace(/\s+/g,'');
 function sheetValves(sheet){
  return Object.entries(sheet.objectIndex.objects).filter(([,o])=>o.kind==='阀门').map(([handle,o])=>{
   const labels=o.labels||[],specs=labels.filter(l=>l.role==='spec'&&sheet.objectIndex.owners[l.handle]===handle);
   const fields=labels.filter(l=>!['function','loop','suffix'].includes(l.role));
   const evidence=l=>l.association==='图面位置'?'（位置推定）':'';
   const detail=[...new Set(fields.map(l=>l.text+evidence(l)))].join(' · ');
   const keys=[handle,o.title,o.tag,...(o.tag?[sheet.platform+'-'+o.tag]:[])].filter(Boolean).map(folded);
   const marks=labels.map(l=>({handle:l.handle,keys:[l.text,l.handle].filter(Boolean).map(folded)}));
   return {handle,title:o.title,tag:o.tag,detail,keys,marks,spec:!!specs.length,shape:!o.tag&&!labels.length};
  });
 }
 function valveRows(sheet,rows,query,filter,combined=null){
  const term=folded(query);
  const subset=rows.filter(r=>filter==='all'||r[filter]);
  const shown=[];
  for(const r of subset){
   if(combined){
    const mark=combined.get(r.handle);if(!mark)continue;
    const title=[r.tag,r.title].filter(Boolean).join(' · ');
    const fields=mark.fields.map(field=>{
     const basis=field.basis?.includes('图面位置')?field.basis+'（位置推定）':field.basis||'原图字段';
     return '<button type="button" class="details-link" data-open="'+esc(sheet.id)+'" data-handle="'+esc(field.handle)+'">'+
      esc(field.text)+' · '+esc(basis)+' · '+esc(field.handle)+' ↗</button>';
    }).join(' ');
    shown.push('<div><button type="button" class="link-card" data-open="'+esc(sheet.id)+'" data-handle="'+esc(r.handle)+'"><span>'+
     esc(title)+'</span><small>阀体 '+esc(r.handle)+' ↗</small></button><div class="legend-examples">'+fields+'</div></div>');
    continue;
   }
   const source=term&&r.marks.find(l=>l.keys.some(key=>key.includes(term)));
   if(term&&!source&&!r.keys.some(key=>key.includes(term)))continue;
   shown.push('<button class="link-card" data-open="'+esc(sheet.id)+'" data-handle="'+esc(source?.handle||r.handle)+'"><span>'+esc(r.tag?r.tag+' · '+r.title:r.title)+
    (r.detail?'<small>'+esc(r.detail)+'</small>':'')+'</span><small>CAD '+esc(r.handle)+' ↗</small></button>');
  }
  return '<div class="legend-valve-filters" role="group" aria-label="按阀门标注筛选">'+valveFilters.map(([key,name])=>'<button type="button" data-valves="'+key+'" aria-pressed="'+(key===filter)+'">'+name+'</button>').join('')+'</div>'+
   '<p class="legend-count">'+esc(sheet.code)+' · '+(shown.length===rows.length?rows.length:shown.length+' / '+rows.length)+' 个阀门图形</p>'+
   (shown.length?'<div class="legend-review-list">'+shown.join('')+'</div>':'<p>'+(rows.length?'没有符合此筛选的阀门。':'本图未识别到阀门图形。')+'</p>');
 }
 let lastList;
 async function open(initial='',platform=S.drawing?.platform){
  const sheet=platform==='PRP'&&S.drawing?.platform==='PRP'&&S.drawing.objectIndex?S.drawing:null;
  const reviewTab=sheet?'<button data-mode="valves" aria-pressed="false">本图阀门</button><button data-mode="review" aria-pressed="false">待核标注</button>':'';
  const scopeControls=sheet?'<div class="legend-review-controls" hidden><div class="legend-valve-filters" role="group" aria-label="待核标注范围"><button type="button" data-scope="sheet">本图</button><button type="button" data-scope="book">PRP 全册</button></div><label><input type="checkbox" data-candidates-only>仅有位置候选</label><label>本机笔记<select data-note-filter><option value="">全部标注</option><option value="noted">有我的笔记</option><option value="followup">我待跟进</option></select></label></div>':'';
  modal(platform==='PRP'?'PRP · P&ID 图例':'P&ID 图例','<div id="legendGuide" class="legend-guide"><div class="legend-nav" aria-label="图例分类"><button data-mode="lookup" aria-pressed="true">编号与符号</button>'+reviewTab+'<button data-mode="source" aria-pressed="false">原页与校核</button></div>'+scopeControls+'<label data-legend-search><span class="legend-search-label"></span><input type="search"></label><div data-body aria-live="polite"></div></div>');
  const guide=$('#legendGuide'),input=guide.querySelector('input[type="search"]'),body=guide.querySelector('[data-body]');
  const prior=sheet&&!initial&&lastList?.id===sheet.id?lastList:null;
  const queries={lookup:initial,review:'',valves:''};if(prior)queries[prior.mode]=prior.query;
  let mode='lookup',book,failed=false,pendingRows,valves,valveFilter=prior?.filter||'all';
  let valveLookup=null;
  let scope=prior?.scope||'sheet',atlas,requesting=false,requestFailed=false,visibleGroups=new Map();
  const expansions=new Map(prior?.expansions),candidateOnly=guide.querySelector('[data-candidates-only]');
  const noteFilter=guide.querySelector('[data-note-filter]');
  let notes=null,noteRead=0,noteError='';
  if(noteFilter)noteFilter.value=prior?.noteMode||'';
  async function readNotes(){
   const sequence=++noteRead;notes=null;noteError='';draw();
   try{const result=(await ReviewNotes.activeStore()).list();if(sequence===noteRead)notes=result}
   catch(error){if(sequence===noteRead)noteError=ReviewNotes.errorText(error)}
   if(sequence===noteRead&&guide.isConnected&&mode==='review')draw();
  }
  if(candidateOnly)candidateOnly.checked=!!prior?.candidates;
  function rememberReview(id=sheet.id){
   lastList={mode:'review',id,query:input.value,scope,candidates:candidateOnly.checked,noteMode:noteFilter.value,expansions};
  }
  function drawReview(query){
   const noteMode=noteFilter.value;
   if(noteMode&&!notes){
    body.innerHTML=noteError?'<p>无法读取本机笔记 · '+esc(noteError)+'</p><button type="button" data-retry-notes>重试</button>':'<p>正在读取本机笔记…</p>';return;
   }
   if(scope==='book'&&!atlas){
    body.innerHTML=requestFailed?'<p>PRP 全册待核标注未能载入。</p><button type="button" data-retry-review>重试</button>':'<p>正在读取 PRP 全册待核标注…</p>';
    return
   }
   pendingRows??=pendingAnnotations(sheet);
   const all=scope==='book',sheets=all?atlas.drawings:[{id:sheet.id,code:sheet.code,title:sheet.title,drawingDigest:sheet.drawingDigest,revision:sheet.revision,rows:pendingRows}];
   if(noteMode&&sheets.some(s=>!s.drawingDigest||s.revision==null)){
    body.textContent='当前图册缺少图纸版本信息，无法核对本机笔记，请重新打开图例。';return;
   }
   const groups=filterReview(sheets,query,candidateOnly.checked,noteMode,notes),total=all?atlas.total:pendingRows.length;
   visibleGroups=new Map(groups.map(g=>[g.id,g]));
   const count=groups.reduce((sum,g)=>sum+g.rows.length,0),filtered=query||candidateOnly.checked||noteMode;
   let html='<p class="legend-count">'+(all?'PRP 全册':esc(sheet.code))+' · '+(filtered?count+' / '+total:total)+' 处待核标注'+(all?' · '+groups.length+' 张图':'')+'</p>';
   if(!groups.length)html+='<p>'+(noteMode?'当前图纸版本没有符合筛选的候选笔记。':total?'没有符合此筛选的待核标注。':'当前范围没有待核标注。')+'</p>';
   else if(!all)html+=reviewLinks(sheet,groups[0].rows,notes);
   else for(const g of groups){
    const expanded=expansions.get(g.id)??(filtered&&groups.length===1);
    html+='<details class="legend-review-sheet" data-review-sheet="'+esc(g.id)+'"'+(expanded?' open':'')+'><summary><strong>'+esc(g.code)+'</strong><small>'+esc(g.title)+' · '+g.rows.length+' 处</small></summary><div data-review-items>'+(expanded?reviewLinks(g,g.rows,notes):'')+'</div></details>';
   }
   body.innerHTML=html;
   if(noteMode&&notes)ReviewNotes.older(body,notes,sheets,all,noteMode,query);
  }
  async function loadReview(){
   if(atlas||requesting)return;
   requesting=true;requestFailed=false;draw();
   try{atlas=await api('/api/prp-review')}catch{requestFailed=true}
   requesting=false;if(guide.isConnected&&mode==='review'&&scope==='book')draw();
  }
  function drawValves(q){
   valves??=sheetValves(sheet);
   const maybeCombined=q.includes('阀')&&/\s/.test(q)&&/\d/.test(q.normalize('NFKC'));
   const key=JSON.stringify([q,libraryUpdates.version,S.capabilities?.legendRevision]);
   if(valveLookup&&(!maybeCombined||valveLookup.key!==key)){
    clearTimeout(valveLookup.timer);valveLookup.controller.abort();valveLookup=null;
   }
   if(!maybeCombined){body.innerHTML=valveRows(sheet,valves,q,valveFilter);return}
   if(valveLookup?.ready){body.innerHTML=valveRows(sheet,valves,q,valveFilter,valveLookup.matches);return}
   if(valveLookup?.stale){
    body.innerHTML='<p>此图已更新。</p><button type="button" class="details-link" data-open="'+esc(sheet.id)+'">重新打开图纸</button>';return;
   }
   if(valveLookup?.failed){
    body.innerHTML='<p role="status">本图组合检索未完成。</p><button type="button" class="details-link" data-retry-valves>重试</button>';return;
   }
   body.innerHTML='<p role="status">正在查找同一阀体的原图字段…</p>';
   if(valveLookup)return;
   const request=valveLookup={key,controller:new AbortController()};
   request.timer=setTimeout(async()=>{
    try{
     const query=new URLSearchParams({kind:'valveMatch',q,platform:'PRP',drawing:sheet.id});
     const response=await api('/api/search?'+query,{signal:request.controller.signal});
     request.stale=sheet.drawingDigest!==response.drawingDigest||sheet.revision!==response.revision;
     if(!request.stale){
      const marks=response.drawings.find(d=>d.id===sheet.id)?.marks||[];
      request.matches=response.valveQuery?new Map(marks.map(mark=>[mark.handle,mark])):null;
      request.ready=true;
     }
    }catch(error){if(error.name!=='AbortError')request.failed=true}
    if(guide.isConnected&&mode==='valves'&&valveLookup===request)draw();
   },120);
  }
  function draw(){
   const q=input.value.trim();
   if(mode==='valves'){drawValves(q);return}
   if(mode==='review'){drawReview(q);return}
   if(mode==='lookup'&&platform==='PRP'){
    const parameter=PidLegend.instrumentParameter(q);
    if(parameter){body.innerHTML=result(parameter,q,book?.platforms?.PRP);return}
   }
   if(!book){
    body.textContent=failed?'图例资料未载入。':'正在读取图例…';
    if(failed){const retry=document.createElement('button');retry.textContent='重新载入';retry.onclick=readBook;body.append(retry)}
    return;
   }
   if(mode==='source'){body.innerHTML=sources(book,platform);return}
   const project=platform==='PRP'?book.platforms?.PRP:null,entries=q&&project?PidLegend.sizeSpecs(q,project):null;
   const decoded=q&&PidLegend.decode(q,book,platform);
   body.innerHTML=entries?.length?occurrences(q,PidLegend.isSize(q)?'尺寸':'原文')+sizeResults(entries):decoded?result(decoded,q,project):
    (project&&q?occurrences(q,'原文'):'')+glossary(book,q,platform);
   if(failed&&project){
    const status=document.createElement('p');status.className='legend-count';
    status.textContent='当前图库的规格数量暂未载入。';
    const retry=document.createElement('button');retry.type='button';retry.className='details-link';retry.textContent='重试';retry.onclick=readBook;
    status.append(' ',retry);body.prepend(status);
   }
  }
  async function readBook(){
   failed=false;draw();
   try{
    book=await catalog();
    if(platform==='PRP'&&guide.isConnected){
     draw();
     book=await currentBook(book);
    }
   }catch{failed=true}
   if(guide.isConnected)LegendInstances.refresh(body,draw);
  }
  function choose(next){
   if(mode!=='source')queries[mode]=input.value;
   mode=next;input.value=queries[mode]||'';
   guide.querySelector('[data-legend-search]').hidden=mode==='source';
   const controls=guide.querySelector('.legend-review-controls');if(controls)controls.hidden=mode!=='review';
   guide.querySelector('.legend-search-label').textContent=mode==='valves'?'查本图阀门':mode==='review'?'筛选待核标注':'查编号、代码或中文名称';
   input.placeholder=mode==='valves'?'阀型、位号、规格或句柄，可组合如“球阀 1/2″”':mode==='review'?'输入图号、原文、源字段或 CAD 句柄':'输入所选编号，或搜索“球阀”“消防水”';
   guide.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
   guide.querySelectorAll('[data-scope]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.scope===scope)));
   draw();
   if(mode==='review'&&scope==='book'&&!requestFailed)loadReview();
   if(mode==='review'&&noteFilter.value)readNotes();
  }
  input.value=initial;choose(prior?.mode||'lookup');
  for(const b of guide.querySelectorAll('[data-mode]'))b.onclick=()=>{lastList=null;choose(b.dataset.mode);if(mode==='review')rememberReview()};
  for(const b of guide.querySelectorAll('[data-scope]'))b.onclick=()=>{scope=b.dataset.scope;choose('review');rememberReview()};
  if(candidateOnly)candidateOnly.onchange=()=>{rememberReview();draw()};
  if(noteFilter)noteFilter.onchange=()=>{rememberReview();if(noteFilter.value)readNotes();else draw()};
  guide.addEventListener('reviewnoteschanged',()=>{if(mode==='review'&&noteFilter.value)readNotes()});
  body.addEventListener('toggle',e=>{
   const group=e.target,id=group.dataset.reviewSheet;
   if(!id||!group.isConnected||!visibleGroups.has(id))return;
   expansions.set(id,group.open);
   const items=group.querySelector('[data-review-items]'),g=visibleGroups.get(id);
   if(group.open&&!items.childElementCount)items.innerHTML=reviewLinks(g,g.rows,notes);
  },true);
  body.onclick=e=>{
   const button=e.target.closest('button');
   if(button?.hasAttribute('data-retry-valves')){valveLookup=null;draw();return}
   if(button?.hasAttribute('data-retry-review')){loadReview();return}
   if(button?.hasAttribute('data-retry-notes')){readNotes();return}
   if(button?.dataset.valves){valveFilter=button.dataset.valves;draw();body.querySelector('[data-valves="'+valveFilter+'"]').focus();return}
   if(button?.dataset.open){
    lastList=null;
    if(mode==='valves')lastList={mode,id:sheet.id,query:input.value,filter:valveFilter};
    if(mode==='review')rememberReview(button.dataset.open);
   }
   const spec=e.target.closest('[data-spec]');if(spec){input.value=spec.dataset.spec;draw();input.focus()}};
  input.oninput=()=>{if(mode==='review')rememberReview();draw()};if(!initial)input.focus();
  await readBook();

 }
 return {open,detail,invalidate:()=>{pending=null;currentSpecs=null}};
})();
