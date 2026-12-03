const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/graphics-context.js'));

async function surface(){
 const {graphicsContext}=await import('data:text/javascript;base64,'+code.toString('base64'));
 const canvas=new EventTarget(),lifecycle=new AbortController(),events=[];
 let lost=false,restores=0,losses=0;
 const extension={loseContext(){lost=true;losses++},restoreContext(){restores++}};
 const gl={isContextLost:()=>lost,getExtension:()=>extension};
 const tracker=graphicsContext({domElement:canvas,getContext:()=>gl},lifecycle.signal,on=>events.push(on));
 function dispatch(type){lost=type==='lost';const event=new Event('webglcontext'+type,{cancelable:true});canvas.dispatchEvent(event);return event}
 return {tracker,events,dispatch,lifecycle,get losses(){return losses},get restores(){return restores}}
}
test('rapidly returning to the mobile canvas resumes only after its pending native loss event',async()=>{
 const s=await surface();s.tracker.suspend();s.tracker.resume();s.tracker.resume();
 assert.equal(s.losses,1);assert.equal(s.restores,0);assert.equal(s.tracker.lost,true);
 assert.equal(s.dispatch('lost').defaultPrevented,true);assert.equal(s.restores,1);
 s.dispatch('restored');assert.deepEqual(s.events,[true,false]);assert.equal(s.tracker.lost,false)
});
test('hiding again during a restore keeps the background canvas released without rebuilding resources',async()=>{
 const s=await surface();s.tracker.suspend();s.dispatch('lost');s.tracker.resume();s.tracker.suspend();
 s.dispatch('restored');assert.equal(s.losses,2);assert.deepEqual(s.events,[true]);
 s.dispatch('lost');s.tracker.resume();s.dispatch('restored');assert.deepEqual(s.events,[true,true,false]);
 assert.equal(s.restores,2);assert.equal(s.tracker.lost,false)
});
test('the browser controls recovery for a device reset and disposed listeners stay silent',async()=>{
 const s=await surface();s.dispatch('lost');s.tracker.resume();assert.equal(s.restores,0);
 s.dispatch('restored');s.lifecycle.abort();s.dispatch('lost');s.tracker.suspend();
 assert.deepEqual(s.events,[true,false]);assert.equal(s.losses,0)
});
