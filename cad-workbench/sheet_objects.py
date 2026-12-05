"""Resolve drawing selections by CAD instance. The cache never changes a published revision."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3

import ezdxf
import autoflow_objects as autoflow
import prp_fittings
from cad_symbol_geometry import flat, ring_bounds, visible_layer
from loose_symbols import circle_members, instrument_outline
from management import write_json
from prp_annotations import field_role,legend_notes

VERSION = 18
SIZE = r'(?:\d+(?: \d+/\d+|/\d+)?)["″＂”]'
VALVE_MARK = re.compile(rf'(?:{SIZE}\s*(?:[A-Z]{{1,3}}\d[A-Z0-9]{{1,8}}|[A-Z]\d+[A-Z]?-\d+[A-Z]+)?|FB|RB)', re.I)
FUNCTION = re.compile(r'(?:P[DIRTGSAC]+|T[IRESTCA]+|F[ITCSQAE]+|L[ITGACS]+|PCV|FCV|LCV|TCV|HS|XL|XA|UA|TW|FE|RO|FAL|FAH)(?:[- ]?\d{2,6}[A-Z]?)?', re.I)
NUMBER = re.compile(r'\d{2,6}[A-Z]?(?:/[A-Z])?', re.I)
VALVE_BLOCK = re.compile(r'^(?:V\d{3}|ABAV|ANGLEF|VPLUG|BALL|GATE|CHECK|VALVE)', re.I)
PRP_COMPACT = re.compile(rf'{SIZE}\s*([A-Z]{{1,3}}\d[A-Z][A-Z0-9]{{0,8}})',re.I)
INSTRUMENT_BLOCK = re.compile(r'^(?:IB\d+[A-Z]*|SDC-C|TAG_IN[12]|BUB_TB)$', re.I)


PIPE_NUMBER = re.compile(rf'{SIZE}\s*-\s*[A-Z][A-Z0-9]*-\d{{2,6}}(?:-\d+)?-[A-Z0-9]+(?:-[A-Z0-9]+)?', re.I)


def symbol_type(block):
    """Compare block-definition geometry with the check-valve drawing symbol."""
    if block is None or Counter(e.dxftype() for e in block) != {'LINE': 5, 'LWPOLYLINE': 1}:
        return None
    lines = [e for e in block if e.dxftype() == 'LINE']
    xs = [p.x for e in lines for p in (e.dxf.start, e.dxf.end)]
    ys = [p.y for e in lines for p in (e.dxf.start, e.dxf.end)]
    w, h = max(xs)-min(xs), max(ys)-min(ys)
    if w <= 0 or h <= 0 or not 2.4 < w/h < 2.6:
        return None
    def xy(p):
        return round((p[0]-min(xs))/w, 2), round((p[1]-min(ys))/h, 2)
    edges = {tuple(sorted((xy(e.dxf.start), xy(e.dxf.end)))) for e in lines}
    posts = {((x, 0), (x, 1)) for x in (0, .1, .9, 1)}
    arrow = next(e for e in block if e.dxftype() == 'LWPOLYLINE')
    if not flat(arrow):return None
    points = list(arrow.vertices_in_wcs())
    if (edges == posts | {((.1, 1), (.9, 0))} and len(points) == 2
            and xy(points[0]) == (.9, 0) and arrow[0][2] == 0 and arrow[0][3] > 0 and not arrow[0][4]):
        return '止回阀'
    return None


def endpoint_labels(document,meta,objects,valves,compact_types):
    """Recover offset TEXT only where the typed pipe end, body and printed extent agree."""
    from ezdxf import bbox
    claims=defaultdict(list)
    for label,obj in objects.items():
        if obj.get('labelRole')!='spec' or obj.get('sourceRole')!='XPI':continue
        text=obj['title']
        compact=PRP_COMPACT.fullmatch(text)
        if not compact or not (title:=compact_types.get(compact[1].upper())):continue
        record=meta[label]
        if len(record[1])!=1:continue
        ends=autoflow.pipe_ends(document,record,meta)
        raw=document.entitydb.get(label)
        if not ends or raw is None or raw.dxftype()!='TEXT':continue
        same=[]
        for handle,box in valves:
            if objects[handle]['title']!=title:continue
            x0,y0,x1,y1=box
            gap=.12*min(x1-x0,y1-y0)
            if any(x0-gap<=p.x<=x1+gap and y0-gap<=p.y<=y1+gap for p in ends):
                same.append((handle,box))
        if len(same)!=1:continue
        handle,(x0,y0,x1,y1)=same[0]
        if any(l.get('role')=='spec' for l in objects[handle]['labels']):continue
        angle=math.radians(raw.dxf.get('rotation',0))
        horizontal=abs(math.sin(angle))<.01
        if not horizontal and abs(math.cos(angle))>=.01:continue
        bounds=bbox.extents([raw])
        if not bounds.has_data:continue
        # The text must overlap the body along its writing axis. Allow at most
        # one character height of whitespace perpendicular to that axis.
        gapx=max(x0-bounds.extmax.x,bounds.extmin.x-x1,0)
        gapy=max(y0-bounds.extmax.y,bounds.extmin.y-y1,0)
        along,across=(gapx,gapy) if horizontal else (gapy,gapx)
        if along==0 and across<=raw.dxf.height:claims[handle].append((label,text))
    return claims


def index_drawing(data, document=None, compact_types=None):
    objects, labels, rings, leaders = {}, [], [], []
    split_instruments = defaultdict(list)
    shapes, outlines, owner, conflicts = {}, {}, {}, set()
    additional={};fittings={};gates={};untagged_gates=set();circle_blocks=set();marked_circles=set()
    excluded = {ref['handle'] for ref in data.get('references', [])}
    items = {item['handle']: item for item in data['items']}
    prp = data.get('platform')=='PRP'
    compact_types=compact_types or {}
    meta = autoflow.records(document,items,set()) if prp else {}
    if prp:
        # Published libraries can include an equipment tag that also fits a drawing-number pattern.
        for h in list(excluded):
            item=items.get(h,{})
            if (item.get('entity') in ('TEXT','MTEXT') and autoflow.EQUIPMENT_TAG.fullmatch(' '.join(item.get('texts',())).strip())
                    and autoflow.equipment_body(h,meta.get)):
                excluded.remove(h)
            else:meta.pop(h,None)
    def source_role(handle):
        return meta[handle][0] if handle in meta else ''
    def add(item, kind, title, evidence):
        handle = item['handle']
        objects[handle] = dict(kind=kind, title=title, evidence=evidence, members=[handle], labels=[])
    def attach(handle, member):
        owner[member] = handle
        if member != handle:
            objects[handle]['members'].append(member)

    for item in data['items']:
        handle, entity = item['handle'], item['entity']
        if handle in excluded:
            continue
        cad = document.entitydb.get(handle) if document is not None else None
        block = item.get('block', '')
        text = ' '.join(item.get('texts', [])).strip()
        if entity == 'INSERT' and item.get('box'):
            keys = {a['key'] for a in item.get('attributes', [])}
            if (cad is not None and cad.dxftype() == 'INSERT' and cad.mcount == 1
                    and block.upper() in ('TAG_IN1','TAG_IN2','BUB_TB','BOX_TB') and visible_layer(document,cad)):
                placement = tuple(round(v,8) for v in cad.matrix44())
                split_instruments[placement].append((handle, block.upper(), item.get('tag'), text))
            if block not in shapes:
                definition = document.blocks.get(block) if document is not None else None
                shapes[block] = symbol_type(definition)
                outlines[block] = instrument_outline(definition)
                additional[block]=autoflow.additional_valve(definition) if prp else None
                fittings[block]=prp_fittings.fitting(definition) if prp else None
                gates[block]=prp and prp_fittings.flanged_gate(definition)
                if prp and autoflow.marked_circle(definition):circle_blocks.add(block)
            shape = shapes[block]
            native = autoflow.symbol(block,source_role(handle)) if prp else None
            role=source_role(handle)
            fitting=fittings[block]
            if block in circle_blocks and role=='VLV':marked_circles.add(handle)
            reference=autoflow.flag_reference(document,cad,items,excluded) if role=='PFL' else None
            if reference:
                add(item,'跨图接口',' '.join(items[reference]['texts']).strip(),'AutoFLOW PFL 接口与 XPF 图号文字双向互指')
                objects[handle]['referenceHandle']=reference
            elif gates[block] and role in ('','VLV'):
                add(item,'阀门','闸阀','原块 VAVLE G F 的两个法兰和闭合空心阀体与盖章闸阀图形一致')
                untagged_gates.add(handle)
            elif fitting and (role==fitting[0] or (not role and block.upper() in ('CONR-C','SPACER1-C','WEC-C'))):
                add(item,'管件',fitting[1],'盖章管件图形、CAD 块 '+block+('、源角色 '+role if role else ''))
            elif additional[block] and role==('VL3' if block.upper()=='CTWV-C' else 'VLV'):
                title,evidence=additional[block]
                add(item,'阀门',title,evidence+'；AutoFLOW '+role+'，CAD 块 '+block)
            elif native:
                kind,title=native
                add(item,kind,title,'AutoFLOW 源角色 '+source_role(handle)+'，CAD 块 '+block if source_role(handle) else 'CAD 阀门块 '+block)
                if kind=='仪表': rings.append((item,item['box']))
            elif shape or VALVE_BLOCK.match(block) or keys & {'VTAG','VA_TAG','PSV_TAG'}:
                title = shape or ('球阀' if block.upper() == 'ABAV3-C' else '阀门')
                add(item, '阀门', title, '块几何与止回阀图例一致' if shape else 'CAD 阀门块定义或属性')
            elif INSTRUMENT_BLOCK.match(block) or keys & {'IN_TAG','IN_NUM','FNC','LOOP'}:
                add(item, '仪表', item.get('tag') or '仪表', 'CAD 仪表块定义或属性')
                rings.append((item, item['box']))
            elif not text and not item.get('tag') and not keys:
                add(item, 'CAD 符号', '未判型符号', '同一 CAD 块实例，类型待核对')
                if outlines[block]:
                    rings.append((item,item['box']))
        elif entity == 'CIRCLE' and cad is not None:
            box = ring_bounds(cad,data.get('extents'))
            if box and visible_layer(document,cad):
                rings.append((item,box))
        elif entity == 'LEADER' and cad is not None and len(cad.vertices) >= 2:
            leaders.append((cad.vertices[0], cad.vertices[-1]))
        elif entity in ('TEXT','MTEXT') and item.get('xy') and text:
            if PIPE_NUMBER.fullmatch(text):
                add(item, '管线标注', text, '完整 CAD 管线编号')
                continue
            mark = VALVE_MARK.fullmatch(text)
            if mark or FUNCTION.fullmatch(text) or NUMBER.fullmatch(text):
                angle = cad.dxf.get('rotation', 0) if cad is not None and entity == 'TEXT' else (
                    cad.get_rotation() if cad is not None else 0)
                labels.append((handle, text, item['xy'], math.radians(angle), bool(mark)))

    if meta:
        autoflow.apply_links(meta,items,objects,owner,conflicts,marked_circles)
    # Only an enclosed function and one loop number can identify a loose instrument bubble.
    ring_claims = defaultdict(list)
    for item, box in rings:
        if item['handle'] in owner or objects.get(item['handle'],{}).get('tag'):
            continue
        x0,y0,x1,y1 = box
        rx,ry = (x1-x0)/2,(y1-y0)/2
        if min(rx,ry) <= 0 or max(rx,ry) > min(rx,ry)*1.5:
            continue
        inside = [l for l in labels if not l[4] and l[0] not in owner and l[0] not in meta and
                  ((l[2][0]-x0-rx)/rx)**2 + ((l[2][1]-y0-ry)/ry)**2 < .90]
        functions = [l for l in inside if FUNCTION.fullmatch(l[1])]
        numbers = [l for l in inside if NUMBER.fullmatch(l[1])]
        if len(functions) != 1 or len(numbers) > 1:
            continue
        f = functions[0]
        if not re.search(r'\d', f[1]) and len(numbers) != 1:
            continue
        tag = f[1] if re.search(r'\d', f[1]) else f[1]+'-'+numbers[0][1]
        ring_claims[f[0]].append((item, inside, tag))
    for claims in ring_claims.values():
        # Prefer an actual insert over a coincident loose circle.
        inserts = [c for c in claims if c[0]['entity']=='INSERT']
        if len(inserts or claims) != 1:
            conflicts.update(l[0] for _, inside, _ in claims for l in inside)
            continue
        item, inside, tag = (inserts or claims)[0]
        handle = item['handle']
        if objects.get(handle,{}).get('kind')!='仪表':
            add(item, '仪表', tag, '仪表圆内的功能代号与回路号')
        objects[handle]['title'] = item.get('tag') or tag
        for label, text, *_ in inside:
            attach(handle, label)
            objects[handle]['labels'].append(dict(handle=label,text=text))
    # Legacy symbols put the tag, remaining circle arcs and optional box in
    # separate inserts with the same transform. Keep the tag as the selectable object.
    for group in split_instruments.values():
        tagged = [h for h,name,tag,_ in group if name in ('TAG_IN1','TAG_IN2') and tag
                  and h not in owner and objects.get(h,{}).get('kind') == '仪表']
        if len(tagged) != 1:
            continue
        for outline_name in ('BUB_TB','BOX_TB'):
            members = [h for h,name,tag,text in group
                       if name == outline_name and not tag and not text and h not in owner]
            if len(members) == 1:
                member = members[0]
                attach(tagged[0],member)
                objects.pop(member,None)
    valves = [(i['handle'], i['box']) for i in data['items'] if objects.get(i['handle'], {}).get('kind')=='阀门']
    if document is not None:
        instruments = {h for h,o in objects.items() if o['kind']=='仪表'}
        loose, frames = circle_members(document, rings, items.keys()-excluded, instruments)
        for handle,(members,box) in loose.items():
            add(items[handle], '阀门', '球阀', '独立中心圆、两侧阀体轮廓与球阀符号吻合')
            valves.append((handle,box))
            for member in sorted(members):
                attach(handle,member)
        for handle,members in frames.items():
            for member in sorted(members):
                attach(handle,member)
    suggestions = {}
    for label,text,(x,y),angle,is_mark in labels:
        if not is_mark or label in owner:
            continue
        source=source_role(label)
        if source and source!='XPI':
            # Source fields with unresolved or contradictory targets stay standalone.
            continue
        # A bare XPI size is a pipe field. A valve-looking compact label
        # attached to a pipe may be used only at a matching valve on that pipe.
        compact=PRP_COMPACT.fullmatch(text) if prp else None
        if source=='XPI' and not compact:
            continue
        if compact and compact[1].upper() not in compact_types:
            add(items[label],'原图标注',text,'本地图例缺少完整规格的阀型对照，归属待核对')
            continue
        ends=autoflow.pipe_ends(document,meta[label],meta) if source=='XPI' else None
        missing_pipe=ends==[] and not (meta[label][1] & items.keys())
        if missing_pipe: ends=None
        candidates = []
        nearby = []
        for handle,(x0,y0,x1,y1) in valves:
            if handle in untagged_gates and not source:continue
            width,height = x1-x0,y1-y0
            if min(width,height) <= 0:
                continue
            if ends is not None:
                gap=min(width,height)*.12
                if not any(x0-gap<=p[0]<=x1+gap and y0-gap<=p[1]<=y1+gap for p in ends):
                    continue
            dx,dy = x-(x0+x1)/2,y-(y0+y1)/2
            c,s = math.cos(angle),math.sin(angle)
            along = abs(dx*c+dy*s)/max(abs(c)*width+abs(s)*height,1e-9)
            across = abs(-dx*s+dy*c)/max(abs(s)*width+abs(c)*height,1e-9)
            if missing_pipe:
                distance=math.hypot(dx,dy)/max(width,height)
                if distance<=1.5 and along<=.85 and objects[handle]['title']==compact_types.get(compact[1].upper()):
                    nearby.append((math.hypot(dx,dy),handle))
                if along>.45 or across>1.8 or distance>.8:
                    continue
            if along <= .72 and across <= 2.25:
                candidates.append((along*2+across*.25,handle))
            elif any(x0<=tip[0]<=x1 and y0<=tip[1]<=y1 and
                     math.hypot(end[0]-x,end[1]-y)<min(width,height) for tip,end in leaders):
                candidates.append((0,handle))
        candidates.sort()
        if not candidates:
            continue
        if len(candidates)>1 and candidates[1][0]-candidates[0][0] < .28:
            conflicts.add(label)
            continue
        handle = candidates[0][1]
        if compact and objects[handle]['title']!=compact_types.get(compact[1].upper()):
            conflicts.add(label)
            continue
        if missing_pipe:
            # Several identical valves can stand less than one symbol width
            # apart. Proximity can suggest what to inspect, never ownership.
            reason='邻近同型阀块，源管段句柄失效'
            add(items[label],'原图标注',text,'源管段句柄失效，阀门归属待核对')
            suggestions[label]=[dict(handle=other,association=reason) for _,other in sorted(nearby)]
            continue
        attach(handle,label)
        annotation=dict(handle=label,text=text)
        if prp: annotation.update(role='spec',association='源管段端点与图面位置' if ends is not None else '图面位置')
        objects[handle]['labels'].append(annotation)
    if prp:
        for label,text,(x,y),angle,is_mark in labels:
            if not is_mark or label in owner or label in objects:continue
            compact=PRP_COMPACT.fullmatch(text)
            if not compact:continue
            add(items[label],'原图标注',text,'原图阀门规格，所属阀体待核对')
            objects[label].update(sourceRole=source_role(label) or items[label]['entity'],labelRole='spec')
            # A matching body near the text is a review target even when the
            # stored pipe points elsewhere. Keep those suggestions off the body.
            title=compact_types.get(compact[1].upper())
            nearby=[]
            for handle,(x0,y0,x1,y1) in valves:
                if objects[handle]['title']!=title:continue
                distance=math.hypot(x-(x0+x1)/2,y-(y0+y1)/2)
                if distance<=1.25*max(x1-x0,y1-y0):
                    nearby.append((distance,handle))
            if nearby:
                suggestions[label]=[dict(handle=h,association='邻近同型阀块，尚无一致的归属依据')
                                    for _,h in sorted(nearby)]
        for handle,entries in endpoint_labels(document,meta,objects,valves,compact_types).items():
            for label,text in entries:
                if len(entries)>1 or label in conflicts:
                    suggestions[label]=[dict(handle=handle,association='源端点与文字范围相符，存在竞争标注')]
                    continue
                objects.pop(label)
                suggestions.pop(label,None)
                attach(handle,label)
                objects[handle]['labels'].append(dict(handle=label,text=text,role='spec',sourceRole='XPI',
                                                      association='源管段端点与图面位置'))
    # An original typed valve field is independently selectable even when its
    # original pointer was lost or a copied entity still points at a remote valve.
    for h,(role,peers,_) in meta.items():
        if h in owner or role not in ('XVS','XVC','XVT') or items[h]['entity'] not in ('TEXT','MTEXT'):
            continue
        raw=' '.join(items[h].get('texts',[])).strip()
        if not raw:continue
        reason='原 CAD 阀门字段未获双向归属确认' if peers else '原 CAD 阀门字段缺少有效的所属句柄'
        add(items[h],'原图标注',raw,reason)
        objects[h].update(sourceRole=role,labelRole=autoflow.FIELDS[role])
    result=dict(version=VERSION,objects=objects,owners=owner,ambiguous=sorted(conflicts),candidates=suggestions)
    if prp:
        for h,item in items.items():
            if h in owner or h in objects or h in excluded or item['entity'] not in ('TEXT','MTEXT'):continue
            raw=' '.join(item.get('texts',[])).strip()
            role=field_role(raw)
            if role:
                kind='仪表参数标注' if role=='instrumentParameter' else '原图标注'
                add(item,kind,raw,'独立 CAD 原文，未获所属设备的有效句柄')
                objects[h].update(sourceRole=source_role(h) or item['entity'],labelRole=role)
        result['legendNotes']=legend_notes(data['items'],document)
    return result


from functools import lru_cache


@lru_cache(maxsize=8)
def _project_types(path,signature):
    rows=json.loads(path.read_bytes()).get('platforms',{}).get('PRP',{}).get('compact',{})
    verified={code:row['types'][0] for code,row in rows.items() if len(row.get('types',[]))==1
              and (example:=row.get('typeExample')) and example.get('handle') and example.get('drawing')}
    key=hashlib.sha256(json.dumps(verified,sort_keys=True).encode()).hexdigest()
    return verified,key


def project_types(vault,platform):
    from project_legends import asset_signature
    if not vault or platform!='PRP':return {},''
    path=Path(vault)/'legends/catalog.json'
    try:stat=path.stat()
    except FileNotFoundError:return {},''
    return _project_types(path,asset_signature(stat))


def load_index(data, base, record, vault, digest, project=None):
    import index_cache
    cache = Path(vault)/'cache'/f'cad-objects-v{VERSION}'/(digest+'.json') if vault and digest else None
    types,legend_key=project if project is not None else project_types(vault,data.get('platform'))
    cached=index_cache.read(cache,legend_key)
    if cached is not None:return cached
    with index_cache.building(cache):
        cached=index_cache.read(cache,legend_key)
        if cached is not None:return cached
        source = record.get('workingDxf') or record.get('dxf')
        try:
            doc = ezdxf.readfile(base/source) if source else None
        except (OSError, ezdxf.DXFError):
            doc = None
        index = index_drawing(data, doc, types)
        if legend_key:index['legendKey']=legend_key
        if cache and doc is not None and legend_key==project_types(vault,data.get('platform'))[1]:
            write_json(cache,index)
        return index


def scan(vault):
    with sqlite3.connect(vault.resolve().joinpath('workbench.sqlite3').as_uri()+'?mode=ro',uri=True) as db:
        generation = db.execute('SELECT generation FROM head').fetchone()[0]
    base = vault/'revisions'/generation/'library'
    records = json.loads((base/'data/manifest.json').read_bytes())
    counts = Counter()
    for record in records:
        raw = (base/'output'/record['id']/'drawing.json').read_bytes()
        data = json.loads(raw)
        idx = load_index(data,base,record,vault,hashlib.sha256(raw).hexdigest())
        counts.update(obj['kind'] for obj in idx['objects'].values())
        counts['独立文字'] += sum(i['entity'] in ('TEXT','MTEXT') and i['handle'] not in idx['owners'] for i in data['items'])
        counts['归属冲突'] += len(idx['ambiguous'])
        counts['关联标注'] += sum(len(obj['labels']) for obj in idx['objects'].values())
    print(len(records),'张图纸',dict(counts))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='为当前发布版本增量建立可重建的图元归属索引')
    parser.add_argument('vault',type=Path)
    scan(parser.parse_args().vault)
