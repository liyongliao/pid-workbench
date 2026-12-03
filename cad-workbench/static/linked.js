// The CAD and 3D views share the active drawing and its original handles.
const Linked=(()=>{
 const el=id=>document.getElementById(id);
 let capabilities=null,modelEnabled=false;
 let render,draw,objects=new Map(),outlines=new Map(),paths=new Map(),selectedSheet=null;
 let graphicsFailed=false;
 let sequence=0,mode='split',preferredMode='split',needsScene=true;
 let sheetItems=new Map(),flowEdges=new Map(),traceHandle=null,pathStart=null;
 let authored=false,assembly=null,preview=null,compare=false,reviewCamera=null;
 let drawingMarkers=[],sourceRecords=new Map(),recordsVersion=0,focusRequest=null,autoModelAvailable=false;
 let pipeLinks=null,pipeRequest=null,pipeModule=null,previewPipe=null,pipeReturnMode=null;
 function needsPipeLinks(item){
  return draw?.platform==='PRP'&&(PidScene.prpPipeNumber(item)||
   item?.layer==='AS_LAB'&&/^(TEXT|MTEXT)$/.test(item.entity)&&item.texts?.length===1&&PidLegend.isSize(item.texts[0])||
   item?.entity==='INSERT'&&item.layer==='AS_PIPE'&&/^ARROW2(?:-C)?$/i.test(item.block)||
   item?.layer==='AS_PIPE'&&/^(LINE|LWPOLYLINE|POLYLINE)$/.test(item.entity))
 }
 function sourcePipePanel(item){
  el('prpPipeSource')?.remove();
  if(!item||!needsPipeLinks(item))return;
  const drawing=draw,table=el('sheetFlowTools')||el('inspectorBody').querySelector('.detail-table');
  if(!table)return;
  if(pipeLinks&&pipeModule){
   const segment=pipeModule.sourceSegment(pipeLinks,item.handle);
   const sourceDirection=pipeLinks.directionSegments?.[segment];
   const canPreview=pipeModule.curveFor(pipeLinks,segment)?.points&&!preview&&!previewPipe&&modelAllowed()&&capabilities.modelPolicy!=='off'&&
    (sourceDirection||authored&&sceneVisible()&&render?.sheet&&!render.sheet.pieces.has(segment));
   pipeModule.showLinks(table,pipeLinks,item,PidScene.prpPipeNumber(item),handle=>{
    focusRequest=mode==='drawing'?null:handle;selectItem(handle,true)
   },()=>{pipeLinks=null;sourcePipePanel(item)},canPreview?()=>changePipeView(segment):null);
   return
  }
  const status=document.createElement('p');status.className='muted';status.id='prpPipeSource';
  status.textContent='正在核对原图管线句柄…';table.before(status);
  if(pipeRequest)return;
  pipeRequest=Promise.all([import('./prp-pipe-links.js'),fetch('/api/drawing/'+encodeURIComponent(draw.id)+'/pipe-links')
   .then(async response=>{
    if(response.status===401)loginRedirect();
    if(!response.ok)throw Error();return response.json()
   }).catch(()=>({available:false}))]).then(([module,data])=>{
   if(draw!==drawing)return;
   pipeModule=module;
   pipeLinks=data.drawingDigest===drawing.drawingDigest?data:{available:false};
   if(pipeLinks.available)module.applyLinks(pipeLinks,objects);
   list();select(S.selected);
   const selected=S.selected;
   if(pipeLinks.segments?.[selected?.handle]){
    const choice=PidLegend.selection(selected,displayObject(selected.handle),indexed(selected.handle),S.clickedHandle,draw.platform);
    LegendPanel.detail(el('selectedLegend'),choice,selected)
   }
  }).catch(()=>{if(draw===drawing&&needsPipeLinks(S.selected))toast('原图管线关联暂未载入，可重新选择。')})
   .finally(()=>{if(draw===drawing)pipeRequest=null})
 }
 function changePipeView(segment){
  const restoreMode=!segment&&pipeReturnMode;
  pipeReturnMode=segment?mode:null;previewPipe=segment;needsScene=true;focusRequest=null;
  el('returnPipeAssembly')?.remove();
  if(segment){
   const back=document.createElement('button');back.id='returnPipeAssembly';back.type='button';
   back.textContent=pipeReturnMode==='drawing'?'返回图纸':authored?'返回空间装配':'返回本图三维';
   back.onclick=()=>changePipeView(null);el('modelReset').before(back);
   el('inspector').hidePopover()
  }
  if(segment&&mode==='drawing')layout(matchMedia('(max-width: 700px)').matches?'model':'split');
  else if(restoreMode==='drawing')layout('drawing');
  else showSource()
 }
 function notice(msg){el('modelEmpty').textContent=msg;el('modelEmpty').hidden=!msg}
 function graphicsMessage(message){
  el('graphicsMessage').textContent=message;el('graphicsRecovery').hidden=!message
 }
 function graphicsChanged(view){
  if(view!==render||!sceneVisible())return;
  graphicsMessage(view.graphics.lost?'三维显示已中断，正在等待浏览器恢复。图纸仍可使用。':'')
 }
 async function retryGraphics(){
  const drawing=draw;
  let pose;
  if(render?.graphics.lost){
   const {camera,control,sheet,sheetFit}=render;
   pose={eye:camera.position.clone(),up:camera.up.clone(),target:control.target.clone(),near:camera.near,far:camera.far,viewIndex:sheet?.viewIndex,sheetFit};
   const canvas=render.canvas;render.dispose();render=null;
   canvas.replaceWith(canvas.cloneNode(false));needsScene=true
  }else if(graphicsFailed){
   const canvas=el('modelSurface');canvas.replaceWith(canvas.cloneNode(false))
  }
  graphicsFailed=false;graphicsMessage('');
  const pending=showSource(),request=sequence;await pending;
  if(!pose||request!==sequence||draw!==drawing||!render?.sheet)return;
  if(render.sheet.views?.[pose.viewIndex]){
   render.reset(pose.viewIndex);el('sheetView').value=String(pose.viewIndex)
  }
  render.camera.position.copy(pose.eye);render.camera.up.copy(pose.up);render.control.target.copy(pose.target);
  render.camera.near=pose.near;render.camera.far=pose.far;render.sheetFit=pose.sheetFit;
  render.camera.updateProjectionMatrix();render.control.update();render.invalidate()
 }
 el('retryGraphics').onclick=retryGraphics;
 el('graphicsDrawing').onclick=()=>{
  const tab=document.querySelector('button[data-layout=drawing]');tab.click();tab.focus({preventScroll:true})
 };
 window.addEventListener('pagehide',event=>{
  if(!render)return;
  if(event.persisted){render.setActive(false);return}
  ++sequence;render.dispose();render=null;needsScene=true
 });
 window.addEventListener('pageshow',event=>{if(event.persisted)visibility()});
 function bind(data,geometry){
  const changed=draw!==data;draw=data;paths=geometry;
  if(changed){
   pipeLinks=null;pipeRequest=null;previewPipe=null;pipeReturnMode=null;el('returnPipeAssembly')?.remove();
   sheetItems=S.itemsByHandle;
   const tag=globalThis.PidProject?.vessels?.[data.code];
   const recipe=preview?.recipe||data.sheetModel;
   assembly=!compare&&recipe?.version===3?recipe.assembly:null;
   authored=!!globalThis.PidProject?.loadAssembly && (!!assembly || !compare && !recipe && globalThis.PidProject.matchesDrawing?.(data) || !!tag && data.items.some(i=>i.tag===tag));
   const basis=el('modelBasis');
   basis.querySelector('section')?.remove();
   const project=globalThis.PidProject;
   const lines=project?.drawingNotes?project.drawingNotes(data):project?.notes?.[data.code];
   if(lines?.length){
    const section=document.createElement('section');
    lines.forEach((line,i)=>{const part=document.createElement(i?'p':'b');part.textContent=line;section.append(part)});
    basis.append(section)
   }
   el('modelSource').textContent=preview?'待审核模型':recipe?'已发布模型':authored?'手工精细模型':'按本图生成';
   const svg=el('scene').firstElementChild;
   const staticCurves=!!data.assets?.[S.mode]&&svg&&!svg.querySelector('animate,animateMotion,animateTransform,set,script,link')&&
    ![...svg.querySelectorAll('style')].some(style=>/@import|(?:^|[;{])\s*d\s*:/i.test(style.textContent));
   objects=PidScene.assemble(data,paths,S.sheetFrame||data.viewBox,compare||authored?null:recipe,staticCurves);outlines=new Map();
   flowEdges=PidScene.flowGraph(objects);traceHandle=null;pathStart=null;focusRequest=null;sourceRecords=new Map();
   autoModelAvailable=PidScene.hasSchematic(data,objects);
   const version=++recordsVersion;
   const source=authored&&!compare&&!preview?globalThis.PidProject?.pipingSource?.(data):null;
   source?.then(scene=>{
    if(draw!==data||version!==recordsVersion)return;
    sourceRecords=PidScene.assemblyRecords(scene,data);list();
    if(S.selected)select(S.selected)
   }).catch(()=>{});
   for(const o of objects.values())for(const h of o.outline||[])outlines.set(h,o.handle)
  }
  const hit=document.createDocumentFragment();
  for(const o of objects.values()){
   if(o.kind!=='管线')continue;
   for(const path of paths.get(o.handle)||[]){
    if(path.tagName.toLowerCase()!=='path')continue;
    const target=document.createElementNS('http://www.w3.org/2000/svg','path');
    target.setAttribute('d',path.getAttribute('d'));target.dataset.handle=o.handle;
    target.setAttribute('fill','none');target.setAttribute('stroke','transparent');target.setAttribute('stroke-width','6');
    target.setAttribute('vector-effect','non-scaling-stroke');target.setAttribute('pointer-events','stroke');hit.append(target)
   }
  }
  el('hitAreas').prepend(hit);
  configure(capabilities);
  list();if(changed){selectedSheet=null;needsScene=true;showSource()}
  else if(render)select(S.selected)
 }
 function indexed(handle){return draw?.objectIndex?.objects?.[handle]}
 function owner(handle){
  const parent=draw?.objectIndex?.owners?.[handle];
  if(parent)return parent;
  if(indexed(handle))return handle;
  if(authored&&(sourceRecords.has(handle)||render?.sheet?.byId.has(handle)))return handle;
  return outlines.get(handle)||handle
 }
 function pipeRecord(handle,record){
  const item=sheetItems.get(handle);
  if(!record?.number||draw?.platform!=='PRP'||item?.layer!=='AS_PIPE')return record;
  const label=pipeLinks?.labels?.[pipeLinks.segments?.[handle]?.[0]];
  if(label&&PidLegend.normalize(label.text)===PidLegend.normalize(record.number))return record;
  // Older spatial assemblies assigned printed line numbers by proximity. Preserve independent valve records.
  return {...record,number:null,size:null,service:null}
 }
 function displayObject(handle){
  const obj=objects.get(handle),record=indexed(handle);
  const source=pipeRecord(handle,sourceRecords.get(handle)||render?.sheet?.flow?.objects.get(handle));
  if(obj&&(obj.sourcePipeLabel||pipeLinks?.segments?.[handle]))return obj;
  if(source?.number||source?.name||!record&&!obj&&source){
   const label=source.number||source.name||sheetItems.get(handle)?.tag||source.kind+' · '+handle;
   return {...obj,handle,kind:source.kind,label,lineTags:source.number?[source.number]:obj?.lineTags,description:record?.title||obj?.description||source.kind,annotation:false}
  }
  if(!record||record.kind==='CAD 符号'&&obj&&!record.labels?.length)return obj;
  const tag=record.tag||sheetItems.get(handle)?.tag;
  const spec=record.labels.find(l=>!['function','loop','suffix'].includes(l.role)&&/\d/.test(l.text))?.text;
  return {...obj,handle,kind:record.kind,label:tag||[record.title,spec].filter((v,i)=>v&&(!i||v!==record.title)).join(' · '),
   description:record.title,annotation:false}
 }
 function list(){
  const host=el('objectGroups');if(el('objectTree').hidden)return;
  const q=PidLegend.normalize(el('objectQuery').value);
  const groups=new Map();
  const source=sourceRecords.size?sourceRecords:render?.sheet?.flow?.objects||new Map();
  const handles=new Set([...objects.keys(),...Object.keys(draw?.objectIndex?.objects||{})]);
  for(const [id,entry] of source)if(sheetItems.has(id)&&(entry.number||entry.name||entry.size||entry.service))handles.add(id);
  for(const handle of handles){
   if(owner(handle)!==handle)continue;
   const o=displayObject(handle);
   if(!o||o.annotation)continue;
   const data=pipeRecord(handle,source.get(handle));
   if(q&&![o.label,o.handle,o.description,data?.number,data?.name,data?.size,data?.service,...(indexed(handle)?.labels||[]).map(l=>l.text)].some(s=>PidLegend.normalize(s).includes(q)))continue;
   if(!groups.has(o.kind))groups.set(o.kind,[]);groups.get(o.kind).push(o)
  }
  const fragment=document.createDocumentFragment();
  const priority=([kind])=>kind==='管线标注'||kind==='CAD 符号'?1:0;
  const ordered=q?[...groups].sort((a,b)=>priority(a)-priority(b)):groups;
  for(const [kind,items] of ordered){const details=document.createElement('details');details.open=true;
   const title=document.createElement('summary');title.textContent=kind+' · '+items.length;details.append(title);
   for(const o of items){const b=document.createElement('button');b.className='object-row';b.dataset.cad=o.handle;b.title=o.description+' · '+o.handle;b.textContent=o.label;b.classList.toggle('active',o.handle===selectedSheet);details.append(b)}fragment.append(details)
  }
  if(!groups.size)fragment.append('未找到匹配对象');host.replaceChildren(fragment)
 }
 function tree(on){
  el('libraryTree').hidden=on;el('objectTree').hidden=!on;el('treeDrawings').setAttribute('aria-pressed',!on);el('treeObjects').setAttribute('aria-pressed',on);if(on)list()
 }
 el('treeObjects').onclick=()=>{if(draw){setTab('drawings');tree(true)}};
 el('treeDrawings').onclick=()=>tree(false);
 el('objectQuery').oninput=list;
 el('objectGroups').onclick=e=>{
  const button=e.target.closest('[data-cad]');if(!button)return;
  focusRequest=mode==='drawing'?null:owner(button.dataset.cad);
  selectItem(button.dataset.cad,true)
 };
 function sceneVisible(){return mode!=='drawing'&&!el('linkedViews').hidden}
 function visibility(){
  const visible=sceneVisible();render?.setActive(visible);
  if(visible){if(render)graphicsChanged(render);if(needsScene)showSource()}
 }
 function layout(newMode){
  if(newMode!=='drawing'&&!modelAllowed())newMode='drawing';
  const wasDrawing=mode==='drawing';
  mode=newMode;el('linkedViews').dataset.layout=mode;
  render?.setActive(sceneVisible());
  if(render)graphicsChanged(render);
  if(wasDrawing&&mode!=='drawing'&&graphicsFailed)retryGraphics();
  document.querySelectorAll('button[data-layout]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.layout===mode)));
  requestAnimationFrame(()=>{resizeView();render?.invalidate();if(needsScene)showSource()})
 }
 document.querySelectorAll('button[data-layout]').forEach(b=>b.onclick=()=>{if(CandidateComparison.showing){CandidateComparison.clear(false);renderSelection()}preferredMode=b.dataset.layout;layout(preferredMode)});
 el('modelReset').onclick=()=>{if(graphicsFailed||render?.graphics.lost)retryGraphics();else if(needsScene)showSource();else render?.reset();label('')};
 el('modelFocus').onclick=()=>render?.focus();
 function label(text){el('modelTag').textContent=text;el('modelTag').hidden=!text}
 function selCAD(item){
  for(const p of drawingMarkers)p.classList.remove('linked-highlight');
  const members=item?(S.sourceBlock?[item.handle]:indexed(item.handle)?.members||[item.handle]):[];
  drawingMarkers=members.flatMap(h=>paths.get(h)||[]);
  for(const p of drawingMarkers)p.classList.add('linked-highlight');
  selectedSheet=item?.handle||null;
  for(const b of el('objectGroups').querySelectorAll('.active'))b.classList.remove('active');
  if(item)el('objectGroups').querySelector('[data-cad="'+CSS.escape(item.handle)+'"]')?.classList.add('active')
 }
 function flowSelection(handle){
  if(pipeLinks?.geometry?.[handle]?.short)return {handle,target:handle,graph:{objects,edges:flowEdges},key:handle,cadKey:handle,connected:false};
  if(draw?.platform==='PRP'&&PidScene.prpPipeNumber(sheetItems.get(handle))){
   const segment=pipeLinks?.labels?.[handle]?.segment;
   if(segment&&!pipeLinks.geometry[segment].short)return {...flowSelection(segment),handle};
   return {handle,target:handle,graph:{objects,edges:flowEdges},key:handle,cadKey:handle,connected:false}
  }
  const sheet=render?.sheet,ids=indexed(handle)?.members||[];
  const matches=new Set(ids.map(id=>render?.pieceFor(id)).filter(Boolean));
  const target=sheet?.byId.has(handle)?handle:matches.size===1?[...matches][0]:handle;
  const assemblyFlow=sheet?.flow,source=sheet?.byId.get(target)?.linked;
  const assemblyKey=assemblyFlow?.objects.has(target)?target:source?.length===1&&assemblyFlow?.objects.has(source[0])?source[0]:null;
  const record=pipeRecord(handle,assemblyFlow?.objects.get(assemblyKey));
  const cadKey=objects.has(handle)?handle:outlines.get(handle)||target;
  const useAssembly=record&&(assemblyFlow.edges.has(assemblyKey)||record.offSheet?.length||!flowEdges.has(cadKey));
  const graph=useAssembly?assemblyFlow:{objects,edges:flowEdges},key=useAssembly?assemblyKey:cadKey;
  const object=graph.objects.get(key);
  const connected=graph.edges.has(key)||object?.linked?.some(id=>graph.edges.has(id));
  return {handle,target,graph,key,cadKey,assemblyKey,record:record||pipeRecord(handle,sourceRecords.get(handle)),connected}
 }
 function pathTo(end){
  if(!pathStart||end.handle===pathStart.handle)return null;
  const start=flowSelection(pathStart.handle),assemblyFlow=render?.sheet?.flow;
  const useAssembly=assemblyFlow?.edges.has(start.assemblyKey)&&assemblyFlow.edges.has(end.assemblyKey);
  const path=useAssembly?PidScene.flowPath(assemblyFlow.objects,assemblyFlow.edges,start.assemblyKey,end.assemblyKey):
   PidScene.flowPath(objects,flowEdges,start.cadKey,end.cadKey);
  return path&&{...path,source:useAssembly?'装配接点':'CAD 接点'}
 }
 function flowTools(item,selection,o,trace,path){
  const {target,graph,record,connected}=selection,flowObjects=graph.objects;
  const prior=el('sheetFlowTools')?.querySelector('[data-line-locations]');
  el('sheetFlowTools')?.remove();
  if(!item)return;
  const type=indexed(item.handle)?.kind==='阀门'?'阀门':record?.kind||displayObject(item.handle)?.kind||o?.kind;
  const kind=type==='设备'&&/泵|压缩机|马达|电机|透平/.test(item.name||o?.description||'')?'动力设备':type==='管线标注'?'管线':type;
  const canBrowse=!previewPipe&&!pipeLinks?.geometry?.[pipeLinks?.labels?.[item.handle]?.segment||target]?.short&&capabilities?.enabled?.models&&['阀门','管线','仪表','设备','动力设备'].includes(kind);
  const sourceLabel=indexed(item.handle)?.kind==='管线标注'?indexed(item.handle).title:null;
  const sourceNumber=pipeLinks?.labels?.[item.handle]?.text||pipeLinks?.labels?.[pipeLinks?.segments?.[item.handle]?.[0]]?.text;
  const rawNumber=sourceNumber||record?.number||sourceLabel||(o?.lineTags?.length===1?o.lineTags[0]:null)||(o?.kind==='管线标注'?o.label:null);
  const number=PidLegend.normalize(rawNumber);
  const canFind=/^(?:DN)?\d+(?: \d+\/\d+|\/\d+)?"?-[A-Z][A-Z0-9]{0,3}-(?:\d+-)?\d+-[A-Z]\d[A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*$/.test(number);
  if(kind!=='阀门'&&!canFind&&!connected&&!record?.offSheet?.length&&!record?.size&&!record?.service&&!record?.number&&!record?.dimensions&&!canBrowse&&!pathStart)return;
  const tools=document.createElement('section');
  tools.id='sheetFlowTools';
  const title=document.createElement('div');title.className='section-title';title.textContent='本图流程与模型';tools.append(title);
  const actions=document.createElement('div');actions.className='sheet-flow-actions';tools.append(actions);
  const button=(text,action)=>{
   const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=action;actions.append(b);return b
  };
  const tracing=traceHandle===item.handle;
  if(connected||record?.offSheet?.length){
   const toggle=button(tracing?'收起流程':'追踪相连管段',()=>{pathStart=null;traceHandle=tracing?null:item.handle;select(item)});
   toggle.setAttribute('aria-pressed',String(tracing));
   if(tracing){
    const counts=new Map();
    for(const h of trace){const kind=flowObjects.get(h).kind;counts.set(kind,(counts.get(kind)||0)+1)}
    const summary=document.createElement('p');summary.className='muted';
    summary.textContent=[...counts].map(([kind,n])=>kind+' '+n).join(' · ')+'。按本图接点追踪至设备或图纸边界。';tools.append(summary);
    const refs=new Map();
    for(const h of trace)for(const port of flowObjects.get(h).offSheet||[])refs.set(port.refHandle||[port.text,port.ref,port.from].join('/'),port);
    for(const port of refs.values()){
     const ref=document.createElement('button');ref.className='link-card';ref.textContent=(port.both?'来自 / 去往 ':port.from?'来自 ':'去往 ')+port.text+(port.ref?' · '+port.ref:'');
     const linked=draw.references.find(r=>r.handle===port.refHandle);
     if(linked){ref.dataset.refcode=linked.code;ref.dataset.refhandle=linked.handle}else ref.disabled=true;
     tools.append(ref)
    }
   }
  }
  if(!pathStart&&connected){
   button('设为路径起点',()=>{
    pathStart={handle:item.handle,label:displayObject(item.handle)?.label||item.tag||item.handle};
    traceHandle=null;select(item)
   }).dataset.pathStart='';
  }else if(pathStart){
   button('清除路径',()=>{pathStart=null;select(item)}).dataset.pathClear='';
   const note=document.createElement('p');note.className='muted';note.dataset.pathSummary='';note.setAttribute('role','status');
   const origin='起点 '+pathStart.label+'。';
   note.textContent=origin+(item.handle===pathStart.handle?'请在本图或三维模型选择终点。':path?
    '按'+path.source+'最少经过 '+path.steps+' 处连接。'+(path.multiple?'存在多条等长通路，已标出各分支。':'已标出连接两个对象的图元。'):'本图未找到两者之间可核对的通路。');
   tools.append(note)
  }
  if(canBrowse){
   button('选用模型资产',async()=>{
    const source=draw,ready=showSource();
    try{
     const {chooseAsset}=await import('./sheet-assets.js');
     if(draw!==source||S.selected?.handle!==item.handle||selectedSheet!==item.handle)return;
     const placement=async()=>{
      await ready;
      if(draw!==source||S.selected?.handle!==item.handle)return {};
      return {view:render,target:flowSelection(item.handle).target};
     };
     await chooseAsset({kind,item,platform:draw.platform,placement,refresh:()=>{if(mode==='drawing')layout('split');select(item)}})
    }catch{toast('资产面板载入失败，可重新打开')}
   });
   const sheet=render?.sheet,id=render?.pieceFor(target)||target;
   const store=sheet?.assetStore,binding=render?.assetBindings?.get(id),saved=store?.get(id);
   const kept=binding&&saved&&binding.ref.digest===saved.digest&&binding.ref.model===saved.model&&binding.ref.node===saved.node;
   if(binding||saved){
    const note=document.createElement('p');note.className='muted';
    note.textContent=(binding?(kept?'本机复用 · ':'本次试配 · '):'本机复用待恢复 · ')+(binding?.ref.name||saved.name);
    if(sheet?.assetErrors?.has(id)&&!binding)note.textContent+=' · '+sheet.assetErrors.get(id);
    tools.append(note);
    if(binding&&!kept){
     if(store)button('在本机此图保留',()=>{
      try{store.set(id,binding.ref);select(item);toast('已保留此构件的本机复用设置')}catch{toast('浏览器存储不可用，当前试配仍可查看')}
     });
     button(saved?'撤销本次试配':'还原图示构件',()=>{
      binding.restore();select(item);
      if(saved)import('./sheet-asset-bindings.js').then(m=>m.restoreSheetAssets(render,store,()=>select(S.selected)))
     })
    }
    if(saved)button('取消复用',()=>{
     try{store.remove(id);binding?.restore();select(item);toast('已取消此构件的本机复用')}catch{toast('浏览器暂未能移除本机复用设置')}
    })
   }
  }
  const specs=[];
  if(record?.number)specs.push(['装配记录管线号',record.number]);
  if(kind==='阀门'){
   const valveSize=record?.valveSize||PidScene.valveSizeRecord(indexed(item.handle),item);
   if(valveSize){
    const list=valveSize.entries.map(e=>e.text+' · '+(e.association||'原图标注')+' '+e.handle);
    specs.push([valveSize.size?'阀门规格标注':'待核尺寸标注',list.join(' / ')])
   }
   const connectionSize=record?.connectionSize||(record?.kind==='管线'?record.size:null);
   if(connectionSize&&connectionSize!==valveSize?.size)specs.push(['配管参考口径',connectionSize])
  }else if(record?.size)specs.push(['装配记录公称尺寸',record.size]);
  if(record?.service)specs.push(['装配记录介质代号',record.service]);
  if(record?.dimensions){
   const [diameter,length,basis]=record.dimensions;
   if(diameter>0&&length>0){
    specs.push(['装配记录直径',Number((diameter*1000).toFixed(2))+' mm']);
    specs.push(['装配记录尺寸'+(basis?'（'+basis+'）':''),Number((length*1000).toFixed(2))+' mm'])
   }
  }
  if(specs.length){
   const dl=document.createElement('dl');dl.className='detail-table';
   dl.innerHTML=specs.map(pair=>row(...pair)).join('');tools.append(dl)
  }
  if(canFind){
   const key=JSON.stringify([draw.id,item.handle,number]);
   if(prior?.dataset.lineLocations===key)tools.append(prior);
   else{
    const box=document.createElement('details'),summary=document.createElement('summary'),results=document.createElement('div');
    box.dataset.lineLocations=key;box.className='pipe-locations';summary.textContent='本管线其他图纸位置';
    results.setAttribute('aria-live','polite');box.append(summary,results);tools.append(box);
    const drawing=draw;let loaded=false;
    box.ontoggle=async()=>{
     if(!box.open||loaded)return;loaded=true;
     try{const {showLocations}=await import('./pipe-locations.js');await showLocations(results,drawing,item.handle,number,async(id,handle,geometry)=>{
       await loadDrawing(id,handle);
       if(draw?.id!==id||S.selected?.handle!==owner(handle))return;
       if(!geometry&&S.selected.handle!==handle)locate(sheetItems.get(handle));
       if(geometry&&mode!=='drawing'){
        focusRequest=S.selected.handle;select(S.selected)
       }
      },pipeLinks)}
     catch{loaded=false;results.textContent='未能载入位置，请收起后重新打开。'}
    }
   }
  }
  if(!actions.childElementCount&&!specs.length&&!canFind)return;
  const table=el('inspectorBody').querySelector('.detail-table');
  if(table)table.before(tools)
 }
 function select(item){
  if(traceHandle!==item?.handle)traceHandle=null;
  if(focusRequest!==item?.handle)focusRequest=null;
  selCAD(item);
  if(!draw)return;
  if(previewPipe&&pipeModule?.sourceSegment(pipeLinks,item?.handle)!==previewPipe){
   changePipeView(null)
  }
  {
   const o=objects.get(item?.handle);
   const selection=flowSelection(item?.handle),{target,graph,key}=selection;
   const tracing=traceHandle!=null&&traceHandle===item?.handle;
   const trace=tracing?PidScene.traceFlow(graph.objects,graph.edges,key):[];
   const path=item?pathTo(selection):null,marked=tracing?trace:path?.handles;
   const printed=draw.platform==='PRP'&&PidScene.prpPipeNumber(item);
   const segment=pipeModule?.sourceSegment(pipeLinks,item?.handle),marks=pipeLinks?.directionSegments?.[segment]?.arrows||[];
   const arrow=pipeLinks?.arrows?.[item?.handle];
   const primary=segment||target;
   const localMark=previewPipe&&arrow?.segment===previewPipe&&render?.sheet?.pieces.has(item.handle);
   const exactHighlight=localMark?[item.handle]:segment&&!pipeModule.curveFor(pipeLinks,segment)?.short&&render?.sheet?.pieces.has(segment)?[segment]:[];
   const shown=render?.highlight(primary,marked||(printed||segment?exactHighlight:null));
   if(segment){
    const title=el('inspectorBody').querySelector('.object-tag');
    const numbers=pipeLinks.segments[segment]||[];
    if(title&&!arrow&&numbers.length)title.textContent=pipeLinks.labels[numbers[0]].text;
    const ids=[segment,...numbers,...marks];
    for(const id of ids)for(const p of paths.get(id)||[]){p.classList.add('linked-highlight');drawingMarkers.push(p)}
   }
   el('modelFocus').disabled=!shown;
   if(shown&&focusRequest){render.focus();focusRequest=null}
   flowTools(item,selection,o,trace,path);sourcePipePanel(item);
   if(marked){
    const members=marked.flatMap(key=>[key,...(objects.get(key)?.outline||[]),...(objects.get(key)?.tap?.evidence||[])]);
    for(const h of new Set(members))for(const p of paths.get(h)||[]){p.classList.add('linked-highlight');drawingMarkers.push(p)}
    label((tracing?'本图流程':'两点通路')+' · '+marked.length+' 个图元');return
   }
   if(printed||segment){
    const text=printed||pipeLinks.labels[pipeLinks.segments[segment]?.[0]]?.text||'';
    label([text,segment?'原图管段 '+segment:'',arrow?pipeModule.directionText(arrow.angle):'',shown?'对应本图构件':''].filter(Boolean).join(' · '));return
   }
   if(authored){
    const owners=render?.sheet?.byId.get(item?.handle)?.linked||[];
    const captions=render?.sheet?.labels?.filter(l=>l.connection&&(l.id===item?.handle||owners.includes(l.id)))||[];
    if(captions.length)label(captions.map(l=>[l.tag,l.ref].filter(Boolean).join(' · ')).join('  /  '));
    else label(item?((displayObject(item.handle)?.label||item.tag||o?.label||item.name)+' · '+(shown?'对应装配构件':'仅图纸标注')):'');
    return
   }
   for(const h of new Set([...(o?.run||[]),...(o?.linked||[])].flatMap(h=>[h,...(objects.get(h)?.outline||[])]).concat(o?.outline||[],o?.tap?[o.tap.other,...(o.tap.evidence||[])]:[])))for(const p of paths.get(h)||[]){p.classList.add('linked-highlight');drawingMarkers.push(p)}
   const names=o?.lineTags?.join(' / ');
   label(o?[names||o.label,o.blockSource||(shown?'对应本图构件':'暂无唯一对应管段')].join(' · '):item?'此图元仅在图纸中显示':'');return
  }
 }
 el('sheetView').onchange=e=>render?.reset(Number(e.target.value));
 function loading(){
  for(const marker of drawingMarkers)marker.classList.remove('linked-highlight');
  el('oldSheetAssets')?.remove();el('prpPipeSource')?.remove();el('returnPipeAssembly')?.remove();previewPipe=null;pipeReturnMode=null;pipeLinks=null;pipeRequest=null;
  ++sequence;++recordsVersion;needsScene=true;autoModelAvailable=false;pathStart=null;traceHandle=null;el('sheetView').hidden=true;compare=false;reviewCamera=null;preview=null;
  el('sheetReview').hidden=true;el('modelBasis').hidden=true;el('modelBasis').open=false;
  draw=null;paths=new Map();objects.clear();outlines.clear();sourceRecords.clear();sheetItems=new Map();focusRequest=null;selectedSheet=null;drawingMarkers=[];list();render?.clear();label('');notice(graphicsFailed?'':'正在载入当前图纸…')
 }
 let pendingScene;
 function showSource(){
  if(!draw||!modelAllowed()||!sceneVisible()||graphicsFailed)return;
  if(needsScene)pendingScene=buildSource();
  return pendingScene
 }
 async function buildSource(){
  el('oldSheetAssets')?.remove();
  const seq=++sequence;needsScene=false;
  el('sheetView').hidden=true;el('sheetReview').hidden=!preview;el('sheetApprove').disabled=true;
  el('sheetChanges').hidden=true;el('modelFocus').disabled=true;label('');
  const useAssembly=authored&&!previewPipe;
  el('modelBasis').hidden=!useAssembly;el('modelBasis').open=false;
  document.querySelector('.link-state').lastChild.textContent=useAssembly?' 精细模型联动':' 本图示意联动';
  notice('正在载入三维视图…');
  if(!render){
   try{
    const {ModelView}=await import('./model-renderer.js');
    if(seq!==sequence)return;
    if(!sceneVisible()){needsScene=true;return}
    render=new ModelView(el('modelSurface'),(handle,caption)=>{selectItem(handle,true);if(caption&&!pathStart&&!traceHandle)label(caption)},()=>{},graphicsChanged);
   }catch(error){if(seq===sequence){
    needsScene=true;graphicsFailed=true;notice('');
    graphicsMessage(/WebGL/i.test(error.message)?'此浏览器暂时无法使用 WebGL 2。图纸与对象查询仍可使用。':'三维视图未能启动。图纸与对象查询仍可使用。')
   }return}
  }
   if(previewPipe)el('modelSource').textContent='原图管段 '+previewPipe;
   else if(useAssembly)el('modelSource').textContent=preview?'待审核模型':draw.sheetModel?'已发布模型':'手工精细模型';
   el('modelSourceNote').textContent=previewPipe?(pipeLinks?.directionSegments?.[previewPipe]?'橙色箭头为原图局部流向 · 管径为示意':'原图平面走向 · 管径为示意'):compare?'对照 · 原自动模型':assembly?'原图参数化装配 · 布置与标高推定':preview?'待人工审核 · 尺寸与标高为示意':draw.sheetModel?'AI 已审核上线 · 尺寸与标高为示意':authored?'按原图建模 · 撬内布置推定':'按本图生成 · 高度与尺寸为示意';
   notice('正在组装本图构件…');
   try{
    let visible;
    if(previewPipe){
     const label=pipeLinks.labels[pipeLinks.segments[previewPipe]?.[0]]?.text||'原图管段 '+previewPipe;
     const marks=(pipeLinks.directionSegments?.[previewPipe]?.arrows||[]).map(h=>[h,pipeLinks.arrows[h]]);
     visible=await render.schematic([pipeModule.localPipe(previewPipe,label,pipeModule.curveFor(pipeLinks,previewPipe).points,marks)])
    }else visible=useAssembly?await render.authoredSheet(draw,assembly):await render.schematic([...objects.values()]);
    if(seq!==sequence)return;
    if(visible&&!previewPipe&&!compare&&!preview&&capabilities?.enabled?.models){
     const assetBindings=await import('./sheet-asset-bindings.js');if(seq!==sequence)return;
     render.sheet.assetStore=assetBindings.bindingsFor(S.libraryInstance,S.auth,draw);
     assetBindings.showPreviousBindings(render.sheet.assetStore);
     assetBindings.restoreSheetAssets(render,render.sheet.assetStore,()=>{if(seq===sequence)select(S.selected)})
      .catch(()=>{if(seq===sequence)toast('本机复用的模型资产暂未载入')})
    }
    if(visible&&render?.sheet?.inferredRouting){
     el('modelSource').textContent='P&ID 空间装配';
     el('modelSourceNote').textContent='按本图连接关系建模 · 空间布置与标高为示意';
    }
    if(visible&&render?.sheet?.views){
     const menu=el('sheetView');
     menu.replaceChildren(...render.sheet.views.map((v,i)=>new Option(v.title,String(i))));menu.hidden=false
    }
    if(preview&&visible){
     if(reviewCamera){
      render.camera.position.copy(reviewCamera.position);render.control.target.copy(reviewCamera.target);render.control.update();render.invalidate();reviewCamera=null
     }
     const changes=assembly?draw.items.filter(i=>render.sheet.pieces.has(i.handle)).map(i=>({handle:i.handle,label:i.tag||i.texts?.[0]||i.block||i.name})):[...objects.values()].filter(o=>o.enhanced&&render.sheet?.pieces.get(o.handle)?.length);
     const visibleParts=changes.length,menu=el('sheetChanges');menu.hidden=!visibleParts;
     menu.replaceChildren(new Option('定位图纸构件…',''),...changes.map(o=>new Option(o.label+' · '+o.handle,o.handle)));
     el('sheetApprove').disabled=compare||!visibleParts;
     el('sheetReviewInfo').textContent=compare?'原自动模型':assembly?'装配草稿 #'+preview.id+' · '+visibleParts+' 个可定位图元':authored?'本图已有手工精细模型':'草稿 #'+preview.id+' · '+visibleParts+' 个可见增强构件';
    }
    list();notice(!render?'浏览器未启用 WebGL':visible?'':(/目录|位号表/.test(draw.title)||draw.texts.some(t=>/FLOWLINE AND INSTRUMENT SCHEDULE/i.test(t.text))?'本页为目录或明细表，可在左侧浏览原图':'本页未识别到可生成三维的管段或构件'));select(S.selected)
   }catch{if(seq===sequence){needsScene=true;notice('三维图未能生成，可点复位重试或继续浏览原图')}}
 }
 el('sheetChanges').onchange=async e=>{
  const h=e.target.value;if(h&&preview&&!compare){await selectItem(h);if(selectedSheet===h)render?.focus()}
 };
 el('sheetCompare').onclick=()=>{
  if(!preview||!draw||!render)return;
  reviewCamera=preview.recipe?.assembly?null:{position:render.camera.position.clone(),target:render.control.target.clone()};
  compare=!compare;el('sheetCompare').textContent=compare?'返回增强模型':'查看原自动模型';
  const data=draw;draw=null;renderHitAreas();bind(data,S.pathsByHandle)
 };
 function previewModel(draft){
  if(!draw||draw.id!==draft.drawing||draw.drawingDigest!==draft.digest)throw Error('图纸版本已变化，请重新打开草稿');
  preview=draft;compare=false;el('sheetCompare').textContent='查看原自动模型';const data=draw;draw=null;el('sheetReviewInfo').textContent='正在组装草稿…';
  renderHitAreas();bind(data,S.pathsByHandle);layout('split')
 }
 function sheetAllowed(){return !!capabilities&&(capabilities.enabled.schematic&&(autoModelAvailable||!!preview)||capabilities.enabled.drawings&&capabilities.modelPolicy!=='off'&&(!!draw?.sheetModel||authored))}
 function modelAllowed(){return !!draw&&capabilities?.enabled.drawings&&sheetAllowed()}
 function configure(next){
  if(!next)return;
  capabilities=next;
  const on=!!modelAllowed();
  el('modelPane').hidden=!on;document.querySelector('.view-toolbar').hidden=!on;
  el('componentDirectory').hidden=!(next.enabled.models||next.linkedModels);
  if(on!==modelEnabled||!on&&mode!=='drawing'){
   modelEnabled=on;layout(on?preferredMode:'drawing')
  }
 }
 return {configure,bind,select,loading,layout,visibility,previewModel,draft:()=>preview,directory:()=>tree(false),object:displayObject,owner}
})();
