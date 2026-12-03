"""Prepare source-verified vector-only updates for an immutable drawing generation."""
import collections
import concurrent.futures
import difflib
import gzip
import hashlib
import json
import os
import re
import sys
import tempfile
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path

from vault import Vault, sha

BASE = Path(__file__).resolve().parent
PATH = re.compile(rb'<path\b[^>]*/>')
HANDLE = re.compile(rb' data-handle="([0-9A-F]+)"')
CANDIDATE = re.compile(rb'\\[MU]\+|%%(?:[uok]|133)',re.I)


def read(path):
    return json.loads(path.read_bytes())


def write(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as out:
        temp=Path(out.name)
        if path.exists():os.chmod(temp,path.stat().st_mode & 0o777)
        out.write(data)
    os.replace(temp,path)


def bundle(vault, parent):
    import ezdxf
    from cad_runtime import drawing_font
    fingerprint=':'.join([ezdxf.__version__,sha(Path(drawing_font())),sha(BASE/'cad_glyphs.py'),sha(Path(__file__)),sha(BASE/'scripts/build.py')])
    return vault.root/'cache'/'cad-glyph-revisions'/parent/hashlib.sha256(fingerprint.encode()).hexdigest()


def candidates(doc):
    from cad_glyphs import ENCODED,STROKE
    memo={}
    def needs(e,parents):
        kind=e.dxftype()
        if kind in {'TEXT','ATTDEF','ATTRIB','MTEXT'}:
            text=e.text if kind=='MTEXT' else e.dxf.text
            return bool(ENCODED.search(text) or kind!='MTEXT' and (STROKE.search(text) or '%%133' in text))
        if kind!='INSERT':
            return False
        if any(needs(a,parents) for a in e.attribs):
            return True
        name=e.dxf.name
        if name in parents:
            return False
        if name not in memo:
            block=doc.blocks.get(name)
            memo[name]=bool(block and any(needs(c,parents|{name}) for c in block))
        return memo[name]
    return {e.dxf.handle for e in doc.modelspace() if needs(e,set())}


def grouped(root):
    paths=collections.defaultdict(list)
    for e in root.iter('path'):
        paths[e.get('data-handle')].append(ET.tostring(e,encoding='utf-8'))
    return paths


def corrected_svg(published,before,after):
    """Patch only spans that match the old renderer exactly, preserving all other bytes."""
    handles={h for h in before.keys()|after.keys() if before.get(h)!=after.get(h)}
    if not handles:
        return [],[]
    found=collections.defaultdict(list)
    for m in PATH.finditer(published):
        key=HANDLE.search(published,m.start(),m.end())
        if key and key[1].decode() in handles:
            found[key[1].decode()].append((m.start(),m.end(),m[0]))
    edits=[]
    changed=[]
    for h in sorted(handles):
        paths=found[h]
        actual=[row[2] for row in paths]
        previous=before.get(h,[])
        new=after.get(h,[])
        if actual==new:
            continue
        # Matching complete paths avoids identifying a note by its wording or proximity.
        if len(actual)!=len(previous):
            raise ValueError(f'{h} 原版图元数量与源版不一致')
        for tag,i,j,k,l in difflib.SequenceMatcher(None,previous,new,autojunk=False).get_opcodes():
            if tag=='equal':
                continue
            if actual[i:j]!=previous[i:j] or (i==j and not any(
                    0<=n<len(actual) and actual[n]==previous[n] for n in (i-1,j))):
                raise ValueError(f'{h} 原版字形无法与源 CAD 核对')
            # A block handle can own multiple children. Never consume another handle's interleaved geometry.
            insert=paths[i][0] if i<len(paths) else paths[-1][1]
            if i==j:
                edits.append((insert,insert,b''.join(new[k:l])))
            elif j-i==l-k:
                edits.extend((a,b,part) for (a,b,_),part in zip(paths[i:j],new[k:l]))
            else:
                if any(published[paths[n][1]:paths[n+1][0]].strip() for n in range(i,j-1)):
                    raise ValueError(f'{h} 字形更新区段夹有其他图元')
                edits.append((paths[i][0],paths[i][1],b''.join(new[k:l])))
                edits.extend((a,b,b'') for a,b,_ in paths[i+1:j])
        changed.append(h)
    if not edits:
        return [],[]
    return sorted(edits,key=lambda entry:entry[:2]),changed


def apply_edits(published,edits):
    pieces=[];at=0
    for a,b,part in edits:
        if not at<=a<=b<=len(published):raise ValueError('字形修订区段重叠或越界')
        pieces.extend((published[at:a],part));at=b
    pieces.append(published[at:])
    return b''.join(pieces)


def prepare_one(args):
    stage,out,row=args
    key=row['id'];folder=stage/'output'/key;dest=out/key;done=dest/'verified.json'
    if done.is_file():
        result=read(done)
        if all(sha(folder/name)==change['before'] and sha(dest/(name+'.patch.gz'))==change['patch'] for name,change in result.items()):
            return key,result
    sys.path.insert(0,str(BASE/'scripts'))
    import build
    from ezdxf.addons.drawing import Frontend
    from cad_runtime import drawing_font
    result={};source_slots=set()
    for variant,source in [('original',stage/row['dxf']),('chinese',folder/'中文图纸.dxf')]:
        if not CANDIDATE.search(source.read_bytes()):
            continue
        doc,_=build.read_source(source)
        selected=candidates(doc)
        if not selected:
            continue
        build.display_fonts(doc,drawing_font())
        # A translated field may now use the Chinese display font. Only the
        # identical handle within this source drawing inherits a proven SHX slot.
        if variant=='original':source_slots=doc.glyph_missing_slots
        else:doc.glyph_missing_slots.update(source_slots)
        extents=read(folder/'drawing.json')['extents']
        old,_=build.render_vectors(doc,extents,Frontend,selected)
        new,_=build.render_vectors(doc,extents,handles=selected)
        name=variant+'.svg';published=(folder/name).read_bytes()
        if ('viewBox="'+old.get('viewBox')+'"').encode() not in published.partition(b'>')[0]:
            raise ValueError(f'{key}/{name} 图幅坐标不匹配')
        edits,handles=corrected_svg(published,grouped(old),grouped(new))
        if handles:
            data=apply_edits(published,edits)
            patch=gzip.compress(json.dumps([(a,b,part.decode('utf-8')) for a,b,part in edits],separators=(',',':')).encode(),mtime=0)
            write(dest/(name+'.patch.gz'),patch)
            result[name]={'before':hashlib.sha256(published).hexdigest(),'after':hashlib.sha256(data).hexdigest(),'patch':hashlib.sha256(patch).hexdigest(),'handles':handles}
    write(done,json.dumps(result).encode())
    return key,result


def prepare(vault,jobs):
    parent=vault.head();stage=vault.view(parent);out=bundle(vault,parent)
    from service_lock import acquire
    out.mkdir(parents=True,exist_ok=True)
    lock=acquire(out/'.prepare.lock')
    try:
        rows=read(stage/'data/manifest.json')
        assets={}
        with concurrent.futures.ProcessPoolExecutor(max_workers=jobs) as pool:
            for n,(key,changes) in enumerate(pool.map(prepare_one,((stage,out,row) for row in rows)),1):
                if changes:assets[key]=changes
                if n%20==0:print(f'{n}/{len(rows)} 已核对',flush=True)
        report={'parent':parent,'assets':assets}
        write(out/'report.json',json.dumps(report,sort_keys=True,separators=(',',':')).encode())
        print(parent,len(assets),'张有字形更新',out)
    finally:
        lock.close()


def install(vault,stage,job):
    payload=json.loads(job['payload'])
    if payload['sourceGeneration']!=job['parent'] or not re.fullmatch('[a-f0-9]{64}',payload['bundle']):
        raise ValueError('字形派生依据的图库版本无效')
    out=vault.root/'cache'/'cad-glyph-revisions'/job['parent']/payload['bundle']
    path=out/'report.json'
    if sha(path)!=payload['reportHash']:
        raise ValueError('字形核验清单已变化')
    report=read(path)
    if report['parent']!=job['parent'] or set(report['assets'])!=set(payload['affected']):
        raise ValueError('字形清单与待发布图纸不一致')
    for key,files in report['assets'].items():
        if not re.fullmatch('[a-zA-Z0-9_-]+',key):
            raise ValueError('图纸编号无效')
        for name,change in files.items():
            if name not in {'original.svg','chinese.svg'}:
                raise ValueError('字形产物名称无效')
            src=out/key/(name+'.patch.gz');target=stage/'output'/key/name
            published=target.read_bytes();patch=src.read_bytes()
            if hashlib.sha256(patch).hexdigest()!=change['patch'] or hashlib.sha256(published).hexdigest()!=change['before']:
                raise ValueError(f'{key}/{name} 发布前摘要不一致')
            edits=((a,b,part.encode('utf-8')) for a,b,part in json.loads(gzip.decompress(patch)))
            updated=apply_edits(published,edits)
            if hashlib.sha256(updated).hexdigest()!=change['after']:
                raise ValueError(f'{key}/{name} 派生矢量校验未通过')
            write(target,updated)
            if name=='chinese.svg':
                (target.parent/'中文图纸.pdf').unlink(missing_ok=True)


def restore(vault,stage,payload):
    target=vault.view(payload['target'])
    published=vault.view(payload['glyphRelease'])
    for key in payload['affected']:
        for name in ('chinese.svg','original.svg'):
            old=target/'output'/key/name
            new=published/'output'/key/name
            current=stage/'output'/key/name
            expected=sha(new)
            if sha(old)==expected:continue
            if sha(current)!=expected:raise ValueError(f'{key}/{name} 在字形发布后已被修改')
            write(current,old.read_bytes())
            if name=='chinese.svg':(current.parent/'中文图纸.pdf').unlink(missing_ok=True)


def rollback(vault,release,actor):
    with vault.transaction() as db:
        if vault.head()!=release:raise ValueError('当前版本不在该字形修订上')
        row=db.execute("SELECT parent,drawings FROM releases WHERE id=? AND kind='glyphs'",(release,)).fetchone()
        if not row:raise ValueError('未找到该字形修订')
        job=vault.enqueue('rollback',dict(id='r'+uuid.uuid4().hex,actor=actor,target=row['parent'],glyphRelease=release),json.loads(row['drawings']))
    print(job['id'])


def activate(vault,parent,actor):
    if vault.head()!=parent:raise ValueError('图库版本已变化，请重新准备后发布')
    out=bundle(vault,parent);report=read(out/'report.json')
    if report['parent']!=parent:raise ValueError('字形清单依据的父版本不一致')
    if not report['assets']:
        print('当前图库已包含这些字形');return
    with vault.transaction():
        if vault.head()!=parent:raise ValueError('图库版本已变化，请重新准备后发布')
        job=vault.enqueue('glyphs',dict(id='g'+uuid.uuid4().hex,actor=actor,sourceGeneration=parent,bundle=out.name,reportHash=sha(out/'report.json')),report['assets'])
    print(job['id'])


if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description='核对并准备既有图纸的 CAD 字形派生修订')
    parser.add_argument('vault',type=Path)
    parser.add_argument('--jobs',type=int,default=2,choices=range(1,9))
    action=parser.add_mutually_exclusive_group()
    action.add_argument('--rollback',metavar='GLYPH_RELEASE',help='回退当前字形修订，保留原始 CAD 和所有属性')
    action.add_argument('--activate',metavar='PREPARED_PARENT',help='在准备所依据的父版本上排队发布')
    parser.add_argument('--actor',default='本机维护')
    args=parser.parse_args()
    if not (args.vault/'workbench.sqlite3').is_file():parser.error('请指定已初始化的资料盘')
    vault=Vault(args.vault)
    if args.rollback:rollback(vault,args.rollback,args.actor)
    elif args.activate:activate(vault,args.activate,args.actor)
    else:prepare(vault,args.jobs)
