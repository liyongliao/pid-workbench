const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)], esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const S={catalog:[],listFilter:'all',preferences:null,drawing:null,platform:'',query:'',tab:'drawings',mode:'chinese',selected:null,view:null,fit:null,hotspots:false,loadVersion:0,logic:null};
let drawingMemory=new Map();
async function api(path,options){
 const cache=path.startsWith('/api/drawing/')?drawingMemory:null;
 if(cache?.has(path))return structuredClone(cache.get(path));
 const response=await fetch(path,options);
 if(response.status===401)loginRedirect();
 if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'加载失败（'+response.status+'）');
 const data=await response.json();
 if(!cache)return data;
 if(cache===drawingMemory){
  cache.set(path,data);
  while(cache.size>8)cache.delete(cache.keys().next().value);
 }
 return structuredClone(data);
}
function toast(t){$('#toast').textContent=t;$('#toast').classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').classList.remove('visible'),3000)}
function shortCode(code){return code.replace(/^(MD\(DD\)-DWG-|MD-DWG-|351-4-)/,'')}
function row(a,b){return `<div class="detail-row"><dt>${esc(a)}</dt><dd>${esc(b===null||b===undefined||b===''?'原图未填写':b)}</dd></div>`}
function modal(title,html){$('#dialog').classList.remove('attributes-dialog');(document.fullscreenElement||document.body).append($('#dialog'));$('#dialogTitle').textContent=title;$('#dialogBody').innerHTML=html;$('#dialog').showModal()}
function markLinks(id,marks){
 return marks.map(m=>`<button class="drawing-mark" data-open="${esc(id)}" data-handle="${esc(m.handle)}"${m.entity==='INSERT'?' data-cad-block':''} title="${esc(m.kind+' · CAD '+m.handle)}"><strong>${esc(m.text)}</strong><small>${esc(m.kind)} · ${esc(m.handle)} ↗</small></button>`).join('');
}
function useCatalog(rows){
 S.catalog=rows;S.drawingsById=new Map(rows.map(r=>[r.id,r]));
 const groups=new Map();
 S.editions=new Map();
 for(const r of rows){
  const key=JSON.stringify([r.platform,r.team||'工艺',shortCode(r.code),r.title]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(r);
 }
 for(const group of groups.values()){
  if(group.length<2)continue;
  const printed=group.map(r=>{
   const filename=(r.source||'').split(/[\\/]/).pop();
   const stage=/^(MD(?:\([A-Z]+\))?|DD)-DWG-/i.exec(filename)?.[1];
   const revision=/\bREV(?:ISION)?[ ._-]*([A-Z0-9]+)(?=[ ._-]|$)/i.exec(filename)?.[1];
   return [stage,revision&&'REV'+revision].filter(Boolean).join(' · ');
  });
  group.forEach((r,i)=>{
   const distinct=printed[i]&&printed.indexOf(printed[i])===printed.lastIndexOf(printed[i]);
   const count=Number.isFinite(r.entityCount)&&group.filter(d=>d.entityCount===r.entityCount).length===1?r.entityCount+' 个图元':r.id;
   S.editions.set(r.id,distinct?printed[i]:[printed[i],count].filter(Boolean).join(' · '));
  });
 }
}
function drawingResult(r){
 const edition=S.editions?.get(r.id);
 const button=`<button class="drawing-item ${S.drawing?.id===r.id?'active':''}" data-drawing="${r.id}" title="${esc([r.code,r.title,edition].filter(Boolean).join(' · '))}"><span class="file-icon">▤</span><span><span class="file-code">${esc(r.team||'工艺')} · ${esc(r.platform)} · ${esc(shortCode(r.code))}${edition?' · '+esc(edition):''}</span><span class="file-title">${esc(r.title)}</span></span></button>`;
 if(!r.marks?.length)return button;
 const count=r.markTotal??r.marks.length,unit=r.blockName||r.symbolName?'位置':'标号';
 const more=count>2?`<button class="drawing-more" data-mark-list="${esc(r.id)}">查看本图全部 ${count} 处${unit}</button>`:'';
 return button+`<div class="drawing-marks">${markLinks(r.id,r.marks.slice(0,2))}${more}</div>`;
}
function updateList(rows=S.catalog){
 if(S.query&&S.directorySearch)return;
 let filtered=rows.filter(r=>(!S.team||r.team===S.team)&&(!S.platform||r.platform===S.platform));
 if(S.preferences)filtered=S.preferences.select(filtered,S.listFilter);
 $('#fileCount').textContent=filtered.length;
 const count=filtered.reduce((sum,r)=>sum+(r.markTotal??r.marks?.length??0),0);
 $('#listCaption').textContent=S.query?`检索结果 · ${filtered.length} 张图纸${count?' · '+count+' 处图内位置':''}`:`${{all:S.platform||'全部平台',favorites:'收藏图纸',recent:'最近浏览'}[S.listFilter]} · ${filtered.length} 张 CAD 图纸`;
 $('#drawingList').innerHTML=filtered.length?filtered.map(drawingResult).join(''):'<div class="empty">'+(S.listFilter==='favorites'?'当前筛选下没有收藏图纸。<br>打开「图纸信息」即可收藏。':S.listFilter==='recent'?'当前筛选下没有浏览记录。':'未找到匹配图纸。<br>可尝试图号、位号、中文名称或阀门规格。')+'</div>';
}
$('#drawingList').addEventListener('click',event=>{
 const button=event.target.closest('[data-mark-list]');
 if(!button)return;
 const drawing=S.matchedDrawings?.find(r=>r.id===button.dataset.markList);
 if(drawing?.blockName){showCadBlocks(drawing.blockName,drawing);return}
 if(drawing)modal(drawing.code+' · '+drawing.marks.length+' 处'+(drawing.symbolName?'图符':'图内标号'),`<div class="mark-locations">${markLinks(drawing.id,drawing.marks)}</div>`);
});
function showSearchStatus(error){
 const phase=error?'error':'loading';
 const hosts=[$('#drawingList')];
 if(S.tab==='equipment'){cancelEquipmentRequest();hosts.push($('#tableView'))}
 S.matchedDrawings=null;
 $('#fileCount').textContent=error?'—':'…';
 $('#listCaption').textContent=error?'检索失败':'正在检索';
 for(const host of hosts){
  if(!error&&host.querySelector('[data-search-pending]'))continue;
  const message=document.createElement('p');message.className='empty';message.setAttribute('role','status');
  if(error){
   message.textContent=error+' ';
   const button=document.createElement('button');button.type='button';button.dataset.retrySearch='';
   button.textContent='重新检索';button.onclick=search;message.append(button);
  }else{message.dataset.searchPending='';message.textContent='正在查找图纸和图内位置…'}
  host.replaceChildren(message);
 }
 S.directorySearch=phase;
}
async function search(){
 const version=++search.version;
 search.controller?.abort();
 if(!S.query){
  S.directorySearch=null;S.matchedDrawings=null;updateList();
  if(S.tab==='equipment')renderEquipment();
  return;
 }
 showSearchStatus();
 const controller=search.controller=new AbortController();
 const query=new URLSearchParams({q:S.query,platform:S.platform,team:S.team||''});
 try{
  const data=await api('/api/search?'+query,{signal:controller.signal});
  if(version!==search.version)return;
  S.directorySearch=null;S.matchedDrawings=data.drawings;updateList(data.drawings);
  if(S.tab==='equipment')renderEquipment(data.equipment,data.equipmentTotal);
 }catch(error){
  if(version===search.version&&!controller.signal.aborted)showSearchStatus(error.message||'图纸检索暂时不可用');
 }finally{if(search.controller===controller)search.controller=null}
}
search.version=0;
function setTab(tab,typing=false){
 if(['equipment','logic'].includes(tab)&&S.capabilities&&!S.capabilities.enabled[tab]){
  toast('相关资料尚未配置，或此功能已关闭');return
 }
 if(tab!==S.tab){
  if(S.tab==='equipment')cancelEquipmentRequest();
  if(tab!=='drawings'&&readerIntent?.kind==='drawing'){
   ++S.loadVersion;readerIntent=null;readerNotice();
  }
  $('#inspector').hidePopover()
 }
 S.tab=tab;
 $('#directoryToggle').textContent=tab==='equipment'?'查找设备':'目录';
 $('#linkedViews').hidden=tab!=='drawings';Linked.visibility();
 if(tab!=='drawings')Linked.directory();
 const indexed=tab==='equipment'||tab==='logic';
 document.body.classList.toggle('index-page',indexed);
 $('#tableView').classList.toggle('indexed-view',indexed);
 document.body.classList.toggle('management-page',tab==='management');
 $$('.nav').forEach(button=>{
  const active=button.dataset.tab===tab;
  button.classList.toggle('active',active);
  if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current')
 });
 $('#canvas').hidden=tab!=='drawings';$('#tableView').hidden=tab==='drawings';
 $('.drawing-actions').style.display=tab==='drawings'?'flex':'none';
 if(tab==='drawings'){
  if(!S.drawing){
   if(!S.catalog.length||!S.capabilities?.enabled.drawings)renderEmptyLibrary();
   else if(!readerIntent)loadDrawing(S.catalog[0].id);
   return
  }
  $('#drawingTitle').textContent=S.drawing.title;
  $('#breadcrumb').textContent=`${S.drawing.platform} / ${S.drawing.team||'工艺'} / ${shortCode(S.drawing.code)}`;
  requestAnimationFrame(resizeView)
 }else if(tab==='equipment'){
  if(S.query){
   $('#drawingTitle').textContent='设备检索';$('#breadcrumb').textContent='工程图纸库 / 位号查询';
   $('#tableView').innerHTML='<p class="muted">正在检索设备…</p>';
   if(!typing)search()
  }else renderEquipment()
 }else if(tab==='logic')renderLogic(true);
 else if(tab==='management')renderManagement();
}
let readerEntry=null,readerIntent=null,rollbackKey=null;
const recentViews=new Map();
function currentReader(){
 if(!readerEntry||S.drawing?.id!==readerEntry.id)return null;
 return {...readerEntry,mode:S.mode,view:SheetNavigation.snapshot(S.view,S.fit),
  handle:S.selected?(S.clickedHandle||S.selected.handle):null,sourceBlock:!!(S.selected&&S.sourceBlock),details:$('#inspector').matches(':popover-open')};
}
function keepView(entry){
 if(!entry)return;
 recentViews.delete(entry.key);recentViews.set(entry.key,entry);
 if(recentViews.size>80)recentViews.delete(recentViews.keys().next().value);
}
function readerUrl(id,handle,sourceBlock){return SheetNavigation.urlFor(location.href,id,handle,sourceBlock)}
function storeReader(entry){
 history.replaceState({...history.state,pidReader:entry},'',readerUrl(entry.id,entry.handle,entry.sourceBlock));
}
function readerNotice(message='',retry=null){
 const notice=$('#readerNotice'),button=$('#readerRetry');
 $('#readerMessage').textContent=message;notice.hidden=!message;
 button.hidden=!retry;button.disabled=false;button.onclick=retry;
 if(message)$('#emptyCanvas').hidden=true;
}
function readerError(message,error,retry){readerNotice(message+' · '+error.message,retry)}
function beginReader(intent){
 readerNotice();intent.version=++S.loadVersion;readerIntent=intent;
 return setTimeout(()=>{if(readerIntent===intent)readerNotice('正在载入 '+intent.label)},250);
}
function finishReader(intent,timer){
 clearTimeout(timer);if(readerIntent===intent)readerIntent=null;
}
async function loadDrawing(id,handle=null,remember=true,restore=null,sourceBlock=false,requestedMode=null){
 const previous=readerIntent,mode=requestedMode||restore?.mode||previous?.mode||S.mode;
 const source=currentReader(),name=S.catalog.find(d=>d.id===id)?.code||id;
 const intent={kind:'drawing',id,mode,label:name,handle,remember,restore,sourceBlock,cache:drawingMemory};
 closeDirectory();
 const timer=beginReader(intent);
 try{
  if(!restore&&source?.id===id&&S.mode===mode){
   setTab('drawings');
   if(handle)await selectItem(handle,true,true,sourceBlock);
   if(readerIntent===intent){storeReader(currentReader());readerNotice()}
   return readerIntent===intent;
  }
  intent.data=previous?.id===id&&previous.cache===intent.cache&&previous.data?previous.data:api('/api/drawing/'+id);
  const data=await intent.data;
  if(readerIntent!==intent)return false;
  const svg=await readDrawingSvg(data,mode);
  if(readerIntent!==intent)return false;
  if(S.capabilities?.enabled.drawings===false){readerNotice();return false}
  if(intent.cache!==drawingMemory)return loadDrawing(id,handle,remember,restore,sourceBlock,mode);
  const from=currentReader();keepView(from);
  $('#inspector').hidePopover();Linked.loading();
  S.selected=null;S.clickedHandle=null;S.sourceBlock=false;
  S.drawing=data;S.mode=mode;setDrawingControls(true);setTab('drawings');installDrawingSvg(svg,false);
  S.preferences?.opened(id);updateFavoriteButton();updateList(S.query?(S.matchedDrawings||[]):S.catalog);
  renderDrawingInfo();$('#drawingList .active')?.scrollIntoView({block:'nearest'});
  const prior=history.state?.pidReader;
  const newEntry=remember&&from&&from.id!==id&&!restore;
  const keep=restore||(!from&&prior?.id===id?prior:null);
  readerEntry={id,key:keep?.key||('view-'+Date.now().toString(36)+'-'+intent.version),depth:keep?.depth||(newEntry?from.depth+1:0)};
  if(newEntry){storeReader(from);history.pushState({pidReader:readerEntry},'',readerUrl(id,handle,sourceBlock))}
  $('#back').disabled=!readerEntry.depth;
  const saved=SheetNavigation.restore(restore?.view,S.fit);if(saved)setView(saved);
  $('#status').textContent=`${data.platform} · ${data.items.length.toLocaleString()} 个图元 · ${data.equipment.length} 处设备位号`;
  $('#statusRight').textContent='CAD 矢量 · 位号与参数保留原值';
  if(handle&&S.itemsByHandle.has(handle)){
   selectItem(handle,!saved,!restore||restore.details,sourceBlock).catch(e=>{if(S.loadVersion===intent.version)toast(e.message)});
  }else if(restore?.details)openInspector();
  storeReader(currentReader());readerNotice();return true;
 }catch(error){
  if(readerIntent!==intent)return false;
  if(!S.drawing)setDrawingControls(false);
  let retry=()=>loadDrawing(id,handle,remember,restore,sourceBlock,mode);
  if(restore&&source&&location.hash.slice(1)===id){
   const step=source.depth-restore.depth;
   if(step&&restore.key&&history.state?.pidReader?.key===restore.key){
    rollbackKey=source.key;history.go(step);retry=()=>history.go(-step);
   }else storeReader(source);
  }
  readerError('图纸 '+name+' 加载失败',error,retry);return false;
 }finally{finishReader(intent,timer)}
}
async function setReaderLanguage(mode){
 const pending=readerIntent;
 if(pending?.kind==='drawing')return loadDrawing(pending.id,pending.handle,pending.remember,pending.restore,pending.sourceBlock,mode);
 const data=S.drawing;if(!data)return false;
 const label=mode==='original'?'原文对照':'中文图纸';
 const intent={kind:'language',id:data.id,mode,label},timer=beginReader(intent);
 try{
  if(mode!==S.mode){
   const svg=await readDrawingSvg(data,mode);
   if(readerIntent!==intent||S.drawing!==data)return false;
   S.mode=mode;installDrawingSvg(svg,true);const current=currentReader();if(current)storeReader(current);
  }
  readerNotice();return true;
 }catch(error){
  if(readerIntent===intent)readerError(label+'加载失败',error,()=>setReaderLanguage(mode));
  return false;
 }finally{finishReader(intent,timer)}
}
let readerNavigation=null;
async function restoreReaderLocation(){
 const url=new URL(location.href),id=url.hash.slice(1);
 if(rollbackKey&&history.state?.pidReader?.key===rollbackKey){rollbackKey=null;return}
 if(readerNavigation?.href===url.href||!S.catalog.some(d=>d.id===id))return;
 const entry=history.state?.pidReader;
 const saved=entry?.id===id?(recentViews.get(entry.key)||entry):null;
 const handle=url.searchParams.get('loc')||saved?.handle||null;
 const navigation={href:url.href};readerNavigation=navigation;
 try{await loadDrawing(id,handle,false,saved||{id,depth:0,details:!!handle},url.searchParams.get('entity')==='insert')}
 finally{if(readerNavigation===navigation)readerNavigation=null}
}
window.addEventListener('popstate',restoreReaderLocation);
window.addEventListener('hashchange',()=>{
 if(location.hash.slice(1)!==S.drawing?.id)restoreReaderLocation();
});
window.addEventListener('pagehide',()=>{const entry=currentReader();if(entry&&!readerIntent&&!rollbackKey)storeReader(entry)});

const svgMemory=new Map(),svgTextLimit=8*1024*1024; // UTF-16 code units across recent sheets.
// Only the current sheet retains its two mounted/previously mounted language views.
let displayedDrawing=null;
const languageViews=new Map();
async function readDrawingSvg(data,mode){
 const asset=data.assets?.[mode],url='/output/'+data.id+'/'+mode+'.svg'+(asset?'?asset='+encodeURIComponent(asset):'');
 const saved=languageViews.get(mode);
 if(displayedDrawing===data&&asset&&saved?.asset===asset)return saved.svg;
 let text=svgMemory.get(url);
 if(!text){
  const response=await fetch(url);if(response.status===401)loginRedirect();
  if(!response.ok)throw Error('矢量图纸读取失败（'+response.status+'）');
  text=await response.text();
 }
 const xml=new DOMParser().parseFromString(text,'image/svg+xml'),svg=xml.documentElement;
 if(svg.localName!=='svg'||svg.namespaceURI!=='http://www.w3.org/2000/svg'||xml.getElementsByTagName('parsererror').length)
  throw Error('矢量文件格式异常');
 if(asset&&text.length<=svgTextLimit){
  svgMemory.delete(url);svgMemory.set(url,text);
  let total=0;
  for(const value of svgMemory.values())total+=value.length;
  while(svgMemory.size>8||total>svgTextLimit){
   const oldest=svgMemory.keys().next().value;
   total-=svgMemory.get(oldest).length;svgMemory.delete(oldest);
  }
 }
 return svg;
}
function markPrpValveOutlines(){
 if(S.drawing.platform!=='PRP')return;
 const objects=S.drawing.objectIndex?.objects||{};
 for(const [handle,object] of Object.entries(objects)){
  if(object.kind!=='阀门')continue;
  const outlines=S.itemsByHandle.get(handle)?.entity==='CIRCLE'?object.members:[handle];
  for(const member of outlines){
   for(const path of S.pathsByHandle.get(member)||[]){
    const width=Number.parseFloat(path.style.strokeWidth);
    if(path.style.stroke==='none'||path.style.fill!=='none'||!(width>0))continue;
    path.style.setProperty('--cad-valve-width',width+'px');
    path.classList.add('prp-valve-outline');
   }
  }
 }
}
function installDrawingSvg(inner,keepView){
 $('#scene').replaceChildren(inner);inner.setAttribute('width',S.drawing.viewBox[2]);inner.setAttribute('height',S.drawing.viewBox[3]);
 $('#emptyCanvas').hidden=true;$('#modeLabel').textContent=S.mode==='chinese'?'中文图纸':'原始标注';
 $('#drawingRevision').textContent=shortCode(S.drawing.code)+' · 修订 '+(S.drawing.revision||0);
 for(const mode of ['chinese','original']){
  const button=$('#'+mode+'Mode');button.classList.toggle('selected',S.mode===mode);button.setAttribute('aria-pressed',String(S.mode===mode));
 }
 if(displayedDrawing!==S.drawing){
  displayedDrawing=S.drawing;languageViews.clear();
 }
 const asset=S.drawing.assets?.[S.mode],saved=languageViews.get(S.mode);
 if(saved?.svg===inner){
  S.pathsByHandle=saved.paths;S.sheetFrame=saved.frame;
 }else{
  const refs=new Set(S.drawing.references.map(r=>r.handle));
  S.pathsByHandle=new Map();
  for(const path of inner.querySelectorAll('[data-handle]')){
   const handle=path.dataset.handle;if(refs.has(handle))path.dataset.ref='true';
   if(!S.pathsByHandle.has(handle))S.pathsByHandle.set(handle,[]);
   S.pathsByHandle.get(handle).push(path)
  }
  S.sheetFrame=cadSheetFrame(inner);
 }
 if(keepView&&S.view)setView([...S.view]);else fitView();
 if(saved?.svg===inner){
  S.itemsByHandle=saved.items;S.objectBounds=saved.bounds;
  S.focusBounds=saved.focus;S.hotspotHandles=saved.hotspots;
  const fragment=document.createDocumentFragment();
  for(const hit of saved.hits)fragment.append(hit);
  $('#hitAreas').replaceChildren(fragment);
 }else{
  renderHitAreas();
  markPrpValveOutlines();
  // Native exports have fixed path geometry. Other SVGs may depend on fonts,
  // external references or animation and need fresh measurements on each mount.
  if(asset&&!inner.querySelector(':not(svg,defs,style,rect,g,path),[transform],[style*="transform"],[style*="d:"]')&&
     ![...inner.querySelectorAll('style')].some(style=>/@|(?:^|[;{])\s*(?:d|transform|animation)\s*:/i.test(style.textContent))){
   languageViews.set(S.mode,{asset,svg:inner,paths:S.pathsByHandle,frame:S.sheetFrame,
    items:S.itemsByHandle,bounds:S.objectBounds,focus:S.focusBounds,hotspots:S.hotspotHandles,hits:Array.from($('#hitAreas').children)});
  }else languageViews.delete(S.mode);
 }
 Linked.bind(S.drawing,S.pathsByHandle);renderSelection();
}
function setView(v){
 S.view=v;
 const viewport=$('#viewport');
 viewport.setAttribute('viewBox',v.join(' '));
 if(S.drawing?.platform==='PRP'&&viewport.clientWidth&&viewport.clientHeight){
  const unitsPerPixel=Math.max(v[2]/viewport.clientWidth,v[3]/viewport.clientHeight);
  viewport.style.setProperty('--cad-valve-max-width',1.4*unitsPerPixel+'px');
 }
 $('#zoomValue').textContent=Math.round(S.fit[2]/v[2]*100)+'%';
}
function fitBounds(){const rect=$('#canvas').getBoundingClientRect(),ratio=rect.width/Math.max(rect.height,1),[sx,sy,w,h]=S.sheetFrame||S.drawing.viewBox;let vw=w*1.055,vh=vw/ratio;if(vh<h*1.08){vh=h*1.08;vw=vh*ratio}return [sx+(w-vw)/2,sy+(h-vh)/2,vw,vh]}
function fitView(){if(!S.drawing||!$('#canvas').clientWidth||!$('#canvas').clientHeight)return;S.fit=fitBounds();setView([...S.fit]);S.canvasSize=[$('#canvas').clientWidth,$('#canvas').clientHeight];}
function resizeView(){
 if(!S.drawing||S.tab!=='drawings'||!S.view)return;
 document.documentElement.style.setProperty('--canvas-top',$('#canvas').getBoundingClientRect().top+'px');
 const cw=$('#canvas').clientWidth,ch=$('#canvas').clientHeight,old=S.canvasSize;
 if(!cw||!ch)return;
 if(!old){fitView();return}if(old[0]===cw&&old[1]===ch)return;
 const [x,y,w,h]=S.view,cx=x+w/2,cy=y+h/2,units=w/old[0];
 S.fit=fitBounds();S.canvasSize=[cw,ch];setView([cx-cw*units/2,cy-ch*units/2,cw*units,ch*units]);
}
function zoom(f,cx=.5,cy=.5){if(!S.view)return;const [x,y,w,h]=S.view,nw=w/f,nh=h/f;if(nw<S.fit[2]/40||nw>S.fit[2]*4)return;setView([x+(w-nw)*cx,y+(h-nh)*cy,nw,nh]);}
function locate(it=S.selected){
 if(!it||!S.drawing)return;
 resizeView();
 const bounds=(!S.sourceBlock&&S.focusBounds?.get(it.handle))||S.objectBounds?.get(it.handle)||it.bounds;
 const field=it===S.selected&&S.itemsByHandle?.get(S.clickedHandle);
 const letter=field&&['TEXT','MTEXT','ATTRIB'].includes(field.entity)?(S.objectBounds?.get(field.handle)||field.bounds):null;
 const inspector=$('#inspector');
 const view=SheetNavigation.focusView(S.fit,bounds,it.position||[0,0],letter,$('#viewport').getBoundingClientRect(),
  inspector.matches(':popover-open')?inspector.getBoundingClientRect():null);
 if(view){setView(view);renderSelection()}
}
function renderSelection(){Linked.select(S.selected);const ns='http://www.w3.org/2000/svg';$('#selection').innerHTML='';const items=S.hotspots?new Set(S.hotspotHandles):new Set();
 if(S.selected)items.add(S.selected.handle);
 for(const handle of items){
  const it=S.itemsByHandle?.get(handle);if(!it)continue;
  const sel=handle===S.selected?.handle,b=S.objectBounds?.get(handle)||it.bounds,p=it.position;if(!b&&!p)continue;
  const r=document.createElementNS(ns,'rect');const sheetWidth=(S.sheetFrame||S.drawing.viewBox)[2],padding=b?Math.max(sheetWidth*.0005,Math.min(sheetWidth*.004,Math.max(b[2],b[3])*.25)):sheetWidth*.004;let [x,y,w,h]=b&&b[2]<S.drawing.viewBox[2]*.8?b:[p[0]-padding,p[1]-padding,padding*2,padding*2];r.setAttribute('x',x-padding);r.setAttribute('y',y-padding);r.setAttribute('width',w+padding*2);r.setAttribute('height',h+padding*2);r.dataset.object=handle;r.setAttribute('rx',padding*.4);r.setAttribute('fill',sel?'#d85a3112':'#d85a3108');r.setAttribute('stroke',sel?'#d85a31':'#c69779');r.setAttribute('stroke-width',sel?'2':'1');r.setAttribute('vector-effect','non-scaling-stroke');r.setAttribute('pointer-events','none');$('#selection').append(r)}}
function renderDrawingInfo(){resetBlockPanel();if(!S.drawing)return;if(typeof updateAttributeButton==='function')updateAttributeButton();updateReferenceButton();const d=S.drawing;$('#inspectorHeading').textContent='图纸信息';$('#inspectorBody').innerHTML=`<div class="object-tag" style="font-size:21px">${esc(shortCode(d.code))}</div><div class="object-name">${esc(d.title)}</div><span class="badge neutral">CAD 原始图元</span><dl class="detail-table">${row('所属平台',d.platform)}${row('设备位号',d.equipment.length+' 处')}${row('图元数量',d.items.length.toLocaleString())}${row('中文替换',d.translations.length+' 处标注')}</dl><div class="section-title">图纸关联</div>${refCards(d.references)}${S.linkContext?.targets.includes(d.id)&&S.linkContext.targets.length>1?'<div class="section-title">同号版本／关联分图</div>'+S.linkContext.targets.filter(id=>id!==d.id).map(id=>{const x=S.catalog.find(c=>c.id===id);return `<button class="link-card" data-open="${id}"><span>${esc(x.code)}<small>${esc(x.title)}</small></span><b>↗</b></button>`}).join(''):''}${d.translations.some(t=>t.review)?'<button class="link-card" data-quality="'+d.id+'"><span>原始记录核对项<small>查看编码或术语需核对的位置</small></span><b>→</b></button>':''}<div class="section-title">阅读方式</div><p class="muted">点击阀门、仪表或设备位号查看原始属性。点击图中关联图号跳转；拖动平移，滚轮缩放。</p><details><summary>源文件与处理记录</summary><pre>${esc(d.source)}\n图元句柄保持关联\nCAD审计：${d.audit.unavailable?'布局审计工具兼容问题，已另做图元完整性校验':d.audit.errors+' 项错误、'+d.audit.fixes+' 项规范化建议' }\n外部参照：${esc(d.xref.join('、')||'无')}</pre></details>`;$('#locate').disabled=true;}
function drawingReferences(handle){
 const owner=Linked.owner(handle);
 const label=S.drawing.objectIndex?.objects?.[owner]?.referenceHandle;
 return S.drawing.references.filter(ref=>ref.handle===handle||ref.handle===owner||ref.handle===label);
}
function refCards(refs,editable=S.editing&&canEditDrawing()){
 const unique=[...new Map(refs.filter(r=>!r.selfReference).map(r=>[r.handle+'|'+r.code,r])).values()];
 if(!unique.length)return '<p class="muted">原图未包含可识别的跨图图号。</p>';
 return unique.map(r=>{
  const button=`<button class="link-card" data-refcode="${esc(r.code)}" data-refhandle="${esc(r.handle)}"><span>${esc(r.code)}<small>${r.targets?.length?esc(r.resolution||'查看关联图纸'):'目录内未找到对应 CAD'}</small></span><b>${r.targets?.length?'↗':'—'}</b></button>`;
  const edit=editable?`<button type="button" class="edit-reference-small" data-edit-reference="${esc(S.drawing.id)}" data-ref-handle="${esc(r.handle)}" data-ref-code="${esc(r.code)}">编辑此处关联</button>`:'';
  return button+edit;
 }).join('');
}
async function selectItem(clicked,focus=false,detailsOpen=true,sourceBlock=false){
 sourceBlock=sourceBlock&&S.itemsByHandle?.get(clicked)?.entity==='INSERT';
 const handle=sourceBlock?clicked:Linked.owner(clicked);
 const it=S.itemsByHandle?.get(handle);if(!it)return;
 if(!it.bounds){
  const boxes=(S.pathsByHandle.get(handle)||[]).map(p=>p.getBBox());
  if(boxes.length){
   const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
   const w=Math.max(...boxes.map(b=>b.x+b.width))-x,h=Math.max(...boxes.map(b=>b.y+b.height))-y;
   it.bounds=[x,y,w,h];it.position=[x+w/2,y+h/2];
  }
 }
 resetBlockPanel();S.selected=it;S.clickedHandle=clicked;S.sourceBlock=sourceBlock;
 if(typeof updateAttributeButton==='function')updateAttributeButton();
 if(detailsOpen)openInspector();
 const record=S.drawing.objectIndex?.objects?.[handle],linked=sourceBlock&&!record?null:Linked.object(handle),legend=PidLegend.selection(it,linked,record,clicked,S.drawing.platform);
 const kind=record?.kind||linked?.kind||legend?.kind||(it.tag?'设备':'图元');
 const annotation=['TEXT','MTEXT'].includes(it.entity)&&!it.tag;
 const translated=annotation?S.drawing.texts.find(t=>t.handle===it.handle)?.zh:null;
 const header=record?.tag||it.tag||legend?.focus||legend?.tags?.[0]||translated||it.texts[0]||linked?.label||it.name||kind;
 const caption=annotation?'标注':kind;
 $('#inspectorHeading').textContent=header===caption?'详情':caption+'详情';
 const ignored=new Set([header,kind,caption,'设备／仪表','图元',...(legend?.tags||[]),...(legend?.marks||[])]);
 const description=[linked?.description,it.name].find(name=>name&&!ignored.has(name)&&name!==legend?.kind&&!/^CAD\s*(?:图元|属性块|符号)$/i.test(name));
 if(description)ignored.add(description);
 const displayTag=record?.tag||it.tag;
 const tagFields=new Set();
 if(kind==='仪表'&&displayTag){
  const values=new Map(it.attributes.map(a=>[a.key,a.value]));
  for(const [fn,number] of [['IN_TAG','IN_NUM'],['FNC','LOOP'],['FUNC','LOOP']]){
   if(values.get(fn)&&values.get(number)&&PidLegend.normalize(displayTag)===PidLegend.normalize(values.get(fn)+'-'+values.get(number))){
    tagFields.add(fn);tagFields.add(number);
   }
  }
 }
 const attributes=it.attributes.filter(a=>{
  const value=String(a.value??'').trim();
  return value&&value!=='-'&&!ignored.has(value)&&!tagFields.has(a.key);
 });
 const refs=drawingReferences(clicked).filter(r=>!r.selfReference);
 updateReferenceButton(refs);
 const emptyInsert=sourceBlock&&!it.bounds&&!S.pathsByHandle?.get(handle)?.length;
 $('#locate').disabled=emptyInsert;
 const modelTools=S.editing||$('#linkedViews').dataset.layout==='model';
 const toolLabel=modelTools?'流程与模型工具':['管线','管线标注'].includes(kind)?'管线工具':'';
 $('#inspectorBody').innerHTML=`<div class="object-tag">${esc(header)}</div>
  ${description?'<div class="object-name">'+esc(description)+'</div>':''}
  ${emptyInsert?'<p>该块没有可见几何。插入点 '+esc(it.xy?.join('，')||'未记录')+'。</p>':''}
  <section class="legend-detail" id="selectedLegend"></section>
  ${attributes.length?'<dl class="detail-table">'+attributes.map(a=>row(a.label,a.value)).join('')+'</dl>':''}
  ${refs.length?'<div class="section-title">流程关联</div>'+refCards(refs,canEditDrawing()):''}
  <div id="relatedContent"></div>
  ${toolLabel?'<details id="selectionTools"><summary>'+toolLabel+'</summary><div data-flow-content></div></details>':''}`;
 LegendPanel.detail($('#selectedLegend'),legend);
 const toolPanel=$('#selectionTools');
 if(toolPanel)toolPanel.ontoggle=()=>{if(toolPanel.open&&S.selected===it)Linked.select(it)};
 renderSelection();if(focus&&!emptyInsert)locate(it);
 $('#status').textContent=`图元 ${it.handle} · 图层 ${it.layer} · ${it.tag||it.name}`;
 const tag=record?.tag||it.tag;
 if(!tag||!S.capabilities?.enabled.logic||(S.drawing.team||'工艺')!=='工艺')return;
 // Valve material specifications are not instrument tags in the cause/effect matrix.
 if(legend&&PidLegend.isAnnotation(tag,S.drawing.platform))return;
 const host=$('#relatedContent'),platform=S.drawing.platform;
 const query=new URLSearchParams({tag,platform,team:'工艺',scope:'logic'});
 const related=await api('/api/related?'+query);
 if(!host.isConnected)return;
 const causes=related.causes.length?CauseMatrix.related((await ensureLogic(platform)).causes,related.causes,tag,platform):[];
 if(!host.isConnected||!(causes.length||related.effects.length))return;
 host.innerHTML='<div class="section-title">因果联锁</div>'+
  causes.map(c=>`<button class="link-card" data-cause="${c.id}"><span>${esc(CauseMatrix.signalName(c))}<small>${esc(c.name)} · ${c.count} 项动作</small></span><b>→</b></button>`).join('')+
  related.effects.map(e=>`<button class="link-card" data-effect="${e.id}"><span>${esc(e.name)}<small>${esc(e.system)} · 联锁输出</small></span><b>→</b></button>`).join('');
}
function followReferences(refs,preferred=null){
 const targets=[...new Set(refs.flatMap(ref=>ref.targets||[]))].filter(id=>id!==S.drawing.id&&S.drawingsById.has(id));
 const codes=[...new Set(refs.map(ref=>ref.code))].join(' / ');
 function open(id){
  S.linkContext={code:codes,targets};
  loadDrawing(id);
 }
 if(targets.includes(preferred)||targets.length===1){open(targets.includes(preferred)?preferred:targets[0]);return}
 if(!targets.length){
  toast(refs.every(r=>r.selfReference)?'这是当前图纸的图号':'目录内未找到关联图纸');
  return;
 }
 const options=targets.map(id=>{
  const d=S.drawingsById.get(id),edition=S.editions.get(id);
  return `<button type="button" class="link-card" data-reference-target="${esc(id)}"><span>${esc(d.code)}<small>${esc([d.title,d.platform,d.team,edition].filter(Boolean).join(' · '))}</small></span><b>↗</b></button>`;
 });
 modal('选择关联图纸',options.join(''));
 $$('#dialogBody [data-reference-target]').forEach(button=>button.onclick=()=>{
  $('#dialog').close();
  open(button.dataset.referenceTarget);
 });
}
function openReference(code,handle=null){
 const ref=S.drawing.references.find(r=>r.code===code&&(!handle||r.handle===handle));
 if(ref)followReferences([ref],canEditDrawing()?ref.preferredTarget:null);
}
const equipmentPageSize=75;
let equipmentRequest=0,equipmentController=null;
function cancelEquipmentRequest(){
 equipmentController?.abort();equipmentController=null;return ++equipmentRequest
}
async function renderEquipment(rows=null,total=0,offset=0){
 const request=cancelEquipmentRequest(),host=$('#tableView');
 const query=new URLSearchParams({q:S.query||'',platform:S.platform||'',team:S.team||'',offset:String(offset),limit:String(equipmentPageSize)});
 $('#drawingTitle').textContent='设备与仪表';$('#breadcrumb').textContent='工程图纸库 / 设备索引';
 if(!rows){
  host.innerHTML='<p class="empty" role="status">正在读取设备位号…</p>';
  const controller=equipmentController=new AbortController();
  try{
   const result=await api('/api/equipment?'+query,{signal:controller.signal});
   if(request!==equipmentRequest||S.tab!=='equipment'||query.get('q')!==(S.query||'')||query.get('platform')!==(S.platform||'')||query.get('team')!==(S.team||''))return;
   rows=result.equipment;total=result.total;
   if(offset && offset>=total)return renderEquipment(null,0,total?Math.floor((total-1)/equipmentPageSize)*equipmentPageSize:0);
  }catch(e){
   if(request!==equipmentRequest||S.tab!=='equipment')return;
   host.innerHTML='<p class="empty" role="status">'+esc(e.message)+' <button data-retry-equipment>重新读取</button></p>';
   host.querySelector('[data-retry-equipment]').onclick=()=>renderEquipment(null,0,offset);
   return;
  }finally{if(equipmentController===controller)equipmentController=null}
 }
 const page=rows.slice(0,equipmentPageSize);
 const drawingName=e=>{
  const d=S.drawingsById.get(e.drawingId);
  return [d?.code||e.platform,S.editions?.get(e.drawingId)].filter(Boolean).join(' · ');
 };

 const navigation=total>equipmentPageSize?`<nav class="equipment-pages" aria-label="设备结果翻页"><button data-equipment-prev ${offset?'':'disabled'}>上一页</button><form class="equipment-jump"><label>第 <input type="number" inputmode="numeric" min="1" max="${Math.ceil(total/equipmentPageSize)}" step="1" required aria-label="跳到第几页" title="输入页码后按回车" value="${Math.floor(offset/equipmentPageSize)+1}"> / ${Math.ceil(total/equipmentPageSize)} 页</label></form><button data-equipment-next ${offset+page.length<total?'':'disabled'}>下一页</button></nav>`:'';
 const heading=offset||page.length<total?`${offset+1}–${offset+page.length} / ${total.toLocaleString()} 处位号`:`${total.toLocaleString()} 处位号`;
 host.innerHTML=`<div class="table-heading"><h2>从图纸找到设备</h2><small aria-live="polite">${heading}</small></div>${navigation}<div class="results-scroll equipment-results" tabindex="0" aria-label="设备检索结果"><table><thead><tr><th>设备位号</th><th>中文描述</th><th>所在图纸</th><th>原图位置</th></tr></thead><tbody>${page.map(e=>`<tr><td><button class="details-link" data-open="${esc(e.drawingId)}" data-handle="${esc(e.handle)}">${esc(e.tag)}</button></td><td>${esc(e.name)}${e.occurrence?'<br><small class="muted">'+esc(e.occurrence)+'</small>':''}</td><td>${esc(drawingName(e))}<br><span class="muted">${esc(e.drawingTitle)}</span></td><td><button data-open="${esc(e.drawingId)}" data-handle="${esc(e.handle)}" aria-label="在原图定位 ${esc(e.tag)}">定位原图</button><small class="equipment-handle">CAD ${esc(e.handle)}</small></td></tr>`).join('')}</tbody></table>${!page.length?'<div class="empty">没有符合条件的设备</div>':''}</div>`;
 const jump=host.querySelector('.equipment-jump');
 if(jump)jump.onsubmit=async e=>{
  e.preventDefault();
  const next=(jump.querySelector('input').valueAsNumber-1)*equipmentPageSize;
  if(next===offset)return;
  await renderEquipment(null,0,next);
  host.querySelector('.equipment-jump input')?.focus({preventScroll:true});
 };
 for(const [selector,delta] of [['[data-equipment-prev]',-1],['[data-equipment-next]',1]]){
  const button=host.querySelector(selector);
  if(button)button.onclick=async()=>{
   await renderEquipment(null,0,offset+delta*equipmentPageSize);
   const target=host.querySelector(selector+':not(:disabled)')||host.querySelector('.equipment-pages button:not(:disabled)');
   target?.focus({preventScroll:true});
  };
 }
}
const logicRequests=new Map();
function ensureLogic(platform=S.drawing?.platform||S.platform||''){
 const version=JSON.stringify([libraryUpdates.version,S.capabilities?.logicVersions?.[platform],platform]);
 const entry=logicRequests.get(platform);
 if(entry?.version===version)return entry.request;
 const request=api('/api/logic?'+new URLSearchParams({platform})).then(CauseMatrix.read).catch(error=>{
  if(logicRequests.get(platform)?.request===request)logicRequests.delete(platform);
  throw error;
 });
 logicRequests.set(platform,{version,request});
 return request;
}
function matrixSource(item,label=item.source){
 const installed=S.capabilities?.logicSources?.[item.platform]||[];
 if(!installed.includes(item.source))return esc(item.source);
 const url='/api/logic-source?'+new URLSearchParams({platform:item.platform,file:item.source});
 const page=/^PDF第(\d+)页/.exec(item.cell||'');
 return '<a target="_blank" rel="noopener" href="'+esc(url+(page?'#page='+page[1]:''))+'">'+esc(label)+' ↗</a>';
}
let logicPlatform='',logicSystem='';
async function renderLogic(initial=false){
 const platforms=S.capabilities?.platforms||[];
 if(initial||!platforms.includes(logicPlatform))logicPlatform=S.platform||S.drawing?.platform||platforms[0]||'';
 const requested=logicPlatform;
 let l;
 if(S.logic?.causes[0]?.platform!==requested)$('#tableView').innerHTML='<p role="status">正在读取平台矩阵…</p>';
 try{l=await ensureLogic(requested)}catch(error){
  if(S.tab==='logic'&&logicPlatform===requested){
   $('#tableView').innerHTML='<p role="alert">'+esc(error.message)+'</p><button id="retryLogic">重试</button>';
   $('#retryLogic').onclick=()=>renderLogic();
  }
  return;
 }
 if(S.tab!=='logic'||logicPlatform!==requested)return;S.logic=l;
 const systems=['ESD','F&G'];
 const visible=x=>x.platform===logicPlatform&&(!logicSystem||x.system===logicSystem);
 const causes=l.causes.filter(visible),effects=l.effects.filter(visible);
 $('#drawingTitle').textContent=logicPlatform+' · 因果逻辑';
 $('#breadcrumb').textContent='工程图纸库 / 平台因果矩阵';
 $('#tableView').innerHTML=`<div class="table-heading"><h2>联锁输入与输出</h2><small>${causes.length} 项输入 · ${effects.length} 项输出 · ${causes.reduce((n,c)=>n+c.count,0)} 个执行动作</small></div>
 <div class="logic-tools"><select id="logicPlatform" aria-label="因果平台"></select><select id="logicSystem" aria-label="因果系统"></select>
 <input id="logicSearch" placeholder="搜索位号或描述" aria-label="搜索位号或描述"><button id="logicNotes">说明与符号</button></div><div id="logicRows" class="results-scroll" tabindex="0"></div>`;
 const p=$('#logicPlatform'),s=$('#logicSystem');
 p.replaceChildren(...platforms.map(v=>new Option(v,v)));p.value=logicPlatform;
 s.replaceChildren(new Option('全部系统',''),...systems.map(v=>new Option(v==='ESD'?'ESD 紧急关断':'F&G 火气',v)));s.value=logicSystem;
 p.onchange=()=>{logicPlatform=p.value;renderLogic()};
 s.onchange=()=>{logicSystem=s.value;renderLogic()};
 renderLogicRows('');$('#logicSearch').oninput=e=>renderLogicRows(e.target.value);
 $('#logicNotes').onclick=()=>modal(logicPlatform+' · 原表说明',l.notes.filter(visible).map(n=>`<div class="text-note">${esc(n.text)}<small> · ${esc(n.system)} · ${esc(n.cell||('NOTES!'+n.row))} · ${matrixSource(n)}</small>${n.original?'<details><summary>原文</summary>'+esc(n.original)+'</details>':''}</div>`).join('')||'<p>当前范围未收录说明。</p>');
}
function renderLogicRows(q){const term=q.trim().toLowerCase(),rows=S.logic.causes.filter(c=>c.platform===logicPlatform&&(!logicSystem||c.system===logicSystem)&&(CauseMatrix.signalName(c)+' '+c.name+' '+c.original).toLowerCase().includes(term));if(!rows.length){$('#logicRows').innerHTML='<p class="empty" role="status">当前平台和系统没有符合条件的输入。</p>';return}$('#logicRows').innerHTML=`<table><thead><tr><th>输入位号</th><th>输入条件 / 设备</th><th>关断级别</th><th>动作数</th><th>原表位置</th></tr></thead><tbody>${rows.map(c=>`<tr><td><button class="details-link" data-cause="${c.id}">${esc(c.tag||'原表未填写位号')}</button></td><td>${esc(c.name)}</td><td>${esc(c.level||'—')}</td><td>${c.count}</td><td class="muted">${esc(c.system)} · ${esc(c.cell)}</td></tr>`).join('')}</tbody></table>`}
async function showCause(id,effect=false){
 const platform=S.tab==='logic'?logicPlatform:S.drawing?.platform;
 const sourceDrawing=S.drawing;
 const matrix=await ensureLogic(platform);
 if(S.tab==='logic'?logicPlatform!==platform:S.drawing!==sourceDrawing)return;
 const item=(effect?matrix.effects:matrix.causes).find(x=>x.id===+id);
 if(!item)return;
 const group=effect?[item]:CauseMatrix.signals(matrix.causes,item);
 const byId=new Map((effect?matrix.causes:matrix.effects).map(x=>[x.id,x]));
 const title=signal=>(effect?'联锁输出 · ':'联锁输入 · ')+(effect?(signal.tag||signal.name):CauseMatrix.signalName(signal));
 modal(title(item),'<section class="matrix-modal"><div class="matrix-toolbar"></div><div class="matrix-detail"></div></section>');
 const toolbar=$('#dialogBody .matrix-toolbar'),detail=$('#dialogBody .matrix-detail');
 const switches=document.createElement('div');
 switches.className='matrix-switch';switches.setAttribute('role','group');switches.setAttribute('aria-label','联锁信号');
 const missing=effect?'':CauseMatrix.missingLimit(item,group);
 if(group.length>1)toolbar.append(switches);
 if(missing){
  const note=document.createElement('small');note.className='muted';
  note.textContent='原表未列该回路的'+missing+'信号';toolbar.append(note);
 }
 const original=document.createElement('span');original.className='matrix-original-link';toolbar.append(original);
 const buttons=new Map();
 if(group.length>1){
  for(const signal of group){
   const button=document.createElement('button');button.type='button';
   button.textContent=[CauseMatrix.limitName(signal),signal.tag||signal.name].filter(Boolean).join(' · ');
   button.onclick=()=>render(signal);
   buttons.set(signal.id,button);switches.append(button);
  }
 }
 function render(signal){
  $('#dialogTitle').textContent=title(signal);
  for(const [id,button] of buttons)button.setAttribute('aria-pressed',String(id===signal.id));
  original.innerHTML=matrixSource(signal,'查看原始因果逻辑表');
  original.hidden=!original.querySelector('a');
  const field=effect?'effect':'cause',otherField=effect?'cause':'effect';
  const entries=matrix.actions.filter(entry=>entry[field]===signal.id);
  if(!entries.length){detail.innerHTML='<p>原表没有标记此信号的关联项。</p>';return}
  detail.innerHTML=`<table class="matrix-detail-table"><thead><tr><th scope="col">${effect?'输入位号':'输出位号'}</th><th scope="col">描述</th><th scope="col">动作</th><th scope="col">单元格</th></tr></thead><tbody>${entries.map(entry=>{
   const other=byId.get(entry[otherField]);
   const mark=entry.mark==='l'?'●':entry.mark;
   const english=other?.original&&other.original!==other.name?'<small class="matrix-line-original">'+esc(other.original)+'</small>':'';
   const hint=entry.meaning?' title="'+esc(entry.meaning)+'" aria-label="'+esc(mark+' '+entry.meaning)+'"':'';
   return `<tr><td>${esc(other?.tag||'—')}</td><td><div>${esc(other?.name)}</div>${english}</td><td class="matrix-mark"><span${hint}>${esc(mark)}</span></td><td class="muted matrix-cell">${esc(entry.cell)}</td></tr>`;
  }).join('')}</tbody></table>`;
 }
 render(item);
}
async function coverage(){
 modal('文件覆盖与数据来源','<div data-coverage role="status">正在统计各平台图纸与设备…</div>');
 const host=$('[data-coverage]');
 try{
  const rows=await api('/api/equipment?view=coverage');
  if(!host.isConnected)return;
  host.innerHTML=`<p>图形和设备数据来自 DWG。因果逻辑按平台和系统读取，输入、输出和关系可查阅对应的来源文件及原表位置。中文图纸单独保存。</p><table><thead><tr><th>平台</th><th>DWG 图纸</th><th>设备位号出现位置</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.platform)}</td><td>${r.drawings}</td><td>${r.equipment.toLocaleString()}</td></tr>`).join('')}</tbody></table><p>设备位号、图号、工程单位和参数保留原始值。设备属性来自原始块属性，未填写的属性保持空缺。图纸关联只使用实际图号，缺少目标源图时明确提示。</p><p>中文标注通过 CAD 文字实体修改，另存为 DWG / DXF；阅读版 PDF 由中文矢量图生成。引用的旧图号或未提供的图纸不会自动替换为相似图纸。</p>`;
 }catch(e){if(host.isConnected)host.textContent=e.message}
}
$('#platforms').innerHTML=[''].map(p=>`<button data-platform="${p}" class="${!p?'active':''}">${p||'全部'}</button>`).join('');
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.queryCadBlock)showCadBlocks(b.dataset.queryCadBlock);if(b.dataset.quality)showQuality(b.dataset.quality);if(b.dataset.drawing)loadDrawing(b.dataset.drawing);if(b.dataset.open){$('#dialog').close();loadDrawing(b.dataset.open,b.dataset.handle||null,true,null,b.hasAttribute('data-cad-block'))}if(b.dataset.refcode)openReference(b.dataset.refcode,b.dataset.refhandle);if(b.dataset.cause)showCause(b.dataset.cause);if(b.dataset.effect)showCause(b.dataset.effect,true);if('platform'in b.dataset){S.platform=b.dataset.platform;if(S.tab==='logic')renderLogic(true);$$('[data-platform]').forEach(x=>x.classList.toggle('active',x===b));search()}if(b.dataset.tab)setTab(b.dataset.tab);if(b.dataset.export&&S.drawing){window.location.href=`/download/${S.drawing.id}/${b.dataset.export}`;$('#exportMenu').hidden=true}});
$('#search').addEventListener('input',e=>{
 S.query=e.target.value.trim();search.version++;search.controller?.abort();clearTimeout(search.timer);
 if(!S.query){search();return}
 showSearchStatus();search.timer=setTimeout(search,180);
});
$('#chineseMode').onclick=()=>setReaderLanguage('chinese');$('#originalMode').onclick=()=>setReaderLanguage('original');$('#fit').onclick=$('#fitSmall').onclick=fitView;$('#zoomIn').onclick=()=>zoom(1.35);$('#zoomOut').onclick=()=>zoom(1/1.35);$('#locate').onclick=()=>{locate();$('#inspector').hidePopover()};$('#toggleHotspots').onclick=e=>{S.hotspots=!S.hotspots;e.currentTarget.classList.toggle('active',S.hotspots);renderSelection()};$('#back').onclick=()=>{if(readerEntry?.depth)history.back()};$('#clearSelection').onclick=()=>$('#inspector').hidePopover();
$('#pidLegend').onclick=()=>LegendPanel.open();
$('#copyDrawingLink').onclick=async()=>{
 if(!S.drawing)return;
 const entry=currentReader();if(!entry)return;
 const url=new URL(readerUrl(entry.id,entry.handle,entry.sourceBlock),location.origin);
 for(const key of ['tab','panel'])url.searchParams.delete(key);
 try{await navigator.clipboard.writeText(url.href);toast('图纸定位链接已复制')}
 catch{
  modal('复制图纸定位链接','<label>定位链接<input class="share-location" id="shareLocation" readonly></label>');
  const input=$('#shareLocation');input.value=url.href;input.focus();input.select();
 }
};
$('#releaseNotes').onclick=async()=>{
 try{
  const response=await fetch('/release-notes.txt');if(!response.ok)throw Error('暂时无法读取更新说明');
  const parts=(await response.text()).split(/^## /m).slice(1);
  const sections=parts.map((part,i)=>{
   const [title,...lines]=part.split('\n'),groups=[];let group={title:'',points:[]};
   for(const line of lines){
    if(line.startsWith('### ')){if(group.points.length)groups.push(group);group={title:line.slice(4),points:[]}}
    else if(line.startsWith('- '))group.points.push(line.slice(2));
   }
   if(group.points.length)groups.push(group);
   const content=groups.map(g=>(g.title?'<h3>'+esc(g.title)+'</h3>':'')+'<ul>'+g.points.map(value=>'<li>'+esc(value)+'</li>').join('')+'</ul>').join('');
   return `<details class="release-note" ${!i?'open':''}><summary>${esc(title)}</summary>${content}</details>`;
  });
  modal('功能更新说明',sections.join(''));
 }catch(e){toast(e.message)}
};
$('#drawingInfo').onclick=()=>{S.selected=null;renderSelection();renderDrawingInfo();openInspector()};
$('#coverage').onclick=$('#fileCoverage').onclick=coverage;$('#sourceDownload').onclick=()=>{if(S.drawing)window.location.href='/download/'+S.drawing.id+'/original'};$('#exportToggle').onclick=()=>$('#exportMenu').hidden=!$('#exportMenu').hidden;$('#closeDialog').onclick=()=>$('#dialog').close();document.addEventListener('click',e=>{if(!e.target.closest('.export-wrap'))$('#exportMenu').hidden=true});
SheetNavigation.attach($('#viewport'),{state:()=>({view:S.view,fit:S.fit,version:S.loadVersion}),apply:setView,tap:(x,y)=>{
 const target=document.elementFromPoint(x,y)?.closest('#viewport [data-handle]');
 if(!target)return;
 const handle=target.dataset.handle,refs=drawingReferences(handle);
 if(refs.length&&!canEditDrawing())followReferences(refs);
 else selectItem(handle);
}});
$('#viewport').addEventListener('wheel',e=>{e.preventDefault();const r=$('#viewport').getBoundingClientRect();zoom(Math.exp(-e.deltaY*.0015),(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height)},{passive:false});window.addEventListener('resize',resizeView);document.addEventListener('keydown',e=>{if(document.querySelector('dialog[open]')||e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey)return;
 if($('#inspector').matches(':popover-open')&&e.key==='Escape'){$('#inspector').hidePopover();return}
 if(e.target.matches('input,textarea,select')||e.target.closest('#inspector'))return;if(e.key==='/'){e.preventDefault();openDirectory(true)}if(e.key.toLowerCase()==='f'&&S.tab==='drawings')fitView();if(e.key==='Escape'){$('#dialog').close();closeDirectory();if(!document.fullscreenElement)setWide(false)}});
let watchingLibrary=false;
async function startReader(){
 readerNotice('正在载入图纸目录');setDrawingControls(false);
 try{
  const [,published]=await Promise.all([initializeAccount(),api('/api/library-version?directory=1')]);
  await initializeSite(published.capabilities);
  if(!S.preferences)await initializeLibraryPreferences(published.instance);
  libraryUpdates.version=published.version;
  useCatalog(published.directory||await api('/api/catalog?view=directory'));
  if(!watchingLibrary){listenForUpdates();watchingLibrary=true}
  readerNotice();updateList();if(typeof renderPlatforms==='function')renderPlatforms();
  if(!S.catalog.length||!S.capabilities.enabled.drawings){renderEmptyLibrary();return}
  const params=new URLSearchParams(location.search),requested=location.hash.slice(1);
  const panel=params.get('panel'),tab=params.get('tab');
  // A direct index visit has no drawing to restore. Fetch the CAD when the reader asks for it.
  if(!requested&&!params.has('loc')&&!panel&&['equipment','logic'].includes(tab)&&S.capabilities.enabled[tab]){
   setTab(tab);return
  }
  const id=S.catalog.some(row=>row.id===requested)?requested:S.catalog[0].id;
  const handle=(!requested||requested===id)?params.get('loc'):null;
  const sourceBlock=!!handle&&params.get('entity')==='insert',saved=history.state?.pidReader;
  const restore=saved?.id===id&&(!handle||(saved.handle===handle&&!!saved.sourceBlock===sourceBlock))?saved:null;
  await loadDrawing(id,handle,true,restore,sourceBlock);
  if(['equipment','logic'].includes(tab))setTab(tab);
  if(['management','missing','attributes'].includes(panel)){
   if(panel!=='missing'&&S.role!=='viewer')toggleManagement(true);
   if(panel==='attributes')M.tab='attributes';
   setTab('management');
  }
 }catch(error){setDrawingControls(false);readerError('工作台加载失败',error,startReader)}
}
startReader();

async function showQuality(id){const q=await api('/api/quality');modal('原始记录核对项',q.review.filter(r=>id==='all'||r.drawing===id).map(r=>`<div class="text-note"><b>${esc(r.code)} · ${esc(r.handle)}</b><p>${esc(r.chinese)}</p><details><summary>查看原文</summary><pre>${esc(r.original)}</pre></details><button data-open="${r.drawing}" data-handle="${r.handle}">打开来源图纸</button></div>`).join('')||'<p>没有标记的核对项。</p>')}

function renderHitAreas(){
 const host=$('#hitAreas'),hits=[];const ns='http://www.w3.org/2000/svg';
 const index=S.drawing.objectIndex;
 const handles=new Set([...Object.keys(index?.objects||{}),...Object.keys(index?.owners||{}),...S.drawing.equipment.map(e=>e.handle),...S.drawing.references.filter(r=>!r.selfReference).map(r=>r.handle)]);
 S.itemsByHandle=new Map(S.drawing.items.map(item=>[item.handle,item]));
 for(const item of S.drawing.items){
  if((item.entity==='TEXT'||item.entity==='MTEXT')&&item.texts?.length===1&&PidLegend.isAnnotation(item.texts[0],S.drawing.platform))handles.add(item.handle)
 }
 S.hotspotHandles=new Set(S.drawing.equipment.map(e=>index?.owners?.[e.handle]||e.handle));
 S.objectBounds=new Map();S.focusBounds=new Map();
 const addHit=(handle,box,pad)=>{
  const [x,y,w,h]=box;
  const r=document.createElementNS(ns,'rect');
  for(const [k,v] of Object.entries({x:x-pad,y:y-pad,width:w+2*pad,height:h+2*pad,fill:'transparent','data-handle':handle,'pointer-events':'all'}))r.setAttribute(k,v);
  r.style.cursor='pointer';hits.push({node:r,area:(w+2*pad)*(h+2*pad)})
 };
 for(const handle of handles){
  const paths=S.pathsByHandle.get(handle);
  let box=S.itemsByHandle.get(handle)?.bounds;
  if(paths){
   const boxes=paths.map(p=>p.getBBox()),x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
   box=[x,y,Math.max(...boxes.map(b=>b.x+b.width))-x,Math.max(...boxes.map(b=>b.y+b.height))-y]
  }
  if(!box||box[2]>S.drawing.viewBox[2]*.12||box[3]>S.drawing.viewBox[3]*.12)continue;
  S.objectBounds.set(handle,box);
  addHit(handle,box,Math.min(S.drawing.viewBox[2]*.001,Math.max(box[2],box[3])*.1));
 }
 const merged=parts=>{
  const x=Math.min(...parts.map(b=>b[0])),y=Math.min(...parts.map(b=>b[1]));
  return [x,y,Math.max(...parts.map(b=>b[0]+b[2]))-x,Math.max(...parts.map(b=>b[1]+b[3]))-y]
 };
 for(const [handle,object] of Object.entries(index?.objects||{})){
  if(!['阀门','仪表'].includes(object.kind))continue;
  const boxes=object.members.map(h=>S.objectBounds.get(h)).filter(Boolean);
  if(!boxes.length)continue;
  S.focusBounds.set(handle,merged(boxes));S.hotspotHandles.add(handle);
  // Leaders and tag bubbles can reach across other valves. Their own hit areas
  // remain selectable; the empty gap between them is part of the drawing.
  if(S.itemsByHandle.get(handle)?.entity==='INSERT'&&S.objectBounds.has(handle))continue;
  const labels=new Set(object.labels.map(l=>l.handle));
  const outlines=object.members.filter(h=>!labels.has(h)&&S.itemsByHandle.get(h)?.entity!=='LEADER').map(h=>S.objectBounds.get(h)).filter(Boolean);
  if(outlines.length){const body=merged(outlines);S.objectBounds.set(handle,body);if(outlines.length>1)addHit(handle,body,0)}
 }
 // Paint smaller hit areas last so a large block cannot hide an adjacent label.
 // Finish geometry reads before changing the live SVG to avoid a layout per handle.
 const fragment=document.createDocumentFragment();
 for(const hit of hits.sort((a,b)=>b.area-a.area))fragment.append(hit.node);
 host.replaceChildren(fragment);
}

function setWide(enabled){document.body.classList.toggle('wide-mode',enabled);$('#wideMode').setAttribute('aria-pressed',String(enabled));$('#wideMode span').textContent=enabled?'退出大屏':'网页大屏';requestAnimationFrame(resizeView)}
$('#wideMode').onclick=()=>setWide(!document.body.classList.contains('wide-mode'));
$('#fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if($('#workbenchShell').requestFullscreen)await $('#workbenchShell').requestFullscreen();else{setWide(true);toast('当前浏览器使用网页大屏浏览')}}catch(e){setWide(true);toast('当前浏览器未允许屏幕全屏，已切换网页大屏')}};
document.addEventListener('fullscreenchange',()=>{$('#fullscreen span').textContent=document.fullscreenElement?'退出全屏':'全屏';requestAnimationFrame(resizeView)});
new ResizeObserver(()=>requestAnimationFrame(resizeView)).observe($('#canvas'));
$('#reviewAudit').onclick=async()=>{const q=await api('/api/quality'),a=q.reviewAudit;if(!a){toast('核对记录尚未载入');return}modal('原文逐项核对 · '+a.total+' 条',`<p>已确认 ${a.resolved} 条，需原设计确认 ${a.pending} 条。原设计“等待校核”的状态与翻译疑点分开记录。</p>${a.records.map(r=>`<div class="review-record"><b>${r.number}. ${esc(r.code)} · ${esc(r.category)}</b><p>${esc(r.corrected)}</p><p>${esc(r.conclusion)}</p><details><summary>原文及核对证据</summary><pre>${esc(r.original)}\n${esc(JSON.stringify(r.evidence,null,2))}</pre></details><button data-open="${r.drawing}" data-handle="${r.viewHandle||''}">${r.viewHandle?'定位到图内标注':'打开所属图纸'} ↗</button></div>`).join('')}`)};

function setDrawingControls(enabled){$('#treeObjects').disabled=!enabled;for(const selector of ['#drawingInfo','#printDrawings','#chineseMode','#originalMode','#fit','#fitSmall','#zoomIn','#zoomOut','#toggleHotspots','#exportToggle','#sourceDownload','#favoriteDrawing'])$(selector).disabled=!enabled}
function renderEmptyLibrary(){setDrawingControls(false);$('#drawingTitle').textContent=S.catalog.length?'图纸浏览已关闭':'开始建立图纸库';$('#breadcrumb').textContent='工程图纸库 / 欢迎';$('#status').textContent=S.catalog.length?'管理员已关闭图纸浏览，可在系统设置中开启':'图纸库为空 · 可以随时导入资料';$('#emptyCanvas').hidden=false;$('#emptyCanvas').innerHTML=`<div class="onboarding"><span class="eyebrow">本地 CAD 图纸库</span><h2>${S.catalog.length?'图纸浏览已关闭':'从第一张 DWG 开始'}</h2><p>上传原始 CAD，建立中文视图、设备索引和跨图关联。<br>资料保存在当前资料盘，导入完成后即可浏览和检索。</p>${S.role!=='viewer'?'<button class="solid-button" id="firstUpload">上传第一张图纸</button><button id="checkEnvironment">检查运行环境</button>':'<p>请管理员登录后导入图纸，完成后刷新页面即可查看。</p>'}</div>`;$('#inspectorBody').innerHTML='<p class="muted">导入后，点击设备可查看块属性，点击图号可跳转相关图纸。</p>';$('#firstUpload')?.addEventListener('click',()=>{if(S.role==='admin'){location.assign('/settings.html?step=3');return}toggleManagement(true);M.tab='upload';setTab('management')});$('#checkEnvironment')?.addEventListener('click',showSystemStatus)}

async function initializeLibraryPreferences(instance){S.libraryInstance=instance||(await api('/api/health')).instance;let storage;try{storage=window.localStorage}catch{storage={getItem:()=>null,setItem:()=>{}}}S.preferences=new LibraryPreferences(storage,'pid-library:'+S.libraryInstance+':'+(S.auth?.login||S.role));document.addEventListener('click',e=>{const b=e.target.closest('[data-library-filter]');if(!b)return;S.listFilter=b.dataset.libraryFilter;$$('[data-library-filter]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b))});search()});$('#favoriteDrawing').onclick=()=>{if(!S.drawing)return;const active=S.preferences.toggle(S.drawing.id);updateFavoriteButton();search();toast(active?'已收藏，可在目录“收藏”中快速打开':'已取消收藏')};window.addEventListener('storage',e=>{if(e.key===S.preferences.key){S.preferences.reload();updateFavoriteButton();search()}})}
function updateFavoriteButton(){const b=$('#favoriteDrawing');b.disabled=!S.drawing;const active=!!S.drawing&&S.preferences?.has(S.drawing.id);b.textContent=active?'★ 已收藏 · 点击取消':'☆ 收藏当前图纸';b.setAttribute('aria-pressed',String(!!active));b.classList.toggle('active',!!active)}
