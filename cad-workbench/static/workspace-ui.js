let inspectorReturnFocus=null;
function openInspector(){
 const popup=document.getElementById('inspector');
 setInspectorFold(false);
 if(!popup.matches(':popover-open')){
  const from=document.activeElement;
  inspectorReturnFocus=from&&from!==document.body&&!popup.contains(from)?from:null;
  setInspectorSize(false);popup.showPopover()
 }
 restoreFloatingPosition();
}
const directoryButton=document.getElementById('directoryToggle');
const sidebar=document.getElementById('projectDirectory');
const directoryPlace=document.createComment('project directory');
sidebar?.before(directoryPlace);
const directoryDrawer=document.createElement('dialog');
directoryDrawer.className='directory-drawer';directoryDrawer.setAttribute('aria-labelledby','directoryTitle');
const compactReader=matchMedia('(max-width:760px)');
function putDirectoryBack(){
 if(!sidebar)return;
 if(sidebar.parentNode===directoryDrawer)directoryPlace.after(sidebar);
 document.body.classList.remove('directory-open');directoryButton.setAttribute('aria-expanded','false');
}
function closeDirectory(){
 if(directoryDrawer.open)directoryDrawer.close();putDirectoryBack();
}
function openDirectory(search=false){
 if(!sidebar)return;
 if(search&&document.getElementById('libraryTree').hidden)document.getElementById('treeDrawings').click();
 if(compactReader.matches&&!directoryDrawer.open){
  (document.fullscreenElement||document.body).append(directoryDrawer);directoryDrawer.append(sidebar);
  document.body.classList.add('directory-open');directoryButton.setAttribute('aria-expanded','true');directoryDrawer.showModal();
 }
 if(search||!document.getElementById('libraryTree').hidden)document.getElementById('search').focus({preventScroll:true});
 else (document.querySelector('#objectTree input')||document.getElementById('treeObjects')).focus({preventScroll:true});
}
if(sidebar && directoryButton){
 directoryButton.addEventListener('click',()=>directoryDrawer.open?closeDirectory():openDirectory());
document.getElementById('directoryClose').onclick=()=>{closeDirectory();directoryButton.focus({preventScroll:true})};
directoryDrawer.addEventListener('cancel',e=>{e.preventDefault();closeDirectory();directoryButton.focus({preventScroll:true})});
directoryDrawer.addEventListener('close',()=>{if(!directoryDrawer.open)putDirectoryBack()});
directoryDrawer.addEventListener('click',e=>{if(e.target===directoryDrawer)closeDirectory()});
compactReader.addEventListener('change',()=>{if(!compactReader.matches)closeDirectory();restoreFloatingPosition()});
}
function closeMenus(except){
 for(const menu of document.querySelectorAll('.action-menu[open]')){
  if(menu!==except)menu.open=false;
 }
}
document.addEventListener('click',event=>{
 const menu=event.target.closest('.action-menu');
 closeMenus(event.target.closest('summary')?menu:null);
 if(!event.target.closest('#projectDirectory,#directoryToggle'))closeDirectory();
});
document.addEventListener('keydown',event=>{
 if(event.key!=='Escape'||document.querySelector('dialog[open]'))return;
 const menu=document.querySelector('.action-menu[open]');
 if(menu){closeMenus();menu.querySelector('summary').focus()}
 closeDirectory();
});

const inspector=document.getElementById('inspector');
const positionKey='pid.inspector.position.v1';
let floatingPosition=null;
try{
 const saved=JSON.parse(localStorage.getItem(positionKey));
 if(Number.isFinite(saved?.x)&&Number.isFinite(saved?.y))floatingPosition=saved;
}catch{}
function restoreFloatingPosition(){
 if(!inspector)return;
 if(compactReader.matches){
  Object.assign(inspector.style,{inset:'',left:'',top:''});
  inspector.style.setProperty('--reader-panel-top',Math.ceil(document.querySelector('.drawing-head').getBoundingClientRect().bottom+3)+'px');
  inspector.style.setProperty('--cad-top',Math.ceil(document.getElementById('viewport').getBoundingClientRect().top)+'px');
  return
 }
 if(!inspector.matches(':popover-open'))return;
 const controls=document.querySelector('.drawing-head');
 const minimumTop=Math.max(4,Math.ceil(controls.getBoundingClientRect().bottom)+8);
 inspector.style.setProperty('--reader-panel-top',minimumTop+'px');
 if(!floatingPosition)return;
 const {width,height}=inspector.getBoundingClientRect();
 const x=Math.min(Math.max(4,floatingPosition.x),Math.max(4,innerWidth-width-4));
 const y=Math.min(Math.max(minimumTop,floatingPosition.y),Math.max(minimumTop,innerHeight-height-4));
 Object.assign(inspector.style,{inset:'auto',top:y+'px',left:x+'px'});
}
if(inspector){
 const grip=inspector.querySelector('.inspector-header');
 function returnFocus(){
  const target=inspectorReturnFocus?.isConnected&&inspectorReturnFocus.getClientRects().length?inspectorReturnFocus:document.getElementById('viewport');
  if(target?.getClientRects().length&&!document.querySelector('dialog[open]'))target.focus({preventScroll:true})
 }
 document.getElementById('clearSelection').addEventListener('click',returnFocus);
 inspector.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
   event.preventDefault();event.stopPropagation();inspector.hidePopover();returnFocus()
  }
 });
 function save(){try{localStorage.setItem(positionKey,JSON.stringify(floatingPosition))}catch{}}
 grip.onpointerdown=e=>{
  if(compactReader.matches||e.button!==0||e.target.closest('button'))return;
  const rect=inspector.getBoundingClientRect(),dx=e.clientX-rect.left,dy=e.clientY-rect.top;
  grip.setPointerCapture(e.pointerId);
  grip.onpointermove=move=>{floatingPosition={x:move.clientX-dx,y:move.clientY-dy};restoreFloatingPosition()};
  grip.onlostpointercapture=()=>{grip.onpointermove=null;save()}
 };
 grip.onkeydown=e=>{
  if(compactReader.matches||e.target!==grip||!e.key.startsWith('Arrow'))return;
  e.preventDefault();const r=inspector.getBoundingClientRect();
  floatingPosition={x:r.left+({ArrowLeft:-12,ArrowRight:12}[e.key]||0),y:r.top+({ArrowUp:-12,ArrowDown:12}[e.key]||0)};
  restoreFloatingPosition();save()
 };
 inspector.addEventListener('toggle',restoreFloatingPosition);
 const panelSize=new ResizeObserver(restoreFloatingPosition);
 panelSize.observe(inspector);panelSize.observe(document.querySelector('.drawing-head'));
 window.addEventListener('resize',restoreFloatingPosition)
}

function setInspectorFold(collapsed){
 const button=document.getElementById('inspectorFold');
 inspector.classList.toggle('folded',collapsed);button.setAttribute('aria-expanded',String(!collapsed));
 button.textContent=collapsed?'展开':'收起';button.setAttribute('aria-label',collapsed?'展开详情':'收起详情');
}
function setInspectorSize(large){
 const button=document.getElementById('inspectorSize');
 inspector.classList.toggle('tall',large);
 button.setAttribute('aria-pressed',String(large));
 button.textContent=large?'半屏':'放大';
 button.setAttribute('aria-label',large?'恢复半屏详情':'放大详情面板');
}
function keepSelectedInView(){
 if(!compactReader.matches||!S.selected||!inspector.matches(':popover-open'))return;
 requestAnimationFrame(()=>{
  restoreFloatingPosition();resizeView();
  const field=S.clickedHandle||S.selected?.handle,path=S.pathsByHandle?.get(field)?.[0];
  if(!path||!S.selected)return;
  const mark=path.getBoundingClientRect(),panel=inspector.getBoundingClientRect(),canvas=document.getElementById('viewport').getBoundingClientRect();
  const covered=mark.left<panel.right&&mark.right>panel.left&&mark.top<panel.bottom&&mark.bottom>panel.top;
  if(covered||mark.top<canvas.top||mark.bottom>canvas.bottom||mark.left<canvas.left||mark.right>canvas.right)locate()
 })
}
document.getElementById('inspectorSize')?.addEventListener('click',()=>{setInspectorSize(!inspector.classList.contains('tall'));keepSelectedInView()});
document.getElementById('inspectorFold')?.addEventListener('click',()=>{setInspectorFold(!inspector.classList.contains('folded'));keepSelectedInView()});

const readerTools=document.getElementById('readerTools');
if(readerTools){
 const opener=document.getElementById('readerToolsToggle'),close=document.getElementById('readerToolsClose');
 const legend=document.getElementById('pidLegend');
 // WebKit touch activation does not focus a button before its modal captures focus.
 legend.addEventListener('click',()=>legend.focus({preventScroll:true}),true);
 const actions=[...document.querySelectorAll('#fit,#drawingInfo,#wideMode,#fullscreen,#printDrawings,#exportMenu [data-export]')].map(button=>{
  const home=document.createComment('drawing action');button.before(home);
  return {button,home,group:readerTools.querySelector('[data-reader-tools="'+(button.dataset.export||button.id==='printDrawings'?'export':'view')+'"]')}
 });
 function closeTools(){
  if(readerTools.open)readerTools.close();
  for(const {button,home} of actions)if(button.previousSibling!==home)home.after(button);
  opener.setAttribute('aria-expanded','false');
  if(!document.querySelector('dialog[open]'))(compactReader.matches?opener:document.getElementById('originalMode')).focus({preventScroll:true})
 }
 opener.addEventListener('click',()=>{
  if(!compactReader.matches||readerTools.open)return;
  (document.fullscreenElement||document.body).append(readerTools);
  for(const {button,group} of actions)group.append(button);
  opener.setAttribute('aria-expanded','true');readerTools.showModal();close.focus({preventScroll:true})
 });
 close.onclick=closeTools;
 readerTools.addEventListener('keydown',event=>{if(event.key==='Escape')event.stopPropagation()});
 readerTools.addEventListener('cancel',event=>{event.preventDefault();closeTools()});
 readerTools.addEventListener('click',event=>{
  if(event.target===readerTools||actions.some(({button})=>button.contains(event.target)))closeTools()
 },true);
 compactReader.addEventListener('change',()=>{if(readerTools.open)closeTools()})
}
