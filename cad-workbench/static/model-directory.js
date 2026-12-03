function switchComponentDirectory(open){
 const dialog=document.getElementById('dialog');
 dialog.addEventListener('close',open,{once:true});dialog.close()
}
async function openComponentDirectory(modelId){
 const links=S.capabilities?.linkedModels;
 if(!S.capabilities?.enabled?.models)return openComponentLinks(modelId);
 try{
  const {chooseAsset}=await import('./sheet-assets.js');
  await chooseAsset({platform:S.drawing?.platform,modelId,openLinks:links?id=>switchComponentDirectory(()=>openComponentLinks(id)):null})
 }catch{toast('构件目录载入失败，请重新打开')}
}
document.getElementById('componentDirectory').onclick=()=>openComponentDirectory();

// The legacy fragment index stores drawing links independently of source model nodes.
async function openComponentLinks(modelId){
 const drawing=S.drawing,handle=S.selected?.handle;
 modal('图纸构件关联','<div class="component-filters"><select aria-label="构件目录平台"></select><select aria-label="构件类别"></select><input type="search" aria-label="搜索平台构件" placeholder="搜索位号或名称"></div><div class="component-list" aria-live="polite">正在读取目录…</div><section class="component-detail"></section>');
 const dialog=document.getElementById('dialog'),host=document.getElementById('dialogBody');
 const [platform,kind]=host.querySelectorAll('select'),query=host.querySelector('input');
 const list=host.querySelector('.component-list'),detail=host.querySelector('.component-detail');
 const active=()=>dialog.open&&list.isConnected;
 let searchVersion=0,detailVersion=0,timer,models=[];
 function route(path,params={}){return '/api/models/'+path+'?'+new URLSearchParams({model:platform.value,...params})}
 function button(label,fn){const b=document.createElement('button');b.textContent=label;b.onclick=fn;return b}
 if(S.capabilities?.enabled?.models)host.append(button('返回平台构件目录',()=>switchComponentDirectory(()=>openComponentDirectory(platform.value))));
 async function inspect(id){
  const token=++detailVersion,m=models.find(m=>m.id===platform.value);
  detail.textContent='正在读取来源与图纸关联…';
  try{
   const canMap=handle&&drawing?.platform===m.platform;
   const [obj,mapping]=await Promise.all([api(route('object',{object:id})),canMap?api(route('links',{drawing:drawing.id})):null]);
   if(!active()||token!==detailVersion)return;
   detail.innerHTML='<h3>'+esc(obj.name)+'</h3><dl>'+row('所属平台',m.name)+row('构件类别',obj.kind)+row('源片段数',String(obj.count))+'</dl>';
   if(m.reviewReady){
    const a=document.createElement('a');a.textContent='在数字孪生中查找此构件';
    a.href='/twin.html?'+new URLSearchParams({model:m.id,find:obj.name});detail.append(a)
   }
   for(const ref of obj.drawings)detail.append(button(ref.code+' · '+ref.handle,()=>{dialog.close();loadDrawing(ref.drawing,ref.handle)}));
   if(!obj.drawings.length){const p=document.createElement('p');p.textContent='当前图库没有关联图元。';detail.append(p)}
   if(!canMap||!S.editing)return;
   const prior=mapping.manual[handle]??null;
   const change=async(value)=>{
    if(!confirm(value==null?'恢复此图元的自动模型关联？':'将 '+drawing.code+' 的 '+handle+' 关联到 '+obj.name+'？'))return;
    try{await managementState();await adminPost('/api/admin/model-link',{drawing:drawing.id,handle,model:m.id,digest:m.digest,object:value,prior});if(token===detailVersion&&active())inspect(id)}
    catch(e){toast(e.message)}
   };
   if(mapping.links[handle]!==id)detail.append(button('关联当前图元 '+handle,()=>change(id)));
   if(prior!==null)detail.append(button('恢复当前图元自动关联',()=>change(null)));
  }catch(e){if(active()&&token===detailVersion)detail.textContent=e.message}
 }
 async function search(offset=0){
  const token=++searchVersion;++detailVersion;detail.replaceChildren();list.textContent='正在查询…';
  try{
   const data=await api(route('objects',{q:query.value.trim(),kind:kind.value,offset}));
   if(!active()||token!==searchVersion)return;
   list.replaceChildren();for(const o of data.rows)list.append(button(o.kind+' · '+o.name,()=>inspect(o.id)));
   if(!data.rows.length)list.textContent='没有匹配的构件。';
   if(offset||data.more){const pages=document.createElement('nav');if(offset)pages.append(button('上一页',()=>search(offset-50)));if(data.more)pages.append(button('下一页',()=>search(offset+50)));list.append(pages)}
  }catch(e){if(active()&&token===searchVersion)list.textContent=e.message}
 }
 try{
  models=await api('/api/models');if(!active())return;
  if(!models.length){list.textContent='尚无已安装的构件目录。';return}
  platform.replaceChildren(...models.map(m=>new Option(m.name,m.id)));
  platform.value=(models.find(m=>m.id===modelId)||models.find(m=>m.platform===drawing?.platform)||models[0]).id;
  kind.replaceChildren(new Option('全部类型',''),...['管线','阀门','设备','仪表','构件'].map(k=>new Option(k,k)));
  platform.onchange=kind.onchange=()=>{clearTimeout(timer);search()};
  query.oninput=()=>{++searchVersion;clearTimeout(timer);timer=setTimeout(search,150)};
  await search();query.focus()
 }catch(e){if(active())list.textContent=e.message}
}
