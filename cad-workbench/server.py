from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from pathlib import Path
import gzip,hashlib,json,urllib.parse,mimetypes,re,os,threading
from rapidfuzz import fuzz
from management import Manager,LibraryChanged,read_json
from workspace import CODE_ROOT,VERSION,data_root,initialize,instance_id
from access_control import AccessControl,AccessError,local_client,cookie_header
from http_codings import compression_weights
BASE=initialize(data_root());ROOT=BASE.parent
access=AccessControl(BASE)
manager=Manager(BASE,recovery=not bool(os.environ.get('PID_VAULT')))
import platform_logic
def norm(s):return re.sub(r'[^A-Z0-9\u4e00-\u9fff]','',s.upper())
def shorttag(s):return re.sub(r'^(CEPD?|WHP[A-Z]|WP[A-Z]|PRP)-','',s.upper())
CATALOG_ROUTES={'/api/catalog','/api/search','/api/related','/api/equipment','/api/prp-review','/api/prp-valves','/api/prp-fittings','/api/prp-specs'}
DRAWING_ROUTE=re.compile(r'/api/drawing/([^/]+)(/pipe-links)?')

def drawing_directory(catalog):
 fields=('id','code','title','platform','team','source','entityCount','revision','status')
 return [{k:r[k] for k in fields if k in r} for r in catalog]

class Handler(BaseHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def setup(self):
  super().setup();self.connection.settimeout(30)
 def log_message(self,*a):pass
 def response_coding(self,length):
  gzip_q,identity_q=compression_weights(','.join(self.headers.get_all('Accept-Encoding',[])))
  if gzip_q>0 and (identity_q==0 or (gzip_q>=identity_q and length>1024)):return 'gzip'
  return 'identity' if identity_q else None
 def send(self,data,code=200,ctype='application/json; charset=utf-8',filename=None,headers=None):
  if getattr(self,'defer_send',False):
   self.pending_response=(data,code,ctype,filename,headers);return
  if not isinstance(data,bytes):data=json.dumps(data,ensure_ascii=False).encode()
  headers=dict(headers or {})
  mime=ctype.partition(';')[0].strip().lower()
  compressible=mime.startswith('text/') or mime in ('application/json','application/javascript','image/svg+xml','application/octet-stream')
  if (self.command=='GET' and code==200 and compressible and 'Content-Encoding' not in headers
      and ('ETag' in headers or self.path.partition('?')[0] in CATALOG_ROUTES)):
   vary=headers.get('Vary','')
   if not {'*','accept-encoding'}.intersection(v.strip().lower() for v in vary.split(',')):
    headers['Vary']=', '.join(filter(None,(vary,'Accept-Encoding')))
   coding=self.response_coding(len(data))
   if coding=='gzip':
    data=gzip.compress(data,compresslevel=3,mtime=0);headers['Content-Encoding']='gzip'
   elif coding is None:
    code,data,filename,headers=406,b'',None,{'Vary':headers['Vary']}
  self.send_response(code);self.send_header('Content-Type',ctype);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control',(headers or {}).get('Cache-Control','no-store'));self.send_header('X-Frame-Options','SAMEORIGIN' if self.path.split('?')[0]=='/nwd.html' else 'DENY');self.send_header('Referrer-Policy','same-origin');self.send_header('X-Content-Type-Options','nosniff')
  if self.command=='POST' and code>=400:
   self.close_connection=True;self.send_header('Connection','close')
  if filename:self.send_header('Content-Disposition',"attachment; filename*=UTF-8''"+urllib.parse.quote(filename))
  for key,value in (headers or {}).items():
   if key!='Cache-Control':self.send_header(key,value)
  self.end_headers();self.wfile.write(data)
 def cached(self,revision,content,ctype,*,gzip_variant=None):
  # Authorization is checked in do_GET before evaluating any validator.
  etag='W/"'+hashlib.sha256(str(revision).encode()).hexdigest()+'"'
  headers={'Cache-Control':'private, no-cache, must-revalidate','ETag':etag,'Vary':'Cookie, Accept-Encoding'}
  if etag in [s.strip() for s in self.headers.get('If-None-Match','').split(',')]:
   self.send_response(304)
   for name,value in headers.items():self.send_header(name,value)
   self.end_headers();return
  if gzip_variant:
   source,digest=gzip_variant
   if self.response_coding(source.stat().st_size)=='gzip':
    from svg_transport import compressed
    headers['Content-Encoding']='gzip'
    self.send(compressed(source,digest),ctype=ctype,headers=headers);return
  body=content()
  if not isinstance(body,bytes):body=json.dumps(body,ensure_ascii=False,separators=(',',':')).encode()
  self.send(body,ctype=ctype,headers=headers)
 def do_GET(self):
  try:
   if not self.authorize():return
   self.defer_send=True;self.pending_response=None
   try:
    path=urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
    if path in CATALOG_ROUTES:
     library=getattr(self,'request_library',manager)
     query=urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
     while True:
      try:
       self.catalog_query(library.catalog_view(),path,query,library.warm_catalog)
       break
      except LibraryChanged:
       continue
    elif match:=DRAWING_ROUTE.fullmatch(path):
     if self.feature_access():
      library=getattr(self,'request_library',None)
      if library:self.drawing_request(library.catalog_view(),match)
      else:
       with manager.lock:
        manager.refresh_legend()
        self.drawing_request(manager,match)
    elif path=='/api/health':self.get()
    else:
     with manager.lock:self.get()
   finally:self.defer_send=False
   if self.pending_response:self.send(*self.pending_response)
  except (BrokenPipeError,ConnectionResetError):pass
  except Exception as ex:self.send({'error':str(ex)},500)
 def setup_token_required(self):
  if not local_client(self.client_address[0]):return True
  # Only a browser using a loopback URL qualifies for local password bootstrap.
  endpoints=['//'+self.headers.get('Host','')]
  if self.headers.get('Origin'):endpoints.append(self.headers['Origin'])
  for endpoint in endpoints:
   host=urllib.parse.urlsplit(endpoint).hostname or ''
   if host!='localhost' and not local_client(host):return True
  return False
 def do_POST(self):
  try:
   if self.headers.get('Sec-Fetch-Site')=='cross-site':
    self.send({'error':'请在工作台页面内提交请求。'},403);return
   public={entry.strip() for entry in os.environ.get('PID_PUBLIC_ORIGINS','').split(',') if entry.strip()}
   if public:
    local_address=self.connection.getsockname()[0]
    origins=public|{f'http://{address}:{self.server.server_port}' for address in ('127.0.0.1','localhost',local_address)}
    host=self.headers.get('Host','');origin=self.headers.get('Origin')
    if not any(urllib.parse.urlsplit(o).netloc==host for o in origins) or (origin and origin not in origins):
     self.send({'error':'访问地址未通过校验。请检查 PID_PUBLIC_ORIGINS 配置。'},403);return
   u=urllib.parse.urlparse(self.path)
   if u.path.startswith('/api/auth/'):
    self.auth_post(u.path);return
   if not self.authorize(admin=True):return
   if self.headers.get('X-Management-Token')!=manager.token:
    self.send({'error':'管理请求校验失败，请刷新页面后重试'},403);return
   length=int(self.headers.get('Content-Length','0'))
   if u.path=='/api/admin/nwd-import' and getattr(manager,'vault',None):
    if self.session.get('role')!='admin' or not self.session.get('login'):
     raise AccessError('仅管理员可导入模型',403)
    from model_imports import receive
    name=urllib.parse.parse_qs(u.query).get('name',[''])[0]
    self.send(receive(manager.vault.root,self.rfile,length,name),202);return
   if u.path=='/api/admin/upload':
    self.connection.settimeout(120)
    meta={k:v[0] for k,v in urllib.parse.parse_qs(u.query).items()};meta['_actor']='管理员 · '+self.client_address[0]
    if getattr(manager,'vault',None):
     from production import mutation
     mutation(self,u.path,meta)
    receipt=manager.upload(self.rfile,length,meta)
    self.send(receipt,200 if receipt.get('duplicate') else 202);return
   if u.path=='/api/admin/platform-logic':
    if self.session['role']!='admin':raise AccessError('仅管理员可导入因果矩阵',403)
    q=urllib.parse.parse_qs(u.query);platform=q.get('platform',[''])[0];system=q.get('system',[''])[0]
    if platform not in platform_logic.library_platforms(manager.base,manager.catalog):raise ValueError('未知平台')
    if not 0<length<=platform_logic.LIMIT:raise ValueError('文件须在 24 MB 以内')
    raw=self.rfile.read(length)
    if len(raw)!=length:raise ValueError('文件接收不完整')
    validate=q.get('validate')==['1']
    workbook=None
    if q.get('format')==['xlsx']:
     from logic_workbook import upload
     name,canonical=upload(raw,platform,system)
     workbook=(name,raw)
     raw=canonical
    self.send(platform_logic.publish(access.path.parent.parent,platform,system,raw,q.get('revision',[''])[0],
                                     validate=validate,workbook=workbook));return
   if length<2 or length>1024*1024:raise ValueError('请求内容大小无效')
   data=json.loads(self.rfile.read(length))
   if not isinstance(data,dict):raise ValueError('请求必须为对象')
   data['_actor']='管理员 · '+self.client_address[0]
   if u.path=='/api/admin/settings':
    if self.session['role']!='admin':raise AccessError('仅管理员可修改系统设置',403)
    from site_config import save
    root=manager.vault.root if getattr(manager,'vault',None) else BASE
    self.send(save(root,data,manager.catalog));return
   if getattr(manager,'vault',None):
    from production import mutation
    result=mutation(self,u.path,data)
    if result is not None:self.send(result);return
   if u.path=='/api/admin/link':self.send(manager.edit_link(data));return
   if u.path=='/api/admin/attributes':
    from attribute_drafts import save
    result=save(manager,data)
    self.audit_draft()
    self.send(result);return
   if u.path=='/api/admin/attributes/publish':
    from attribute_drafts import submit
    self.send(submit(manager,data),202);return
   if u.path=='/api/admin/attributes/discard':
    from attribute_drafts import discard
    result=discard(manager,data)
    self.audit_draft()
    self.send(result);return
   self.send({'error':'未知管理操作'},404)
  except AccessError as ex:self.send({'error':str(ex)},ex.status)
  except (ValueError,TypeError,KeyError) as ex:self.send({'error':str(ex)},400)
  except (BrokenPipeError,ConnectionResetError):pass
  except Exception as ex:self.send({'error':str(ex)},500)
 def audit_draft(self):
  if getattr(manager,"vault",None):
   with manager.vault.transaction() as db:manager.vault.sync_audit(db,manager)
 def authorize(self,admin=False):
  p=urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
  self.session=access.session(self.headers.get('Cookie'))
  if not admin and p in ('/setup', '/setup.html', '/setup.js', '/drawing-import.js', '/converter-help.js', '/setup.css', '/workspace-ui.css', '/product-header.js', '/api/site', '/login','/login.css','/login.js','/login-art.webp','/api/auth/session','/api/health'):return True
  if not self.session:
   if self.command=='GET' and p in ('/','/index.html','/nwd.html','/twin.html','/accounts.html','/settings.html'):
    self.send(b'',302,headers={'Location':'/login?next='+urllib.parse.quote(self.path,safe='')})
   else:self.send({'error':'请先登录','loginRequired':True},401)
   return False
  if (admin or p.startswith('/api/admin/')) and self.session['role']!='admin':
   self.send({'error':'此操作仅限管理员'},403);return False
  return True
 def auth_post(self,path):
  try:
   if self.headers.get('Content-Type','').split(';')[0]!='application/json':raise AccessError('登录请求必须使用 JSON')
   size=int(self.headers.get('Content-Length','0'))
   if not 2<=size<=4096:raise AccessError('请求内容大小无效')
   data=json.loads(self.rfile.read(size))
   if not isinstance(data,dict):raise AccessError('请求必须为对象')
   ip=self.client_address[0];session=access.session(self.headers.get('Cookie'))
   if path=='/api/auth/setup':
    if getattr(manager,'vault',None):
     from accounts import identity,session_identity
     login=identity(data.get('login'))
    token=access.setup(data,ip,require_token=self.setup_token_required())
    from site_config import begin
    begin(access.path.parent.parent)
    if getattr(manager,'vault',None):
     token=session_identity(access,manager.vault,dict(role='admin',login=login,password=data['adminPassword']),ip,access.session(cookie_header(token)))
    self.send({'role':'admin'},headers={'Set-Cookie':cookie_header(token)});return
   if path=='/api/auth/login':
    if getattr(manager,'vault',None):
     from accounts import session_identity
     token=session_identity(access,manager.vault,data,ip,session)
    else:token=access.login(data,ip,session)
    self.send({'role':data['role']},headers={'Set-Cookie':cookie_header(token)});return
   if not session:raise AccessError('请先登录',401)
   if self.headers.get('X-CSRF-Token')!=session['csrf']:raise AccessError('请求校验失败，请刷新后重试',403)
   if path=='/api/auth/logout':
    access.logout(session);self.send({'message':'已退出登录'},headers={'Set-Cookie':cookie_header()});return
   if path=='/api/auth/passwords':
    if session['role']!='admin':raise AccessError('此操作仅限管理员',403)
    result=access.change(data,session,ip);self.send(result,headers={'Set-Cookie':cookie_header()});return
   raise AccessError('未知账户操作',404)
  except AccessError as ex:self.send({'error':str(ex)},ex.status)
 def feature_access(self):
  path=urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
  if path not in ('/nwd.html','/twin.html','/api/logic') and not path.startswith(('/api/nwd/','/api/models/','/api/platforms/','/api/drawing/','/output/','/download/')):return True
  from site_config import read,has_logic
  root=access.path.parent.parent
  modes=read(root)['features']
  if path.startswith(('/api/drawing/','/output/','/download/')):
   feature='drawings';available=True
  elif path=='/api/logic':
   feature='logic';available=has_logic(manager.base) or any(platform_logic.snapshot(root,platform_logic.library_platforms(manager.base,manager.catalog)).values())
  else:
   feature='models'
   if path=='/api/nwd/models':return True
   # Existing block and component catalogues can also serve diagram-only installations.
   needs_editor=path in ('/nwd.html','/twin.html') or path.startswith('/api/nwd/')
   available=not needs_editor or any((root/'models').glob('*/editor/index.json'))
  if modes[feature]=='off' or not available:
   if path.endswith('.html'):self.send(b'',302,headers={'Location':'/?notice='+feature+'-unavailable'})
   else:self.send({'error':'相关资料尚未配置，或管理员已关闭此功能','featureUnavailable':True},404)
   return False
  return True
 def drawing_request(self,library,match):
  if not match[2]:return self.drawing_query(library,match[1])
  if match[1] not in library.manifest:self.send({'error':'未找到图纸'},404);return
  from prp_pipe_links import source_key,read
  key=source_key(library,match[1])
  self.cached(('prp-pipe-links-v4',key),lambda:read(key),'application/json; charset=utf-8')
 def drawing_query(self,library,id):
  if id not in library.manifest:self.send({'error':'未找到图纸'},404);return
  path=library.base/'output'/id/'drawing.json'
  digest=library.drawing_digest(id)
  vault=library.asset_root
  centerlines=Path(vault)/'cache/cad-centerlines-v1'/(digest+'.json') if vault and digest else None
  has_centerlines=bool(centerlines and centerlines.is_file())
  sheet_model=None
  if getattr(library,'vault',None):
   from sheet_ai import published
   sheet_model=published(library.vault,id,digest)
  from sheet_objects import load_index, VERSION as object_version
  def drawing():
   data=json.loads(path.read_bytes())
   data['objectIndex']=load_index(data,library.base,library.manifest[id],vault,digest,library.legend_project if data.get('platform')=='PRP' else None)
   data['equipment']=library.search_index.equipment_for(data)
   if has_centerlines and 'centerlines' not in data:data['centerlines']=json.loads(centerlines.read_bytes())
   data['sheetModel']=sheet_model;data['assemblyDigest']=library.assembly_digests.get(id);data['drawingDigest']=digest
   data['references']=library.catmap[id]['references'];data['team']=library.catmap[id]['team'];data['revision']=library.catmap[id]['revision'];data['assets']={mode:library.validators.get(id+'/'+mode+'.svg') for mode in ('original','chinese')};return data
  self.cached((id,object_version,library.legend_key,library.assembly_digests.get(id),sheet_model and sheet_model["id"],has_centerlines,digest,library.ref_versions[id],library.catmap[id]['revision'],library.validators.get(id+'/chinese.svg'),library.validators.get(id+'/original.svg')),drawing,'application/json; charset=utf-8');return
 def catalog_query(self,library,p,q,warm):
  if p=='/api/prp-specs':
   from site_config import read
   from project_legends import current_specifications,asset_signature
   if read(access.path.parent.parent)['features']['drawings']=='off':self.send({});return
   catalog=library.asset_root/'legends/catalog.json'
   try:stamp=asset_signature(catalog.stat())
   except FileNotFoundError:stamp=None
   sheets=[s for s in library.catalog if s['platform']=='PRP']
   revisions=tuple((s['id'],s['code'],library.drawing_digest(s['id'])) for s in sheets)
   self.cached((p,'exact-inch-sizes-v1',revisions,stamp),lambda:current_specifications(sheets,library.search_index.printed,catalog),'application/json; charset=utf-8')
   return
  if p in ('/api/prp-review','/api/prp-valves','/api/prp-fittings'):
   from site_config import read
   from sheet_objects import VERSION
   if read(access.path.parent.parent)['features']['drawings']=='off':
    self.send(dict(total=0,drawings=[]));return
   def groups_for_atlas():
    if p!='/api/prp-fittings':warm(library)
    if p=='/api/prp-fittings':locations=library.fitting_locations
    elif p=='/api/prp-review':locations=library.review_annotations
    else:locations=library.valve_locations
    groups=[]
    for sheet in library.catalog:
     if sheet['platform']!='PRP':continue
     rows=locations(sheet['id'])
     if rows:
      group=dict(id=sheet['id'],code=sheet['code'],title=sheet['title'],rows=rows)
      if p=='/api/prp-review':
       group.update(drawingDigest=library.drawing_digest(sheet['id']),revision=sheet.get('revision',0))
      groups.append(group)
    return dict(total=sum(len(g['rows']) for g in groups),drawings=groups)
   schema={'/api/prp-review':'prp-review-with-drawing-revisions','/api/prp-valves':'prp-valves-with-tag-fields'}.get(p,p)
   self.cached((schema,library.library_version,VERSION,library.legend_key),groups_for_atlas,'application/json; charset=utf-8')
   return
  if p=='/api/catalog':
   from site_config import read
   if read(access.path.parent.parent)['features']['drawings']=='off':self.send([]);return
   if q.get('view')==['directory']:
    self.cached(('directory',library.library_version),lambda:drawing_directory(library.catalog),'application/json; charset=utf-8')
    return
   from sheet_objects import VERSION as object_version
   def rows():
    warm(library)
    return [dict({k:v for k,v in r.items() if k!='search'},equipment=library.search_index.equipment_for(r)) for r in library.catalog]
   self.cached(('catalog',library.library_version,object_version,library.legend_key),rows,'application/json; charset=utf-8');return
  if p=='/api/equipment':
   from site_config import read
   modes=read(access.path.parent.parent)['features']
   coverage=q.get('view')==['coverage']
   if modes['drawings']=='off' or (not coverage and modes['equipment']=='off'):
    self.send([] if coverage else dict(equipment=[],total=0));return
   platform=q.get('platform',[''])[0]
   if coverage or platform in ('','PRP'):warm(library)
   if coverage:self.send(library.search_index.inventory('','')[1]);return
   try:
    offset=max(0,int(q.get('offset',['0'])[0]))
    limit=min(300,max(1,int(q.get('limit',['75'])[0])))
   except ValueError:self.send({'error':'设备页码无效'},400);return
   self.send(library.search_index.equipment_page(q.get('q',[''])[0][:256],platform,q.get('team',[''])[0],offset,limit))
   return
  if p=='/api/search':
   from site_config import read
   modes=read(access.path.parent.parent)['features']
   if modes['drawings']=='off':self.send({'drawings':[],'equipment':[],'total':0,'equipmentTotal':0});return
   term=q.get('q',[''])[0][:256];platform=q.get('platform',[''])[0]
   if q.get('kind')==['valveMatch']:
    from valve_query import parse_query
    drawing=q.get('drawing',[None])[0]
    query=parse_query(term)
    results=(library.search_index.valve_query(query,platform,q.get('team',[''])[0],drawing) if query else
             dict(drawings=[],total=0,equipment=[],equipmentTotal=0,valveQuery=False))
    if drawing in library.catmap:
     results=dict(results,drawingDigest=library.drawing_digest(drawing),revision=library.catmap[drawing].get('revision',0))
   elif q.get('kind')==['printedMark']:
    results=library.search_index.printed_mark(term,platform,q.get('team',[''])[0])
   elif q.get('kind')==['cadBlock']:
    try:
     offset=max(0,int(q.get('offset',['0'])[0]))
     limit=min(200,max(1,int(q.get('limit',['80'])[0])))
    except ValueError:self.send({'error':'块实例页码无效'},400);return
    results=library.search_index.search(term,platform,q.get('team',[''])[0],blocks_only=True,
        drawing=q.get('drawing',[None])[0],offset=offset,limit=limit)
   else:
    prepare=(lambda:warm(library)) if term and platform in ('','PRP') else None
    results=library.search_index.search(term,platform,q.get('team',[''])[0],prepare_marks=prepare)
   if modes['equipment']=='off':results=dict(results,equipment=[],equipmentTotal=0)
   self.send(results);return
  if p=='/api/related':
   tag=q.get('tag',[''])[0];platform=q.get('platform',[''])[0];target=norm(shorttag(tag));matches=[];team=q.get('team',['工艺'])[0]
   if q.get('scope')!=['logic']:
    if platform=='PRP':warm(library)
    for r in library.catalog:
     if r['platform']!=platform or r.get('team','工艺')!=team:continue
     for e in library.search_index.equipment_for(r):
      if norm(shorttag(e['tag']))==target:matches.append(dict(e,drawingId=r['id'],drawingTitle=r['title'],code=r['code']))
   from site_config import read
   root=access.path.parent.parent
   logic=platform_logic.document(root,library.base,[platform]) if team=='工艺' and target and platform and read(root)['features']['logic']=='auto' else {}
   causes=[c for c in logic.get('causes',[]) if c.get('signalPlatform',platform)==platform and (norm(shorttag(c['tag']))==target or any(norm(shorttag(t))==target for t in re.findall(r'(?:[A-Z]+-)?[A-Z]{1,6}-?\d+[A-Z]?',c['original'])))]
   effects=[e for e in logic.get('effects',[]) if e.get('signalPlatform',platform)==platform and norm(shorttag(e['tag']))==target] if team=='工艺' else []
   self.send({'drawings':matches,'causes':causes,'effects':effects});return
 def get(self):
  if not self.feature_access():return
  catalog=manager.catalog;manifest=manager.manifest;catmap=manager.catmap
  u=urllib.parse.urlparse(self.path);p=urllib.parse.unquote(u.path);q=urllib.parse.parse_qs(u.query)
  if p=='/api/auth/session':
   self.send({'configured':bool(access.config),'canSetup':not access.config,'setupTokenRequired':self.setup_token_required(),'authenticated':bool(self.session),**({'role':self.session['role'],'csrf':self.session['csrf']} if self.session else {})});return
  if p=='/api/site':
   from site_config import public
   self.send(public(access.path.parent.parent));return
  if p=='/api/capabilities':
   from site_config import capabilities
   self.send(capabilities(manager));return
  if p=='/api/admin/settings':
   if self.session['role']!='admin':self.send({'error':'仅管理员可查看系统设置'},403);return
   from site_config import read,capabilities
   self.send(dict(settings=read(access.path.parent.parent),capabilities=capabilities(manager),token=manager.token,instance=instance_id(access.path.parent.parent)));return
  if p in ('/setup','/setup.html','/settings.html'):
   self.send((CODE_ROOT/'static/setup.html').read_bytes(),ctype='text/html; charset=utf-8');return
  from site_assets import asset
  site_file=asset(access.path.parent.parent,p,CODE_ROOT/'static')
  if site_file:
   self.cached((p,site_file.stat().st_mtime_ns,site_file.stat().st_size),site_file.read_bytes,'text/javascript');return
  if p=='/project-settings.js' and not (CODE_ROOT/'static/project-settings.js').is_file():
   self.send(b'globalThis.PidProject = {};',ctype='text/javascript');return
  if p=='/login':
   page=(CODE_ROOT/'static/login.html').read_bytes()
   if (CODE_ROOT/'static/login-art.webp').is_file():
    page=page.replace(b'class="intro"',b'class="intro has-art"',1)
   self.send(page,ctype='text/html; charset=utf-8');return
  if p=='/api/admin/system':
   from diagnostics import snapshot
   self.send(snapshot(manager));return
  if p.startswith('/project-legends/'):
   from project_legends import serve
   return serve(self,access.path.parent.parent/'legends',p.removeprefix('/project-legends/'))
  if p=='/release-notes.txt':
   file=CODE_ROOT/'CHANGELOG.md'
   if not file.is_file():file=CODE_ROOT.parent/'CHANGELOG.md'
   if not file.is_file():self.send({'error':'更新说明未安装'},404);return
   stat=file.stat();self.cached((p,stat.st_mtime_ns,stat.st_size),file.read_bytes,'text/plain; charset=utf-8');return
  if p=='/api/library-version':
   from site_config import capabilities
   caps=capabilities(manager)
   result=dict(version=manager.library_version,capabilities=caps)
   if q.get('directory')==['1']:
    result['instance']=instance_id(access.path.parent.parent)
    result['directory']=drawing_directory(catalog) if caps['enabled']['drawings'] else []
   self.send(result);return
  if p=='/api/admin/change-log':
   from change_log import entries
   try:offset=max(0,int(q.get('offset',['0'])[0]))
   except ValueError:offset=0
   query=q.get('q',[''])[0]
   self.send(manager.vault.history(query,offset) if getattr(manager,'vault',None) else entries(manager,query,offset));return
  if p=='/api/admin/uploads':
   from drawing_uploads import validate_keys
   batch=q.get('batchId',[''])[0]
   try:
    if not validate_keys({'batchId':batch}):raise ValueError('需要上传批次编号')
   except ValueError as e:self.send({'error':str(e)},400);return
   if getattr(manager,'vault',None):
    jobs=manager.vault.batch_uploads(batch)
   else:
    jobs=manager.upload_jobs.rows(ascending=True,batchId=batch)
   self.send({'jobs':jobs});return
  if p=='/api/admin/job':
   uid=q.get('id',[''])[0]
   if not re.fullmatch(r'u[0-9a-f]{12}',uid):self.send({'error':'找不到任务'},404);return
   job=read_json(manager.base/'data/upload-jobs'/(uid+'.json'))
   self.send(job if job else {'error':'找不到任务'},200 if job else 404);return
  if p=='/api/admin/edit-session':self.send({'token':manager.token});return
  if p=='/api/admin/state':self.send(manager.state());return
  if p=='/api/admin/attributes':
   from attribute_editor import block_info
   try:self.send(block_info(manager,q.get('drawing',[''])[0],q.get('handle',[''])[0]))
   except ValueError as ex:self.send({'error':str(ex)},400)
   return
  if p=='/api/missing-references':self.send(manager.report);return
  if p.startswith('/reports/'):
   allowed={'缺失关联图号清单.html','缺失关联图号清单.txt','missing-references.json'};name=p.removeprefix('/reports/')
   if name not in allowed:self.send({'error':'无此清单'},404);return
   # Downloaded reports must point back to the serving computer, not the reader's localhost.
   origin=f'http://{self.connection.getsockname()[0]}:{self.server.server_port}'
   origin=next((o.strip() for o in os.environ.get('PID_PUBLIC_ORIGINS','').split(',') if urllib.parse.urlsplit(o.strip()).netloc==self.headers.get('Host')),origin)
   report=(BASE/'reports'/name).read_bytes().replace(b'http://127.0.0.1:8765',origin.encode())
   self.send(report,ctype=('text/html; charset=utf-8' if name.endswith('.html') else 'text/plain; charset=utf-8'),filename=name if q.get('download') else None);return
  if p=='/api/health':self.send({'name':'cad-workbench','drawings':len(catalog),'version':VERSION,'instance':instance_id(BASE)});return
  if p.startswith('/api/drawing/') and p.endswith('/line-locations'):
   id=p[len('/api/drawing/'):-len('/line-locations')]
   if id not in catmap:self.send({'error':'未找到图纸'},404);return
   from pipe_locations import find
   try:result=find(manager,id,q.get('number',[''])[0])
   except ValueError as err:self.send({'error':str(err)},400);return
   self.send(result);return
  if p=='/api/logic-source':
   from site_config import read
   root=access.path.parent.parent
   if read(root)['features']['logic']=='off':self.send({'error':'因果逻辑已关闭'},404);return
   name=q.get('file',[''])[0]
   if not q.get('platform',[''])[0] or Path(name).name!=name or Path(name).suffix.lower() not in ('.pdf','.xls','.xlsx'):
    self.send({'error':'原表地址无效'},404);return
   folder=root/'site/logic-sources'/platform_logic.table_path(root,q.get('platform',[''])[0], 'ESD').parent.name
   file=folder/name
   if not file.is_file():self.send({'error':'此原表尚未归档'},404);return
   pdf=file.suffix.lower()=='.pdf'
   self.send(file.read_bytes(),ctype='application/pdf' if pdf else 'application/octet-stream',filename=None if pdf else name);return
  if p=='/api/logic':
   platforms=platform_logic.library_platforms(BASE,catalog) or ['CEPD']
   platform=q.get('platform',[''])[0]
   if platform:platforms=[platform] if platform in platforms else []
   root=access.path.parent.parent
   stamps=tuple((k,s,platform_logic.stamp(platform_logic.table_path(root,k,s))) for k in platforms for s in platform_logic.SYSTEMS)
   self.cached(('logic',BASE,platform_logic.stamp(BASE/'data/logic.json'),stamps),lambda:platform_logic.document(root,BASE,platforms),'application/json; charset=utf-8');return
  if p in ('/api/admin/logic-csv','/api/admin/logic-xlsx'):
   if self.session['role']!='admin':self.send({'error':'仅管理员可下载导入表'},403);return
   platform=q.get('platform',[''])[0];system=q.get('system',['ESD'])[0]
   if platform not in platform_logic.library_platforms(BASE,catalog) or system not in platform_logic.SYSTEMS:
    self.send({'error':'请选择有效的平台和系统'},400);return
   file=platform_logic.table_path(access.path.parent.parent,platform,system)
   if p.endswith('-xlsx'):
    from logic_workbook import MIME,download
    template=q.get('template')==['1']
    if not template and not file.is_file():self.send({'error':'尚无已导入的矩阵'},404);return
    try:data=download(platform,system,file.read_bytes() if file.is_file() else None,blank=template)
    except ValueError as err:self.send({'error':str(err)},400);return
    self.send(data,ctype=MIME,filename=f'{platform}-{system}-'+('空白因果矩阵.xlsx' if template else '当前因果矩阵.xlsx'));return
   if q.get('template'):
    self.send(platform_logic.template(platform,system),ctype='text/csv; charset=utf-8',filename='因果矩阵模板.csv');return
   if not file.is_file():self.send({'error':'尚无已导入的矩阵'},404);return
   self.send(file.read_bytes(),ctype='text/csv; charset=utf-8',filename=f'{platform}-{system}.csv');return
  if p=='/api/quality':
   quality=json.loads((BASE/'data/quality.json').read_text(encoding='utf-8'));quality['missingReferences']=[dict(r,drawing=d['id']) for d in catalog for r in d['references'] if not r.get('targets') and not r.get('selfReference')]
   quality['review']=[dict(t,drawing=d['id'],code=d['code']) for d in catalog for t in manager.drawing(d['id'])['translations'] if t['review']]
   self.send(quality);return
  if p.startswith('/download/'):
   parts=p.split('/')
   if len(parts)!=4:self.send({'error':'下载地址无效'},404);return
   _,_,id,kind=parts
   if id not in manifest:self.send({'error':'未找到图纸'},404);return
   name=manifest[id]['filename'];folder=BASE/'output'/id
   if kind=='original':
    from vault import original
    f=original(BASE,manifest[id])
   elif kind=='dwg':f=folder/'中文图纸.dwg';name=Path(name).stem+'-中文.dwg'
   elif kind=='dxf':f=folder/'中文图纸.dxf';name=Path(name).stem+'-中文.dxf'
   elif kind=='pdf':
    f=folder/'中文图纸.pdf';name=Path(name).stem+'-中文.pdf'
    if not f.exists() or f.stat().st_mtime < (folder/'chinese.svg').stat().st_mtime:
     import pymupdf
     s=pymupdf.open(stream=(folder/'chinese.svg').read_bytes(),filetype='svg');f.write_bytes(s.convert_to_pdf())
   elif kind=='ledger':f=folder/'drawing.json';name=Path(name).stem+'-图元与译文.json'
   else:self.send({'error':'未知格式'},404);return
   if not f.exists():self.send({'error':'该文件尚未生成'},404);return
   self.send(f.read_bytes(),ctype=mimetypes.guess_type(name)[0] or 'application/octet-stream',filename=name);return
  if p.startswith('/output/'):
   f=(BASE/p.lstrip('/')).resolve()
   if not f.is_relative_to(BASE/'output') or f.suffix!='.svg':self.send({'error':'无此文件'},404);return
  else:
   f=(CODE_ROOT/'static'/('index.html' if p=='/' else 'nwd.html' if p=='/twin.html' else p.lstrip('/'))).resolve()
   if not f.is_relative_to(CODE_ROOT/'static'):self.send({'error':'无此页面'},404);return
  if not f.is_file():self.send({'error':'无此页面'},404);return
  if p.startswith('/output/'):
   st=f.stat();self.cached((p,manager.validators.get(p.removeprefix('/output/'),(st.st_mtime_ns,st.st_ctime_ns,st.st_size))),f.read_bytes,'image/svg+xml');return
  if f.suffix in ('.js','.css') or f.parent==CODE_ROOT/'static/appearance':
   self.cached((p,f.stat().st_mtime_ns,f.stat().st_size),f.read_bytes,mimetypes.guess_type(f.name)[0] or 'application/octet-stream');return
  self.send(f.read_bytes(),ctype=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
if __name__=='__main__':
 if not access.config:access.setup_code()
 port=int(os.environ.get('PID_PORT','8765'));host=os.environ.get('PID_HOST','0.0.0.0');print(f'PID 图纸工作台：监听 {host}:{port}，本机访问 http://127.0.0.1:{port}',flush=True);ThreadingHTTPServer((host,port),Handler).serve_forever()
