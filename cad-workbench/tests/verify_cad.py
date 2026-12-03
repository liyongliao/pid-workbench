"""Verify real CAD round trips, source integrity, and fixed engineering identifiers."""
from pathlib import Path
import sys,json,gc,collections,concurrent.futures
from itertools import islice
import ezdxf
BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE/'scripts'))
from refresh import PROTECTED,protected_value
FIELDS=('start','end','center','radius','insert','align_point','extrusion','rotation','xscale','yscale','zscale','elevation','start_angle','end_angle','location','major_axis','ratio','start_param','end_param','closed','flags','degree')
def comparable(v):
 if isinstance(v,(str,int,bool)) or v is None:return v
 try:return tuple(comparable(x) for x in v)
 except TypeError:return round(float(v),6)
def entity_rows(doc):
 fields_by_type={}
 for block in doc.blocks:
  # Named blocks and model space; paper space contains ODA-managed viewport bookkeeping.
  if block.name.upper().startswith('*PAPER_SPACE'):continue
  for e in block:
   kind=type(e)
   if kind not in fields_by_type:
    fields_by_type[kind]=[(k,e.dxf.dxf_default_value(k)) for k in FIELDS if e.dxf.is_supported(k)]
   vals={k:comparable(e.dxf.get(k,default)) for k,default in fields_by_type[kind]}
   # REGION flags record modeler history state, not geometric coordinates.
   if e.dxftype()=='REGION':vals.pop('flags',None)
   if e.dxftype()=='LWPOLYLINE':vals['vertices']=comparable(list(e.get_points()))
   if e.dxftype()=='INSERT':vals['block']=doc.blocks[e.dxf.name].block_record_handle
   yield e.dxf.handle,(e.dxftype(),vals)

def entities(doc):
 return dict(entity_rows(doc))

def changed_attributes(doc,protected):
 changed=set()
 for handle,value in protected.items():
  field=doc.entitydb.get(handle)
  if field is None or not field.dxf.is_supported('text') or field.dxf.text!=value:
   changed.add(handle)
 return changed

def work(r):
 from vault import original,sha
 errors=[];attribute_changes={};translation_errors=[]
 source=original(BASE,r)
 doc=ezdxf.readfile(BASE/r.get('workingDxf',r['dxf']))
 geometry=entities(doc)
 counts=collections.Counter(row[0] for row in geometry.values())
 protected={e.dxf.handle:e.dxf.text for e in doc.entitydb.values()
            if e.dxftype() in ('ATTRIB','ATTDEF') and protected_value(e.dxf.tag,e.dxf.text)}
 del doc
 gc.collect()
 folder=BASE/'output'/r['id']
 ledger=json.loads((folder/'drawing.json').read_bytes())['translations']
 chinese_handles=[t['handle'] for t in ledger if any('\u4e00'<=c<='\u9fff' for c in t['chinese'])]
 del ledger
 zh=0
 checks=[('中文DXF','DXF',folder/'中文图纸.dxf'),('中文DWG回读','DWG',BASE/r.get('workingRoundtrip',f"data/roundtrip-check/{r['id']}/中文图纸.dxf"))]
 for label,kind,path in checks:
  doc=ezdxf.readfile(path)
  changed=set(geometry);actual=collections.Counter()
  for handle,signature in entity_rows(doc):
   actual[signature[0]]+=1
   if geometry.get(handle)==signature:changed.discard(handle)
  if actual!=counts:errors.append(label+'图元数量或类型改变')
  if changed:
   first=islice((h for h in geometry if h in changed),12)
   errors.append(label+'几何差异:'+','.join(first))
  attribute_changes[kind]=changed_attributes(doc,protected)
  if kind=='DWG':
   for handle in chinese_handles:
    e=doc.entitydb.get(handle)
    if e is None:
     translation_errors.append('中文标注句柄缺失:'+handle)
     continue
    text=e.text if e.dxftype()=='MTEXT' else e.dxf.get('text','') if e.dxf.is_supported('text') else ''
    if any('\u4e00'<=c<='\u9fff' for c in text):zh+=1
    else:translation_errors.append('中文未写入DWG:'+handle)
  # DXF documents contain cycles. Release each parsed model before reading the next.
  del doc
  gc.collect()
 for h in protected:
  for _,kind,_ in checks:
   if h in attribute_changes[kind]:errors.append(kind+'位号属性改变:'+h)
 errors.extend(translation_errors)
 if sha(source)!=r['sha256']:errors.insert(0,'原始DWG哈希改变')
 return dict(id=r['id'],code=r['code'],geometryCount=len(geometry),protectedAttributes=len(protected),chineseEntities=zh,errors=errors)

if __name__=='__main__':
 records=json.loads((BASE/'data/manifest.json').read_text(encoding='utf-8'));results=[]
 with concurrent.futures.ProcessPoolExecutor(max_workers=3) as pool:
  for n,r in enumerate(pool.map(work,records),1):
   results.append(r)
   if r['errors']:print(r['id'],r['errors'][:5],flush=True)
   elif n%25==0:print(n,'verified',flush=True)
 report={'drawings':len(results),'passed':sum(not r['errors'] for r in results),'protectedAttributes':sum(r['protectedAttributes'] for r in results),'chineseEntities':sum(r['chineseEntities'] for r in results),'results':results}
 (BASE/'data/verification.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8');print({k:v for k,v in report.items() if k!='results'},flush=True)
 sys.exit(0 if report['passed']==report['drawings'] else 1)
