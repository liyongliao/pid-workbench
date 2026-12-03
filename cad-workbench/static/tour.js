import {Vector3,Spherical,MathUtils} from 'three';
const el=id=>document.getElementById(id);
const vec=a=>new Vector3().fromArray(a);
const point=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
function validCamera(c){return c&&point(c.eye)&&point(c.target)&&point(c.up)&&Number.isFinite(c.fov)&&vec(c.eye).distanceTo(vec(c.target))>.0001}
// A cyclic Hermite curve in orbit coordinates. Shared time-based tangents keep
// speed continuous at the joins, including the last shot returning to the intro.
function orbitRoute(stops){
 const first=stops[0],intro=structuredClone(first.camera);
 const opening=new Spherical().setFromVector3(vec(intro.eye).sub(vec(intro.target)));
 opening.radius*=1.12;opening.theta-=.045;
 intro.eye=vec(intro.target).add(new Vector3().setFromSpherical(opening)).toArray();
 const shots=[{...first,camera:intro,seconds:6,detailMove:false},...stops];
 const keys=shots.map(({camera:c})=>{
  const orbit=new Spherical().setFromVector3(vec(c.eye).sub(vec(c.target)));
  return [...c.target,Math.log(orbit.radius),orbit.phi,orbit.theta,c.fov,...c.up]
 });
 const legs=keys.map((key,i)=>{
  const next=keys[(i+1)%keys.length],duration=shots[i].seconds;
  const delta=key.map((value,j)=>next[j]-value);
  delta[5]=MathUtils.euclideanModulo(delta[5]+Math.PI,2*Math.PI)-Math.PI;
  return {key,delta,duration,speed:delta.map(d=>d/duration)}
 });
 const tangent=legs.map((leg,i)=>{
  const previous=legs[(i+legs.length-1)%legs.length];
  return leg.speed.map((out,j)=>{
   if(shots[i].detailMove||shots[(i+legs.length-1)%legs.length].detailMove)return 0;
   const incoming=previous.speed[j];
   return incoming*out>0?2/(1/incoming+1/out):0
  })
 });
 // The renderer copies a pose synchronously. Reuse scratch storage during playback.
 const values=new Array(10),offset=new Vector3(),up=new Vector3(),spherical=new Spherical();
 const pose={eye:[0,0,0],target:[0,0,0],up:[0,1,0],fov:42};
 function sample(i,t){
  const {key,delta,duration}=legs[i],next=(i+1)%legs.length;
  const u=1-t,h=t*t*(3-2*t);
  for(let j=0;j<key.length;j++)values[j]=key[j]+h*delta[j]+duration*t*u*(u*tangent[i][j]-t*tangent[next][j]);
  if(shots[i].detailMove){
   // Stay in the surveyed bay. A shallow push around its existing subject keeps
   // foreground steel out of the lens when the next location is on another deck.
   for(let j=0;j<key.length;j++)values[j]=key[j];
   values[3]-=.038*h;values[5]+=.027*h
  }
  const [x,y,z,logRadius,phi,theta,fov,ux,uy,uz]=values;
  up.set(ux,uy,uz);
  if(up.lengthSq()<1e-6)up.set(0,1,0);
  offset.setFromSpherical(spherical.set(Math.exp(logRadius),phi,theta));
  pose.target[0]=x;pose.target[1]=y;pose.target[2]=z;
  pose.eye[0]=x+offset.x;pose.eye[1]=y+offset.y;pose.eye[2]=z+offset.z;
  up.normalize().toArray(pose.up);pose.fov=fov;return pose
 }
 return {shots,sample}
}
// A model switch may stream for several seconds. Only the play gesture can
// request system fullscreen, and the viewer must leave pre-existing fullscreen alone.
export function requestTourFullscreen(){
 if(document.fullscreenElement||!document.documentElement?.requestFullscreen)return null;
 return document.documentElement.requestFullscreen().then(()=>true,()=>false)
}
export function createTour(view,presets,sourceViews,model,scope,notify,name){
 const key='pid.tour.v1.'+model+'.'+scope,film=el('film');
 const platformName=name||model.toUpperCase()+' 平台';
 const introduction=!['k','l'].includes(model)?platformName+' · 模型全景与构件展示。':'这里是东方 1-1 气田 '+platformName+'。跟随镜头，从水上全景走进甲板、设备与管线。';
 let list,title=platformName+' · 数字孪生',subtitle=introduction;
 const appearance=()=>view.light?.preset||'all';
 const capture=()=>({camera:view.cameraState(),environment:appearance()});
 function show(shot){
  if(shot.presetId&&presets.has(shot.presetId)){presets.get(shot.presetId).apply();return}
  view.platformEnvironment?.(shot.environment||'all');view.setCamera(shot.camera)}
 const before=capture();
 try{
  const saved=JSON.parse(localStorage.getItem(key));
  if(saved&&typeof saved.title==='string'&&typeof saved.subtitle==='string'&&Array.isArray(saved.stops)&&saved.stops.length<=100&&saved.stops.every(s=>validCamera(s.camera)&&typeof s.name==='string'&&typeof s.description==='string'&&s.seconds>=1&&s.seconds<=180)){
   list=saved.stops;title=saved.title;subtitle=saved.subtitle==='东方 1-1 气田'?introduction:saved.subtitle
  }
 }catch{}
 function platformStops(){
  const restoreView=capture(),defaults=[];let moved=false;
  const descriptions={
   overview:'从海面看平台的整体布局。',top:'从上方俯瞰各层甲板。',
   deck:'沿甲板观察设备的布置。',lower:'剖开上方甲板，查看下层空间。',
   equipment:'拉近视角，观察设备本体与周边管线。',pipe:'沿管线近看阀件和连接位置。'
  };
  for(const [id,preset] of presets){
   if(id==='all')continue;
   let pose;
   if(preset.camera)pose={camera:preset.camera(16/9),environment:id};
   else{preset.apply();pose=capture();moved=true}
   defaults.push({...pose,presetId:id,name:preset.title,description:descriptions[id]||platformName,seconds:15,
    detailMove:['k','l'].includes(model)&&['lower','equipment','pipe'].includes(id)})
  }
  if(!defaults.length){
   defaults.push({...before,name:['k','l'].includes(model)?'平台全景':'模型全景',description:'',seconds:8});
   for(const p of sourceViews.slice(0,5)){view.preset(p);moved=true;defaults.push({...capture(),name:p.name,description:'',seconds:8})}
  }
  if(moved)show(restoreView);return defaults
 }
 if(!list)list=platformStops();
 let undoReset=null;
 function save(stopsChanged=false){
  if(stopsChanged)film.dispatchEvent(new Event('routechange'));
  try{localStorage.setItem(key,JSON.stringify({title,subtitle,stops:list}))}
  catch{notify('本机无法保存路线，本次打开期间仍可播放。')}
 }
 function button(text,fn,cls=''){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;b.className=cls;return b}
 function field(label,value,fn,number=false,updatesDock=false){
  const wrap=document.createElement('label'),input=document.createElement('input');wrap.textContent=label;
  input.type=number?'number':'text';if(number){input.min=1;input.max=180}else input.maxLength=180;
  input.value=value;input.addEventListener(number?'change':'input',()=>{
   const next=number?MathUtils.clamp(Math.round(Number(input.value)||1),1,180):input.value;
   if(number)input.value=next;fn(next);save(updatesDock)
  });wrap.append(input);return wrap
 }
 function edit(parent){
  const head=document.createElement('div');head.className='tour-editor';
  const startButton=button('播放巡航',start,'tour-start');startButton.disabled=!list.length;
  head.append(startButton,field('片头标题',title,v=>title=v),field('片头副标题',subtitle,v=>subtitle=v),button('＋ 添加当前视角',()=>{
   if(list.length>=100){notify('每条路线最多可保存 100 个镜头');return}
   list.push({...capture(),name:'镜头 '+(list.length+1),description:'',seconds:8});save(true);refresh()
  },'ui-button'));
  if(undoReset){
   head.append(button('撤销路线恢复',()=>{
    ({list,title,subtitle}=undoReset);undoReset=null;save(true);refresh()
   },'ui-button'))
  }else{
   head.append(button('恢复平台默认路线',()=>{
    const defaults=platformStops();undoReset={list,title,subtitle};
    list=defaults;title=platformName+' · 数字孪生';subtitle=introduction;save(true);refresh()
   },'ui-button'))
  }
  const help=document.createElement('small');help.textContent='路线自动保存在此浏览器，按账号与平台分别保存。';head.append(help);
  parent.append(head);
  function refresh(){parent.replaceChildren();edit(parent)}
  list.forEach((shot,i)=>{
   const row=document.createElement('div');row.className='tour-stop';
   const desc=field('字幕',shot.description,v=>shot.description=v);desc.className='wide-field';
   row.append(field('镜头 '+(i+1),shot.name,v=>shot.name=v,false,true),field('秒',shot.seconds,v=>shot.seconds=v,true),desc);
   const actions=document.createElement('div');actions.className='tour-actions';
   const move=by=>{[list[i],list[i+by]]=[list[i+by],list[i]];save(true);refresh()};
   const up=button('上移',()=>move(-1)),down=button('下移',()=>move(1));up.disabled=i===0;down.disabled=i===list.length-1;
   actions.append(button('预览',()=>show(shot)),button('覆盖视角',()=>{Object.assign(shot,capture());delete shot.presetId;delete shot.detailMove;delete shot.endCamera;save();notify('镜头视角已更新')}),up,down,button('移除',()=>{list.splice(i,1);save(true);refresh()}));
   row.append(actions);parent.append(row)
  })
 }
 let framingScale=1;
 const projected={};
 function measureFrame(){
  const width=film.clientWidth,height=film.clientHeight;
  framingScale=width&&height?Math.max(1,(16/9)*height/width):1
 }
 function filmCamera(camera){
  if(framingScale===1){view.setCamera(camera);return}
  Object.assign(projected,camera);
  projected.fov=2*MathUtils.radToDeg(Math.atan(framingScale*Math.tan(MathUtils.degToRad(camera.fov/2))));
  view.setCamera(projected)
 }
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const caption=film.querySelector('.film-caption'),heading=caption.querySelector('h2'),body=caption.querySelector('p');
 const controls=film.querySelector('.film-controls');
 function fitOpeningText(){
  if(!film.clientHeight)return;
  body.tabIndex=-1;
  film.classList.remove('compact-copy','controls-above');
  const bottom=controls.getBoundingClientRect().top-6;
  if(body.getBoundingClientRect().bottom<=bottom)return;
  film.classList.add('compact-copy');
  if(body.getBoundingClientRect().bottom>bottom)film.classList.add('controls-above');
  if(!loading&&body.scrollHeight>body.clientHeight+1)body.tabIndex=0
 }
 const dissolve=film.querySelector('.film-dissolve');
 function clearDissolve(release=false){
  dissolve.hidden=true;
  if(release){dissolve.width=0;dissolve.height=0}
 }
 function captureDissolve(){
  if(!view.canvas?.width||view.graphics?.lost)return;
  const scale=Math.min(1,1920/Math.max(view.canvas.width,view.canvas.height));
  dissolve.width=Math.round(view.canvas.width*scale);dissolve.height=Math.round(view.canvas.height*scale);
  const context=dissolve.getContext('2d');
  if(!context)return;
  view.renderScene();context.drawImage(view.canvas,0,0,dissolve.width,dissolve.height);
  dissolve.style.opacity='1';dissolve.hidden=false
 }
 const pauseButton=el('pauseFilm'),fullButton=el('fullFilm'),count=el('filmCount');
 let playing=false,paused=false,loading=false,step=0,elapsed=0,last=0,frame=0,timer=0;
 let controlsTimer=0,keyboardControls=false,firstOpening=true,lastAperture;
 function revealControls(){
  clearTimeout(controlsTimer);
  film.classList.remove('controls-idle');
  if(playing&&!paused&&!loading&&!keyboardControls)controlsTimer=setTimeout(()=>film.classList.add('controls-idle'),2800)
 }
 film.addEventListener('pointermove',()=>{keyboardControls=false;revealControls()});
 film.addEventListener('pointerdown',()=>{keyboardControls=false;revealControls()});
 let restore,route,originFocus,run=0,ownsFullscreen=false,fullscreenRequest=null,windowing=false;

 function cancelTick(){cancelAnimationFrame(frame);clearTimeout(timer);frame=timer=0}
 function schedule(){
  if(motion.matches)timer=setTimeout(()=>tick(performance.now()),Math.max(0,(route.shots[step].seconds-elapsed)*1000));
  else frame=requestAnimationFrame(tick)
 }
 function enterShot(){
  const opening=step===0,shot=route.shots[step];
  film.classList.toggle('film-opening',opening);
  heading.textContent=opening?title:shot.name;body.textContent=opening?subtitle:shot.description;
  count.textContent=opening?'片头':step+' / '+list.length;
  if(opening)fitOpeningText();else body.tabIndex=-1;
  if(motion.matches||!view.blendPlatformEnvironment)view.platformEnvironment?.(shot.environment||'all')
 }
 function setAperture(value){
  if(value===lastAperture)return;
  lastAperture=value;film.style.setProperty('--aperture',String(value))
 }
 function renderTime(){
  const shot=route.shots[step],duration=shot.seconds,t=Math.min(1,elapsed/duration);
  if(motion.matches){
   filmCamera(shot.camera);setAperture(1);
   caption.style.opacity='1';body.style.opacity='1';return
  }
  const next=route.shots[(step+1)%route.shots.length];
  filmCamera(route.sample(step,t));
  view.blendPlatformEnvironment?.(shot.environment,shot.detailMove?shot.environment:next.environment,t);
  if(!dissolve.hidden){
   const opacity=1-MathUtils.smoothstep(elapsed,0,Math.min(1.15,duration*.4));
   if(opacity===0)clearDissolve();else dissolve.style.opacity=String(opacity)
  }
  // The masks stay still after the opening and resize with the viewport in CSS.
  const aperture=firstOpening&&step===0?MathUtils.smoothstep(t,.06,.89):1;
  setAperture(aperture);
  const fade=Math.min(step===0?1.1:.65,duration*.24);
  const tail=1-MathUtils.smoothstep(elapsed,duration-fade,duration);
  caption.style.opacity=MathUtils.smoothstep(elapsed,0,fade)*tail;
  body.style.opacity=MathUtils.smoothstep(elapsed,fade*.4,fade*1.65)
 }
 function tick(now){
  if(!playing||paused||loading)return;
  const delta=Math.max(0,now-last);
  elapsed+=(motion.matches?delta:Math.min(delta,250))/1000;last=now;
  while(elapsed>=route.shots[step].seconds){
   if(!motion.matches&&route.shots[step].detailMove)captureDissolve();
   firstOpening=false;elapsed-=route.shots[step].seconds;step=(step+1)%route.shots.length;enterShot()
  }
  renderTime();schedule()
 }
 function syncFullscreen(){
  fullButton.textContent=document.fullscreenElement?'退出全屏':'全屏';
  fullButton.hidden=!document.fullscreenEnabled
 }
 function requestFull(prepared){
  if(fullscreenRequest)return;
  const pending=prepared||requestTourFullscreen();
  if(!pending)return;
  const ticket=run;ownsFullscreen=true;fullButton.title='';
  fullscreenRequest=pending.then(granted=>{
   if(!granted){ownsFullscreen=false;fullButton.title='可点击重试浏览器全屏';return}
   if(ticket!==run&&!playing&&document.fullscreenElement)return document.exitFullscreen().catch(()=>{})
   if(playing)ownsFullscreen=true
  }).finally(()=>{fullscreenRequest=null;syncFullscreen()})
 }
 async function start({fullscreen=null,trigger=null,currentTarget=null}={}){
  if(!list.length){
   if(fullscreen)fullscreen.then(entered=>{if(entered&&document.fullscreenElement)document.exitFullscreen().catch(()=>{})});
   notify('请先在巡航路线中添加视角');return
  }
  if(playing)return;
  const ticket=++run,epoch=view.overviewEpoch;
  clearDissolve();keyboardControls=Boolean(document.activeElement?.matches?.(':focus-visible'));firstOpening=true;route=orbitRoute(list);originFocus=trigger||currentTarget||document.activeElement;restore=capture();playing=true;paused=false;step=0;elapsed=0;
  view.control.enabled=false;document.body.classList.add('presenting');film.hidden=false;
  measureFrame();syncFullscreen();requestFull(fullscreen);loading=Boolean(view.overviewPending);revealControls();
  film.classList.toggle('film-loading',loading);
  enterShot();setAperture(motion.matches?1:0);
  pauseButton.textContent='暂停';for(const id of ['pauseFilm','prevShot','nextShot'])el(id).disabled=loading;pauseButton.focus({preventScroll:true});
  if(loading){
   renderTime();el('exitFilm').focus({preventScroll:true});
   let complete;
   try{complete=await view.overviewPending}catch{complete=false}
   if(ticket!==run)return;
   if(!complete||view.inactive||document.hidden||epoch!==view.overviewEpoch){
    stop();if(!complete)notify('部分模型分块未载入，请重试分块后播放');return
   }
   loading=false;revealControls();film.classList.remove('film-loading');for(const id of ['pauseFilm','prevShot','nextShot'])el(id).disabled=false;
   enterShot();pauseButton.focus({preventScroll:true})
  }
  renderTime();last=performance.now();schedule()
 }
 function pause(){
  if(!playing||loading)return;
  if(!paused&&motion.matches)elapsed+=Math.max(0,performance.now()-last)/1000;
  paused=!paused;revealControls();pauseButton.textContent=paused?'继续':'暂停';
  cancelTick();if(!paused){last=performance.now();schedule()}
 }
 function stop(){
  if(!playing)return;playing=false;loading=false;++run;cancelTick();clearTimeout(controlsTimer);
  clearDissolve(true);film.hidden=true;document.body.classList.remove('presenting');view.control.enabled=true;show(restore);
  const ticket=run;
  const visible=button=>button&&button!==document.body&&button!==document.documentElement&&button.isConnected&&button.getClientRects().length;
  const trigger=visible(originFocus)?originFocus:visible(el('present'))?el('present'):el('compactTools');
  const restoreFocus=()=>{if(!playing&&run===ticket)trigger?.focus({preventScroll:true})};
  if(ownsFullscreen&&document.fullscreenElement){
   document.exitFullscreen().catch(()=>{}).then(()=>{
    if(document.activeElement===document.body||film.contains(document.activeElement))restoreFocus()
   })
  }
  ownsFullscreen=false;restoreFocus()
 }
 function seek(direction){
  if(!playing||loading)return;
  clearDissolve();firstOpening=false;cancelTick();step=(step+direction+route.shots.length)%route.shots.length;elapsed=0;
  enterShot();renderTime();
  if(paused){caption.style.opacity='1';body.style.opacity='1'}
  last=performance.now();if(!paused)schedule()
 }
 el('prevShot').onclick=()=>seek(-1);el('nextShot').onclick=()=>seek(1);
 el('exitFilm').onclick=stop;pauseButton.onclick=pause;
 fullButton.onclick=async()=>{
  if(!document.fullscreenElement){requestFull();return}
  windowing=true;ownsFullscreen=false;
  try{await document.exitFullscreen()}catch{syncFullscreen()}finally{windowing=false}
 };
 document.addEventListener('fullscreenchange',()=>{
  syncFullscreen();
  if(playing&&ownsFullscreen&&!document.fullscreenElement&&!windowing)stop()
 });
 document.addEventListener('keydown',e=>{
  if(!playing)return;
  keyboardControls=true;revealControls();
  if(e.key==='Tab'){
   const first=loading?(fullButton.hidden?el('exitFilm'):fullButton):body.tabIndex===0?body:pauseButton,end=el('exitFilm');
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();end.focus()}
   else if(!e.shiftKey&&document.activeElement===end){e.preventDefault();first.focus()}
  }
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();seek(e.key==='ArrowRight'?1:-1)}
  if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();stop()}
  if(e.code==='Space'&&e.target.tagName!=='BUTTON'&&e.target!==body){e.preventDefault();pause()}
 },true);
 motion.addEventListener('change',()=>{
  if(!playing||loading)return;
  cancelTick();const now=performance.now();
  if(!paused)elapsed=Math.min(route.shots[step].seconds,elapsed+Math.max(0,now-last)/1000);
  clearDissolve();last=now;enterShot();renderTime();if(!paused)schedule()
 });
 if(typeof ResizeObserver==='function'){
  const resize=new ResizeObserver(()=>{
   if(!playing)return;
   measureFrame();if(step===0)fitOpeningText();renderTime();
   if(paused){caption.style.opacity='1';body.style.opacity='1'}
  });
  resize.observe(film);
  view.lifecycle?.signal.addEventListener('abort',()=>resize.disconnect(),{once:true})
 }
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&playing&&!paused)pause()});
 return {edit,start,get stops(){return list.map(s=>s.name)},preview(i){if(list[i])show(list[i])},get playing(){return playing}}
}
