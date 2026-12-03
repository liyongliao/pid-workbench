// Drawing files can upload concurrently. Each accepted file continues in the vault worker.
const DrawingImport = (() => {
 const newId=()=>globalThis.crypto?.randomUUID?.() || 'file-'+Date.now()+'-'+Math.random().toString(36).slice(2);
 const maximum = 64 * 1024 ** 2;
 const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

 function fileSize(bytes){
  if(bytes<1024)return bytes+' B';
  if(bytes<1024**2)return (bytes/1024).toFixed(1)+' KB';
  if(bytes<1024**3)return (bytes/1024**2).toFixed(1)+' MB';
  return (bytes/1024**3).toFixed(1)+' GB';
 }

 function infer(filename, aliases = {}) {
  const stem = filename.replace(/\.dwg$/i,'').trim();
  const match = /^([A-Z0-9]+(?:\([A-Z]+\))?(?:[-－][A-Z\d]+)+(?:\(\d+\))?)(?=[\s_\u4e00-\u9fff]|$)/i.exec(stem);
  const code = match && /\d/.test(match[1]) ? match[1] : stem;
  const title = stem.slice(code.length).replace(/^[\s_]+/,'') || stem;
  const platform = /(?:^|[-－])(PRP|CEPD?|WHP[A-Z]|WP[A-Z])(?=[-－])/i.exec(code)?.[1]?.toUpperCase() || '';
  return {code,title,platform:aliases[platform] || platform};
 }

 function addFiles(rows, files, preset = {}) {
  const known = new Set(rows.map(r => r.file));
  const errors = [];
  for (const file of files) {
   if (!/\.dwg$/i.test(file.name) || file.size < 6 || file.size > maximum) {
    errors.push(file.name+'（需为 6 字节至 64 MB 的 DWG）');
    continue;
   }
   // The same filename, size and clock value can belong to two distinct drawings.
   if (known.has(file)) continue;
   const parsed = infer(file.name,preset.aliases);
   rows.push({file,code:(!rows.length && preset.code) || parsed.code,title:parsed.title,
    platform:preset.platform || parsed.platform,requestId:newId(),phase:'ready',sent:0,error:''});
   known.add(file);
  }
  return errors;
 }

 async function transfer(rows, send, concurrency, update) {
  const queue = rows.filter(r => r.phase === 'ready' || r.phase === 'failed');
  let cursor = 0;
  async function next() {
   while (cursor < queue.length) {
    const row = queue[cursor++];
    row.phase='sending';row.sent=0;row.error='';update();
    try {
     const job = await send(row, bytes => {row.sent=Math.min(row.file.size,bytes);update()});
     row.phase='accepted';row.sent=row.file.size;row.job=job.id;row.duplicate=job.duplicate;
    } catch (e) {
     row.phase='failed';row.error=e.message || '传输未完成';
    }
    update();
   }
  }
  await Promise.all(Array.from({length:Math.min(queue.length, Math.max(1,concurrency))},next));
 }

 function sendFile(row, context, onProgress) {
  const meta = new URLSearchParams({ifPresent:'skip',filename:row.file.name,team:context.team,platform:row.platform,code:row.code,title:row.title,requestId:row.requestId});
  if (context.batch) meta.set('batchId',context.batch);
  return new Promise((resolve,reject) => {
   const req=new XMLHttpRequest();
   req.open('POST','/api/admin/upload?'+meta);
   req.setRequestHeader('Content-Type','application/octet-stream');
   req.setRequestHeader('X-Management-Token',context.token);
   req.upload.onprogress=e => {if(e.lengthComputable)onProgress(e.loaded)};
   req.onerror=()=>reject(Error('连接中断，可重试此文件'));
   req.onabort=()=>reject(Error('传输已中断'));
   req.onload=()=>{
    let job;try{job=JSON.parse(req.responseText)}catch{}
    if(req.status>=200 && req.status<300 && (job?.id || ['present','processing'].includes(job?.duplicate)))resolve(job);
    else reject(Error(job?.error || '服务器未确认接收，请重试'));
   };
   req.send(row.file);
  });
 }

 const watched=new WeakMap(), memory=new Map();
 function storageKey(session){return 'pid.import.batch:'+location.host+':'+(session?.instance||'')+':'+(session?.login||session?.role||'')}
 function lastBatch(session){
  const key=storageKey(session);
  try{return JSON.parse(localStorage.getItem(key))||memory.get(key)}catch{return memory.get(key)}
 }
 function duplicateText(counts={}){
  return [counts.present&&counts.present+' 张已在图库',counts.processing&&counts.processing+' 张已有导入任务'].filter(Boolean).join('，');
 }
 function duplicates(rows){
  return {present:rows.filter(r=>r.duplicate==='present').length,processing:rows.filter(r=>r.duplicate==='processing').length};
 }
 function remember(batch,ids,session,skipped){
  const previous=lastBatch(session),key=storageKey(session);
  const entry={batch,ids:[...new Set([...(previous?.batch===batch?previous.ids:[]),...ids])],skipped:skipped||(previous?.batch===batch?previous.skipped:undefined)};
  memory.set(key,entry);try{localStorage.setItem(key,JSON.stringify(entry))}catch{}
 }
 async function watch(el,session,options){
  const ticket={};watched.set(el,ticket);
  const current=()=>el.isConnected&&watched.get(el)===ticket;
  const order=lastBatch(session);if(!order)return;
  const skipped=duplicateText(order.skipped);
  if(!order.ids?.length){el.textContent=skipped;return}
  let interval=2500;
  async function read(){
   if(!current())return;
   if(document.hidden){setTimeout(read,12000);return}
   try{
    const get=options.fetch;
    const {jobs}=await get('/api/admin/uploads?batchId='+encodeURIComponent(order.batch));
    if(!current()||lastBatch(session)?.batch!==order.batch)return;
    const expanded=el.querySelector('details')?.open;
    const tracked=jobs;
    const failed=tracked.filter(j=>j.status==='failed'),done=tracked.filter(j=>j.status==='complete').length;
    const total=Math.max(order.ids.length,tracked.length),pending=Math.max(0,total-done-failed.length);
    el.replaceChildren(document.createTextNode(pending?`后台导入中 · ${done}/${total} 张已入库`:`${done} 张已入库`));
    if(skipped)el.append(document.createTextNode('，'+skipped));
    if(failed.length){
     const details=document.createElement('details'),summary=document.createElement('summary');details.open=!!expanded;summary.textContent=failed.length+' 张需要处理';details.append(summary);
     for(const job of failed){const line=document.createElement('p');line.textContent=[job.filename||job.code,job.message].filter(Boolean).join(' · ');details.append(line)}
     el.append(details);
    }
    if(!pending){options.onDone?.(jobs);return}
    interval=Math.min(interval*1.5,10000);
   }catch{if(!current())return;el.textContent='已提交后台，进度暂时不可用。';interval=15000}
   setTimeout(read,interval);
  }
  await read();
 }
 let drawer,rows=[],config={},sending=false,batch='',returnFocus,frame=0,notice='',lockedTeam='',page=0;
 const pageSize=20;
 function dismiss(){if(drawer?.open)drawer.close()}
 function changeNotice(text){notice=text;drawer.querySelector('[data-import-notice]').textContent=notice}
 function drawRows() {
  const box=drawer.querySelector('[data-preview]');
  if(!drawer.querySelector('[data-review]').open){box.replaceChildren();return}
  page=Math.max(0,Math.min(page,Math.ceil(rows.length/pageSize)-1));
  const offset=page*pageSize;
  const paging=rows.length>pageSize?`<div class="import-page"><button type="button" data-page="-1" ${!page?'disabled':''}>上一页</button><span>${offset+1}–${Math.min(rows.length,offset+pageSize)} / ${rows.length}</span><button type="button" data-page="1" ${offset+pageSize>=rows.length?'disabled':''}>下一页</button></div>`:'';
  box.innerHTML=paging+rows.slice(offset,offset+pageSize).map((r,index)=>`<div class="import-preview-row" data-row="${offset+index}"><div><strong>${escape(r.file.name)}</strong><small>${fileSize(r.file.size)}${r.duplicate==='present'?' · 已在图库':r.duplicate==='processing'?' · 已有导入任务':''}</small></div><div class="import-fields"><label>图号<input data-field="code" maxlength="120" value="${escape(r.code)}"></label><label>图名<input data-field="title" maxlength="140" value="${escape(r.title)}"></label><label>平台<input data-field="platform" maxlength="80" value="${escape(r.platform)}" list="import-platform-list"></label></div><button type="button" class="import-remove" data-remove="${offset+index}" aria-label="移除 ${escape(r.file.name)}">移除</button></div>`).join('');
  for(const el of box.querySelectorAll('[data-row]')){
   const row=rows[Number(el.dataset.row)];
   for(const field of el.querySelectorAll('input,button'))field.disabled=sending || row.phase==='accepted';
  }
 }
 function renderStatus(){
  if(!drawer)return;
  const done=rows.filter(r=>r.phase==='accepted').length,failed=rows.filter(r=>r.phase==='failed');
  const total=rows.reduce((n,r)=>n+r.file.size,0),bytes=rows.reduce((n,r)=>n+r.sent,0);
  const percent=total?Math.round(100*bytes/total):0;
  const summary=drawer.querySelector('[data-file-summary]');
  summary.textContent=rows.length?`已选 ${rows.length} 张 · ${fileSize(total)}`:'';
  const progress=drawer.querySelector('progress');progress.hidden=!sending;progress.value=percent;
  const status=drawer.querySelector('[data-import-status]');
  const submitted=rows.filter(r=>r.phase==='accepted'&&r.job).length;
  const description=sending?`正在传输 ${percent}% · 已核对 ${done}/${rows.length} 张`:
   [submitted&&submitted+' 张已提交后台',duplicateText(duplicates(rows)),failed.length&&failed.length+' 张传输失败'].filter(Boolean).join('，');
  if(status.textContent!==description)status.textContent=description;
  const problems=drawer.querySelector('[data-problems]');
  if(!sending)problems.innerHTML=failed.map(r=>`<p>${escape(r.file.name)} · ${escape(r.error)}</p>`).join('');
  const button=drawer.querySelector('[data-submit]');
  button.disabled=sending || !rows.some(r=>r.phase!=='accepted') || !config.ready;
  button.textContent=sending?'正在传输…':failed.length?'重试未接收文件':'提交后台导入';
  drawer.querySelector('[data-review]').hidden=!rows.length;
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;renderStatus()})}
 function choose(files){
  if(sending)return;
  if(rows.length && rows.every(r=>r.phase==='accepted')){rows=[];batch=''}
  const err=addFiles(rows,files,{aliases:config.aliases,platform:drawer.querySelector('[data-default-platform]').value.trim(),code:config.code});
  changeNotice(err.length?'以下文件未加入：'+err.join('、'):'');drawRows();renderStatus();
 }
 async function submit(){
  if(sending || !config.ready)return;
  const todo=rows.filter(r=>r.phase!=='accepted');
  const team=drawer.querySelector('[data-team]').value;
  if(!team || !todo.length)return;
  const invalid=todo.find(r=>!r.code.trim() || r.code.trim().length>120 || !r.title.trim() || r.title.trim().length>140 || !r.platform.trim() || r.platform.trim().length>80);
  if(invalid){
   page=Math.floor(rows.indexOf(invalid)/pageSize);drawer.querySelector('[data-review]').open=true;drawRows();changeNotice('请补全图号、图名和平台。图号最多 120 字，图名最多 140 字。');
   const el=drawer.querySelector(`[data-row="${rows.indexOf(invalid)}"]`);
   el.querySelectorAll('input').forEach(i=>{if(!i.value.trim()||i.value.length>i.maxLength){i.focus();i.reportValidity()}});
   return;
  }
  sending=true;lockedTeam=team;changeNotice('');drawRows();renderStatus();
  for(const el of drawer.querySelectorAll('[data-settings] input,[data-settings] select,[data-picker]'))el.disabled=true;
  if(!batch)batch=newId();
  try{
   await transfer(rows,async(r,progress)=>{const job=await sendFile(r,{team,token:config.token,batch},progress);if(job.id)config.onReceipt?.(batch,job.id);return job},3,schedule);
  }finally{
   sending=false;for(const el of drawer.querySelectorAll('[data-settings] input,[data-settings] select,[data-picker]'))el.disabled=!config.ready;
   drawRows();renderStatus();const accepted=todo.filter(r=>r.phase==='accepted');
   if(accepted.length)config.onAccepted?.(accepted.map(r=>r.job).filter(Boolean),batch,duplicates(rows));
   if(rows.every(r=>r.phase==='accepted')){changeNotice(rows.some(r=>r.job)?'可关闭页面。新图转换完成后会出现在图纸目录中。':'已核对全部文件，可关闭页面。');config.code=''}
  }
 }
 function ensure(){
  if(drawer)return;
  drawer=document.createElement('dialog');drawer.className='import-drawer';drawer.setAttribute('aria-labelledby','import-drawer-title');
  drawer.innerHTML=`<header><h2 id="import-drawer-title">导入图纸</h2><button type="button" data-dismiss aria-label="关闭导入抽屉">×</button></header>
  <div class="import-drawer-body"><div class="import-settings" data-settings><label>所属专业<select data-team></select></label><label>统一平台（可选）<input data-default-platform list="import-platform-list" maxlength="80" placeholder="按文件名识别"></label><datalist id="import-platform-list"></datalist></div>
  <label class="import-drop" data-drop><strong>选择或拖入 DWG 图纸</strong><span>可多选，每张最多 64 MB</span><input type="file" multiple accept=".dwg" data-picker></label>
  <div data-file-summary></div><details data-review hidden><summary>核对图号、图名和平台</summary><div data-preview></div></details>
  <div data-import-notice role="status"></div><div data-problems></div></div>
  <footer><span role="status" data-import-status></span><progress max="100" value="0" hidden aria-label="文件传输进度"></progress><div><button data-dismiss type="button">关闭</button><button type="button" class="import-primary" data-submit>提交后台导入</button></div></footer>`;
  document.body.append(drawer);
  drawer.addEventListener('close',()=>{if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true})});
  drawer.addEventListener('click',e=>{
   if(e.target===drawer && e.clientX<drawer.getBoundingClientRect().left){dismiss();return}
   if(e.target.closest('[data-dismiss]'))dismiss();
   if(e.target.closest('[data-submit]'))submit();
   const nav=e.target.closest('[data-page]');if(nav){page+=Number(nav.dataset.page);drawRows()}
   const b=e.target.closest('[data-remove]');if(b&&!sending){rows.splice(Number(b.dataset.remove),1);drawRows();renderStatus()}
  });
  drawer.querySelector('[data-review]').ontoggle=drawRows;
  drawer.querySelector('[data-picker]').onchange=e=>{choose(e.target.files);e.target.value=''};
  drawer.querySelector('[data-preview]').oninput=e=>{if(e.target.dataset.field)rows[Number(e.target.closest('[data-row]').dataset.row)][e.target.dataset.field]=e.target.value.trim()};
  drawer.querySelector('[data-default-platform]').onchange=e=>{const value=e.target.value.trim();for(const r of rows)if(r.phase!=='accepted')r.platform=value || infer(r.file.name,config.aliases).platform;drawRows()};
  const zone=drawer.querySelector('[data-drop]');
  zone.ondragover=e=>{e.preventDefault();if(!sending)zone.classList.add('dragging')};
  zone.ondragleave=()=>zone.classList.remove('dragging');
  zone.ondrop=e=>{e.preventDefault();zone.classList.remove('dragging');if(config.ready)choose(e.dataTransfer.files)};
  window.addEventListener('beforeunload',e=>{if(sending){e.preventDefault();e.returnValue=''}});
 }
 function open(options){
  ensure();returnFocus=document.activeElement;
  if(!sending){
   const same=rows.some(r=>r.phase!=='accepted')&&config.code===options.code;
   if(!same){rows=[];batch='';notice='';lockedTeam='';page=0}
   config=options;
   const team=drawer.querySelector('[data-team]');team.innerHTML=(options.teams||[]).map(t=>`<option>${escape(t)}</option>`).join('');
   if(lockedTeam && options.teams.includes(lockedTeam))team.value=lockedTeam;
   else if(options.team && options.teams.includes(options.team))team.value=options.team;
   const regions=drawer.querySelector('#import-platform-list');
   regions.innerHTML=(options.platforms||[]).map(p=>`<option value="${escape(p)}"></option>`).join('');
   if(!same)drawer.querySelector('[data-default-platform]').value=options.platform||'';
   for(const el of drawer.querySelectorAll('[data-settings] input,[data-settings] select,[data-picker]'))el.disabled=!options.ready;
   drawer.querySelector('[data-review]').open=false;
   changeNotice(options.ready?notice:'图纸转换服务尚未就绪，请先检查运行环境。');drawRows();renderStatus();
  }
  if(!drawer.open)drawer.showModal();
 }
 return {open,addFiles,infer,transfer,remember,watch,get sending(){return sending}};
})();
if(typeof module!=='undefined' && module.exports)module.exports=DrawingImport;
