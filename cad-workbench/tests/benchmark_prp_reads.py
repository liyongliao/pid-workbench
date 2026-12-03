"""Benchmark complete cold CAD reads against a private clone of a project's baseline."""
import argparse
import sys,os,subprocess,socket,time,json,tempfile,shutil,secrets,http.client
from urllib.parse import quote
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from support import BASE
from vault import initialize_empty,clone,sha
from sheet_objects import VERSION
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('source',type=Path,help='source vault (opened read-only)')
parser.add_argument('mode',choices=('local','managed'))
parser.add_argument('--first',choices=('catalog','search'),default='catalog')
parser.add_argument('--mark',required=True)
parser.add_argument('--drawing',required=True,help='a drawing outside PRP')
parser.add_argument('--prp',required=True,help='a PRP drawing')
parser.add_argument('--serial',action='store_true',help='measure the old full-request locking behavior with the same CAD rules')
parser.add_argument('--publish',action='store_true',help='switch the private head during a managed catalog lookup')
options=parser.parse_args()
mode,first,serial,publish=options.mode,options.first,options.serial,options.publish
if publish and (mode!='managed' or first!='catalog'):parser.error('--publish requires a managed catalog run')
search_url='/api/search?q='+quote(options.mark)
print('objectRules',VERSION,'serial',serial,'first',first,flush=True)
with tempfile.TemporaryDirectory(prefix='pid-prpcold-'+mode+'-') as tmp:
 v=Path(tmp)/'vault';source=options.source
 if mode=='managed':
  store=initialize_empty(v);base=store.view('baseline');shutil.rmtree(base);clone(source/'revisions/baseline/library',base)
  with store.transaction() as db:store.index(db,base)
  clone(source/'legends',v/'legends')
 else:
  base=Path(tmp)/'library';clone(source/'revisions/baseline/library',base);clone(source/'legends',base/'legends')
 records=json.loads((base/'data/manifest.json').read_bytes())
 indexed={r['id'] for r in records if r['platform']=='PRP' and (r.get('workingDxf') or r.get('dxf'))}|{options.drawing,options.prp}
 inputs=set()
 for record in records:
  if record['id'] in indexed:
   inputs.add(base/(record.get('workingDxf') or record['dxf']))
   inputs.add(base/'output'/record['id']/'drawing.json')
 before={path:sha(path) for path in inputs}
 for path in inputs:path.chmod(0o444)
 with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 env=dict(os.environ,PID_HOST='127.0.0.1',PID_PORT=str(port),PID_DATA_ROOT=str(base))
 if mode=='managed':env['PID_VAULT']=str(v)
 else:env.pop('PID_VAULT',None)
 def request(path,cookie=None,data=None):
  start=time.perf_counter();conn=http.client.HTTPConnection('127.0.0.1',port,timeout=120)
  hdr={'Origin':f'http://127.0.0.1:{port}','Content-Type':'application/json'}
  if cookie:hdr['Cookie']=cookie
  conn.request('GET' if data is None else 'POST',path,None if data is None else json.dumps(data).encode(),hdr);r=conn.getresponse();out=r.read();hs=r.headers;conn.close()
  assert r.status==200,(path,r.status,out[:150]);j=json.loads(out)
  return round(time.perf_counter()-start,3),j,hs
 # Instrument every actual CAD build (web and background processes) by drawing id.
 instrumentation=Path(tmp)/'instrumentation';instrumentation.mkdir()
 ledger=Path(tmp)/'builds.log'
 (instrumentation/'sitecustomize.py').write_text("""import sheet_objects,os
original=sheet_objects.index_drawing
def counted(data,doc=None,types=None):
 with open(os.environ['PID_BENCH_LEDGER'],'a') as f:f.write(str(data.get('id'))+'\\n')
 return original(data,doc,types)
sheet_objects.index_drawing=counted
""")
 env['PYTHONPATH']=str(instrumentation)+os.pathsep+str(BASE)+os.pathsep+env.get('PYTHONPATH','')
 env['PID_BENCH_LEDGER']=str(ledger)
 script=str(BASE/('production.py' if mode=='managed' else 'server.py'))
 args=[sys.executable,script]
 if serial:
  runner=Path(tmp)/'serial.py'
  runner.write_text("""import runpy,sys
import warm_indexes
warm_indexes.schedule=lambda manager:None
if sys.argv[1].endswith('production.py'):
 import production
 app=production.application
 def exclusive(env,start):
  with production.guard:return app(env,start)
 from waitress import serve
 import os
 serve(exclusive,host='127.0.0.1',port=int(os.environ['PID_PORT']),threads=12)
else:
 import server,os
 get=server.Handler.do_GET
 def exclusive(self):
  with server.manager.lock:return get(self)
 server.Handler.do_GET=exclusive
 server.ThreadingHTTPServer(('127.0.0.1',int(os.environ['PID_PORT'])),server.Handler).serve_forever()
""")
  args=[sys.executable,str(runner),script]
 with (Path(tmp)/'server.log').open('w') as log:svc=subprocess.Popen(args,env=env,stdout=log,stderr=log)
 try:
  for _ in range(200):
   try:request('/api/health');break
   except OSError:time.sleep(.1)
  password=secrets.token_urlsafe(15);viewer=secrets.token_urlsafe(15)
  _,_,h=request('/api/auth/setup',data=dict(adminPassword=password,viewerPassword=viewer,login='测试'));admin=h['Set-Cookie'].split(';')[0]
  _,_,h=request('/api/auth/login',data=dict(password=viewer,role='viewer'));other=h['Set-Cookie'].split(';')[0]
  croot=v if mode=='managed' else base
  count=lambda:len(list((croot/'cache'/f'cad-objects-v{VERSION}').glob('*.json')))
  def metric(name,path,cookie):
   sec,doc,_=request(path,cookie)
   if name in ('cold','catalog') and path.startswith('/api/catalog'):
    result=[len(doc),sum(len(r['equipment']) for r in doc)]
    if publish:
     title=next(r['title'] for r in doc if r['id']==options.drawing)
     assert title==(original_title if name=='cold' else original_title+' QA修订'),(name,title)
     result.append('old revision' if name=='cold' else 'new revision')
   elif path.startswith('/api/search'):result=[doc['total'],sum(len(r.get('marks',[])) for r in doc['drawings'])]
   elif name.startswith('draw'):result=[doc['id'],len(doc['objectIndex']['objects'])]
   else:result=doc.get('drawings')
   print(name,sec,result,flush=True)
  if publish:
   assert mode=='managed' and first=='catalog'
   target='r'+secrets.token_hex(6);nextbase=store.view(target);clone(base,nextbase)
   old=json.loads((base/'data/catalog.json').read_bytes())
   specimen=next(x for x in old if x['id']==options.drawing)
   original_title=specimen['title'];specimen['title']+=' QA修订'
   (nextbase/'data/catalog.json').write_text(json.dumps(old,ensure_ascii=False))
  assert count()==0,'The selected baseline contains derived index files'
  print('initial',count(),flush=True)
  with ThreadPoolExecutor(max_workers=6) as pool:
   futures=[pool.submit(metric,'cold','/api/catalog' if first=='catalog' else search_url,admin)]
   for _ in range(300):
    if count()>0:break
    time.sleep(.02)
   if publish:
    with store.transaction() as db:db.execute('UPDATE head SET generation=? WHERE id=1',(target,))
   futures += [pool.submit(metric,n,url,other) for n,url in [('health','/api/health'),('draw-other','/api/drawing/'+options.drawing),('draw-prp','/api/drawing/'+options.prp),('search',search_url) if first=='catalog' else ('catalog','/api/catalog')]]
   for f in futures:f.result(timeout=120)
  metric('catalog','/api/catalog',admin)
  from collections import Counter
  names=Counter(ledger.read_text().splitlines())
  print('final',count(),'builds',sum(names.values()),'unique',len(names),'duplicates',[v for v,n in names.items() if n!=1])
  assert set(names)==indexed and count()==len(names)==sum(names.values()),(count(),names)
  assert before=={path:sha(path) for path in inputs}
  print('unchanged read-only CAD inputs',len(inputs))
 finally:svc.terminate();svc.wait(15)
