"""Recover planar CAD annotations in existing immutable drawing generations."""
import argparse
import collections
import concurrent.futures
import gzip
import hashlib
import json
import math
import re
import sys
import uuid
from pathlib import Path

from cad_glyph_revision import BASE, read, write
from vault import Vault, sha

ASSETS = ('drawing.json', 'original.svg', 'chinese.svg')
sys.path.insert(0,str(BASE/'scripts'))


def encoded(data):
    return json.dumps(data,ensure_ascii=False,separators=(',',':')).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def bundle(vault, parent):
    import ezdxf
    from cad_runtime import drawing_font
    sources = [Path(__file__), BASE/'scripts/build.py', BASE/'cad_glyphs.py', BASE/'cad_plane_vectors.py', Path(drawing_font())]
    signature = [ezdxf.__version__, *(sha(path) for path in sources)]
    return vault.root/'cache'/'cad-plane-revisions'/parent/digest(encoded(signature))


def planar_texts(doc):
    result={}
    for entity in doc.modelspace().query('TEXT MTEXT'):
        normal=entity.dxf.get('extrusion')
        if normal is not None and normal.z and max(abs(normal.x),abs(normal.y))<=abs(normal.z)*1e-12:
            if normal.z<0 or normal.x or normal.y:
                result[entity.dxf.handle]=entity
    return result


def update_coordinates(data,entities,matrix):
    """Only unboxed, untagged, standalone text is eligible for a compatible revision."""
    from build import point
    items={row['handle']:row for row in data['items']}
    texts=collections.defaultdict(list)
    for row in data['texts']:
        texts[row['handle']].append(row)
    referenced={row['handle'] for name in ('equipment','references') for row in data.get(name,[])}
    changes={}
    for handle,entity in entities.items():
        if entity.dxftype()!='TEXT':
            continue  # DXF MTEXT insertion already uses world coordinates.
        item=items.get(handle)
        if not item or item['entity']!='TEXT':
            raise ValueError(f'{handle} 缺少对应的 CAD 文字索引')
        world=point(entity)
        target=[world.x,world.y]
        local=list(entity.get_placement()[1])[:2]
        if math.dist(target,local)<1e-9:
            continue
        rows=texts.get(handle,[])
        # Tagged text uses the world-space bounding box center for its click target.
        # Its printed-text record still uses the alignment point. Stop if a legacy
        # catalog link or tagged item needs a coordinated re-index outside this repair.
        if item.get('tag') or item.get('box') or handle in referenced:
            if any(math.dist(row['xy'],target)>1e-7 for row in rows):
                raise ValueError(f'{handle} 带有工程位号或跨图引用，需连同目录重新生成')
            continue
        if all(math.dist(row['xy'],target)<1e-7 for row in (item,*rows)):
            continue
        if any(math.dist(row['xy'],local)>1e-7 for row in (item,*rows)):
            raise ValueError(f'{handle} 已发布坐标与 CAD 对齐点不一致')
        expected=list(matrix.transform((*local,0)))[:2]
        if math.dist(expected,item['position'])>0.1:
            raise ValueError(f'{handle} 已发布图幅变换与原图不一致')
        item['xy']=target
        item['position']=list(matrix.transform((*target,0)))[:2]
        for row in rows:
            row['xy']=target
        changes[handle]={'from':local,'to':target,'position':item['position']}
    return changes


def prepare_sheet(args):
    import build
    from cad_glyphs import display_fonts
    from cad_plane_vectors import corrected_svg
    from cad_runtime import drawing_font
    stage,out,record=args
    key=record['id']
    folder=stage/'output'/key
    destination=out/key
    stamp=destination/'verified.json'
    if stamp.is_file():
        result=read(stamp)
        if all(sha(folder/name)==change['before'] and sha(destination/(name+'.gz'))==change['compressed']
               for name,change in result['assets'].items()):
            return key,result
    original,_=build.read_source(stage/record['dxf'])
    original_texts=planar_texts(original)
    working=original
    if record.get('workingDxf'):
        working,_=build.read_source(stage/record['workingDxf'])
    working_texts=planar_texts(working) if working is not original else original_texts
    result={'coordinates':{},'assets':{}}

    def save(name,before,after,handles):
        if before==after:return
        compressed=gzip.compress(after,compresslevel=1,mtime=0)
        write(destination/(name+'.gz'),compressed)
        result['assets'][name]=dict(before=digest(before),after=digest(after),compressed=digest(compressed),handles=sorted(handles))

    if original_texts or working_texts:
        before=(folder/'drawing.json').read_bytes()
        data=json.loads(before)
        extents=data['extents']
        root,matrix=build.render_vectors(working,extents,handles=set())
        if [float(x) for x in root.get('viewBox').split()]!=data['viewBox']:
            raise ValueError(f'{key} CAD 文字定位坐标系不一致')
        result['coordinates']=update_coordinates(data,working_texts,matrix)
        if result['coordinates']:
            save('drawing.json',before,encoded(data),result['coordinates'])
        display_fonts(original,drawing_font())
        for variant,doc,entities in [('original',original,original_texts),('chinese',None,working_texts)]:
            if not entities:continue
            if doc is None:
                doc,_=build.read_source(folder/'中文图纸.dxf')
                display_fonts(doc,drawing_font())
                doc.glyph_missing_slots.update(original.glyph_missing_slots)
            name=variant+'.svg'
            published=(folder/name).read_bytes()
            after,handles=corrected_svg(doc,extents,published,set(entities))
            save(name,published,after,handles)
    write(stamp,encoded(result))
    return key,result


def prepare(vault,jobs):
    from service_lock import acquire
    parent=vault.head()
    stage=vault.view(parent)
    out=bundle(vault,parent)
    out.mkdir(parents=True,exist_ok=True)
    lock=acquire(out/'.prepare.lock')
    try:
        records=read(stage/'data/manifest.json')
        assets={}
        with concurrent.futures.ProcessPoolExecutor(max_workers=jobs) as pool:
            for n,(key,change) in enumerate(pool.map(prepare_sheet,((stage,out,r) for r in records)),1):
                if change['assets']:assets[key]=change
                if n%25==0:print(f'{n}/{len(records)} 张图已核对',flush=True)
        write(out/'report.json',encoded(dict(parent=parent,drawings=assets)))
        print(parent,len(assets),'张有平面文字修订',out)
    finally:
        lock.close()


def record_aliases(vault,parent,stage,changed):
    """Position-only text corrections leave the reviewed physical model geometry intact."""
    from assembly_identity import IDENTITIES,known
    validators=read(parent/'data/validators.json')
    rows=known(vault,parent,validators)
    for key in changed:
        old=validators[key+'/drawing.json']
        current=sha(stage/'output'/key/'drawing.json')
        original=rows.get(key,[old,old])[1]
        if current==original:
            rows.pop(key,None)
        else:
            rows[key]=[current,original]
    write(stage/'data'/IDENTITIES,encoded(rows))


def install(vault,stage,job):
    payload=json.loads(job['payload'])
    parent=vault.view(job['parent'])
    if payload['sourceGeneration']!=job['parent'] or not re.fullmatch('[a-f0-9]{64}',payload['bundle']):
        raise ValueError('平面文字修订的源版本无效')
    out=vault.root/'cache'/'cad-plane-revisions'/job['parent']/payload['bundle']
    if sha(out/'report.json')!=payload['reportHash']:
        raise ValueError('平面文字核验清单已变化')
    report=read(out/'report.json')
    if report['parent']!=job['parent'] or set(report['drawings'])!=set(payload['affected']):
        raise ValueError('平面文字核验依据与待发布图纸不一致')
    changed=[]
    for key,entry in report['drawings'].items():
        if not re.fullmatch('[a-zA-Z0-9_-]+',key):raise ValueError('图纸编号无效')
        for name,change in entry['assets'].items():
            if name not in ASSETS:raise ValueError('平面文字派生文件名称无效')
            target=stage/'output'/key/name
            packed=(out/key/(name+'.gz')).read_bytes()
            if sha(target)!=change['before'] or digest(packed)!=change['compressed']:
                raise ValueError(f'{key}/{name} 发布前摘要不一致')
            after=gzip.decompress(packed)
            if digest(after)!=change['after']:raise ValueError(f'{key}/{name} 修订后摘要不一致')
            if name=='drawing.json':
                # Independently prove that no other geometry, identity, raw label, CAD
                # property or reference changed before carrying a reviewed model alias.
                expected=read(target)
                proof=entry['coordinates']
                for row in expected['items']:
                    if row['handle'] in proof:
                        point=proof[row['handle']]
                        if row['entity']!='TEXT' or row.get('tag') or row.get('box') or math.dist(row['xy'],point['from'])>1e-7:
                            raise ValueError(f'{key} 原图元无法核对')
                        row.update(xy=point['to'],position=point['position'])
                for text in expected['texts']:
                    if text['handle'] in proof:text['xy']=proof[text['handle']]['to']
                if expected!=json.loads(after):raise ValueError(f'{key} 修订涉及标注坐标以外的数据')
                changed.append(key)
            write(target,after)
            if name=='chinese.svg':(target.parent/'中文图纸.pdf').unlink(missing_ok=True)
    if changed:record_aliases(vault,parent,stage,changed)


def restore(vault,stage,payload,current_parent):
    target=vault.view(payload['target'])
    published=vault.view(payload['planeRelease'])
    changed=[]
    for key in payload['affected']:
        for name in ASSETS:
            old=target/'output'/key/name
            new=published/'output'/key/name
            current=stage/'output'/key/name
            if sha(old)==sha(new):continue
            if sha(current)!=sha(new):raise ValueError(f'{key}/{name} 在平面文字修订后已变化')
            write(current,old.read_bytes())
            if name=='chinese.svg':(current.parent/'中文图纸.pdf').unlink(missing_ok=True)
            if name=='drawing.json':changed.append(key)
    if changed:record_aliases(vault,vault.view(current_parent),stage,changed)


def activate(vault,parent,actor):
    if vault.head()!=parent:raise ValueError('图库已变化，请重新核对')
    out=bundle(vault,parent)
    report=read(out/'report.json')
    if report['parent']!=parent:raise ValueError('修订清单父版本无效')
    if not report['drawings']:return
    with vault.transaction():
        if vault.head()!=parent:raise ValueError('图库已变化，请重新核对')
        job=vault.enqueue('plane',dict(id='p'+uuid.uuid4().hex,actor=actor,sourceGeneration=parent,
                          bundle=out.name,reportHash=sha(out/'report.json')),report['drawings'])
    print(job['id'])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description='从原始 CAD 核对二维文字的世界坐标与可见矢量')
    parser.add_argument('vault',type=Path)
    parser.add_argument('--jobs',type=int,default=2,choices=range(1,9))
    parser.add_argument('--activate',metavar='PREPARED_PARENT')
    parser.add_argument('--actor',default='本机维护')
    args=parser.parse_args()
    if not (args.vault/'workbench.sqlite3').is_file():parser.error('请指定已初始化的资料盘')
    vault=Vault(args.vault)
    if args.activate:activate(vault,args.activate,args.actor)
    else:prepare(vault,args.jobs)
