// Personal review notes are separate from CAD ownership, source annotations and published models.
const ReviewNotes=(()=>{
 const namespace='pid-review-notes-v1/',stateLabels={followup:'待跟进',reviewed:'已对照'};
 function recordKey(sheet,handle){
  if(!sheet?.id||!sheet.drawingDigest||sheet.revision==null||!handle)return null;
  return JSON.stringify([sheet.id,sheet.drawingDigest,sheet.revision,handle]);
 }
 function storeFor(account){
  if(!account)throw Error('当前登录无法区分个人笔记');
  const {storage,session}=account,prefix=namespace+JSON.stringify(account.identity)+'/';
  function read(key){
   if(!key)throw Error('缺少图纸版本，暂时无法保存笔记');
   const raw=storage.getItem(prefix+key);
   if(raw===null)return null;
   const entry=JSON.parse(raw);
   if(!Object.hasOwn(stateLabels,entry?.status)||typeof entry.text!=='string'||!Array.isArray(entry.checked)
      ||!entry.checked.every(h=>typeof h==='string'))
    throw Error('本机笔记格式异常');
   return entry;
  }
  return {session,read,
   list(){
    const rows=new Map();
    for(let i=0;i<storage.length;i++){
     const full=storage.key(i);if(!full?.startsWith(prefix))continue;
     const key=full.slice(prefix.length);
     try{const tuple=JSON.parse(key),note=read(key);if(Array.isArray(tuple)&&tuple.length===4&&note)rows.set(key,note)}
     catch(error){if(error instanceof SyntaxError||error.message==='本机笔记格式异常')continue;throw error}
    }
    return rows;
   },
   change(key,expected,next){
    if(JSON.stringify(read(key))!==JSON.stringify(expected))throw Error('笔记已在另一处更改，请重读后再保存');
    if(next===null)storage.removeItem(prefix+key);else storage.setItem(prefix+key,JSON.stringify(next));
   }
  };
 }
 async function activeStore(){
  const {localAccountStorage}=await import('./sheet-asset-bindings.js');
  const auth=await api('/api/auth/session');
  if(!auth.authenticated||auth.login!==S.auth?.login||(!auth.login&&auth.csrf!==S.auth?.csrf)){
   const error=Error('登录已变更，请刷新页面后查看笔记');error.name='AccountChanged';throw error;
  }
  return storeFor(localAccountStorage(S.libraryInstance,auth));
 }
 function notify(){
  document.querySelector('#legendGuide')?.dispatchEvent(new Event('reviewnoteschanged'));
 }
 if(typeof window!=='undefined'){
  window.addEventListener('storage',e=>{if(e.key===null||e.key.startsWith(namespace))notify()});
  function checkIdentity(){
   document.querySelector('.personal-review-note')?.dispatchEvent(new Event('reviewaccountcheck'));
   if(document.querySelector('#legendGuide [data-note-filter]')?.value)notify();
  }
  window.addEventListener('focus',checkIdentity);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkIdentity()});
 }
 function errorText(error){
  if(error.name==='QuotaExceededError')return '本机存储空间不足';
  if(error.name==='SecurityError')return '浏览器已限制本机存储';
  return error.message||'本机存储不可用';
 }
 function older(body,notes,sheets,all,filter,query){
  const current=new Set(sheets.flatMap(s=>s.rows.filter(r=>r.reason.includes('位置候选')).map(r=>recordKey(s,r.handle))));
  const rows=[];
  for(const [key,note] of notes){
   const [id,digest,revision,h]=JSON.parse(key);
   if(current.has(key)||(!all&&id!==sheets[0].id)||(filter==='followup'&&note.status!=='followup'))continue;
   const code=note.code||id;
   if(query&&!PidLegend.normalize([code,h,note.text,...note.checked].join(' ')).includes(PidLegend.normalize(query)))continue;
   rows.push({key,note,code,h,revision,digest});
  }
  if(!rows.length)return;
  const group=document.createElement('details'),summary=document.createElement('summary');
  group.className='old-review-notes';summary.textContent='旧版或已移出候选清单的笔记 · '+rows.length+' 条';group.append(summary);
  for(const row of rows){
   const card=document.createElement('div'),title=document.createElement('strong'),text=document.createElement('p'),button=document.createElement('button'),feedback=document.createElement('span');
   title.textContent=row.code+' · CAD '+row.h+' · 修订 '+row.revision+' · '+String(row.digest).slice(0,10);
   text.textContent=[stateLabels[row.note.status],row.note.checked.length&&'已对照 '+row.note.checked.join('、'),row.note.text].filter(Boolean).join(' · ');
   button.type='button';button.textContent='移除此条笔记';feedback.setAttribute('role','status');let removed=false;
   button.onclick=async()=>{
    button.disabled=true;
    try{
     const store=await activeStore();if(!group.isConnected)return;
     store.change(row.key,removed?null:row.note,removed?row.note:null);removed=!removed;
     if(removed)notes.delete(row.key);else notes.set(row.key,row.note);
     button.textContent=removed?'撤销移除':'移除此条笔记';feedback.textContent=removed?'已移除。':'已恢复。';
    }catch(error){feedback.textContent='更改失败 · '+errorText(error)}
    finally{button.disabled=false}
   };
   card.append(title,text,button,feedback);group.append(card);
  }
  body.append(group);
 }
 function editor(parent,sheet,handle,candidates){
  const key=recordKey(sheet,handle),details=document.createElement('details');
  details.className='personal-review-note';
  details.innerHTML='<summary>本机核对笔记</summary><form><p data-private></p><fieldset><label>跟进状态<select name="status"><option value="followup">待跟进</option><option value="reviewed">已对照</option></select></label><fieldset data-checked><legend>已对照的候选</legend></fieldset><label>说明（选填）<textarea name="note" rows="2" maxlength="500"></textarea></label><div class="review-note-actions"><button type="submit">保存笔记</button><button type="button" data-remove hidden>移除笔记</button><button type="button" data-undo hidden>撤销更改</button></div></fieldset><p role="status" data-feedback></p><button type="button" data-read hidden>重读已保存笔记</button></form>';
  parent.append(details);
  const form=details.querySelector('form'),fields=form.querySelector('fieldset'),summary=details.querySelector('summary'),status=form.elements.status,text=form.elements.note;
  const checked=form.querySelector('[data-checked]'),remove=form.querySelector('[data-remove]'),undo=form.querySelector('[data-undo]'),reload=form.querySelector('[data-read]'),feedback=form.querySelector('[data-feedback]');
  for(const [i,c] of candidates.entries()){
   const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=c.handle;
   label.append(input,'候选 '+(i+1)+' · '+c.handle);checked.append(label);
  }
  let saved=null,previous=null,canUndo=false,busy=false,loaded=false;
  function lockAccount(){
   loaded=false;saved=null;previous=null;canUndo=false;fill(null);fields.disabled=true;reload.hidden=false;
  }
  function fill(note){
   status.value=note?.status||'followup';text.value=note?.text||'';
   for(const input of checked.querySelectorAll('input'))input.checked=!!note?.checked.includes(input.value);
   summary.textContent='本机核对笔记'+(note?' · '+stateLabels[note.status]:'');
   remove.hidden=!note;undo.hidden=!canUndo;
   const old=note?.checked.filter(h=>!candidates.some(c=>c.handle===h))||[];
   if(old.length)feedback.textContent='此前对照的候选 '+old.join('、')+' 已不在本次候选清单中。';
  }
  async function read(){
   if(busy)return;busy=true;fields.disabled=true;reload.hidden=true;
   try{
    const store=await activeStore();if(!details.isConnected)return;
    saved=store.read(key);loaded=true;canUndo=false;feedback.textContent='';fill(saved);
    form.querySelector('[data-private]').textContent=store.session?'共享身份登录，笔记仅保存在本次浏览器会话。':'仅保存在此浏览器、当前账号和此图修订。';
   }catch(error){if(error.name==='AccountChanged')lockAccount();loaded=false;feedback.textContent='无法读取笔记 · '+errorText(error);reload.hidden=false}
   finally{busy=false;fields.disabled=!loaded}
  }
  async function change(next,action){
   if(!loaded||busy||!details.isConnected)return;
   busy=true;fields.disabled=true;reload.hidden=true;
   try{
    const store=await activeStore();
    if(!details.isConnected||S.clickedHandle!==handle||recordKey(S.drawing,handle)!==key)return;
    store.change(key,saved,next);previous=saved;saved=next;canUndo=action!=='undo';
    feedback.textContent=action==='undo'?'已撤销更改。':next?'笔记已保存。':'笔记已移除。';fill(saved);notify();
   }catch(error){
    if(error.name==='AccountChanged')lockAccount();
    feedback.textContent='未能保存更改 · '+errorText(error)+(loaded?'。输入已保留。':'');reload.hidden=false;
   }
   finally{busy=false;fields.disabled=!loaded}
  }
  form.onsubmit=e=>{
   e.preventDefault();
   change({status:status.value,checked:[...checked.querySelectorAll('input:checked')].map(b=>b.value),text:text.value.trim(),code:sheet.code},'save');
  };
  form.oninput=()=>{if(loaded)feedback.textContent='修改尚未保存。'};
  remove.onclick=()=>change(null,'remove');undo.onclick=()=>change(previous,'undo');reload.onclick=read;
  fields.disabled=true;
  details.addEventListener('reviewaccountcheck',async()=>{
   if(!loaded||busy)return;
   try{await activeStore()}catch(error){if(error.name==='AccountChanged'){lockAccount();feedback.textContent=errorText(error)}}
  });
  details.ontoggle=()=>{
   if(!details.open)return;
   if(!loaded)read();else details.dispatchEvent(new Event('reviewaccountcheck'));
  };
  // Show saved state after returning to a source handle. An untouched note writes nothing.
  read();
 }
 return {recordKey,storeFor,activeStore,editor,older,stateLabels,errorText};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ReviewNotes;
