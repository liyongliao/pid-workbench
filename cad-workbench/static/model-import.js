export function setupImport({request,getJSON,notify,button,node,showDialog,dirty,login}){
 const trigger=document.getElementById('importModel'),key='pid.model.import.'+login;
 let pending='',timer;
 try{pending=localStorage.getItem(key)||localStorage.getItem('pid.model.import')||'';if(pending){localStorage.setItem(key,pending);localStorage.removeItem('pid.model.import')}}catch{}
 function remember(id){pending=id;try{if(id)localStorage.setItem(key,id);else localStorage.removeItem(key)}catch{}}
 function monitor(){
  clearTimeout(timer);
  const id=pending;
  if(!id)return;
  getJSON('/api/admin/nwd-import?id='+encodeURIComponent(id)).then(job=>{
   if(id!==pending)return;
   if(job.status==='complete'){
    trigger.textContent='打开已导入的模型…';
    const open=()=>{
     if(dirty()&&!confirm('打开新模型将离开当前修改，继续？'))return;
     remember('');location.assign('/nwd.html?model='+encodeURIComponent(job.model))
    };
    const box=node('div');box.append(node('p',job.name+' 已可浏览、审查和发布。'),button('打开模型',open,'primary'),button('继续导入',choose));
    trigger.onclick=()=>showDialog('模型已入库',box);notify('模型已入库，可从「更多」打开');return
   }
   if(job.status==='failed'){remember('');trigger.textContent='导入模型…';trigger.onclick=choose;notify(job.message,true);return}
   trigger.textContent=job.status==='waiting'?'模型等待转换…':'查看导入进度…';
   trigger.onclick=()=>{const box=node('div');box.append(node('p',job.name),node('p',job.message),button('导入其他模型',choose));showDialog('模型导入',box)};
   timer=setTimeout(monitor,document.hidden||job.status==='waiting'?15000:4000)
  }).catch(e=>{
   if(id!==pending)return;
   if([400,404].includes(e.status)){remember('');trigger.textContent='导入模型…';trigger.onclick=choose;return}
   timer=setTimeout(monitor,15000)
  })
 }
 function choose(){
  const picker=node('input');picker.type='file';picker.accept='.nwd,.rvm,.glb';
  const box=node('div');box.append(node('p','选择 NWD、AVEVA RVM 或静态 GLB，最大 2 GB。文件接收后可继续查看当前模型。'),picker);
  showDialog('导入模型',box,async()=>{
   const file=picker.files[0];if(!file){notify('请选择模型文件');return}
   if(!file.size){notify('所选模型为空');return}
   if(file.size>2*1024**3){notify('文件超过 2 GB');return}
   const token=(await getJSON('/api/admin/settings')).token;
   trigger.disabled=true;notify('正在上传 '+file.name,true);
   try{
    const res=await request('/api/admin/nwd-import?name='+encodeURIComponent(file.name),{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Management-Token':token},body:file});
    const job=await res.json();remember(job.id);notify('文件已接收，正在后台处理。');monitor()
   }finally{trigger.disabled=false}
  },'上传')
 }
 trigger.hidden=false;trigger.onclick=choose;monitor()
}
