async function showSystemStatus(){try{const d=await api('/api/admin/system');if($('#dialog').open)$('#dialog').close();modal('运行环境',`<div class="system-status"><p class="badge ${d.canImport?'':'neutral'}">${d.canImport?'已就绪，可上传与统一保存':'可浏览，导入环境待配置'}</p><dl class="detail-table">${row('程序版本',d.version)}${row('操作系统',d.platform+' / '+d.architecture)}${row('Python',d.python)}${row('DWG 引擎',d.converter.name)}${d.worker?row('引擎版本',d.worker.version||'未就绪')+row('后台转换',d.worker.online?'在线':'离线')+row('最近启动自检',d.worker.test||'等待自检'):''}${row('中文字体',d.font.available?'已就绪':'未配置')}${row('数据目录',d.dataDirectory)}${row('目录写入',d.writable?'可写':'不可写')}${row('磁盘可用',(d.freeBytes/1024**3).toFixed(1)+' GB')}${row('图纸 / 缺失关联',d.drawingCount+' / '+d.missingCount)}</dl>${converterHelp(d.converter, esc)}${!d.font.available?'<p>将中文字体放入 tools/fonts/NotoSansCJKsc-Regular.otf，或使用 <code>PID_CAD_FONT</code> 指向本机中文字体，然后重启服务。</p>':''}<p class="muted">${d.notes.map(esc).join('<br>')}</p><button id="refreshSystemStatus">重新检查</button></div>`);$('#refreshSystemStatus').onclick=showSystemStatus}catch(e){toast(e.message)}}

const softwareRepo='https://github.com/liyongliao/pid-workbench';
function versionOrder(a,b){
 const x=a.replace(/^v/,'').split('.').map(Number),y=b.replace(/^v/,'').split('.').map(Number);
 return x[0]-y[0]||x[1]-y[1]||x[2]-y[2]
}
async function checkSoftwareVersion(manual){
 const local=await api('/api/admin/software-version');
 const cacheKey='pid-github-tags-v1';
 let cached;
 try{cached=JSON.parse(localStorage.getItem(cacheKey))}catch{}
 let tag=cached?.tag;
 if(manual||!tag||Date.now()-cached.time>86400000){
  const response=await fetch('https://api.github.com/repos/liyongliao/pid-workbench/tags?per_page=100',{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('GitHub 版本查询失败（'+response.status+'）');
  const versions=(await response.json()).map(r=>r.name).filter(v=>/^v\d+\.\d+\.\d+$/.test(v));
  tag=versions.sort((a,b)=>versionOrder(b,a))[0];
  if(!tag)throw Error('GitHub 暂无正式版本标签');
  try{localStorage.setItem(cacheKey,JSON.stringify({tag,time:Date.now()}))}catch{}
 }
 const newer=versionOrder(tag,local.current)>0;
 $('#softwareUpdate').textContent=newer?'可更新至 '+tag:'检查软件更新';
 if(!manual){if(newer)toast('工作台可更新至 '+tag);return}
 const link=softwareRepo+'/tree/'+tag;
 const pending=['pulling','switching'].includes(local.nas?.phase);
 const lastFailure=local.nas?.phase==='failed'?'<p role="status">'+esc(local.nas.message)+'</p>':'';
 modal('软件更新',`<p>当前 v${esc(local.current)} · ${newer?'可更新至 '+esc(tag):'已是最新版本'}</p><a href="${link}" target="_blank" rel="noopener">查看 GitHub 版本</a>`+
  lastFailure+((newer||pending)?((local.desktop||local.nas)?'<p><button class="solid-button" id="installSoftware">更新并重启</button></p>':
  local.container?`<p>此容器尚未接入飞牛升级服务。</p><a href="${link}#readme" target="_blank" rel="noopener">查看部署说明</a>`:
  `<p>Git 安装可在部署目录运行</p><code>python cad-workbench/software_update.py ${tag}</code><p><a href="${softwareRepo}/archive/refs/tags/${tag}.zip">下载源码包</a></p>`):''));
 const install=$('#installSoftware');
 async function update(start){
  if(start&&!confirm('更新至 '+tag+' 并重启工作台？'))return;
  install.disabled=true;
  try{if(start)await adminPost('/api/admin/software-update',{tag});install.textContent=local.nas?'正在更新…':'正在重启…';
   for(let i=0;i<(local.nas?1000:60);i++){
    await new Promise(resolve=>setTimeout(resolve,1500));
    if(local.nas){
     const state=await api('/api/admin/software-version').catch(()=>null);
     if(state?.nas?.phase==='failed')throw Error(state.nas.message);
     if(state?.nas)install.textContent=state.nas.message;
     if(state?.nas?.phase==='complete'&&'v'+state.current===state.nas.tag){location.reload();return}
    }else try{if('v'+(await api('/api/health')).version===tag){location.reload();return}}catch{}
   }
   toast('尚未确认新版启动，请查看升级日志')
  }catch(error){toast(error.message);install.disabled=false;install.textContent='更新并重启'}
 }
 if(install){install.onclick=()=>update(true);if(pending)update(false)}
}
function enableSoftwareUpdates(){
 const button=$('#softwareUpdate');button.hidden=false;
 button.onclick=async()=>{button.disabled=true;try{await checkSoftwareVersion(true)}catch(error){toast(error.message)}finally{button.disabled=false}};
 checkSoftwareVersion(false).catch(()=>{})
}
