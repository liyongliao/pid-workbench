// Read only the source drawing and its explicit list of position candidates.
const CandidateComparison=(()=>{
 const NS='http://www.w3.org/2000/svg',bar=document.getElementById('candidateCompareBar');
 let active=null;
 function svg(type,attrs){
  const el=document.createElementNS(NS,type);
  for(const [name,value] of Object.entries(attrs))el.setAttribute(name,value);
  return el;
 }
 function clear(restoreLayout=true){
  if(!active)return;
  for(const path of active.paths)path.classList.remove('candidate-compare-shape','candidate-compare-source');
  const previousLayout=active.layout;
  document.getElementById('candidateCompareOverlay')?.remove();bar.hidden=true;active=null;
  if(restoreLayout&&previousLayout!=='drawing'&&document.getElementById('linkedViews').dataset.layout==='drawing'){
   Linked.layout(previousLayout);resizeView();
  }
 }
 function entries(handle){
  const index=S.drawing?.objectIndex;
  if(!index?.candidates?.[handle]?.length)return [];
  return [...new Set([handle,...index.candidates[handle].map(c=>c.handle)])];
 }
 function available(handle){
  const list=entries(handle);return list.length>1&&list.every(h=>S.pathsByHandle?.get(h)?.length);
 }
 function geometry(handle){
  const paths=S.pathsByHandle.get(handle),bounds=paths.map(path=>path.getBBox());
  const x=Math.min(...bounds.map(b=>b.x)),y=Math.min(...bounds.map(b=>b.y));
  const right=Math.max(...bounds.map(b=>b.x+b.width)),bottom=Math.max(...bounds.map(b=>b.y+b.height));
  return {handle,paths,x,y,right,bottom};
 }
 function frame(){
  if(!active)return;
  const rows=active.rows,left=Math.min(...rows.map(r=>r.x)),top=Math.min(...rows.map(r=>r.y));
  const right=Math.max(...rows.map(r=>r.right)),bottom=Math.max(...rows.map(r=>r.bottom));
  const ratio=S.fit[2]/S.fit[3];
  const pixels=S.canvasSize[0];
  const width=Math.max(S.fit[2]/32,(right-left)*1.8,(bottom-top)*ratio*1.8,
   (right-left)*pixels/340,(bottom-top)*pixels/260);
  setView([(left+right-width)/2,(top+bottom-width/ratio)/2,width,width/ratio]);
 }
 function open(handle){
  if(!available(handle)||S.selected?.handle!==handle)return;
  clear();
  const layout=document.getElementById('linkedViews').dataset.layout,saved=SheetNavigation.snapshot(S.view,S.fit);
  const originalView=S.view.slice(),size=S.canvasSize.slice();
  if(layout!=='drawing'){Linked.layout('drawing');resizeView()}
  const rows=entries(handle).map(geometry);
  active={drawing:S.drawing.id,handle,saved,layout,originalView,size,rows,map:S.pathsByHandle,paths:[],badges:[]};
  const status=bar.querySelector('[data-compare-status]');status.textContent=rows.length-1+' 处位置候选';
  bar.setAttribute('aria-label','图上对照，原文 '+(S.drawing.objectIndex.objects[handle]?.title||handle)+'，候选 '+rows.slice(1).map(r=>r.handle).join('、'));
  document.getElementById('inspector').hidePopover();
  bar.hidden=false;renderSelection();frame();
  bar.querySelector('[data-return-mark]').focus({preventScroll:true});
 }
 function back(){
  if(!active)return;
  const {handle,drawing,saved,originalView,size}=active;clear();
  if(S.drawing?.id!==drawing||S.selected?.handle!==handle)return;
  const sameSize=size.every((n,i)=>n===S.canvasSize[i]);
  const view=sameSize?originalView:SheetNavigation.restore(saved,S.fit);if(view)setView(view);
  renderSelection();openInspector();
  document.querySelector('#selectedLegend [data-compare-mark]')?.focus({preventScroll:true});
 }
 function render(){
  if(!active)return;
  if(S.drawing?.id!==active.drawing||S.selected?.handle!==active.handle){clear();return}
  if(active.map!==S.pathsByHandle){
   if(!available(active.handle)){clear();return}
   active.rows=entries(active.handle).map(geometry);active.map=S.pathsByHandle;
  }
  const overlay=svg('g',{id:'candidateCompareOverlay','pointer-events':'none','aria-hidden':'true'});
  active.paths=[];active.badges=[];
  for(const [index,row] of active.rows.entries()){
   // loadSvg may have switched language, so paint the current native paths.
   for(const path of S.pathsByHandle.get(row.handle)||[]){
    path.classList.add(index?'candidate-compare-shape':'candidate-compare-source');active.paths.push(path);
   }
   const color=index?'#006579':'#ad411c';
   const group=svg('g',{'data-compare-handle':row.handle});
   const outline=svg('rect',{x:row.x,y:row.y,width:row.right-row.x,height:row.bottom-row.y,
    fill:'none',stroke:color,'stroke-width':2,'vector-effect':'non-scaling-stroke'});
   if(index)outline.setAttribute('stroke-dasharray','5 3');
   const label=index?'候选 '+index+' · '+row.handle:'原文';
   const width=index?59+row.handle.length*7:39;
   const badge=svg('g',{}),background=svg('rect',{width,height:19,rx:3,fill:color});
   const text=svg('text',{x:width/2,y:13,'text-anchor':'middle',fill:'white','font-size':12,'font-weight':600});
   text.textContent=label;badge.append(background,text);group.append(outline,badge);overlay.append(group);
   active.badges.push({badge,row,width});
  }
  document.getElementById('selection').append(overlay);rescale(S.view);
 }
 function rescale(view){
  if(!active?.badges.length||!S.canvasSize?.[0])return;
  const unit=view[2]/S.canvasSize[0],placed=[];
  for(const {badge,row,width} of active.badges){
   const x=row.x,y=row.y-22*unit;
   const overlap=placed.some(b=>x<b.right&&x+width*unit>b.x&&y<b.bottom&&y+19*unit>b.y);
   const top=overlap?row.bottom+3*unit:y;
   badge.setAttribute('transform','translate('+x+' '+top+') scale('+unit+')');
   placed.push({x,y:top,right:x+width*unit,bottom:top+19*unit});
  }
 }
 bar.querySelector('[data-compare-frame]').onclick=frame;
 bar.querySelector('[data-return-mark]').onclick=back;
 return {available,open,clear,render,rescale,back,get showing(){return Boolean(active)},get originalView(){return active?.saved}};
})();
