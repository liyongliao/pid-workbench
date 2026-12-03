// Anchor gestures and saved views in CAD coordinates across screen sizes.
const SheetNavigation=(()=>{
 function fromGesture(view,rect,start,end,scale,minWidth,maxWidth){
  if(!rect.width||!rect.height||!(scale>0))return view;
  const w=Math.max(minWidth,Math.min(maxWidth,view[2]/scale)),h=w*view[3]/view[2];
  const anchorX=view[0]+(start.x-rect.left)*view[2]/rect.width;
  const anchorY=view[1]+(start.y-rect.top)*view[3]/rect.height;
  return [anchorX-(end.x-rect.left)*w/rect.width,anchorY-(end.y-rect.top)*h/rect.height,w,h];
 }
 function snapshot(view,fit){
  if(!view||!fit||!(fit[2]>0))return null;
  return {x:view[0]+view[2]/2,y:view[1]+view[3]/2,scale:view[2]/fit[2]};
 }
 function restore(saved,fit){
  if(!saved||!fit||![saved.x,saved.y,saved.scale].every(Number.isFinite)||saved.scale<=0)return null;
  const scale=Math.max(1/40,Math.min(4,saved.scale)),w=fit[2]*scale,h=fit[3]*scale;
  return [saved.x-w/2,saved.y-h/2,w,h];
 }
 function focusView(fit,bounds,position,letter,canvas,panel){
  if(!fit||!canvas.width||!canvas.height)return null;
  let x=0,y=0,width=canvas.width,height=canvas.height;
  if(panel&&panel.left<canvas.right&&panel.right>canvas.left&&panel.top<canvas.bottom&&panel.bottom>canvas.top){
   const free=[
    [0,0,width,panel.top-canvas.top],
    [0,panel.bottom-canvas.top,width,canvas.bottom-panel.bottom],
    [0,0,panel.left-canvas.left,height],
    [panel.right-canvas.left,0,canvas.right-panel.right,height]
   ].filter(r=>r[2]>=64&&r[3]>=48).sort((a,b)=>b[2]*b[3]-a[2]*a[3]);
   if(free.length)[x,y,width,height]=free[0];
  }
  const base=fit[2]/canvas.width;
  // Keep enough context to see the valve and its linked label. For small CAD lettering
  // also use its short extent to select a readable size in CSS pixels.
  const letterScale=letter&&Math.min(letter[2],letter[3])/15;
  let scale=letterScale>0?Math.min(base/4,letterScale):base/4;
  if(bounds)scale=Math.max(scale,bounds[2]/(width*.84),bounds[3]/(height*.82));
  scale=Math.max(base/40,Math.min(base,scale));
  const cx=bounds?bounds[0]+bounds[2]/2:position[0],cy=bounds?bounds[1]+bounds[3]/2:position[1];
  return [cx-(x+width/2)*scale,cy-(y+height/2)*scale,canvas.width*scale,canvas.height*scale];
 }
 function urlFor(input,id,handle,sourceBlock=false){
  const url=new URL(input);url.hash=id;
  if(handle)url.searchParams.set('loc',handle);else url.searchParams.delete('loc');
  if(handle&&sourceBlock)url.searchParams.set('entity','insert');else url.searchParams.delete('entity');
  return url.pathname+url.search+url.hash;
 }
 function attach(element,{state,apply,tap}){
  const points=new Map();let base=null,frame=0,moved=false,invalid=false;
  const centre=()=>{
   const [a,b]=points.values();return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:{...a,d:0}
  };
  function begin(){
   const s=state();
   base=points.size&&s?.view&&s.fit?{start:centre(),view:s.view.slice(),fit:s.fit,rect:element.getBoundingClientRect(),version:s.version}:null;
  }
  function draw(){
   frame=0;if(!base||!points.size||invalid)return;
   if(state()?.version!==base.version){invalid=true;return}
   const end=centre(),start=base.start;
   if(!moved&&Math.hypot(end.x-start.x,end.y-start.y)<4)return;
   moved=true;element.classList.add('dragging');
   const scale=base.start.d>0&&end.d>0?end.d/base.start.d:1;
   apply(fromGesture(base.view,base.rect,start,end,scale,base.fit[2]/40,base.fit[2]*4));
  }
  function flush(){if(frame){cancelAnimationFrame(frame);draw()}}
  element.addEventListener('pointerdown',e=>{
   if(e.button!==0||points.size>=2||!state()?.view)return;
   flush();if(!points.size){moved=false;invalid=false}
   points.set(e.pointerId,{x:e.clientX,y:e.clientY});if(points.size===2)moved=true;
   element.setPointerCapture(e.pointerId);begin();
  });
  element.addEventListener('pointermove',e=>{
   if(!points.has(e.pointerId))return;
   points.set(e.pointerId,{x:e.clientX,y:e.clientY});if(!frame)frame=requestAnimationFrame(draw);
  });
  function finish(e,cancelled){
   if(!points.has(e.pointerId))return;
   if(!cancelled)points.set(e.pointerId,{x:e.clientX,y:e.clientY});
   flush();
   const point=points.get(e.pointerId);
   const click=!cancelled&&!moved&&!invalid&&points.size===1&&base&&base.version===state()?.version&&Math.hypot(point.x-base.start.x,point.y-base.start.y)<4;
   points.delete(e.pointerId);if(element.hasPointerCapture(e.pointerId))element.releasePointerCapture(e.pointerId);
   if(points.size){moved=true;begin()}else{base=null;element.classList.remove('dragging')}
   if(click)tap(point.x,point.y);
  }
  element.addEventListener('pointerup',e=>finish(e,false));
  element.addEventListener('pointercancel',e=>finish(e,true));
  element.addEventListener('lostpointercapture',e=>finish(e,true));
 }
 return {fromGesture,snapshot,restore,focusView,urlFor,attach};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SheetNavigation;
