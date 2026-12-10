const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const script=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/nwd-render.js'),'utf8')
 .replace(/^import .*;$/gm,'').replace('export class NwdRenderer','class NwdRenderer');
const T={Vector3:class {},Color:class {toArray(){return [1,.5,0]}}};
const Renderer=vm.runInNewContext(script+'\nNwdRenderer',{T,clearTimeout,cancelAnimationFrame(){}});

test('changing a highlighted CAD item restores prior source colours and only dirties affected vertex data',()=>{
 const original=Uint8Array.from({length:33},(_,i)=>i);
 const color={array:original.slice(),updateRanges:[],addUpdateRange(start,count){this.updateRanges.push([start,count])}};
 const data={runs:[3,1,6,2,9,1,12,4],original:[0,1,0,3,2,1,7,8,9,8,9,10]};
 const mesh={userData:data,geometry:{attributes:{color}}};
 const view=Object.assign(Object.create(Renderer.prototype),{tree:[[0,4],[0,1],[0,2],[0,3],[0,4]],presentation:true});
 view.selected=1;view.updateHighlight(mesh);
 assert.deepEqual([...color.array.slice(0,3)],[255,128,0]);assert.deepEqual([...color.array.slice(9,12)],[9,10,11]);
 view.selected=4;view.updateHighlight(mesh);
 assert.deepEqual([...color.array.slice(0,6)],[...original.slice(0,6)]);assert.deepEqual([...color.array.slice(24,27)],[255,128,0]);
 const uploads=color.updateRanges.length;view.updateHighlight(mesh);assert.equal(color.updateRanges.length,uploads);
 view.selected=-1;view.updateHighlight(mesh);assert.deepEqual(color.array,original);assert.equal(data.savedColors,null);
 assert.deepEqual(color.updateRanges,[[0,30],[0,30],[24,9],[24,9]]);
});

test('selection leaves draw indices and shadows alone until the visibility settings change',()=>{
 const mesh={userData:{}},group={children:[mesh]},hidden=[];
 let geometry=0,highlights=0,draws=0;
 const view=Object.assign(Object.create(Renderer.prototype),{native:true,tree:[[0,2],[0,1],[0,2]],mask:new Uint8Array(3),groups:[group],selected:-1,iso:-1,light:{},
  updateGroup(){geometry++},updateHighlight(m){assert.equal(m,mesh);highlights++},queueDetail(){},draw(){draws++}});
 view.filter(hidden,[],-1,-1);view.light.dirty=false;
 view.filter(hidden,[],-1,1);view.filter([],[],-1,1);
 assert.deepEqual([geometry,highlights,draws,view.light.dirty],[1,1,2,false]);
 hidden.push(2);view.filter(hidden,[],-1,1);
 assert.deepEqual([geometry,highlights,draws,view.light.dirty,view.mask[2]],[2,1,3,true,2]);
 view.wireOnly=true;view.filter(hidden,[],-1,1);assert.equal(geometry,3);
});

test('isolating the selected twin component reveals its paint and exiting restores its selection highlight',()=>{
 const source=Uint8Array.of(142,4,2,60,67,70);
 const color={array:source.slice(),addUpdateRange(){}};
 const mesh={geometry:{attributes:{color}},userData:{runs:[3,1],original:[0,1,0]}};
 const view=Object.assign(Object.create(Renderer.prototype),{tree:[[0,1],[0,1]],presentation:true,selected:1,iso:-1});
 view.updateHighlight(mesh);
 const highlighted=color.array.slice();
 assert.notDeepEqual(highlighted,source);
 view.iso=1;view.updateHighlight(mesh);
 assert.deepEqual(color.array,source);
 assert.equal(view.selected,1);
 view.iso=-1;view.updateHighlight(mesh);
 assert.deepEqual(color.array,highlighted);
 view.presentation=false;view.iso=1;view.updateHighlight(mesh);
 assert.deepEqual(color.array,highlighted);
});

test('suspending a renderer cancels active requests and permanent disposal releases its context once',()=>{
 const calls=[],controller=new AbortController(),lifecycle=new AbortController();
 const disposable=name=>({dispose(){calls.push(name)}});
 const sharedGeometry=disposable('geometry'),sharedMaterial=disposable('material');
 const view=Object.assign(Object.create(Renderer.prototype),{lifecycle,jobs:new Map([['page',{controller}]]),
  outlines:{cancel(){calls.push('outlines')}},setPlatformActive(active){calls.push('platform '+active)},
  resize:{disconnect(){calls.push('resize')}},control:disposable('controls'),light:disposable('light'),
  scene:{traverse(cb){cb({geometry:sharedGeometry,material:sharedMaterial});cb({geometry:sharedGeometry,material:sharedMaterial})},clear(){}},
  groups:new Set(),materials:[sharedMaterial],gl:{...disposable('renderer'),forceContextLoss(){calls.push('lose')}},
  stopMovement(){calls.push('stop movement')},draw(){calls.push('draw')},queueDetail(){calls.push('queue')}});
 view.setActive(false);
 assert.ok(calls.includes('stop movement'));
 assert.equal(controller.signal.aborted,true);
 assert.equal(lifecycle.signal.aborted,false);
 view.setActive(true);assert.equal(view.inactive,false);assert.ok(calls.includes('queue'));
 view.dispose(true);view.dispose(true);
 assert.equal(lifecycle.signal.aborted,true);
 for(const item of ['geometry','material','renderer','lose','resize','controls','light'])assert.equal(calls.filter(c=>c===item).length,1,item);
});

test('building the G deck tour can fit its source bounds without moving the live camera',async()=>{
 const core=fs.readFileSync(path.join(__dirname,'../cad-workbench/static/three.core.min.js'));
 const three=await import('data:text/javascript;base64,'+core.toString('base64'));
 const Class=vm.runInNewContext(script+'\nNwdRenderer',{T:three});
 const applied=[];
 const viewer=Object.assign(Object.create(Class.prototype),{canvas:{clientWidth:320,clientHeight:680},setCamera(pose){applied.push(pose)}});
 const box=new three.Box3(new three.Vector3(110,18,-124),new three.Vector3(135,25,-96));
 const direction=()=>new three.Vector3(.9,.58,1.1);
 const film=viewer.fitCamera(box,direction(),16/9);
 assert.equal(applied.length,0);
 assert.deepEqual(Array.from(film.target),[122.5,21.5,-110]);
 assert.ok(film.eye.every(Number.isFinite));
 viewer.fitBox(box,direction(),16/9);assert.deepEqual(applied[0],film);
 viewer.fitBox(box,direction());
 const radius=pose=>new three.Vector3().fromArray(pose.eye).distanceTo(box.getCenter(new three.Vector3()));
 assert.ok(radius(applied[1])>radius(film))
});
