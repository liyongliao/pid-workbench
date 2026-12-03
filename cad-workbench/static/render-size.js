// A monitor change can change device pixels without resizing the canvas in CSS pixels.
export function observeRenderSize(canvas, redraw){
 const observer=new ResizeObserver(redraw);
 observer.observe(canvas);
 let density;
 function watchDensity(){
  density=matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
  density.addEventListener('change',changed,{once:true})
 }
 function changed(){watchDensity();redraw()}
 watchDensity();
 return {disconnect(){observer.disconnect();density.removeEventListener('change',changed)}}
}
