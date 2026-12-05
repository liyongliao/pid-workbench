(()=>{
 const $=id=>document.getElementById(id), escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const titles=['管理员','基本信息','专业设置','导入资料','功能与完成'], subtitles=['建立登录账号','设置系统与项目名称','选择专业与属性','图纸、模型按需导入','检查可用功能'];
 const featureNames={drawings:'图纸浏览',equipment:'设备检索',models:'三维模型',logic:'因果逻辑',schematic:'图纸三维示意'};
 const reasons={drawings:'导入并完成转换后启用图纸浏览。',equipment:'图纸中识别到设备位号后启用。',models:'导入可浏览的模型后启用数字孪生与模型审查。',logic:'安装项目因果逻辑数据后启用。',schematic:'根据图纸自动生成示意，尺寸与高度不代表真实模型；默认关闭。'};
 let session,settings,caps,step=0,busy=false,token='',modelJob='',pollTimer,dirty=false,uploading=false,system,modelMessage='',completedModel='';
 const editing=location.pathname==='/settings.html';
 function message(text,error=false){$('message').textContent=text;$('message').className=error?'error':'';if(error)$('message').scrollIntoView({block:'nearest',behavior:'smooth'})}
 async function request(path,options){const r=await fetch(path,options);let data;try{data=await r.json()}catch{throw Error('服务未返回有效结果，请检查连接后重试。')}if(r.status===401&&session?.authenticated)location.replace('/login?next='+encodeURIComponent(location.pathname+location.search));if(!r.ok){const err=Error(data.error||'操作未完成，请重试');err.status=r.status;throw err}return data}
 async function post(path,data){if(!token)token=(await request('/api/admin/settings')).token;return request(path,{method:'POST',headers:{'Content-Type':'application/json','X-Management-Token':token},body:JSON.stringify(data)})}
 async function refresh(){const data=await request('/api/admin/settings');settings=data.settings;caps=data.capabilities;token=data.token;session.instance=data.instance;if(step===3)system=await request('/api/admin/system')}
 function nav(){$('steps').setAttribute('aria-label',editing?'系统设置栏目':'配置步骤');const start=session.authenticated?1:0;$('steps').innerHTML=titles.map((title,i)=>`<button type="button" data-step="${i}" ${i===step?'aria-current="step"':''} ${i<start&&!editing||!session.authenticated&&i>0?'disabled':''}>${editing?'':'<span class="number">'+(i<start?'✓':i+1)+'</span>'}<span>${editing&&i===0?'账号与权限':editing&&i===4?'功能开关':title}<small>${editing&&i===0?'管理员与专业编辑':subtitles[i]}</small></span></button>`).join('');for(const b of $('steps').querySelectorAll('button'))b.onclick=()=>navigate(Number(b.dataset.step));$('steps').querySelector('[aria-current=step]')?.scrollIntoView({block:'nearest',inline:'center'});}
 function collect(){if(!settings)return;if(step===1){for(const key of ['systemName','projectName','description'])settings[key]=$(key).value.trim()}if(step===2){for(const card of document.querySelectorAll('[data-team]')){const t=settings.teams[Number(card.dataset.team)];t.enabled=card.querySelector('[type=checkbox]').checked;for(const key of ['tagFields','searchFields'])t[key]=card.querySelector(`[name=${key}]`).value.split(/[,，\s]+/).filter(Boolean)}}if(step===4){for(const key of Object.keys(featureNames))settings.features[key]=$('feature-'+key).value}}
 async function save(complete=false){collect();if(!dirty&&!complete)return;settings=await post('/api/admin/settings',{...settings,complete});caps=await request('/api/capabilities');dirty=false;$('brand').textContent=settings.systemName;document.title=(editing?'系统设置':'初始化向导')+' · '+settings.systemName}
 async function navigate(next){if(busy)return;busy=true;try{if(session.authenticated&&[1,2,4].includes(step)&&dirty)await save();if(next===0&&editing){location.assign('/accounts.html');return}if(next===4)caps=await request('/api/capabilities');if(next===3)system=await request('/api/admin/system');step=next;if(!editing)storeStep(step);if(editing)history.replaceState(null,'','?step='+step);message('');render()}catch(e){message(e.message,true)}finally{busy=false}}
 function stepKey(){return 'pid.setup.step:'+session.instance+':'+(session.login||session.role)}
 function storeStep(value){try{localStorage.setItem(stepKey(),String(value))}catch{}}
 function resumeStep(){try{const n=Number(localStorage.getItem(stepKey()));return n>=1&&n<=4?n:1}catch{return 1}}
 function actions(){
  const el=$('stepActions');
  if(!step){el.replaceChildren();return}
  if(editing){
   el.innerHTML=step===3?'<a class="button" href="/">返回工作台</a>':'<button class="primary" id="saveSettings">保存设置</button>';
   const button=$('saveSettings');if(button)button.onclick=async()=>{if(busy)return;busy=true;button.disabled=true;try{await save();message('设置已保存。')}catch(e){message(e.message,true)}finally{busy=false;button.disabled=false}};return
  }
  el.innerHTML=`<button id="previous" ${step===1?'hidden':''}>上一步</button><div>${step<4?'<button id="useDefaults">保存并进入工作台</button>':''}<button class="primary" id="next">${step===4?'完成设置':step===3?'继续 →':'下一步 →'}</button></div>`;
  $('previous').onclick=()=>navigate(step-1);
  async function finish(){if(busy)return;if(uploading){message('模型文件仍在传输，接收完成后即可离开。');return}busy=true;try{await save(true);storeStep(1);location.assign('/')}catch(e){message(e.message,true);busy=false}}
  $('useDefaults')?.addEventListener('click',finish);$('next').onclick=step===4?finish:()=>navigate(step+1)
 }
 function render(){clearTimeout(pollTimer);nav();actions();$('content').setAttribute('aria-busy','false');if(step===0)account();if(step===1)basics();if(step===2)teams();if(step===3)imports();if(step===4)features();$('content').oninput=()=>{if([1,2,4].includes(step))dirty=true};window.scrollTo(0,0);const heading=$('content').querySelector('h2');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}}
 function account(){$('content').innerHTML=`<span class="eyebrow">管理员账号</span><h2>设置管理员</h2><p class="lead">管理员负责导入资料、配置专业和分配账号。请妥善保管账号与密码。</p><form id="accountForm">${session.setupTokenRequired?'<div class="notice">首次远程安装需要安装码。请向部署人员索取，安装码保存在资料盘的 <code>data/setup-token.txt</code>，设置完成后自动失效。</div><label>一次性安装码<input name="setupToken" required autocomplete="off" maxlength="256"></label>':''}<label>管理员账号<input name="login" placeholder="例如：admin 或您的姓名" autocomplete="username" required maxlength="64"></label><div class="grid"><label>管理员密码<input type="password" name="adminPassword" minlength="8" maxlength="128" autocomplete="new-password" required><small>至少 8 个字符</small></label><label>再次输入管理员密码<input type="password" name="adminConfirm" autocomplete="new-password" required></label></div><div class="notice">普通用户使用共享访问密码，只能查看资料。需要编辑资料的同事，可稍后在账号中心单独开通账号。</div><div class="grid"><label>普通用户访问密码<input type="password" name="viewerPassword" minlength="8" maxlength="128" autocomplete="new-password" required><small>与管理员密码不同，至少 8 个字符</small></label><label>再次输入访问密码<input type="password" name="viewerConfirm" autocomplete="new-password" required></label></div><label class="inline"><input type="checkbox" id="showPasswords">显示密码</label><p><button class="primary" type="submit">创建管理员，下一步 →</button></p></form>`;$('showPasswords').onchange=e=>{for(const input of $('accountForm').querySelectorAll('[name*=Password],[name*=Confirm]'))input.type=e.target.checked?'text':'password'};$('accountForm').onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;const b=e.currentTarget.querySelector('button');b.disabled=true;try{const data=Object.fromEntries(new FormData(e.currentTarget));if(data.adminPassword!==data.adminConfirm||data.viewerPassword!==data.viewerConfirm)throw Error('两次输入的密码不一致，请检查。');await request('/api/auth/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});e.target.reset();session=await request('/api/auth/session');await refresh();step=editing?1:resumeStep();const requested=Number(new URLSearchParams(location.search).get('step'));if(editing&&requested>=1&&requested<=4)step=requested;if(step===3)system=await request('/api/admin/system');$('identity').textContent=session.name||'管理员';message('管理员已创建。继续设置系统名称和专业。');render()}catch(err){message(err.message,true)}finally{busy=false;b.disabled=false}}}
 function basics(){$('content').innerHTML=`<span class="eyebrow">基本信息</span><h2>给资料中心起个名字</h2><p class="lead">名称会显示在登录页、顶部导航与浏览器标题中。随时可以修改。</p><label>系统名称<input id="systemName" value="${escape(settings.systemName)}" maxlength="40" required placeholder="例如：工程图纸管理系统"></label><label>项目或单位名称<input id="projectName" value="${escape(settings.projectName)}" maxlength="60" required placeholder="例如：园区设备资料中心"></label><label>欢迎说明<textarea id="description" maxlength="180" rows="3" required>${escape(settings.description)}</textarea><small>让使用者知道这里管理什么资料。</small></label><div class="notice">已设置的账号、已导入的资料会自动保留。暂时离开后，管理员登录可继续完成向导。</div>`}
 function teams(){$('content').innerHTML=`<span class="eyebrow">专业与检索</span><h2>选择项目使用的专业</h2><p class="lead">勾选需要的专业，也可添加仪表、土建、暖通等专业。停用后停止该专业的新导入和编辑，已有图纸保留可查。</p><div id="teamList">${settings.teams.map((t,i)=>`<section class="team-card" data-team="${i}"><label><input type="checkbox" ${t.enabled?'checked':''}>${escape(t.name)}</label><details><summary>设备位号与搜索字段（可选）</summary><label>设备位号属性名<input name="tagFields" value="${escape(t.tagFields.join(', '))}" placeholder="例如：TAG, EQUIP_NO"><small>填写 CAD 块中的属性名，用逗号分隔；留空沿用原有规则。</small></label><label>参与搜索的属性名<input name="searchFields" value="${escape(t.searchFields.join(', '))}" placeholder="例如：TAG, DESCRIPTION"></label></details></section>`).join('')}</div><label for="newTeam">添加专业</label><div class="inline"><input id="newTeam" maxlength="24" placeholder="输入专业名称，如仪表"><button type="button" id="addTeam">添加</button></div><div class="notice">专业配置保存后，可在「账号中心」为每位编辑人员分配专业权限。</div>`;$('addTeam').onclick=()=>{collect();const name=$('newTeam').value.trim();if(!name||settings.teams.some(t=>t.name===name)){message('请输入不重复的专业名称。',true);return}if(settings.teams.length>=30){message('最多可设置 30 个专业。',true);return}settings.teams.push({name,enabled:true,tagFields:[],searchFields:[]});dirty=true;teams()}}
 function imports(){
  const ready=!!system?.canImport;
  $('content').innerHTML=`<h2>导入资料</h2><div class="import-types" aria-label="资料类型"><section><h3>工程图纸</h3><p>批量导入 DWG，按专业和平台归档。</p><button type="button" id="openDrawingImport" class="primary" ${ready?'':'disabled'}>选择图纸</button><p id="drawingResult" role="status"></p></section>
  <section><h3>三维模型</h3><p>NWD、RVM 或 GLB，单个文件最多 2 GB。</p><label class="model-picker">选择模型<input id="modelFile" type="file" accept=".nwd,.rvm,.glb" ${session.named?'':'disabled'}></label><button hidden id="startModel">上传模型</button><p id="modelProgress" role="status"></p></section></div>
  <section class="matrix-import" aria-labelledby="matrixHeading">
   <header class="matrix-import-head"><div><h3 id="matrixHeading">因果逻辑矩阵</h3><p>按平台和系统导入 ESD 或火气矩阵</p></div><span id="matrixState"></span></header>
   <div class="matrix-scope"><label>平台<select id="matrixPlatform">${caps.platforms.map(p=>'<option>'+escape(p)+'</option>').join('')}</select></label>
   <label>因果系统<select id="matrixSystem"><option value="ESD">ESD · 紧急关断</option><option value="F&amp;G">F&amp;G · 火气系统</option></select></label></div>
   <div class="matrix-template-panel">
    <div><h4>下载并填写 Excel</h4><p>左侧填输入，上方填输出，在交叉格填动作符号。工作簿内有填写示例。</p>
     <div class="matrix-actions"><a class="button" id="matrixTemplate">下载空白模板</a><a id="matrixCurrent">下载当前矩阵</a></div>
    </div>
    <table class="matrix-template-preview" aria-label="因果矩阵填写示例"><thead><tr><th>输入 / 输出</th><th>输出 A</th><th>输出 B</th></tr></thead><tbody>
     <tr><th>输入一</th><td class="marked">●</td><td></td></tr><tr><th>输入二</th><td></td><td class="marked">●</td></tr>
    </tbody></table>
   </div>
   <div class="matrix-upload" id="matrixDrop">
    <div><h4>上传填写好的矩阵</h4><span id="matrixFileName">可拖入文件 · .xlsx · 最大 24 MB</span></div>
    <label class="button matrix-picker">选择文件<input id="matrixFile" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
    <button type="button" class="primary" id="matrixImport" disabled>校验文件</button>
   </div>
   <div class="matrix-feedback" id="matrixFeedback" hidden><p id="matrixStatus" role="status"></p><button type="button" class="primary" id="matrixPublish" hidden>确认导入</button></div>
  </section>
  <details class="platform-legend-settings"><summary>平台图例 <span id="legendSummary"></span></summary>
   <div class="platform-legend-row"><label>图例标准<select id="platformLegend"></select></label><button type="button" id="saveLegend">保存图例</button></div>
   <p id="legendStatus" role="status"></p>
  </details>
  <details class="runtime-check"><summary>${ready?'转换环境已就绪':'图纸转换环境待配置'}</summary>
   <p>后台转换 · ${system?.worker?(system.worker.online?'在线':'离线'):'本机服务'}　字体 · ${system?.font?.available?'就绪':'待配置'}　转换器 · ${system?.converter?.available?'就绪':'待配置'}</p>
   ${converterHelp(system?.converter,escape)}<button type="button" id="checkRuntime">重新检查</button></details>`;
  matrixControls();
  $('openDrawingImport').onclick=()=>DrawingImport.open({ready,token,platforms:caps.platforms,aliases:caps.platformAliases,teams:settings.teams.filter(t=>t.enabled).map(t=>t.name),onReceipt:(batch,id)=>DrawingImport.remember(batch,[id],session),onAccepted:(ids,batch,skipped)=>{DrawingImport.remember(batch,ids,session,skipped);if(step===3)showDrawingProgress()}});
  $('checkRuntime').onclick=async()=>{try{await refresh();imports();message('运行状态已更新。')}catch(e){message(e.message,true)}};
  $('modelFile').onchange=()=>{const f=$('modelFile').files[0];$('startModel').hidden=!f;if(f)$('modelProgress').textContent=f.name};
  $('startModel').onclick=uploadModel;showDrawingProgress();paintModelProgress();poll()
 }
 function matrixControls(){
  const platform=$('matrixPlatform'),systemSelect=$('matrixSystem'),legend=$('platformLegend');
  const chooser=$('matrixFile'),drop=$('matrixDrop'),check=$('matrixImport'),publish=$('matrixPublish');
  const downloadTemplate=$('matrixTemplate'),downloadCurrent=$('matrixCurrent'),feedback=$('matrixFeedback'),status=$('matrixStatus');
  let file,validated=false,processing=false;
  function report(text,state=''){
   feedback.hidden=!text;feedback.dataset.state=state;status.textContent=text;
   publish.hidden=!validated||state!=='ready';
  }
  function scopeChanged(){
   const p=platform.value,s=systemSelect.value,exists=!!caps.logicVersions?.[p]?.[s];
   const standards={old:'旧 ASME',new:'新项目 REV0',manual:'人工汉化版',...(p==='PRP'?{prp:'PRP 盖章图例'}:{})};
   legend.replaceChildren(...Object.entries(standards).map(([value,name])=>new Option(name,value)));
   legend.value=settings.legendStandards?.[p]||'old';
   $('legendSummary').textContent=p?p+' · '+standards[legend.value]:'';
   $('legendStatus').textContent='';
   $('saveLegend').disabled=!p;legend.disabled=!p;
   $('matrixState').textContent=exists?'已导入':p?'尚未导入':'暂无平台';
   $('matrixState').classList.toggle('installed',exists);
   const query=new URLSearchParams({platform:p,system:s});
   downloadTemplate.href='/api/admin/logic-xlsx?'+query+'&template=1';
   downloadCurrent.href='/api/admin/logic-xlsx?'+query;
   downloadTemplate.hidden=!p;downloadCurrent.hidden=!exists;
   chooser.disabled=!p;chooser.value='';
   pick(null);
   if(!p)report('请先导入一张对应平台的工程图纸。');
  }
  function pick(value){
   if(processing)return;
   file=value;validated=false;
   check.disabled=!platform.value||!value;
   $('matrixFileName').textContent=value?.name||'可拖入文件 · .xlsx · 最大 24 MB';
   report('');
  }
  scopeChanged();platform.onchange=systemSelect.onchange=scopeChanged;
  chooser.onchange=()=>pick(chooser.files[0]);
  drop.ondragover=event=>{event.preventDefault();if(!chooser.disabled)drop.classList.add('dragging')};
  drop.ondragleave=()=>drop.classList.remove('dragging');
  drop.ondrop=event=>{
   event.preventDefault();drop.classList.remove('dragging');
   if(!chooser.disabled){chooser.value='';pick(event.dataTransfer.files[0])}
  };
  $('saveLegend').onclick=async()=>{
   const p=platform.value,v=legend.value,button=$('saveLegend');
   button.disabled=true;
   try{
    settings=await post('/api/admin/settings',{...settings,legendStandards:{...settings.legendStandards,[p]:v}});
    if(legend.isConnected&&platform.value===p){
     $('legendSummary').textContent=p+' · '+legend.querySelector('option[value='+v+']').text;
     $('legendStatus').textContent='已保存。';
    }
   }catch(e){if(legend.isConnected)$('legendStatus').textContent=e.message}finally{button.disabled=!platform.value}
  };
  async function importMatrix(validate){
   if(processing||!file||!platform.value||(!validate&&!validated))return;
   const ext=file.name.split('.').at(-1).toLowerCase();
   if(!['xlsx','csv'].includes(ext)||!file.size||file.size>24*1024*1024){
    report('请选择 24 MB 以内的 .xlsx 或旧版 .csv 文件。','error');return;
   }
   const p=platform.value,s=systemSelect.value;
   const query=new URLSearchParams({platform:p,system:s,format:ext,revision:caps.logicVersions?.[p]?.[s]||''});
   if(validate)query.set('validate','1');
   processing=true;
   platform.disabled=systemSelect.disabled=chooser.disabled=check.disabled=publish.disabled=true;
   report(validate?'正在校验矩阵…':'正在导入矩阵…');
   try{
    const counts=await request('/api/admin/platform-logic?'+query,{method:'POST',headers:{'Content-Type':ext==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv','X-Management-Token':token},body:file});
    if(!drop.isConnected)return;
    const summary=counts.causes+' 项输入、'+counts.effects+' 项输出、'+counts.actions+' 个关联格';
    if(validate){
     validated=true;
     report('校验通过 · '+p+' / '+s+' · '+summary+'。确认后更新该矩阵。','ready');
    }else{
     caps=await request('/api/capabilities');
     processing=false;scopeChanged();
     report('已导入 '+p+' / '+s+' · '+summary+'。','ready');
    }
   }catch(e){
    validated=false;
    if(drop.isConnected)report(e.message,'error');
   }finally{
    processing=false;platform.disabled=systemSelect.disabled=chooser.disabled=publish.disabled=false;check.disabled=!file;
   }
  }
  check.onclick=()=>importMatrix(true);
  publish.onclick=()=>importMatrix(false);
 }
 function showDrawingProgress(){
  const el=$('drawingResult');if(!el)return;
  DrawingImport.watch(el,session,{named:!!session.named,fetch:request})
 }
 function modelJobKey(){return 'pid.model.import:'+session.instance+':'+(session.login||session.role)}
 function paintModelProgress(){
  const el=$('modelProgress');if(!el)return;
  el.textContent=modelMessage;
  if(completedModel){const link=document.createElement('a');link.href='/twin.html?model='+encodeURIComponent(completedModel);link.textContent='打开数字孪生';el.append(' · ',link)}
  $('modelFile').disabled=uploading||!session.named;
  $('startModel').disabled=uploading;
 }
 function upload(path,file,onprogress){return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('POST',path);xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.setRequestHeader('X-Management-Token',token);xhr.upload.onprogress=e=>{if(e.lengthComputable)onprogress(Math.round(e.loaded/e.total*100))};xhr.onerror=()=>reject(Error('上传连接中断。请检查网络后重试，已成功的文件会保留。'));xhr.onload=()=>{try{const data=JSON.parse(xhr.responseText);if(xhr.status<200||xhr.status>=300)throw Error(data.error||'上传失败');resolve(data)}catch(e){reject(e)}};xhr.send(file)})}
 async function uploadModel(){
  if(uploading)return;
  const file=$('modelFile').files[0];
  if(!file||!(/\.(nwd|rvm|glb)$/i.test(file.name))||!file.size||file.size>2*1024**3){message('请选择不超过 2 GB 的 NWD、RVM 或 GLB 文件。',true);return}
  uploading=true;completedModel='';modelMessage='正在上传 '+file.name;paintModelProgress();
  try{
   const job=await upload('/api/admin/nwd-import?name='+encodeURIComponent(file.name),file,n=>{modelMessage='正在上传 '+file.name+' · '+n+'%';paintModelProgress()});
   modelJob=job.id;modelMessage='文件已接收，后台正在处理。';
   try{localStorage.setItem(modelJobKey(),modelJob)}catch{}
   const input=$('modelFile');if(input){input.value='';$('startModel').hidden=true}
  }catch(e){modelMessage=e.message}
  finally{uploading=false;paintModelProgress();if(step===3&&modelJob)poll()}
 }
 async function poll(){
  clearTimeout(pollTimer);if(step!==3||!modelJob||uploading)return;
  const id=modelJob;let delay=4000;
  try{
   const job=await request('/api/admin/nwd-import?id='+encodeURIComponent(id));
   if(step!==3||id!==modelJob||uploading)return;
   modelMessage=job.message||job.name;
   completedModel=job.status==='complete'?job.model:'';
   if(job.status==='complete'||job.status==='failed'){
    modelJob='';try{localStorage.removeItem(modelJobKey())}catch{}
   }else if(job.status==='waiting')delay=30000;
  }catch(e){
   if(step!==3||id!==modelJob||uploading)return;
   if([400,404].includes(e.status)){
    modelJob='';modelMessage=e.message;try{localStorage.removeItem(modelJobKey())}catch{}
   }else{modelMessage='进度暂时不可用，正在重连。';delay=15000}
  }finally{
   if(step===3&&!uploading&&(!modelJob||modelJob===id)){
    paintModelProgress();if(modelJob)pollTimer=setTimeout(poll,document.hidden?Math.max(delay,15000):delay)
   }
  }
 }
 function features(){$('content').innerHTML=`<span class="eyebrow">${editing?'按需开放':'最后一步'}</span><h2>${editing?'让功能与资料保持一致':'检查设置，准备开始使用'}</h2><p class="lead">“自动启用”只在对应资料可用时开放入口。关闭功能会隐藏入口，已有资料仍会保留。</p><ul class="checks"><li><strong>${escape(settings.systemName)}</strong><span>${escape(settings.projectName)}</span></li><li><strong>已启用的专业</strong><span>${escape(settings.teams.filter(t=>t.enabled).map(t=>t.name).join('、'))}</span></li><li><strong>已入库的资料</strong><span>${caps.drawingCount} 张图纸 · ${caps.modelCount} 个模型</span></li></ul>${Object.entries(featureNames).map(([key,name])=>`<div class="feature-row"><div><h3>${name} <span class="pill ${caps.enabled[key]?'':'pending'}" id="state-${key}">${caps.enabled[key]?'已启用':settings.features[key]==='off'?'已关闭':'等待资料'}</span></h3><p>${reasons[key]}</p></div><select id="feature-${key}" aria-label="${name}启用方式"><option value="auto" ${settings.features[key]==='auto'?'selected':''}>按资料自动启用</option><option value="off" ${settings.features[key]==='off'?'selected':''}>关闭</option></select></div>`).join('')}<div class="notice">可以先使用空资料中心。后续从「系统设置 → 导入资料」补充图纸和模型。</div>${editing?'<div class="link-row"><a href="/accounts.html">管理账号与专业授权 ↗</a><a href="/setup">重新查看初始化向导 ↗</a></div>':''}`;for(const key of Object.keys(featureNames))$('feature-'+key).onchange=e=>{const enabled=e.target.value==='auto'&&caps.available[key];$('state-'+key).textContent=e.target.value==='off'?'保存后关闭':enabled?'保存后启用':'等待资料';$('state-'+key).className='pill '+(enabled?'':'pending')}}
 window.addEventListener('beforeunload',e=>{if(dirty||uploading){e.preventDefault();e.returnValue=''}});
 (async()=>{try{const site=await request('/api/site');$('brand').textContent=site.systemName;document.title=(editing?'系统设置':'初始化向导')+' · '+site.systemName;session=await request('/api/auth/session');if(session.configured&&!session.authenticated){location.replace('/login?next='+encodeURIComponent(location.pathname+location.search));return}if(session.authenticated&&session.role!=='admin'){$('content').textContent='系统设置由管理员维护。您可以返回工作台浏览资料。';$('backToWork').hidden=false;return}if(session.authenticated){const header=document.createElement('product-header');header.setAttribute('section','settings');document.body.prepend(header);document.querySelector('.setup-header').hidden=true;await refresh();step=editing?1:resumeStep();const requested=Number(new URLSearchParams(location.search).get('step'));if(editing&&requested>=1&&requested<=4)step=requested;if(step===3)system=await request('/api/admin/system');$('identity').textContent=session.name||'管理员';$('backToWork').hidden=false;if(editing){document.body.classList.add('editing-settings');$('pageTitle').textContent='系统设置';$('modeLabel').textContent='管理中心';$('intro').textContent=''}try{modelJob=localStorage.getItem(modelJobKey())||localStorage.getItem('setup-model:'+location.host)||'';if(modelJob){localStorage.setItem(modelJobKey(),modelJob);localStorage.removeItem('setup-model:'+location.host)}}catch{}}render()}catch(e){message(e.message,true);$('content').innerHTML='<p>暂时无法读取设置。</p><button id="retry">重新加载</button>';$('retry').onclick=()=>location.reload()}})();
})();
