"""Read typed AutoFLOW references from the PRP DWGs, within their original drawing."""
from collections import defaultdict
from functools import lru_cache
import re
from prp_annotations import field_role


# This catalogue uses the block families observed with these native entity roles.
# VLV also includes strainers and sampling components. The role alone is insufficient.
MANUAL = {'ABAV': '球阀', 'AGLV': '截止阀', 'ACHV': '止回阀', 'AGAV': '闸阀',
          'BBUV': '蝶阀', 'BNEV': '针阀'}
CONTROL = {'ASDV': '开关阀', 'ACOV': '控制阀', 'APCV': '压力控制阀', 'BBUV': '蝶阀'}
FIELDS = {'XVS':'spec', 'XVC':'state', 'XVT':'note',
          'XIT':'function', 'XIL':'loop', 'XIS':'suffix', 'XIA':'note',
          'XSS':'spec', 'XSP':'note', 'XIP':'note'}
INSTRUMENT_ROLES = {'INS','ILB','IC3','IFE','ICD'}
COMPONENTS = {'VLV','ICV','IRA',*INSTRUMENT_ROLES}
TAG = re.compile(r'[A-Z]{1,8}',re.I)
LOOP = re.compile(r'\d{2,6}[A-Z]?(?:/[A-Z])?',re.I)
SUFFIX = re.compile(r'[A-Z]{1,2}(?:/[A-Z])?',re.I)
EQUIPMENT_TAG = re.compile(r'[A-Z]{2,6}-[A-Z]{1,8}-\d{2,6}[A-Z]?(?:/[A-Z])?',re.I)


def source_record(entity):
    if entity is None or not entity.xdata:return None
    for app,tags in entity.xdata.data.items():
        if not app.upper().startswith('JB-AFLOW') or len(tags)<2 or tags[1].code!=1000:
            continue
        # Braced groups may contain unrelated handles. Only top-level peers identify a component.
        depth=0;peers=set()
        for code,value in tags[2:]:
            if code==1002:depth+=1 if value=='{' else -1
            elif code==1005 and not depth and value!='0':peers.add(value.upper())
        return tags[1].value,peers,app
    return None


def checked_record(entity):
    """Read a single well-formed AutoFLOW application and its top-level peers."""
    if entity is None or not entity.xdata:
        return None
    apps = [a for a in entity.xdata.data if a.upper().startswith('JB-AFLOW')]
    if len(apps) != 1:
        return None
    depth, handles = 0, set()
    for code, value in entity.xdata.data[apps[0]]:
        if code == 1002:
            if value not in ('{', '}'):
                return None
            depth += 1 if value == '{' else -1
            if depth < 0:
                return None
        elif code == 1005 and not depth:
            handles.add(value)
    record = None if depth else source_record(entity)
    if record:
        role = record[0]
        if (role in ('XPI', 'XPF') and len(handles) != 1) or (role == 'PFL' and '0' in handles):
            return role, set(), record[2]
    return record


def flag_reference(document, flag, items, references):
    """An AutoFLOW cross-sheet flag and its printed reference must identify each other."""
    if flag is None or not re.fullmatch(r'S?FLAG[12]?-(?:IN|OUT)-C', flag.dxf.name, re.I):
        return None
    flag_record = checked_record(flag)
    if not flag_record or flag_record[0] != 'PFL':
        return None
    labels = flag_record[1] & references
    if len(labels) != 1:
        return None
    # Some flags also own a FROM/TO description. Its distinct native role must
    # be confirmed before treating the remaining XPF field as the sole drawing link.
    for peer in flag_record[1] - labels:
        note = document.entitydb.get(peer)
        if (note is None or note.dxf.owner != flag.dxf.owner
                or checked_record(note) != ('XNE', {flag.dxf.handle}, flag_record[2])):
            return None
    label = next(iter(labels))
    item = items.get(label)
    if not item or item['entity'] not in ('TEXT', 'MTEXT'):
        return None
    field = document.entitydb.get(label)
    if field is None or field.dxftype() != item['entity'] or field.dxf.owner != flag.dxf.owner:
        return None
    if checked_record(field) != ('XPF', {flag.dxf.handle}, flag_record[2]):
        return None
    text = field.plain_text().strip()
    if not text or not any(text == value.strip() for value in item.get('texts', ())):
        return None
    return label


def records(document,items,excluded):
    if document is None:return {}
    return {h:r for h in items if h not in excluded and (r:=source_record(document.entitydb.get(h)))}


def equipment_body(handle,get):
    record=get(handle)
    if not record or record[0]!='XEQ':return None
    def reciprocal(h,row,roles):
        return {p for p in row[1] if (peer:=get(p)) and peer[0] in roles and peer[2]==row[2] and h in peer[1]}
    bodies=reciprocal(handle,record,{'EQU','EQV'})
    if len(bodies)!=1:return None
    body=next(iter(bodies))
    return body if reciprocal(body,get(body),{'XEQ'})=={handle} else None


def equipment_references(base,record,fields):
    """Exclude an auto-generated drawing link only if the original equipment record owns its text."""
    if record.get('platform')!='PRP':return frozenset()
    candidates=tuple((h,raw.strip()) for h,raw in fields if EQUIPMENT_TAG.fullmatch(raw.strip()))
    source=record.get('workingDxf') or record.get('dxf')
    if not candidates or not source:return frozenset()
    path=base/source
    try:stat=path.stat()
    except OSError:return frozenset()
    return _equipment_references(path,(stat.st_ino,stat.st_size,stat.st_mtime_ns,stat.st_ctime_ns),candidates)


@lru_cache(maxsize=96)
def _equipment_references(path,signature,candidates):
    import ezdxf
    try:doc=ezdxf.readfile(path)
    except (OSError,ezdxf.DXFError,UnicodeError):return frozenset()
    def entity(h):return doc.entitydb.get(h)
    def record(h):return source_record(entity(h))
    result=set()
    for h,raw in candidates:
        label=entity(h)
        if label is None or label.dxftype() not in ('TEXT','MTEXT') or label.plain_text().strip()!=raw:continue
        body=equipment_body(h,record)
        if body and entity(body).dxftype()=='INSERT' and label.dxf.owner==entity(body).dxf.owner:result.add(h)
    return frozenset(result)


def symbol(block, role):
    match = re.fullmatch(r'([A-Z]+)\d*-C',block.upper())
    family = match[1] if match else ''
    if family in MANUAL and role in ('VLV',''):
        return '阀门',MANUAL[family]
    if family in CONTROL and role=='ICV':
        return '阀门',CONTROL[family]
    if family=='APSV' and role=='IRA':
        return '阀门','安全阀'
    if family=='RDISK' and role=='ICV':
        return '保护元件','爆破片'
    if role in INSTRUMENT_ROLES:
        return '仪表','仪表'
    return None


def apply_links(meta, items, objects, owners, ambiguous, marked_circles=()):
    """Resolve only matching, reciprocal source handles in the same application."""
    def linked(handle, roles):
        _,peers,app=meta[handle]
        return {p for p in peers if p in meta and meta[p][0] in roles
                and meta[p][2]==app and handle in meta[p][1]}

    def attach(handle, member):
        if member not in owners:
            owners[member]=handle
            objects[handle]['members'].append(member)

    # Printed equipment numbers may be separate TEXT entities alongside the symbol.
    # Preserve the prefix and reject conflicting labels or multiple symbol targets.
    for handle,(role,_,_) in meta.items():
        if role!='XEQ' or items[handle]['entity'] not in ('TEXT','MTEXT'):continue
        body=equipment_body(handle,meta.get)
        if not body or items[body]['entity']!='INSERT' or not items[body].get('box'):continue
        tag=' '.join(items[handle].get('texts',())).strip()
        if not EQUIPMENT_TAG.fullmatch(tag) or body in objects and objects[body]['kind']!='CAD 符号':continue
        objects[body]=dict(kind='设备',title=tag,tag=tag,evidence='AutoFLOW 设备符号和位号文字含相互引用的源句柄',members=[body],labels=[])
        attach(body,handle)
        objects[body]['labels'].append(dict(handle=handle,text=tag,role='tag',sourceRole='XEQ',association='CAD 双向句柄'))

    # An instrument label balloon is a drawing element of its physical valve
    # or instrument. Standalone instrument symbols retain their own identities.
    for bubble,(role,_,_) in meta.items():
        if role!='ILB' or bubble not in objects:
            continue
        candidates={h for h in linked(bubble,COMPONENTS-{'ILB'}) if h in objects}
        # Bubbles can also reference process instruments in the same loop.
        # A leader referencing both ends distinguishes the physical body.
        endpoints={p for leader in linked(bubble,{'ILL'}) for p in linked(leader,COMPONENTS-{'ILB'})}
        if candidates & endpoints:
            candidates &= endpoints
        if len(candidates)!=1:
            if candidates: ambiguous.add(bubble)
            continue
        body=candidates.pop()
        if objects[body]['kind'] not in ('阀门','仪表','保护元件'):
            continue
        del objects[bubble]
        attach(body,bubble)

    for handle,(role,_,_) in meta.items():
        if role in ('ILL','IHW'):
            candidates={owners.get(p,p) for p in linked(handle,COMPONENTS)}
            candidates={p for p in candidates if p in objects and objects[p]['kind'] in ('阀门','仪表','保护元件')}
            if len(candidates)==1:
                objects.pop(handle,None)
                attach(candidates.pop(),handle)
            continue
        if role=='XRI' and items[handle]['entity'] in ('TEXT','MTEXT'):
            parents={p for p in linked(handle,{'RDC'}) if objects.get(p,{}).get('kind')=='管件'}
            raw=' '.join(items[handle].get('texts',[])).strip()
            if len(parents)==1 and raw:
                body=parents.pop()
                attach(body,handle)
                objects[body]['labels'].append(dict(handle=handle,text=raw,role='spec',sourceRole=role,association='CAD 双向句柄'))
            continue
        if (role not in FIELDS and role!='XNE') or items[handle]['entity'] not in ('TEXT','MTEXT'):
            continue
        candidates={owners.get(p,p) for p in linked(handle,COMPONENTS)}
        source=' '.join(items[handle].get('texts',[])).strip()
        parameter=field_role(source) if role in ('XIA','XNE') else None
        if role=='XNE' and parameter!='instrumentParameter':continue
        if parameter=='instrumentParameter':
            direct=linked(handle,COMPONENTS|{'EQU','EQV'})
            candidates={p for p in direct if meta[p][0] in INSTRUMENT_ROLES and objects.get(p,{}).get('kind')=='仪表'}
            if len(direct)>1:
                ambiguous.add(handle)
                continue
        candidates={p for p in candidates if p in objects and (objects[p]['kind'] in ('阀门','仪表','保护元件')
                    or (role=='XVT' and source in ('SC1','SC2') and p in marked_circles))}
        if role=='XSS':candidates={p for p in candidates if objects[p]['kind']=='阀门'}
        if len(candidates)!=1:
            if candidates: ambiguous.add(handle)
            continue
        if not source:
            continue
        body=candidates.pop()
        attach(body,handle)
        label_role=parameter or FIELDS.get(role,'note')
        objects[body]['labels'].append(dict(handle=handle,text=source,role=label_role,sourceRole=role,association='CAD 双向句柄'))

    # Some copied bubbles still have typed field roles, but their stored
    # handles are zero. Require one enclosed function/loop pair and reject an
    # overlap or a field that points to a different surviving source symbol.
    candidates=[]
    for h,(role,refs,_) in meta.items():
        if role in ('XIT','XIL','XIS') and items[h].get('xy') and items[h].get('texts'):
            candidates.append((h,role,refs,items[h]['xy'],' '.join(items[h]['texts']).strip()))
    claims=defaultdict(list)
    for balloon,(role,_,app) in meta.items():
        if role not in ('ILB','INS'): continue
        box=items[balloon].get('box')
        canonical=owners.get(balloon,balloon)
        if not box or canonical not in objects: continue
        x,y=(box[0]+box[2])/2,(box[1]+box[3])/2
        rx,ry=(box[2]-box[0])/2,(box[3]-box[1])/2
        if min(rx,ry)<=0 or max(rx,ry)>min(rx,ry)*1.5: continue
        inside=defaultdict(list)
        for h,kind,refs,xy,value in candidates:
            if meta[h][2]!=app or ((xy[0]-x)/rx)**2+((xy[1]-y)/ry)**2 >= .9: continue
            if owners.get(h,canonical)!=canonical or any(p in items and p!=balloon for p in refs): continue
            inside[kind].append((h,value))
        if len(inside['XIT'])!=1 or len(inside['XIL'])!=1 or len(inside['XIS'])>1: continue
        if not TAG.fullmatch(inside['XIT'][0][1]) or not LOOP.fullmatch(inside['XIL'][0][1]): continue
        if inside['XIS'] and not SUFFIX.fullmatch(inside['XIS'][0][1]): continue
        for kind,fields in inside.items():
            for h,value in fields:
                if h not in owners: claims[h].append((canonical,value,FIELDS[kind]))
    for h,hits in claims.items():
        if len(hits)!=1:
            ambiguous.add(h)
            continue
        body,value,role=hits[0]
        attach(body,h)
        objects[body]['labels'].append(dict(handle=h,text=value,role=role,association='仪表圈内唯一的源字段'))

    for body,obj in objects.items():
        resolve_alternate_number(items,body,obj)
        fields=defaultdict(set)
        for label in obj['labels']:
            if 'role' in label:
                fields[label['role']].add(label['text'])
        if any(len(fields[k])!=1 for k in ('function','loop')) or len(fields['suffix'])>1:
            continue
        f=next(iter(fields['function']))
        loop=next(iter(fields['loop']))
        suffix=next(iter(fields['suffix']), '')
        if TAG.fullmatch(f) and LOOP.fullmatch(loop) and (not suffix or SUFFIX.fullmatch(suffix)):
            obj['tag']=f+'-'+loop+(suffix if not loop.endswith(suffix) else '')
            if obj['kind']=='仪表':
                obj['title']=obj['tag']


def resolve_alternate_number(items,body,obj):
    """Recognize a stacked tag without presuming every XSP or XIP is a loop number."""
    labels=obj['labels']
    if not any(l.get('sourceRole') in ('XSP','XIP') for l in labels):return
    by_role=defaultdict(list)
    for label in labels:
        by_role[label.get('sourceRole')].append(label)
    box=items[body].get('box')
    if not box or any(l.get('role')=='loop' for l in labels):return
    if obj['title']=='安全阀':
        funcs,nums=by_role['XVT'],by_role['XSP']
        if len(funcs)!=1 or funcs[0]['text']!='PSV':return
    elif obj['kind']=='仪表':
        funcs,nums=by_role['XIT'],by_role['XIP']
        if len(funcs)!=1 or not TAG.fullmatch(funcs[0]['text']):return
    else:return
    if len(nums)!=1 or not LOOP.fullmatch(nums[0]['text']):return
    f=items[funcs[0]['handle']];n=items[nums[0]['handle']]
    if not f.get('xy') or not n.get('xy') or f.get('layer')!=n.get('layer'):return
    fx,fy=f['xy'];nx,ny=n['xy']
    width,height=box[2]-box[0],box[3]-box[1]
    if abs(fx-nx)>width*.4 or not 0<fy-ny<height:return
    if obj['kind']=='仪表' and not all(box[0]<=x<=box[2] and box[1]<=y<=box[3] for x,y in (f['xy'],n['xy'])):return
    funcs[0]['role']='function'
    nums[0]['role']='loop'


def pipe_ends(document, record, meta):
    """Resolve referenced AutoFLOW pipe segments independently of label position."""
    _,refs,app=record
    points=[]
    for handle in refs:
        peer=meta.get(handle)
        if not peer or peer[2]!=app or not peer[0].startswith('PMA:'):
            continue
        line=document.entitydb.get(handle)
        if line.dxftype()=='LWPOLYLINE' and len(line):
            ocs=line.ocs();z=line.dxf.elevation
            points.extend(ocs.to_wcs((*line[i][:2],z)) for i in (0,-1))
        elif line.dxftype()=='POLYLINE' and line.vertices and (line.is_2d_polyline or line.is_3d_polyline):
            ends=[line.vertices[i].dxf.location for i in (0,-1)]
            if line.is_2d_polyline:
                ocs=line.ocs();z=line.dxf.elevation.z
                ends=[ocs.to_wcs(p.replace(z=z) if z else p) for p in ends]
            points.extend(ends)
        elif line.dxftype()=='LINE':
            points.extend([line.dxf.start,line.dxf.end])
    return points


def additional_valve(block):
    """Verify each newly supported PRP block against its native ports and complete body segments."""
    if block is None or block.name.upper() not in {'BSTW-C','BCVB-C','BHCV1-C','CTWV-C'}:return None
    ports=[e.dxf.insert for e in block if e.dxftype()=='INSERT' and e.dxf.name.upper()=='PORT']
    if not ports:return None
    scale=max((p.x*p.x+p.y*p.y)**.5 for p in ports)
    if scale<=0:return None
    def xy(p):return round(p.x/scale,2),round(p.y/scale,2)
    locations={xy(p) for p in ports}
    segments={frozenset((xy(e.dxf.start),xy(e.dxf.end))) for e in block if e.dxftype()=='LINE'}
    def includes(edges):return all(frozenset(edge) in segments for edge in edges)
    if block.name.upper()=='CTWV-C':
        sides=[((-1,-.57),(-1,.57)),((-1,-.57),(1,.57)),((-1,.57),(1,-.57)),((1,-.57),(1,.57))]
        branch=[((-.57,-1),(.57,-1)),((-.57,-1),(0,0)),((.57,-1),(0,0))]
        if (locations=={(-1,0),(1,0),(0,-1)} and len(ports)==3 and segments=={frozenset(edge) for edge in sides+branch}
                and sum(e.dxftype()=='LINE' for e in block)==7
                and all(e.dxftype() in ('ATTDEF','LINE') or (e.dxftype()=='INSERT' and e.dxf.name.upper()=='PORT') for e in block)):
            return '三通阀','第三个三角阀口与对置阀口共顶点，对应三个原生 PORT'
        return None
    if block.name.upper()=='BCVB-C' and locations=={(1,0),(0,-1)}:
        corners=[(.78,.44),(.78,-.44),(.44,-.78),(-.44,-.78)]
        if includes([((0,0),p) for p in corners]+[(corners[0],corners[1]),(corners[2],corners[3])]):
            return '角阀','两个原生 PORT 成直角，两个三角阀口共顶点'
    if locations not in ({(1,0),(-1,0)}, {(1,0),(-1,0),(0,-1)}):return None
    body=[((1,-.5),(-1,.5)),((-1,.5),(-1,-.5)),((-1,-.5),(1,.5)),((1,.5),(1,-.5))]
    if not includes(body):return None
    if block.name.upper()=='BSTW-C' and includes([((-.5,-1),(.5,-1)),((.5,-1),(0,0)),((0,0),(-.5,-1))]):
        return '三通阀','相对两口和第三个完整三角阀口共顶点，与三通阀原图例相符'
    if block.name.upper()=='BHCV1-C' and locations=={(1,0),(-1,0)}:
        if includes([((0,0),(0,1.16)),((-.5,1.16),(.5,1.16))]):
            return '阀门','两个相对原生 PORT、完整阀体及 T 形手柄，具体阀型待核对'
    return None


def marked_circle(block):
    if block is None or block.name.upper() not in ('CC-C','SC-C'):return False
    if any(e.dxftype() not in ('CIRCLE','INSERT','ATTDEF') for e in block):return False
    circles=[e for e in block if e.dxftype()=='CIRCLE']
    if len(circles)!=1:return False
    def xy(v):return round(v.x,2),round(v.y,2)
    inserts=[e for e in block if e.dxftype()=='INSERT']
    return (xy(circles[0].dxf.center)==(0,0) and round(circles[0].dxf.radius,2)==4.2 and
            all(e.dxf.name.upper()=='PORT' for e in inserts) and
            sorted(xy(e.dxf.insert) for e in inserts)==[(-4.2,0),(0,-4.2),(0,4.2),(4.2,0)])
