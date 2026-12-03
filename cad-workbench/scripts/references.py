"""Resolve CAD references from filenames, title-block numbers, and source notes."""
from pathlib import Path, PureWindowsPath
import collections,json,re,hashlib,sys
BASE=Path(__file__).resolve().parents[1]
if __name__=='__main__':sys.path.insert(0,str(BASE))
PLATFORM=r'(?:CEPD|CEP[A-Z]?|PRP|WHP[A-Z]|WP[A-Z])'
NUMBER=r'(?:MD)?\d+[A-Z]?(?:\(\d+\))?(?:/(?:\d+[A-Z]?|[A-Z]))?'
CODE_RE=re.compile(r'(?<![A-Z0-9])(?:(?:MD(?:\([A-Z]+\))?|DD)-)?(?:DWG-|351-4-)?(?:PB-'+PLATFORM+r'-(?:(?:PR|IN|SA|GE)-)?'+NUMBER+'|'+PLATFORM+r'-(?:PR|IN|SA|GE)-'+NUMBER+r')(?![A-Z0-9])',re.I)
MAP={'CEP':'CEPD','WPA':'WHPA','WPB':'WHPB','WPE':'WHPE','WPF':'WHPF'}
def prepare(s):
 return re.sub(r'\s*-\s*','-',s.upper().replace('（','(').replace('）',')').replace('–','-').replace('—','-'))
def codes(s):return [m[0] for m in CODE_RE.finditer(prepare(s))]
def keys(code):
 s=prepare(code);s=re.sub(r'^(?:(?:MD(?:\([A-Z]+\))?|DD)-)?(?:DWG-|351-4-)?','',s)
 s=s.removeprefix('PB-');m=re.fullmatch('('+PLATFORM+r')-(?:(PR|IN|SA|GE)-)?(?:MD)?(\d+[A-Z]?)(?:\((\d+)\))?(?:/(\d+[A-Z]?|[A-Z]))?',s)
 if not m:return []
 platform,discipline,number,sheet,other=m.groups();stem=MAP.get(platform,platform)+'-'+(discipline or 'PR')+'-'
 result=[stem+number+('('+str(int(sheet))+')' if sheet else '')]
 if other:result.append(stem+(other if other[0].isdigit() else re.sub('[A-Z]$','',number)+other))
 return result

def zero_key(key):return re.sub(r'-(\d+)([A-Z]?)(\(\d+\))?$',lambda m:'-'+str(int(m[1]))+m[2]+(m[3] or ''),key)
def source_platform(r):
 parent=Path(r['source']).parent.name
 return next((p for p in ['CEPD','PRP','WHPA','WHPB','WHPE','WHPF'] if p in parent),r['platform'])
def source_number(record):
 # The file basename can include the DD/MD stage omitted by the short catalog code.
 found=codes(PureWindowsPath(record.get('source') or '').name)
 return found[0] if found else ''

def resolve_explicit_source(ref, current, source_numbers):
 code=prepare(ref['code'])
 if not re.match(r'^(?:DD|MD(?:\([A-Z]+\))?)-DWG-PRP-',code):
  return
 candidates=set(ref['targets'])
 if ref.get('selfReference'):candidates.add(current)
 if len(candidates)<2:return
 exact=[id for id in candidates if source_numbers.get(id)==code]
 if len(exact)!=1:return
 target=exact[0]
 ref.update(targets=[] if target==current else [target],preferredTarget=None if target==current else target,
            selfReference=target==current,alternatives=[],resolution='本图图号' if target==current else '源文件完整图号及阶段匹配')

def source_inputs(doc, platform, generic_pattern):
 """Extract evidence and code occurrences once, preserving original TEXT order."""
 evidence=[];occurrences=[]
 x0,y0,x1,y1=doc['extents'];w=x1-x0;h=y1-y0
 def add(key,method,t):
  if key.split('-')[0]==platform:evidence.append([key,method,t['handle'],t['text']])
 for t in doc['texts']:
  found=codes(t['text']);tx,ty=t['xy']
  bare=len(found)==1 and prepare(t['text']).strip(' .')==found[0]
  titleblock=bare and tx>x0+w*.72 and y0-h*.01<ty<y0+h*.13
  based=bool(re.search(r'BASED\s+ON|基于|依据',t['text'],re.I))
  if titleblock or based:
   for code in found:
    for key in keys(code):add(key,'标题栏图号' if titleblock else '原图编制依据',t)
  if based and not found:
   for n in doc['texts']:
    nx,ny=n['xy']
    if 0<ty-ny<13 and abs(nx-tx)<35 and not re.match(r'^\d+[.)]',n['text']):
     for code in codes(n['text']):
      for key in keys(code):add(key,'原图编制依据续行',n)
  if generic_pattern:found.extend(generic_pattern.findall(prepare(t['text'])))
  if found:occurrences.append([t['handle'],t['zh'],t['xy'],found])
 return {'evidence':evidence,'occurrences':occurrences}


def rebuild(records=None,catalog=None,append=False,before_change=None):
 from functools import lru_cache
 from autoflow_objects import equipment_references
 data=BASE/'data'
 if records is None:records=json.loads((data/'manifest.json').read_bytes())
 if catalog is None:catalog=json.loads((data/'catalog.json').read_bytes())
 cats={r['id']:r for r in catalog};aliases=collections.defaultdict(set);evidence=[];canonical={};file_keys=collections.defaultdict(set)
 for r in records:
  id=r['id'];r['platform']=source_platform(r) if r.get('team','工艺')=='工艺' else r['platform'];cats[id]['platform']=r['platform']
  canonical[id]=(keys(r['code']) or [r['code']])[0]
  aliases[canonical[id]].add(id);file_keys[canonical[id]].add(id)
 generic={prepare(r['code']):canonical[r['id']] for r in records if r.get('team','工艺')!='工艺'}
 generic_pattern=re.compile(r'(?<![A-Z0-9])(?:'+'|'.join(map(re.escape,sorted(generic,key=len,reverse=True)))+r')(?![A-Z0-9])') if generic else None
 cache_path=data/'reference-inputs-v1.json'
 cache={}
 if append and cache_path.is_file():
  try:cache=json.loads(cache_path.read_bytes())
  except (ValueError,OSError):pass
 previous=cache.get('drawings',{}) if cache.get('generic')==list(generic) else {}
 inputs={};docs={};equipment_labels={}
 def source_signature(path,platform):
  stat=path.stat();return [stat.st_size,stat.st_mtime_ns,platform]
 for rec in records:
  id=rec['id'];r=cats[id]
  path=BASE/'output'/id/'drawing.json';sig=source_signature(path,r['platform'])
  inp=previous.get(id,{})
  if inp.get('source')!=sig:
   doc=json.loads(path.read_bytes())
   inp=source_inputs(doc,r['platform'],generic_pattern)
   inp['source']=sig
   # Compare the actual stored references when upgrading an older library.
   if doc.get('references')!=r.get('references') or doc.get('platform')!=r['platform']:docs[id]=doc
  inputs[id]=inp
  equipment_labels[id]=equipment_references(BASE,rec,((h,context) for h,context,_,_ in inp['occurrences']))
  for key,method,handle,raw in inp['evidence']:
   if handle in equipment_labels[id]:continue
   aliases[key].add(id);evidence.append(dict(drawing=id,alias=key,method=method,handle=handle,evidence=raw))
 # Numeric padding is accepted only when it identifies one unambiguous existing key.
 by_zero=collections.defaultdict(set)
 for key in aliases:by_zero[zero_key(key)].add(key)
 @lru_cache(maxsize=None)
 def lookup(key):
  if key in file_keys:return set(file_keys[key]),'源文件完整图号匹配'
  if key in aliases:return set(aliases[key]),'标题栏旧图号／编制依据'
  found=by_zero.get(zero_key(key),set())
  if len(found)==1:return set(aliases[next(iter(found))]),'图号前导零格式统一'
  # A series reference without a sheet suffix opens the first supplied sheet, with siblings retained.
  sheets={id for k,values in aliases.items() if re.fullmatch(re.escape(key)+r'(?:\(\d+\)|[A-Z])',k) for id in file_keys.get(k,values)}
  if sheets:return sheets,'分图系列（默认首页）'
  return set(),'目录未提供对应 DWG'
 @lru_cache(maxsize=None)
 def rank(id):
  r=cats[id];src=r['source'];revision=re.search(r'REV\s*(\d+)',src,re.I);sheet=re.search(r'\((\d+)\)$',canonical[id]);stage=0 if 'MD(DD)-' in src else 1 if 'MD-DWG-' in src else 2
  return (int(sheet[1]) if sheet else 0,stage,-int(revision[1]) if revision else 0,id)
 source_numbers={r['id']:source_number(r) for r in records}
 unresolved=[];counts=collections.Counter()
 changed=set()
 for id,inp in inputs.items():
  refs=[];seen=set()
  for handle,context,xy,found in inp['occurrences']:
   if handle in equipment_labels[id]:continue
   for code in found:
    signature=(handle,code)
    if signature in seen:continue
    seen.add(signature);kk=keys(code) or [generic[code]];candidates=set();methods=[]
    for k in kk:
     got,method=lookup(k);candidates|=got;methods.append(method)
    is_self=id in candidates
    targets=sorted(candidates-{id},key=rank)
    siblings_of_self=is_self and len(candidates)>1 and canonical[id] in kk
    # The current drawing's title number / old number is not a cross-drawing link.
    ref={'handle':handle,'code':code,'key':kk[0],'context':context,'xy':xy,'targets':targets,'preferredTarget':targets[0] if len(targets)==1 else None,'selfReference':is_self,'resolution':'本图图号' if is_self else '；'.join(dict.fromkeys(methods)),'alternatives':targets[1:]}
    resolve_explicit_source(ref,id,source_numbers)
    if siblings_of_self and ref['selfReference'] and ref['targets']:
     ref.update(targets=[],preferredTarget=None,alternatives=[])
    refs.append(ref)
    if not ref['selfReference']:
     if ref['targets']:counts['resolved']+=1
     else:counts['missing']+=1;unresolved.append(dict(ref,drawing=id))
  if id in docs or cats[id].get('references')!=refs:
   path=BASE/'output'/id/'drawing.json'
   doc=docs.pop(id,None) or json.loads(path.read_bytes())
   doc.update(platform=cats[id]['platform'],references=refs)
   if before_change:before_change(id)
   path.write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
   inp['source']=source_signature(path,cats[id]['platform'])
   changed.add(id)
  cats[id]['references']=refs
 cache_path.write_text(json.dumps(dict(generic=list(generic),drawings=inputs),ensure_ascii=False,separators=(',',':')),encoding='utf-8')
 (BASE/'data/manifest.json').write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding='utf-8')
 (BASE/'data/catalog.json').write_text(json.dumps(catalog,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
 (BASE/'data/link-evidence.json').write_text(json.dumps(evidence,ensure_ascii=False,indent=2),encoding='utf-8')
 report={'sourceFiles':len(records),'unindexedFiles':[str(p.relative_to(BASE.parent)) for p in ([] if any(r.get('archived') for r in records) else BASE.parent.rglob('*.dwg')) if not p.is_relative_to(BASE) and str(p.relative_to(BASE.parent)) not in {r['source'] for r in records}],'resolvedOccurrences':counts['resolved'],'missingOccurrences':counts['missing'],'missingUnique':len({r['key'] for r in unresolved}),'unresolved':unresolved,'aliases':{k:sorted(v,key=rank) for k,v in sorted(aliases.items())},'evidenceCount':len(evidence)}
 (BASE/'data/reference-audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8');print({k:v for k,v in report.items() if k not in ('aliases','unresolved')})
 return changed
if __name__=='__main__':rebuild()
