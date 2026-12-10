// Poll the library revision and its display settings together.
const libraryUpdates={version:null,busy:null};
async function retryReaderUpdate(){
 const button=$('#readerRetry');button.disabled=true;
 try{await refreshLibrary(true)}
 catch(error){if(button.onclick===retryReaderUpdate)readerError('图纸更新加载失败',error,retryReaderUpdate)}
 finally{if(button.onclick===retryReaderUpdate)button.disabled=false}
}
async function refreshLibrary(force=false){
 if(libraryUpdates.busy){await libraryUpdates.busy;if(force)return refreshLibrary(true);return}
 libraryUpdates.busy=(async()=>{
  const {version,capabilities}=await api('/api/library-version');
  const previous=S.capabilitiesKey,priorDrawing=S.drawing?.id;
  await initializeSite(capabilities);
  if(!force&&version===libraryUpdates.version&&previous===S.capabilitiesKey)return;
  S.logic=null;drawingMemory=new Map();const catalog=await api('/api/catalog?view=directory');useCatalog(catalog);renderPlatforms();
  if(S.query)await search();else updateList();
  const displayed=S.drawing?.id||priorDrawing;
  const removed=displayed&&!S.drawingsById.has(displayed);
  if(removed){
   S.drawing=null;S.selected=null;readerEntry=null;$('#scene').replaceChildren();$('#inspector').hidePopover();Linked.loading();
   history.replaceState(null,'',location.pathname);
  }
  if(!S.drawing&&!catalog.length&&S.tab==='drawings')renderEmptyLibrary();
  const current=S.drawing?.id,sequence=S.loadVersion;
  if(current){
   const active=()=>current===S.drawing?.id&&sequence===S.loadVersion&&!readerIntent;
   if(active()){
    try{
     const updated=await api('/api/drawing/'+current);
     if(active()){
      const svg=await readDrawingSvg(updated,S.mode);
      if(active()){
       const handle=S.selected&&(S.clickedHandle||S.selected.handle),sourceBlock=S.sourceBlock;
       const detailsOpen=$('#inspector').matches(':popover-open');
       S.drawing=updated;S.selected=null;S.clickedHandle=null;S.sourceBlock=false;
       installDrawingSvg(svg,true);
       if(handle&&S.itemsByHandle.has(handle))await selectItem(handle,false,detailsOpen,sourceBlock);else renderDrawingInfo();
       if(active()&&S.tab==='drawings')$('#drawingTitle').textContent=updated.title;
       if(active()&&$('#readerRetry').onclick===retryReaderUpdate)readerNotice();
      }
     }
    }catch(error){
     if(active())readerError('图纸更新加载失败',error,retryReaderUpdate);
     throw error;
    }
   }
   if(current===S.drawing?.id&&!active())return;
  }
  if(!current&&!readerIntent&&$('#readerRetry').hidden&&catalog.length&&S.capabilities.enabled.drawings&&S.tab==='drawings')await loadDrawing(catalog[0].id);
  if(S.tab==='equipment'&&!S.query)renderEquipment(null,0,equipmentOffset);
  if(S.tab==='logic')await renderLogic();
  if(S.tab==='management'&&M.tab==='attributes')await renderAttributeManager();
  libraryUpdates.version=version;
 })();try{await libraryUpdates.busy}finally{libraryUpdates.busy=null}
}
function listenForUpdates(){
 const check=()=>{if(!document.hidden&&!$('#dialog').open&&S.auth)refreshLibrary().catch(()=>{})};
 window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);
 window.addEventListener('storage',e=>{if(e.key==='pid-published')check()});setInterval(check,30000);
}
async function afterPublication(){await refreshLibrary(true);try{localStorage.setItem('pid-published',String(Date.now()))}catch{}}
