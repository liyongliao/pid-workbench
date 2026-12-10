"""Local CAD management: persistent overrides, source upload jobs, and missing-reference reports."""
from pathlib import Path
from functools import lru_cache
import copy,collections,datetime,hashlib,html,json,math,os,re,secrets,subprocess,sys,threading,uuid
BASE=Path(__file__).resolve().parent
sys.path.insert(0,str(BASE/'scripts'))
from references import keys,codes,source_number,resolve_explicit_source

def write_json(path,data):
 path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
 tmp=path.with_name(path.name+'.'+uuid.uuid4().hex+'.tmp');tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8');os.replace(tmp,path)
def read_json(path,default=None):
 return json.loads(Path(path).read_text(encoding='utf-8')) if Path(path).exists() else copy.deepcopy(default)
def stamp():return datetime.datetime.now().astimezone().isoformat(timespec='seconds')
def signature(drawing,handle,code):return drawing+'|'+handle+'|'+code

@lru_cache(maxsize=512)
def local_drawing_digest(path,mtime,ctime,size):
 with path.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()


class LibraryChanged(Exception):
 """The local publisher replaced a drawing while a whole-library query was running."""


class Manager:
 def __init__(self,base=None,recovery=True,vault=None,previous=None):
  from workspace import initialize,data_root
  if base is None:base=data_root()
  initialize(base)
  self.base=Path(base);self.lock=threading.RLock();self.import_lock=threading.Lock();self.token=secrets.token_urlsafe(32)
  self.vault=vault
  from job_history import JobHistory
  self.upload_jobs=JobHistory(self.base/'data/upload-jobs')
  self.attribute_jobs=JobHistory(self.base/'data/attribute-jobs')
  self.batch_jobs=JobHistory(self.base/'data/attribute-batches','*/job.json')
  self.override_path=self.base/'data/manual-links.json'
  if recovery:
   from attribute_drafts import recover
   recover(self.base)
   from drawing_uploads import recover_local
   for journal in (self.base/'data/upload-recovery').glob('u*'):
    if read_json(self.base/'data/upload-jobs'/(journal.name+'.json'),{}).get('status')=='complete':
     import shutil
     shutil.rmtree(journal)
    else:recover_local(self.base,journal)
   for p in (self.base/'data/attribute-jobs').glob('*.json'):
    j=read_json(p)
    if j.get('status') not in ('complete','failed'):
     folder=self.base/'data/attribute-revisions'/j['id'];backup=folder/'previous-output';live=self.base/'output'/j['drawing']
     if j.get('status')=='publishing' and backup.exists():
      if live.exists():os.replace(live,folder/'interrupted-output')
      os.replace(backup,live)
      for name,content in read_json(folder/'previous-indexes.json',{}).items():write_json(self.base/'data'/name,content)
     j.update(status='failed',message='服务重启中断了属性保存，请重新提交；上次正式图纸已保留。');write_json(p,j)
  self.reload(previous=previous)
  if recovery:
   for path in (self.base/'data/upload-jobs').glob('*.json'):
    job=read_json(path)
    if job['status'] not in ('complete','failed'):self.queue_local_upload(job['id'])
 def reload(self,pending_links=None,previous=None):
  self.validators=read_json(self.base/'data/validators.json',{})
  from assembly_identity import known
  self.assembly_digests={id:entry[1] for id,entry in known(self.vault,self.base,self.validators).items()}
  self.manifest={r['id']:r for r in read_json(self.base/'data/manifest.json',[])}
  self.base_catalog=read_json(self.base/'data/catalog.json',[])
  self.overrides=pending_links if pending_links is not None else self.vault.overrides() if getattr(self,'vault',None) else read_json(self.override_path,{'revision':0,'links':{},'history':[]})
  self.catalog=[dict(d,references=[r.copy() for r in d.get('references',[])]) for d in self.base_catalog];self.catmap={r['id']:r for r in self.catalog}
  revisions=read_json(self.base/'data/attribute-edits.json',{}).get('revisions',{})
  source_numbers={id:source_number(record) for id,record in self.manifest.items()}
  for d in self.catalog:
   d['revision']=revisions.get(d['id'],0)
   d['team']=self.manifest[d['id']].get('team','工艺')
   if d.get('platform')=='PRP':
    from autoflow_objects import equipment_references
    omit=equipment_references(self.base,self.manifest[d['id']],((r['handle'],r.get('context','')) for r in d['references']))
    if omit:d['references']=[r for r in d['references'] if r['handle'] not in omit]
   for ref in d.get('references',[]):
    if len(ref['targets'])>1:ref['preferredTarget']=None
    resolve_explicit_source(ref,d['id'],source_numbers)
  for sid,patch in self.overrides['links'].items():
   d=self.catmap.get(patch['drawing'])
   if not d:continue
   ref=next((r for r in d['references'] if r['handle']==patch['handle'] and r['code']==patch['code']),None)
   if ref is None:
    ref={k:patch[k] for k in ('handle','code','key','xy','context')};d['references'].append(ref)
   valid=[t for t in patch['targets'] if t in self.catmap and t!=d['id']]
   ref.update(targets=valid,preferredTarget=patch['preferredTarget'] if patch['preferredTarget'] in valid else (valid[0] if len(valid)==1 else None),alternatives=[t for t in valid if t!=patch['preferredTarget']],selfReference=False,resolution='手动关联' if valid else '手动标记为未关联',manual=True,note=patch.get('note',''))
  # Calculated once per committed library refresh, never per reader.
  def digest(value):return hashlib.sha256(json.dumps(value,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
  self.ref_versions={r['id']:digest(r['references']) for r in self.catalog}
  # A reader can keep a tab open across a software upgrade of the same CAD release.
  from drawing_marks import CACHE_DIR as recognition_version
  self.library_version=digest([self.catalog,self.overrides['revision'],[(r['id'],r.get('workingDxf')) for r in self.manifest.values()],
                               self.validators,self.assembly_digests,recognition_version])
  self.asset_root=Path(self.vault.root) if self.vault else self.base
  self.legend_key=None
  self.refresh_legend(previous.search_index if previous else None)
  self.report=self.missing_report(previous)
  self.export_report()
 def drawing_digest(self,id):
  digest=self.validators.get(id+'/drawing.json')
  if self.vault and digest:return digest
  path=self.base/'output'/id/'drawing.json';stat=path.stat()
  return local_drawing_digest(path,stat.st_mtime_ns,stat.st_ctime_ns,stat.st_size)
 def refresh_legend(self,previous=None):
  from sheet_objects import project_types
  from drawing_marks import load_marks, printed_fields
  from inch_dimensions import load_dimensions
  from cad_blocks import load_blocks
  from prp_annotations import load_review
  from search_index import SearchIndex
  project=project_types(self.asset_root,'PRP')
  if self.legend_key==project[1]:return self.legend_key
  records,base,root,validators=self.manifest,self.base,self.asset_root,self.validators
  def derived(id,loader):
   if self.vault:
    # Managed revisions have immutable files. Keep a request's revision and legend together.
    digest=validators.get(id+'/drawing.json')
    if not digest:
     path=base/'output'/id/'drawing.json';stat=path.stat()
     digest=local_drawing_digest(path,stat.st_mtime_ns,stat.st_ctime_ns,stat.st_size)
    return loader(base,records[id],root,digest)
   # Local publication updates files in place. Hold its lock for one drawing only.
   with self.lock:
    if self.manifest is not records:raise LibraryChanged()
    return loader(base,records[id],root,self.drawing_digest(id))
  def marks(base,record,root,digest):return load_marks(base,record,root,digest,project)
  def review(base,record,root,digest):return load_review(base,record,root,digest,project)
  self.review_annotations=lru_cache(maxsize=128)(lambda id:derived(id,review))
  from valve_locations import load_locations
  def locations(base,record,root,digest):return load_locations(base,record,root,digest,project)
  self.valve_locations=lru_cache(maxsize=128)(lambda id:derived(id,locations))
  def fittings(base,record,root,digest):return load_locations(base,record,root,digest,project,('管件',))
  self.fitting_locations=lru_cache(maxsize=128)(lambda id:derived(id,fittings))
  self.search_index=SearchIndex(self.catalog,lambda id:derived(id,marks),previous or getattr(self,'search_index',None),
                                blocks=lambda id:derived(id,load_blocks),printed=lambda id:derived(id,printed_fields),
                                dimensions=lambda id:derived(id,load_dimensions),
                                valves=self.valve_locations,fittings=self.fitting_locations)
  self.legend_project=project
  self.legend_key=project[1]
  return self.legend_key
 def catalog_view(self):
  """Keep a request's catalog, search tables and CAD revision together across a publication."""
  with self.lock:
   self.refresh_legend()
   return copy.copy(self)
 def warm_catalog(self,view):
  from warm_indexes import schedule
  with self.lock:
   if self.search_index is view.search_index:schedule(self)
 def drawing(self,id):return read_json(self.base/'output'/id/'drawing.json')
 def missing_report(self,previous=None):
  groups={};reusable={}
  if previous:
   for group in previous.report['groups']:
    for row in group['occurrences']:
     id=row['drawing'];digest=self.validators.get(id+'/drawing.json')
     if digest and digest==previous.validators.get(id+'/drawing.json') and self.ref_versions.get(id)==previous.ref_versions.get(id):
      reusable.setdefault(id,{})[(row['handle'],row['code'])]=row
  def append_occurrence(ref,row):
   key=ref['key'];group=groups.setdefault(key,{'key':key,'platform':key.split('-')[0],'codes':[],'occurrences':[]})
   if ref['code'] not in group['codes']:group['codes'].append(ref['code'])
   group['occurrences'].append(row)
  for d in self.catalog:
   missing=[r for r in d['references'] if not r.get('targets') and not r.get('selfReference')]
   if not missing:continue
   prior=reusable.get(d['id'])
   if prior and all((r['handle'],r['code']) in prior for r in missing):
    for r in missing:
     row=prior[(r['handle'],r['code'])]
     append_occurrence(r,dict(row,sourceCode=d['code'],sourceTitle=d['title'],sourcePlatform=d['platform'],sourceFile=d['source']))
    continue
   doc=self.drawing(d['id']);items={i['handle']:i for i in doc['items']};x0,y0,x1,y1=doc['extents'];w=x1-x0;h=y1-y0
   for r in missing:
    x,y=r.get('xy',items.get(r['handle'],{}).get('xy',[x0,y0]));nx=max(0,min(.9999,(x-x0)/w));ny=max(0,min(.9999,(y1-y)/h))
    zone=['上部','中部','下部'][min(2,int(ny*3))]+' · '+['左侧','中间','右侧'][min(2,int(nx*3))]
    grid=chr(65+int(ny*6))+str(1+int(nx*8))
    near=sorted((t for t in doc['texts'] if t['handle']!=r['handle'] and t.get('zh')),key=lambda t:(t['xy'][0]-x)**2+(t['xy'][1]-y)**2)[:3]
    raw=next((t['text'] for t in doc['texts'] if t['handle']==r['handle'] and r['code'] in codes(t['text'])),r['context'])
    fields=[a['key'] for a in items.get(r['handle'],{}).get('attributes',[]) if r['code'] in codes(a.get('original',''))]
    origin='块属性 '+','.join(fields) if fields else 'CAD 文字标注'
    append_occurrence(r,{'drawing':d['id'],'sourceCode':d['code'],'sourceTitle':d['title'],'sourcePlatform':d['platform'],'sourceFile':d['source'],'handle':r['handle'],'code':r['code'],'context':raw,'referenceType':origin,'xy':[round(x,3),round(y,3)],'zone':zone,'grid':grid,'nearby':' / '.join(t['zh'] for t in near)[:250],'locatable':r['handle'] in items,'url':'http://127.0.0.1:8765/?loc='+r['handle']+'#'+d['id']})
  gs=sorted(groups.values(),key=lambda g:(g['platform'],g['key']));platforms=[]
  for p in sorted({g['platform'] for g in gs}):
   pg=[g for g in gs if g['platform']==p];platforms.append({'platform':p,'drawings':len(pg),'occurrences':sum(len(g['occurrences']) for g in pg)})
  return {'generatedAt':stamp(),'missingUnique':len(gs),'missingOccurrences':sum(len(g['occurrences']) for g in gs),'platforms':platforms,'groups':gs,'positionNote':'位置按原 CAD 坐标及图幅计算。A–F 行从上至下、1–8 列从左至右，为本清单的辅助定位网格，不是原图分区。'}
 def export_report(self):
  out=self.base/'reports';out.mkdir(exist_ok=True);r=self.report;e=html.escape
  text=['缺失关联 DWG 补图清单',f"{r['missingUnique']} 个图号，{r['missingOccurrences']} 处引用",r['positionNote'],'']
  parts=[f'<h1>缺失关联 DWG 补图清单</h1><p>{r["missingUnique"]} 个图号 · {r["missingOccurrences"]} 处引用</p><p>{e(r["positionNote"])}</p>']
  for p in r['platforms']:
   text.append(f"\n{p['platform']} 平台：{p['drawings']} 个图号，{p['occurrences']} 处引用")
   parts.append(f'<h2>{e(p["platform"])} 平台 <small>{p["drawings"]} 个图号 / {p["occurrences"]} 处引用</small></h2>')
   for g in (g for g in r['groups'] if g['platform']==p['platform']):
    text.append('\n待补图号：'+g['key']+'；原图写法：'+'、'.join(g['codes']))
    parts.append(f'<h3>{e(g["key"])}</h3><p>原图写法：{e("、".join(g["codes"]))}</p><table><thead><tr><th>引用图纸</th><th>引用位置</th><th>原文与邻近标注</th></tr></thead><tbody>')
    for o in g['occurrences']:
     loc=f"{o['zone']}；网格 {o['grid']}；句柄 {o['handle']}；{o['referenceType']}；X={o['xy'][0]}，Y={o['xy'][1]}"
     text.extend([f"  来源：{o['sourcePlatform']} / {o['sourceCode']} / {o['sourceTitle']}",f"  位置：{loc}",f"  引用：{o['context']}",f"  邻近：{o['nearby']}",f"  源文件：{o['sourceFile']}",f"  定位：{o['url']}"])
     parts.append(f'<tr><td><b>{e(o["sourceCode"])}</b><br>{e(o["sourceTitle"])}<details><summary>原始文件</summary>{e(o["sourceFile"])}</details></td><td>{e(loc)}<br><a href="{e(o["url"])}">定位到图纸</a></td><td>{e(o["context"])}<br><small>邻近：{e(o["nearby"])}</small></td></tr>')
    parts.append('</tbody></table>')
  report='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>缺失关联 DWG 补图清单</title><style>body{font:14px/1.7 system-ui;margin:40px auto;max-width:1200px;padding:0 24px;color:#253039}h1{font-size:26px}h2{margin-top:40px;border-bottom:2px solid #d85a31}h3{margin-bottom:4px}small{font-size:12px;color:#6b7378}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{padding:12px;text-align:left;border:1px solid #ddd;vertical-align:top;overflow-wrap:anywhere}th{background:#f4f2ee}a{color:#b5431e}details{font-size:11px}@media print{body{margin:0;font-size:10pt}tr{break-inside:avoid}h2,h3{break-after:avoid}}</style>'+''.join(parts)+'</html>'
  (out/'缺失关联图号清单.html').write_text(report,encoding='utf-8');(out/'缺失关联图号清单.txt').write_text('\n'.join(text),encoding='utf-8');(self.base/'未提供的关联DWG清单.txt').write_text('\n'.join(text),encoding='utf-8');write_json(out/'missing-references.json',r)
 def state(self,upload_limit=20,batch_limit=20):
  attribute_jobs=[{k:v for k,v in row.items() if k not in ('attributes','blocks')} for row in self.attribute_jobs.rows(limit=30)]
  from attribute_drafts import summary
  from cad_runtime import converter_status
  from diagnostics import snapshot
  return {'system':snapshot(self),'drafts':summary(self,batch_limit),'cadRuntime':converter_status(),'token':self.token,'revision':self.overrides['revision'],'missing':self.report,'manualLinks':list(self.overrides['links'].values()),'attributeJobs':attribute_jobs,'uploads':self.upload_jobs.rows(limit=upload_limit)}
 def edit_link(self,data):
  with self.lock:
   if data.get('revision')!=self.overrides['revision']:raise ValueError('关联已被其他窗口修改，请重新打开编辑器后保存。')
   id=data.get('drawing');handle=str(data.get('handle',''));code=str(data.get('code','')).strip()
   if id not in self.catmap:raise ValueError('来源图纸不存在')
   doc=self.drawing(id);item=next((i for i in doc['items'] if i['handle']==handle),None)
   if not item:raise ValueError('来源图元不存在，请先在图纸中选择位置')
   kk=keys(code)
   if not kk and code and len(code)<=120 and code.isprintable():kk=[code]
   if not kk:raise ValueError('请填写完整关联图号，例如 CEPD-PR-1510')
   targets=data.get('targets',[])
   if not isinstance(targets,list) or len(targets)!=len(set(targets)) or any(t not in self.catmap or t==id for t in targets):raise ValueError('关联目标必须为目录中的其他图纸，且不能重复')
   preferred=data.get('preferredTarget') or (targets[0] if len(targets)==1 else None)
   if preferred is not None and preferred not in targets:raise ValueError('默认跳转图纸必须包含在关联目标中')
   ref=next((r for r in self.catmap[id]['references'] if r['handle']==handle and r['code']==code),None)
   xy=ref['xy'] if ref else data.get('xy',item['xy'])
   if not isinstance(xy,list) or len(xy)!=2 or not all(isinstance(v,(int,float)) and math.isfinite(v) for v in xy):raise ValueError('关联位置坐标无效')
   key=signature(id,handle,code);before=self.overrides['links'].get(key)
   if data.get('action')=='restore':self.overrides['links'].pop(key,None)
   else:self.overrides['links'][key]={'drawing':id,'handle':handle,'code':code,'key':kk[0],'context':ref['context'] if ref else code,'xy':xy,'targets':targets,'preferredTarget':preferred,'note':str(data.get('note',''))[:1000],'updatedAt':stamp()}
   from change_log import link_value
   auto=next((r for d in self.base_catalog if d['id']==id for r in d['references'] if r['handle']==handle and r['code']==code),None)
   self.overrides['revision']+=1;self.overrides['history'].append({'time':stamp(),'key':key,'actor':data.get('_actor','管理员'),'from':link_value(ref),'to':link_value(self.overrides['links'].get(key) or auto),'before':before,'after':self.overrides['links'].get(key)})
   if getattr(self,'vault',None):
    with self.vault.transaction() as db:
     self.vault.index_links(db,self.base_catalog,self.overrides)
     self.vault.sync_audit(db,self)
    # The active SQLite transaction is owned by the HTTP request.
    pending=self.overrides
    self.reload(pending)
   else:
    write_json(self.override_path,self.overrides);self.reload()
   return {'revision':self.overrides['revision'],'missingUnique':self.report['missingUnique']}
 def upload(self,stream,length,meta):
  filename=str(meta.get('filename',''))
  if Path(filename).name!=filename or '/' in filename or '\\' in filename or not filename.lower().endswith('.dwg') or len(filename.encode('utf-8'))>240 or any(ord(c)<32 for c in filename):raise ValueError('请上传 .dwg 文件，文件名不能包含路径或控制字符，且不能过长')
  code=str(meta.get('code','')).strip().upper();kk=keys(code);title=str(meta.get('title','')).strip();platform=str(meta.get('platform','')).strip().upper()
  from site_config import team_names
  team=meta.get('team','工艺')
  if team not in team_names(self.vault.root if getattr(self,'vault',None) else self.base):raise ValueError('请选择所属专业')
  from disciplines import check_number
  if not (getattr(self,'vault',None) and meta.get('replaceDrawing')):check_number(team,code)
  if code and all(ch.isprintable() for ch in code):kk=[code]
  if not code or not code.isprintable() or len(code)>120:raise ValueError('请填写有效的完整图号')
  if not platform or not platform.isprintable() or len(platform)>80:raise ValueError('请填写所属区域或平台（最多 80 字）')
  if not title or len(title)>140:raise ValueError('请填写图纸中文名称（最多 140 字）')
  if length<6 or length>64*1024*1024:raise ValueError('单张 DWG 文件大小应在 6 字节至 64 MB 之间')
  from cad_runtime import converter_status,drawing_font
  status=converter_status()
  if not getattr(self,'vault',None) and not status['available']:raise ValueError(status['message'])
  if not getattr(self,'vault',None):drawing_font()
  from drawing_uploads import validate_keys,replay
  import tempfile,shutil
  identifiers=validate_keys(meta)
  vault=getattr(self,'vault',None)
  uid='u'+uuid.uuid4().hex[:12]
  incoming=(vault.root/'work'/'incoming-dwg') if vault else self.base/'uploads'
  incoming.mkdir(parents=True,exist_ok=True)
  with tempfile.TemporaryDirectory(dir=incoming,prefix='receive-') as tmp:
   path=Path(tmp)/filename
   digest=hashlib.sha256();remaining=length
   with path.open('wb') as f:
    while remaining:
     chunk=stream.read(min(1024*1024,remaining))
     if not chunk:raise ValueError('上传未完成，请重试')
     f.write(chunk);digest.update(chunk);remaining-=len(chunk)
   with path.open('rb') as f:header=f.read(6)
   if not re.fullmatch(rb'AC10[0-9]{2}',header):raise ValueError('文件不是有效的 DWG，不能仅修改扩展名后上传')
   dest=self.base/'uploads'/uid/filename
   job=dict(id=uid,actor=meta.get('_actor','管理员'),filename=filename,team=team,code=code,title=title,platform=platform,
            sha256=digest.hexdigest(),source=str(dest.relative_to(self.base.parent)),createdAt=stamp(),
            status='queued',message='已接收，等待后台转换',**identifiers)
   if vault:
    from vault import archive
    archive(vault.root,path,job['sha256'],received=True)
    job['archived']=True
    if meta.get('replaceDrawing'):
     drawing=meta['replaceDrawing']
     with vault.transaction():
      if vault.head()!=meta['generation']:raise ValueError('图库已更新，请刷新后再操作')
      job.update(drawing=drawing,previousDigest=meta['previousDigest'])
      return vault.enqueue('replace',job,[drawing])
    return vault.receive_upload(job,skip_existing=meta.get('ifPresent')=='skip')
   with self.lock:
    if job.get('requestId'):
     previous=self.upload_jobs.rows(limit=1,**{k:job.get(k) for k in ('actor','requestId','batchId')})
     if previous:return replay(previous[0],job)
    matching=self.upload_jobs.rows(sha256=job['sha256'])
    if any(other.get('status') not in ('complete','failed') and other.get('team','工艺')==team for other in matching):
     if meta.get('ifPresent')=='skip':return {'duplicate':'processing'}
     raise ValueError('该专业已接收相同 DWG，请查看处理中任务')
    if any(r['sha256']==job['sha256'] and r.get('team','工艺')==team for r in self.manifest.values()):
     if meta.get('ifPresent')=='skip':return {'duplicate':'present'}
     raise ValueError('该专业中已有相同的 DWG 原件')
    dest.parent.mkdir(parents=True)
    try:
     path.replace(dest)
     write_json(self.base/'data/upload-jobs'/(uid+'.json'),job)
    except Exception:
     shutil.rmtree(dest.parent)
     raise
    self.queue_local_upload(uid)
    return job

 def queue_local_upload(self,uid):
  from concurrent.futures import ThreadPoolExecutor
  from drawing_uploads import parallelism
  with self.lock:
   if not hasattr(self,'upload_pool'):
    self.upload_pool=ThreadPoolExecutor(max_workers=parallelism(),thread_name_prefix='cad-upload')
   self.upload_pool.submit(self.run_import,uid)

 def run_import(self,uid):
  import shutil,tempfile
  from drawing_uploads import backup_drawing,backup_local,recover_local,convert,install_artifacts,merge,finish_record
  path=self.base/'data/upload-jobs'/(uid+'.json')
  job=read_json(path)
  try:
   write_json(path,dict(job,status='processing',message='正在转换与回读校验'))
   work=self.base/'data/upload-work'
   work.mkdir(parents=True,exist_ok=True)
   with tempfile.TemporaryDirectory(dir=work,prefix=uid+'-') as tmp:
    stage=Path(tmp)/'library'
    try:convert(stage,job,self.base,self.base.parent)
    finally:
     log=stage/'uploads'/uid/'import.log'
     if log.exists():shutil.copy2(log,self.base/'uploads'/uid/'import.log')
    write_json(path,dict(job,status='processing',message='已通过 CAD 校验，等待发布'))
    with self.import_lock,self.lock:
     journal=backup_local(self.base,job)
     try:
      install_artifacts(stage,self.base,uid)
      merge(self.base,job,before_change=lambda drawing:backup_drawing(self.base,journal,drawing))
      self.reload()
      finish_record(self.base,job)
     except Exception:
      recover_local(self.base,journal)
      self.reload()
      raise
     else:shutil.rmtree(journal)
  except Exception as exc:
   write_json(path,dict(job,status='failed',message=str(exc),finishedAt=stamp()))
