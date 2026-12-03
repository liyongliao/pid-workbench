// Both the project directory and a drawing's placement picker use the source asset catalogue.
export async function chooseAsset({kind='',item,platform,modelId,placement,refresh,openLinks}={}){
 const dialog=document.getElementById('dialog');
 modal(placement?'选用模型资产':'平台构件目录','<section id="sheetAssetLibrary"><div class="sheet-asset-filters"><select aria-label="来源模型"></select><select aria-label="资产类别"></select><input type="search" aria-label="搜索模型资产" placeholder="搜索位号或模型构件名"></div><p role="status"></p><div class="sheet-asset-list"></div><div class="sheet-asset-page"></div></section>');
 const host=document.getElementById('sheetAssetLibrary'),[model,category]=host.querySelectorAll('select');
 const query=host.querySelector('input'),status=host.querySelector('[role=status]');
 const list=host.querySelector('.sheet-asset-list'),paging=host.querySelector('.sheet-asset-page');
 const alive=()=>dialog.open&&host.isConnected;
 // Catalog search and download stay available while the current sheet is
 // still assembling. Resolve its matching piece against the completed scene.
 const destination=placement?.().then(({view,target})=>({view,target,sourceSheet:view?.sheet,pieceId:view?.pieceFor(target)})).catch(()=>({}));
 let request,trial,timer,available=[];
 dialog.addEventListener('close',()=>{clearTimeout(timer);request?.abort();trial?.abort()},{once:true});
 const makeButton=(text,fn)=>{
  const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;return b
 };
 if(openLinks)host.append(makeButton('查看图纸构件关联',()=>{request?.abort();clearTimeout(timer);openLinks(model.value)}));
 const get=async(url,signal)=>{
  const res=await fetch(url,{signal});
  if(!res.ok)throw Error((await res.json().catch(()=>null))?.error||'资产读取失败（HTTP '+res.status+'）');
  return res
 };
 function rowDetail(asset,modelId){
  const detail=document.createElement('details'),label=document.createElement('summary');
  const info=available.find(m=>m.id===modelId);
  const name=asset.name||asset.tag||('源节点 '+asset.node);
  label.textContent=category.value?name:asset.kind+' · '+name;detail.append(label);
  detail.addEventListener('toggle',async()=>{
   if(!detail.open||detail.childElementCount>1)return;
   const data=document.createElement('dl');data.className='detail-table';
   data.innerHTML=row('来源平台',info.name)+row('构件类别',asset.kind)+row('源节点',String(asset.node))
    +(asset.tag?row('源位号',asset.tag):'')
    +(asset.dimensions?.length===3?row('模型包围尺寸 X × Y × Z',asset.dimensions.map(n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:4})).join(' × ')+(asset.units==='m'?' m':' 模型单位')):'')
    +Object.entries(asset.parameters||{}).map(([k,v])=>row(k,v)).join('');
   detail.append(data);
   const actions=document.createElement('div');actions.className='sheet-asset-actions';detail.append(actions);
   const params=new URLSearchParams({model:modelId,node:String(asset.node)});
   if(info.tree){
    const locate=document.createElement('a');locate.textContent='在数字孪生中定位';
    const location=new URLSearchParams(params);location.set('tree',info.tree);location.set('context','0');
    locate.href='/twin.html?'+location;locate.target='_blank';locate.rel='noopener';actions.append(locate)
   }
   if(info.digest)params.set('v',info.digest);
   const url='/api/nwd/asset.glb?'+params,download=document.createElement('a');
   const base=(model.selectedOptions[0].textContent+'-'+(asset.tag||asset.name||asset.kind)).replace(/[\\/:*?"<>|]/g,'-').replace(/-+/g,'-').slice(0,64);
   download.href=url;download.download=base+'-'+asset.node+'.glb';download.textContent='下载源几何 GLB（原尺寸）';actions.append(download);
   if(!destination)return;
   const {view,target,sourceSheet,pieceId}=await destination;
   if(pieceId==null||!alive()||!detail.isConnected)return;
   const b=makeButton('在本图临时试配',async()=>{
    trial?.abort();const op=new AbortController();trial=op;b.disabled=true;
    status.textContent='正在读取 '+label.textContent+' 的源几何…';
    try{
     const ref={model:modelId,node:asset.node,stop:asset.stop,name,digest:info.digest};
     const {placeAsset,assetDisplayUrl}=await import('./sheet-asset-placement.js');
     const buf=await (await get(assetDisplayUrl(ref),op.signal)).arrayBuffer();
     if(!alive()||op.signal.aborted||view.sheet!==sourceSheet||S.selected?.handle!==item.handle)return;
     placeAsset(view,pieceId,target,buf,ref);
     dialog.close();refresh();view.focus();toast('已等比试配，可在图元详情中还原')
    }catch(e){if(!op.signal.aborted&&alive())status.textContent=e.message}
    finally{b.disabled=false}
   });b.title='按当前图元外形等比缩放、中心对齐';actions.prepend(b);
   const note=document.createElement('small');note.textContent=b.title;detail.append(note)
  });
  return detail
 }
 async function search(offset=0){
  clearTimeout(timer);request?.abort();trial?.abort();const op=new AbortController();request=op;
  list.replaceChildren();paging.replaceChildren();status.textContent='正在读取模型资产…';
  try{
   const modelId=model.value;
   const info=available.find(m=>m.id===modelId);
   const empty=!Object.values(info.assetCounts||{}).some(Number);
   category.disabled=query.disabled=empty;
   if(empty){
    status.textContent='该平台模型尚无已识别的可复用资产。';
    const link=document.createElement('a');link.href='/twin.html?'+new URLSearchParams({model:modelId});
    link.textContent='打开平台模型';link.target='_blank';link.rel='noopener';list.append(link);return
   }
   const params=new URLSearchParams({model:modelId,kind:category.value,q:query.value.trim(),offset:String(offset)});
   if(info.digest)params.set('v',info.digest);
   const data=await (await get('/api/nwd/assets?'+params,op.signal)).json();
   if(op.signal.aborted||!alive())return;
   for(const asset of data.rows)list.append(rowDetail(asset,modelId));
   status.textContent=data.rows.length?'共 '+data.total+' 个资产。展开查看源参数与几何。':'没有匹配的资产';
   if(offset||data.more){
    if(offset)paging.append(makeButton('上一页',()=>search(Math.max(0,offset-(data.limit||50)))));
    const current=document.createElement('span');current.textContent=(offset+1)+'–'+(offset+data.rows.length);paging.append(current);
    if(data.more)paging.append(makeButton('下一页',()=>search(offset+data.rows.length)))
   }
  }catch(e){if(!op.signal.aborted&&alive())status.textContent=e.message}
 }
 const catalogOp=new AbortController();request=catalogOp;status.textContent='正在读取模型目录…';
 try{
  const models=await (await get('/api/nwd/models',catalogOp.signal)).json();
  if(!alive())return;
  available=placement?models.filter(m=>Object.values(m.assetCounts||{}).some(Number)):models;
  if(!available.length){status.textContent='当前模型库尚无可复用资产';host.querySelector('.sheet-asset-filters').hidden=true;return}
  const names=new Map();
  for(const m of available)names.set(m.name,(names.get(m.name)||0)+1);
  for(const m of available)model.add(new Option(names.get(m.name)>1?m.name+' · '+(m.digest||m.id).slice(0,8):m.name,m.id));
  model.value=(available.find(m=>m.id===modelId)||available.find(m=>m.platform===platform&&(!kind||m.assetCounts?.[kind]))||available.find(m=>m.assetCounts?.[kind])||available[0]).id;
  function kinds(){
   const counts=available.find(m=>m.id===model.value)?.assetCounts||{};
   const old=category.value||kind;
   category.replaceChildren(new Option('全部类别',''));
   for(const [k,n] of Object.entries(counts))if(n)category.add(new Option(k+' · '+n,k));
   category.value=counts[old]?old:'';
  }
  kinds();model.onchange=()=>{kinds();search()};category.onchange=()=>search();
  query.oninput=()=>{
   request?.abort();trial?.abort();clearTimeout(timer);
   list.replaceChildren();paging.replaceChildren();status.textContent='正在查询模型资产…';
   timer=setTimeout(()=>search(),160);
  };
  await search()
 }catch(e){if(!catalogOp.signal.aborted&&alive())status.textContent=e.message}
}
