// Locate physical symbols independently of references to them in printed text.
const LegendInstances=(()=>{
 const cache=new Map();
 function revision(){return JSON.stringify([libraryUpdates.version,S.capabilities?.legendRevision])}
 function loadAtlas(kind){
  const key=revision(),cached=cache.get(kind);
  if(cached?.key===key)return cached.data;
  const data=api('/api/prp-'+kind).then(result=>{
   if(kind==='fittings')return result;
   const specs=new Map();
   for(const sheet of result.drawings){
    const labels=new Map();
    for(const row of sheet.rows)for(const label of row.specs||[])
     labels.set(label.handle,{owner:row.handle,basis:label.basis,kind:row.kind});
    specs.set(sheet.id,labels);
   }
   return {drawings:result.drawings,specs};
  }).catch(error=>{if(cache.get(kind)?.data===data)cache.delete(kind);throw error});
  cache.set(kind,{key,data});return data;
 }
 function atlas(){return loadAtlas('valves')}
 function groups(drawings,symbol,book,match){
  const exact=[],comparison=[],memo=new Map();
  for(const sheet of drawings){
   const same=[],family=[];
   for(const row of sheet.rows){
    const key=JSON.stringify([row.title,row.block]);
    if(!memo.has(key))memo.set(key,match({symbol:row.title,block:row.block},book));
    const shape=memo.get(key);
    if(shape?.symbols.includes(symbol))(shape.comparison?family:same).push(row);
   }
   if(same.length)exact.push({...sheet,rows:same});
   if(family.length)comparison.push({...sheet,rows:family});
  }
  return {exact,comparison};
 }
 function link(book,symbol){
  if(!book?.symbols?.[symbol])return '';
  const kind=book.symbolGroups?.[symbol]==='管件'?'fittings':'valves';
  return '<details class="legend-occurrences" data-legend-symbol="'+esc(symbol)+'" data-symbol-kind="'+kind+'">'+
   '<summary>查全册图中位置 · '+esc(book.symbols[symbol])+'</summary><div data-symbol-locations aria-live="polite"></div></details>';
 }
 function specMark(sheet,mark,index){
  const source=index?.specs.get(sheet)?.get(mark.handle);
  if(source){
   const basis=source.basis==='图面位置'?'图面位置（位置推定）':source.basis;
   return {...mark,kind:(source.kind||'阀体')+' '+source.owner+' 的规格标注'+(basis?' · '+basis:'')};
  }
  if(mark.kind==='原图标注')return {...mark,kind:'独立规格标注 · 归属待核'};
  return mark;
 }
 function addGroups(body,sheets,heading,current){
  if(!sheets.length)return;
  const count=sheets.reduce((n,s)=>n+s.rows.length,0),title=document.createElement('h4');
  title.textContent=heading+' · '+sheets.length+' 张图纸 · '+count+' 处';body.append(title);
  sheets.sort((a,b)=>Number(b.id===current)-Number(a.id===current)||a.code.localeCompare(b.code));
  for(const sheet of sheets){
   const section=document.createElement('details');section.className='legend-sheet';
   section.innerHTML='<summary>'+esc(sheet.code)+' · '+esc(sheet.title)+' <small>'+sheet.rows.length+' 处</small></summary>';
   const list=document.createElement('div');list.className='legend-examples';section.append(list);
   function populate(){
    if(!section.open||list.childElementCount)return;
    list.innerHTML=sheet.rows.map(row=>'<button type="button" class="drawing-mark" data-open="'+esc(sheet.id)+'" data-handle="'+esc(row.handle)+'"><strong>'+
     esc([row.tag,row.title].filter(Boolean).join(' · '))+'</strong><small>图形 · CAD '+esc(row.handle)+' ↗</small></button>').join('');
   }
   section.ontoggle=populate;body.append(section);
   if(sheet.id===current){section.open=true;populate()}
  }
 }
 async function show(section,catalog){
  if(!section.open)return;
  const body=section.querySelector('[data-symbol-locations]'),key=revision();
  if(body.dataset.revision===key||body.getAttribute('aria-busy')==='true')return;
  body.setAttribute('aria-busy','true');body.textContent='正在查找原图图形…';
  try{
   const [data,book]=await Promise.all([loadAtlas(section.dataset.symbolKind==='fittings'?'fittings':'valves'),catalog()]);if(!body.isConnected)return;
   const result=groups(data.drawings,section.dataset.legendSymbol,book.platforms?.PRP,PidLegend.symbolMatch);
   body.replaceChildren();
   addGroups(body,result.exact,'图符相符',S.drawing?.id);
   const family=section.dataset.symbolKind==='fittings'&&/spectacle blind$/i.test(section.dataset.legendSymbol)?
    '同族眼镜盲板，开关位置待核':'同族图形，具体型式待核';
   addGroups(body,result.comparison,family,S.drawing?.id);
   if(!body.childElementCount)body.textContent='当前 PRP 图册中未找到与此图符相符的已识别构件。';
   body.dataset.revision=key;
  }catch(error){
   if(!body.isConnected)return;
   body.textContent='读取失败 · '+error.message+' ';
   const retry=document.createElement('button');retry.type='button';retry.textContent='重试';
   retry.onclick=()=>show(section,catalog);body.append(retry);
  }finally{body.removeAttribute('aria-busy')}
 }
 function refresh(host,redraw){
  const open=new Map(),focused=document.activeElement;
  for(const section of host.querySelectorAll('details[data-legend-symbol][open]')){
   const key=section.dataset.legendSymbol;
   if(!open.has(key))open.set(key,[]);
   open.get(key).push(section)
  }
  redraw();
  if(!open.size)return;
  for(const next of host.querySelectorAll('details[data-legend-symbol]')){
   const prior=open.get(next.dataset.legendSymbol)?.shift();
   if(!prior)continue;
   next.replaceWith(prior);
   for(let parent=prior.parentElement.closest('details');parent;parent=parent.parentElement?.closest('details'))parent.open=true;
   if(prior.contains(focused))focused.focus({preventScroll:true})
  }
 }
 return {link,groups,show,atlas,specMark,refresh};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=LegendInstances;
