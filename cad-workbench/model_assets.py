"""Search source-named components and export their full-resolution review geometry."""
import contextlib
import errno
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import struct
import tempfile
import threading

import numpy as np


LINE = re.compile(r'^/?([0-9./ -]+)"-([A-Z][A-Z0-9]+)-([0-9]+[A-Z]?)-([A-Z0-9]+(?:-[A-Z0-9]+)*)$', re.I)
TAG = re.compile(r'^/?((?:(?:WHP[A-Z]|WP[A-Z]|CEP[A-Z]?|PRP)-)?([A-Z]+)-\d+[A-Z]{0,3})(?:_+|[-_]?厂家资料[0-9.]*)?$', re.I)
EQUIPMENT = re.compile(r'\bof EQUIPMENT (/[^/]+)$', re.I)
VALVES = set('PSV SDV ESDV XV MOV BDV PCV LCV FCV TCV HV PV FV LV TV MCV LOV'.split())
INSTRUMENTS = set('PI PIT PT PDI PDIT PDT PG FI FIT FT FQI FE TI TIT TT TE TG LI LIT LT LG LAH LAL AT AIT DIT WT WI MFM'.split())
POWER = {'P', 'M', 'GTG', 'EDG', 'DG'}
FAMILY = re.compile(r'球阀|截止阀|闸阀|蝶阀|止回阀|安全阀|调节阀|(?:GATE|GLOBE|BALL|CHECK|BUTTERFLY)[_ -]+VALVE', re.I)
SCHEMA = 'asset-v3'
CLASSIFICATION_REVISION = 2
_index_lock = threading.Lock()
_export_locks = (threading.Lock(),threading.Lock())
_cache_lock = threading.Lock()
_cache_directory = None


def classify(name, is_equipment):
    if LINE.fullmatch(name):
        return '管线', name.lstrip('/')
    tagged = TAG.fullmatch(name)
    if tagged:
        code = tagged[2].upper()
        if code in VALVES:
            return '阀门', tagged[1]
        if code in INSTRUMENTS:
            return '仪表', tagged[1]
        if code in POWER:
            return '动力设备', tagged[1]
    if re.match(r'^VALVE \d+\b', name, re.I) or (name.startswith('/') and FAMILY.search(name) and not re.search(r'支[架撑]|法兰盘|手轮|螺栓', name)):
        return '阀门', ''
    if re.match(r'^INSTRUMENT \d+\b', name, re.I) or name.startswith('/') and ('压力表' in name or '温度计' in name):
        return '仪表', ''
    if is_equipment:
        return '设备', name.lstrip('/')
    return None


def parameters(name, line):
    output = {}
    if line:
        output['管线号'] = line.lstrip('/')
        output['管线公称尺寸（源管线号）'] = LINE.fullmatch(line)[1] + '″'
    dn = re.search(r'\bDN\s*[- ]?(\d+)\b|(?<![A-Z])DN\s*(\d+)(?!\d)', name, re.I)
    pressure = re.search(r'(?<![\d.-])(\d+)\s*LB(?![A-Z])|(?:CLASS|CL)[_ -]?(\d+)(?![0-9])', name, re.I)
    if dn:
        output['公称通径（源名称）'] = 'DN ' + (dn[1] or dn[2])
    if pressure:
        output['压力等级（源名称）'] = 'Class ' + (pressure[1] or pressure[2])
    return output


def packed(folder, key):
    with gzip.open(folder / (key + '.gz'), 'rb') as stream:
        return stream.read()


def ensure_index(editor, tree_key, members_key, pages):
    """Rebuild derivatives from immutable inputs, with atomic concurrent publication."""
    # The tree includes object bounds and the members file associates source nodes with pages.
    stamp = ':'.join((SCHEMA, tree_key, members_key, hashlib.sha256(''.join(pages).encode()).hexdigest()))
    target = editor.parent / 'asset-index.sqlite'
    def current(path):
        if not path.is_file():
            return False
        try:
            with contextlib.closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)) as db:
                if db.execute('SELECT stamp,classification FROM version').fetchone() == (stamp,CLASSIFICATION_REVISION):
                    return True
        except sqlite3.DatabaseError:
            pass  # Recreate the derived index from its immutable tree and geometry.
        return False
    if not current(target):
        # A single Waitress process serves many simultaneous connections on a shared vault.
        with _index_lock:
            if not current(target):
                try:
                    build_index(editor, tree_key, members_key, pages, target, stamp)
                except OSError as error:
                    if error.errno not in (errno.EACCES,errno.EPERM,errno.EROFS):
                        raise
                    target = cache_directory()/(hashlib.sha256(stamp.encode()).hexdigest()+'.sqlite')
                    if not current(target):
                        build_index(editor, tree_key, members_key, pages, target, stamp)
    return target


def build_index(editor, tree_key, members_key, pages, target, stamp):
    tree = json.loads(packed(editor, tree_key))
    equipment = set()
    packages = {}
    for i,(parent, stop, name, *_) in enumerate(tree):
        if not (-1 <= parent < i <= stop < len(tree)):
            raise ValueError('源模型树层级无效')
        # PDMS packages can wrap vendor geometry and nozzles as siblings below a tagged group.
        if parent>=0 and name.startswith('/') and name.upper().endswith(('/NOZZ','/NOZZLE')):
            tag=name[1:].rsplit('/',1)[0]
            zone=tree[parent][0]
            if (TAG.fullmatch(tag) and tree[parent][2]=='/('+tag+')' and zone>=0
                    and re.match(r'^/?(?:EQ|EQUI|EQUIPMENT)[_-]',tree[zone][2],re.I)):
                packages[parent]=classify(tag,False) or ('设备',tag)
        source = EQUIPMENT.search(name)
        if source:
            while parent >= 0:
                if tree[parent][2] == source[1]:
                    equipment.add(parent)
                    break
                parent = tree[parent][0]
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        file = Path(tmp) / 'assets.sqlite'
        with contextlib.closing(sqlite3.connect(file)) as db:
            db.executescript("""
                CREATE TABLE version(stamp TEXT, classification INTEGER);
                CREATE TABLE assets(node INTEGER PRIMARY KEY, stop INTEGER, kind TEXT, name TEXT,
                                    tag TEXT, bounds TEXT, parameters TEXT);
                CREATE INDEX by_kind ON assets(kind,node);
                CREATE TABLE membership(node INTEGER, page INTEGER);
                CREATE TABLE pages(id INTEGER PRIMARY KEY,key TEXT);
            """)
            db.execute('INSERT INTO version VALUES(?,?)', (stamp,CLASSIFICATION_REVISION))
            line_by_depth = []
            rows = []
            for node, (parent, stop, name, _, bounds) in enumerate(tree):
                while line_by_depth and line_by_depth[-1][0] < node:
                    line_by_depth.pop()
                if LINE.fullmatch(name):
                    line_by_depth.append((stop, name))
                if bounds is None:
                    continue
                result = packages.get(node) or classify(name, node in equipment)
                if result:
                    kind, tag = result
                    line = line_by_depth[-1][1] if line_by_depth else ''
                    rows.append((node, stop, kind, name, tag, json.dumps(bounds), json.dumps(parameters(name, line), ensure_ascii=False)))
            db.executemany('INSERT INTO assets VALUES(?,?,?,?,?,?,?)', rows)
            members = np.frombuffer(packed(editor, members_key), '<u4')
            cursor = 0
            for page, key in enumerate(pages):
                if cursor >= len(members):
                    raise ValueError('模型几何分块成员索引缺失')
                size = int(members[cursor])
                if size > len(members)-cursor-1:
                    raise ValueError('模型几何分块成员索引不完整')
                ids = members[cursor+1:cursor+1+size]
                db.execute('INSERT INTO pages VALUES(?,?)', (page, key))
                db.executemany('INSERT INTO membership VALUES(?,?)', ((int(node), page) for node in ids))
                cursor += 1 + size
            if cursor != len(members):
                raise ValueError('模型几何分块成员索引不一致')
            db.execute('CREATE INDEX by_node ON membership(node,page)')
            db.commit()
        os.replace(file, target)


def open_index(editor, index):
    pages = tuple(p for tile in index['tiles'] for p in tile['pages'])
    path = ensure_index(editor, index['tree'], index['members'], pages)
    db = sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    return contextlib.closing(db)


def supports_assets(editor, index):
    return bool(index.get('tree') and index.get('members') and index.get('tiles') and
                all(isinstance(tile, dict) and tile.get('pages') for tile in index['tiles']) and
                all((editor/(index[key]+'.gz')).is_file() for key in ('tree','members')))


def asset_counts(editor, index):
    if not supports_assets(editor, index):
        return {}
    with open_index(editor, index) as db:
        return dict(db.execute('SELECT kind,count(*) FROM assets GROUP BY kind'))


def units(index):
    suffix = Path(index.get('sourceFile','')).suffix.lower()
    return 'm' if suffix in ('.glb','.rvm') or index.get('units')=='m' else 'model'


def summary(row, index):
    bounds = json.loads(row['bounds'])
    return dict(node=row['node'], kind=row['kind'], name=row['name'], tag=row['tag'], units=units(index),
                dimensions=[round(b-a, 3) for a,b in zip(bounds[:3], bounds[3:])],
                parameters=json.loads(row['parameters']))


def search(editor, index, query):
    if not supports_assets(editor, index):
        return dict(rows=[],total=0,more=False)
    with open_index(editor, index) as db:
        if 'node' in query:
            node = int(query['node'][0])
            row = db.execute('SELECT * FROM assets WHERE node<=? AND stop>=? ORDER BY node DESC LIMIT 1', (node,node)).fetchone()
            return dict(rows=[dict(summary(row,index), stop=row['stop'])] if row else [], total=int(bool(row)), more=False)
        term = query.get('q', [''])[0].strip()[:160]
        kind = query.get('kind', [''])[0]
        offset = max(0, int(query.get('offset', [0])[0]))
        conditions, values = [], []
        if kind:
            conditions.append('kind=?')
            values.append(kind)
        if term:
            conditions.append('instr(upper(name),upper(?))>0')
            values.append(term)
        where = ' WHERE ' + ' AND '.join(conditions) if conditions else ''
        total = db.execute('SELECT count(*) FROM assets'+where, values).fetchone()[0]
        rows = db.execute('SELECT * FROM assets'+where+' ORDER BY node LIMIT 50 OFFSET ?', [*values,offset])
        return dict(rows=[dict(summary(row,index), stop=row['stop']) for row in rows], total=total, more=offset+50 < total)


def page_meshes(raw, start, stop, mapped=False):
    size, = struct.unpack_from('<I', raw)
    offset = 4 + (size+3)//4*4

    def take(dtype, count):
        nonlocal offset
        a = np.frombuffer(raw, dtype, count, offset)
        offset += (a.nbytes+3)//4*4
        return a

    for description in json.loads(raw[4:4+size]):
        mode,n,ni,nr,lo,scale,*flags = description
        options = [1.,False,False]
        options[:len(flags)] = flags
        alpha,tiles,full = options
        pos = take('<f4' if full else '<u2', n*3).reshape(-1,3)
        colors = take('u1', n*3).reshape(-1,3)
        indices = take('<u4', ni)
        runs = take('<u4', nr*2).reshape(-1,2)
        if tiles:
            take('<u4', nr)
        selected = np.flatnonzero((runs[:,1] >= start) & (runs[:,1] <= stop))
        if not len(selected):
            continue
        ix = np.concatenate([indices[runs[i-1,0] if i else 0:runs[i,0]] for i in selected])
        used, local = np.unique(ix, return_inverse=True)
        points = pos[used]
        if not full:
            points = np.asarray(lo) + points*(np.asarray(scale)/65535)
        mapping = None
        if mapped:
            lengths = np.diff(runs[:,0], prepend=0)[selected]
            mapping = (zip(lengths.tolist(), runs[selected,1].tolist()), .0001+(0 if full else max(scale)/131070))
        yield (mode, alpha), (points, colors[used], local.astype('<u4')), mapping


def write_glb(editor, index, node, destination, mapped=False):
    if not supports_assets(editor, index):
        raise ValueError('此模型版本缺少可导出的构件成员索引')
    with open_index(editor, index) as db:
        row = db.execute('SELECT * FROM assets WHERE node=?', (node,)).fetchone()
        if not row:
            raise ValueError('请选择有源几何的资产节点')
        keys = db.execute('SELECT key FROM pages WHERE id IN (SELECT page FROM membership WHERE node BETWEEN ? AND ?) ORDER BY id', (node,row['stop'])).fetchall()
    bounds = np.asarray(json.loads(row['bounds'])).reshape(2,3)
    origin = bounds.mean(axis=0)
    meta = summary(row,index)
    meta.update(source=index.get('sourceFile') or editor.parent.name, digest=index['digest'],
                sourceNodeRange=[node,row['stop']],origin=origin.tolist(),sourceUnits=meta['units'],up='Y')
    if mapped:
        meta['tree'] = index['tree']
    plans = {}
    with tempfile.TemporaryFile() as spool:
        def stage(plan, field, array):
            offset = spool.tell()
            spool.write(memoryview(array).cast('B'))
            plan['chunks'].setdefault(field,[]).append((offset,array.nbytes))
        for (key,) in keys:
            for state,(points,rgb,idx),mapping in page_meshes(packed(editor,key),node,row['stop'],mapped):
                if state not in plans:
                    plans[state] = dict(chunks={},vertices=0,indices=0,low=np.full(3,np.inf),high=np.full(3,-np.inf))
                plan = plans[state]
                if mapping is not None:
                    spans,tolerance = mapping
                    runs = plan.setdefault('sourceRuns',[])
                    tolerances = plan.setdefault('sourceTolerances',[])
                    end = plan['indices']
                    for length,owner in spans:
                        end += length
                        if runs and runs[-1]==owner and tolerances[-1]==tolerance:
                            runs[-2] = end
                        else:
                            runs.extend((end,owner))
                            tolerances.append(tolerance)
                xyz = (points-origin).astype('<f4')
                plan['low'] = np.minimum(plan['low'],xyz.min(axis=0))
                plan['high'] = np.maximum(plan['high'],xyz.max(axis=0))
                stage(plan,'POSITION',xyz)
                if state[0]==4:
                    faces = idx.reshape(-1,3)
                    normals = np.zeros_like(xyz)
                    vectors = np.cross(xyz[faces[:,1]]-xyz[faces[:,0]], xyz[faces[:,2]]-xyz[faces[:,0]])
                    for corner in faces.T:
                        np.add.at(normals,corner,vectors)
                    lengths = np.linalg.norm(normals,axis=1,keepdims=True)
                    normals /= np.maximum(lengths,1e-12)
                    normals[lengths.ravel()<1e-12] = [0,1,0]
                    stage(plan,'NORMAL',normals)
                stage(plan,'COLOR_0',np.pad(rgb,((0,0),(0,1))))
                stage(plan,'indices',idx+np.uint32(plan['vertices']))
                plan['vertices'] += len(xyz)
                plan['indices'] += len(idx)
                if spool.tell() >= 2**32:
                    raise ValueError('该资产超过 GLB 文件的 4 GB 格式上限')
        if not plans:
            raise ValueError('所选资产没有可导出的几何')
        views, accessors, primitives, materials, order = [],[],[],[],[]
        size = 0
        for (mode,alpha),plan in plans.items():
            prim = dict(mode=mode,attributes={},material=len(materials))
            if mapped:
                tolerances = plan['sourceTolerances']
                prim['extras'] = dict(sourceRuns=plan['sourceRuns'],
                                      sourceTolerance=tolerances[0] if len(set(tolerances))==1 else tolerances)
            primitives.append(prim)
            mat = dict(pbrMetallicRoughness=dict(baseColorFactor=[1,1,1,alpha],metallicFactor=0,roughnessFactor=.65),doubleSided=True)
            if alpha<1:
                mat['alphaMode']='BLEND'
            materials.append(mat)
            for field,chunks in plan['chunks'].items():
                length = sum(n for _,n in chunks)
                is_index = field=='indices'
                view = dict(buffer=0,byteOffset=size,byteLength=length,target=34963 if is_index else 34962)
                acc = dict(bufferView=len(views),count=plan['indices'] if is_index else plan['vertices'],
                           type='SCALAR' if is_index else 'VEC3',componentType=5125 if is_index else 5126)
                if field=='COLOR_0':
                    acc.update(componentType=5121,normalized=True)
                    view['byteStride']=4
                if field=='POSITION':
                    acc.update(min=plan['low'].tolist(),max=plan['high'].tolist())
                if is_index:
                    prim[field] = len(accessors)
                else:
                    prim['attributes'][field] = len(accessors)
                views.append(view)
                accessors.append(acc)
                order.extend(chunks)
                size += length  # all streams consist of four-byte-aligned records
        doc = dict(asset=dict(version='2.0'),scene=0,scenes=[dict(nodes=[0])],nodes=[dict(name=row['name'],mesh=0,extras=meta)],
                   meshes=[dict(primitives=primitives)],materials=materials,accessors=accessors,bufferViews=views,buffers=[dict(byteLength=size)])
        header = json.dumps(doc, ensure_ascii=False, separators=(',',':')).encode()
        header += b' ' * (-len(header)%4)
        file_size = 28+len(header)+size
        if file_size >= 2**32:
            raise ValueError('该资产超过 GLB 文件的 4 GB 格式上限')
        destination.write(struct.pack('<4sIIII',b'glTF',2,file_size,len(header),0x4e4f534a))
        destination.write(header)
        destination.write(struct.pack('<I4s',size,b'BIN\0'))
        for offset,remaining in order:
            spool.seek(offset)
            while remaining:
                chunk = spool.read(min(remaining,1024**2))
                if not chunk:
                    raise OSError('资产临时几何数据不完整')
                destination.write(chunk)
                remaining -= len(chunk)


def export_glb(editor,index,node):
    with io.BytesIO() as output:
        write_glb(editor,index,node,output)
        return output.getvalue()


def cache_directory():
    global _cache_directory
    with _cache_lock:
        if _cache_directory is None:
            _cache_directory = tempfile.TemporaryDirectory(prefix='pid-component-glb-')
        return Path(_cache_directory.name)


def glb_key(revision, mapped=False):
    return hashlib.sha256(repr((revision,'source-runs-v1') if mapped else revision).encode()).hexdigest()


def open_glb(editor,index,node,revision,encoded=False,mapped=False):
    """Coalesce repeat downloads and serve a seekable file without buffering it in WSGI."""
    key = glb_key(revision,mapped)
    directory = cache_directory()
    raw = directory/(key+'.glb')
    compressed = directory/(key+'.glb.gz')
    target,other = (compressed,raw) if encoded else (raw,compressed)
    with _export_locks[int(key[:2],16) % len(_export_locks)]:
        with _cache_lock:
            if target.exists():
                stream = target.open('rb')
                target.touch()
                return stream
            alternate = other.open('rb') if other.exists() else None
        with contextlib.ExitStack() as stack:
            if alternate:
                stack.enter_context(alternate)
            work = stack.enter_context(tempfile.TemporaryDirectory(dir=directory))
            temporary = Path(work)/'component'
            with temporary.open('wb') as output:
                encoder=gzip.GzipFile(filename='',mode='wb',compresslevel=2,fileobj=output,mtime=0) if encoded else contextlib.nullcontext(output)
                with encoder as destination:
                    if alternate:
                        decoder=contextlib.nullcontext(alternate) if encoded else gzip.GzipFile(mode='rb',fileobj=alternate)
                        with decoder as source:
                            shutil.copyfileobj(source,destination,1024**2)
                    else:
                        write_glb(editor,index,node,destination,mapped)
            with _cache_lock:
                os.replace(temporary,target)
                stream = target.open('rb')
                size = count = 0
                for candidate in sorted(directory.glob('*.glb*'),key=lambda f:f.stat().st_mtime_ns,reverse=True):
                    count += 1
                    size += candidate.stat().st_size
                    if size>512*1024**2 or count>128:
                        # Open downloads continue to read their file even when evicted on POSIX.
                        try:
                            candidate.unlink()
                        except PermissionError:
                            pass
                return stream
