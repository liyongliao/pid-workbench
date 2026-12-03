// Keep the CPU scene and camera while a hidden mobile canvas gives back its GPU resources.
export function mobileGraphics(){
 return matchMedia('(max-width: 760px) and (pointer: coarse)').matches
}

export function graphicsContext(renderer,signal,changed){
 const canvas=renderer.domElement,gl=renderer.getContext();
 let released=null,lostEvent=false,resumeRequested=false,keepReleased=false;
 function suspend(){
  keepReleased=true;
  if(signal.aborted||released||gl.isContextLost())return;
  released=gl.getExtension('WEBGL_lose_context');released?.loseContext()
 }
 canvas.addEventListener('webglcontextlost',event=>{
  event.preventDefault();
  lostEvent=true;changed(true);
  if(released&&resumeRequested)released.restoreContext()
 },{signal});
 canvas.addEventListener('webglcontextrestored',()=>{
  released=null;lostEvent=false;resumeRequested=false;
  if(keepReleased){suspend();if(released)return}
  changed(false)
 },{signal});
 return {
  get lost(){return lostEvent||!!released},
  suspend,
  resume(){
   keepReleased=false;
   if(!released||resumeRequested||signal.aborted)return;
   resumeRequested=true;
   if(lostEvent)released.restoreContext()
  }
 }
}
