// Store source references only. Each physical handle has an independent key so parallel edits to other objects survive.
function sessionScope(value){
 let hash=14695981039346656037n;
 for(const c of value)hash=BigInt.asUintN(64,(hash^BigInt(c.charCodeAt(0)))*1099511628211n);
 return hash.toString(16)
}
export function localAccountStorage(instance,auth){
 if(!instance||!auth?.authenticated||!(auth.login||auth.csrf))return null;
 const scope=auth.login?['account',auth.login]:['session',sessionScope(auth.csrf)];
 return {identity:[instance,scope],storage:auth.login?window.localStorage:window.sessionStorage,session:!auth.login}
}
export function bindingsFor(instance,auth,drawing){
 if(!drawing?.id||!drawing.drawingDigest)return null;
 let account;
 try{account=localAccountStorage(instance,auth)}catch{return null}
 if(!account)return null;
 const {storage}=account,prefix='pid-sheet-assets-v1/'+JSON.stringify([...account.identity,drawing.id])+'/';
 const key=prefix+JSON.stringify([drawing.drawingDigest,drawing.revision??'',drawing.sheetModel?.id??null])+'/';
 const get=id=>{
  try{
   const ref=JSON.parse(storage.getItem(key+id));
   return ref&&typeof ref.model==='string'&&Number.isInteger(ref.node)&&ref.node>=0&&
    typeof ref.digest==='string'&&/^[a-f0-9]{64}$/.test(ref.digest)?ref:null
  }catch{return null}
 };
 return {
  get,
  all(){
   const refs=[];
   try{for(let i=0;i<storage.length;i++){
    const entry=storage.key(i);
    if(entry?.startsWith(key)){const id=entry.slice(key.length),ref=get(id);if(ref)refs.push([id,ref])}
   }}catch{}
   return refs
  },
  previous(){
   const rows=[];
   try{for(let i=0;i<storage.length;i++){
    const old=storage.key(i);
    if(!old?.startsWith(prefix)||old.startsWith(key))continue;
    const split=old.lastIndexOf('/'),handle=old.slice(split+1);
    try{
     const [digest,revision]=JSON.parse(old.slice(prefix.length,split)),ref=JSON.parse(storage.getItem(old));
     rows.push({handle,name:ref.name,version:revision||String(digest).slice(0,10),remove:()=>storage.removeItem(old)})
    }catch{}
   }}catch{}
   return rows
  },
  set(id,ref){storage.setItem(key+id,JSON.stringify(ref))},
  remove(id){storage.removeItem(key+id)}
 }
}
export async function restoreSheetAssets(view,store,changed){
 const sheet=view.sheet,records=store?.all()||[];
 if(!sheet||!records.length)return;
 sheet.assetRestore?.abort();
 const controller=new AbortController();sheet.assetRestore=controller;
 sheet.assetErrors=new Map();
 const {placeAsset,assetDisplayUrl}=await import('./sheet-asset-placement.js');
 let index=0;
 async function worker(){
  while(index<records.length&&!controller.signal.aborted&&view.sheet===sheet){
   const [id,ref]=records[index++];
   if(!sheet.pieces.has(id)||view.assetBindings.has(id))continue;
   try{
    const response=await fetch(assetDisplayUrl(ref),{signal:controller.signal});
    if(!response.ok)throw Error('源资产暂不可用');
    const buffer=await response.arrayBuffer(),latest=store.get(id);
    if(controller.signal.aborted||view.sheet!==sheet||view.assetBindings.has(id)||latest?.digest!==ref.digest||latest.node!==ref.node||latest.model!==ref.model)continue;
    placeAsset(view,id,id,buffer,ref)
   }catch(e){if(!controller.signal.aborted)sheet.assetErrors.set(id,e.message)}
  }
 }
 await Promise.all([worker(),worker()]);
 if(view.sheet===sheet&&!controller.signal.aborted)changed()
}


export function showPreviousBindings(store){
 document.getElementById('oldSheetAssets')?.remove();
 const rows=store?.previous()||[];
 if(!rows.length)return;
 const trigger=document.createElement('button');
 trigger.id='oldSheetAssets';trigger.type='button';trigger.textContent='旧版复用 · '+rows.length;
 document.getElementById('modelFocus').before(trigger);
 trigger.onclick=()=>{
  modal('图纸版本已变化','<p>以下本机设置属于这张图的其他版本。当前版本按自己的图元与接口组装。</p><section class="old-sheet-assets"></section>');
  const parent=document.querySelector('.old-sheet-assets');
  for(const old of rows){
   const wrap=document.createElement('div'),name=document.createElement('span'),remove=document.createElement('button');
   name.textContent=old.name+' · CAD '+old.handle+' · 版本 '+old.version;
   remove.type='button';remove.textContent='移除旧版设置';
   remove.onclick=()=>{
    try{old.remove();wrap.remove();showPreviousBindings(store);if(!parent.childElementCount)document.getElementById('dialog').close()}
    catch{toast('浏览器暂未能移除这项设置')}
   };
   wrap.append(name,remove);parent.append(wrap)
  }
 }
}
