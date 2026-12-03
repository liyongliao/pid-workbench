"""Link a printed PRP line identifier to its Modelspace pipe using reciprocal AutoFLOW records."""
from collections import defaultdict
from functools import lru_cache
import json
import math
import re
from threading import Lock

from autoflow_objects import source_record
from pipe_locations import normal
from prp_pipe_arrows import evidence

NUMBER = re.compile(r'(?:(?:DN)?\d+(?: \d+/\d+|/\d+)?"?|X")-[A-Z][A-Z0-9]{0,3}-(?:\d+-)?\d+-[A-Z]\d[A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*')
INCH_SIZE = re.compile(r'(?:[1-9]\d*(?: [1-9]\d*/[1-9]\d*)?|[1-9]\d*/[1-9]\d*)"')
PIPE_ROLES = {'PMA:MAINPROCESSLINE', 'PMA:UTLITYLINE', 'PMA:UTILITYLINE'}
_LOCKS = tuple(Lock() for _ in range(4))


def checked_record(entity):
    """A damaged/multiple application record cannot identify an object's pipe."""
    if not entity.xdata:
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
    if record and record[0] == 'XPI' and len(handles) != 1:
        return record[0], set(), record[2]
    return record


def centerline(entity):
    """Keep centerline vertices separate from the filled polygon depicting a wide CAD stroke."""
    kind = entity.dxftype()
    if kind == 'LINE':
        vertices = [entity.dxf.start, entity.dxf.end]
        width = 0
    elif kind in ('LWPOLYLINE', 'POLYLINE'):
        if kind == 'POLYLINE' and (entity.is_poly_face_mesh or entity.is_polygon_mesh):
            return None
        from ezdxf.path import make_path
        if kind == 'LWPOLYLINE':
            widths = [max(start, end) for start, end in entity.get_points('se')]
            width = entity.dxf.get('const_width', 0) or max(widths, default=0)
        else:
            width = max(entity.dxf.get('default_start_width', 0), entity.dxf.get('default_end_width', 0))
        path = make_path(entity)
        controls = list(path.control_vertices())
        if not controls:
            return None
        extent = max(max(p[i] for p in controls)-min(p[i] for p in controls) for i in (0, 1))
        vertices = path.flattening(max(1e-7, width/32, extent/10000), segments=4)
    else:
        return None
    points = []
    for p in vertices:
        xy = [float(p[0]), float(p[1])]
        if not all(map(math.isfinite, xy)):
            return None
        if not points or xy != points[-1]:
            points.append(xy)
    if len(points) < 2:
        return None
    length = sum(math.dist(a, b) for a, b in zip(points, points[1:]))
    if length < width:
        return {'short': True, 'length': length, 'strokeWidth': float(width)}
    # Origin and units do not place this sketch in world space. Preserve the planar shape for local inspection.
    x, y = points[0]
    return {'points': [[px-x, py-y] for px, py in points]}


def extract(document, items):
    items = {i['handle']: i for i in items}
    labels, sizes, pipes = {}, {}, {}
    for entity in document.modelspace():
        h = entity.dxf.handle
        item = items.get(h)
        if not item or entity.dxftype() != item.get('entity'):
            continue
        record = checked_record(entity)
        if not record:
            continue
        role, peers, app = record
        if role == 'XPI' and entity.dxftype() in ('TEXT', 'MTEXT'):
            text = entity.plain_text().strip()
            key = normal(text)
            if not any(normal(t) == key for t in item.get('texts', ())):
                continue
            if NUMBER.fullmatch(key):
                labels[h] = (text, peers, app)
            elif entity.dxf.layer.upper() == 'AS_LAB' and INCH_SIZE.fullmatch(key):
                sizes[h] = (text, peers, app)
        elif role in PIPE_ROLES:
            pipes[h] = (peers, app, entity)
    def reciprocal(fields):
        claimants = defaultdict(list)
        for h, (_, peers, app) in fields.items():
            if len(peers) != 1:
                continue
            target = next(iter(peers))
            pipe = pipes.get(target)
            if pipe and pipe[1] == app and h in pipe[0]:
                claimants[target].append(h)
        return claimants

    segments, geometry = {}, {}
    by_label = {}
    for target, handles in reciprocal(labels).items():
        if len({normal(labels[h][0]) for h in handles}) == 1 and (curve := centerline(pipes[target][2])):
            geometry[target] = curve
            segments[target] = handles
            by_label.update((h, target) for h in handles)
    directions = evidence(document, items, checked_record, PIPE_ROLES, geometry, centerline)
    # These are literal dimensions annotated on this segment. Different values may
    # coexist there. A label alone cannot establish the bore of a valve or line.
    size_labels, segment_sizes = {}, {}
    for target, handles in reciprocal(sizes).items():
        curve = geometry.get(target) or directions['directionSegments'].get(target, {}).get('geometry') or centerline(pipes[target][2])
        if curve:
            segment_sizes[target] = handles
            for h in handles:
                size_labels[h] = {'text': sizes[h][0], 'segment': target}
                if curve.get('short'):
                    size_labels[h]['short'] = True
    return {**directions, 'sizeLabels': size_labels, 'segmentSizes': segment_sizes, 'available': True, 'labels': {h: {'text': text, 'segment': by_label.get(h)}
                                          for h, (text, _, _) in labels.items()}, 'segments': segments, 'geometry': geometry}


def source_key(library, drawing_id):
    rec = library.manifest[drawing_id]
    name = rec.get('workingDxf') or rec.get('dxf')
    source = library.base/name if name and rec.get('platform') == 'PRP' else None
    try:
        stat = source.stat() if source else None
    except OSError:
        stat = None
    signature = (stat.st_ino, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size) if stat else None
    return source, signature, library.base/'output'/drawing_id/'drawing.json', library.drawing_digest(drawing_id)


def read(key):
    source, signature, _, digest = key
    if not signature:
        return {'available': False, 'labels': {}, 'segments': {}, 'drawingDigest': digest}
    # Concurrent requests for the same revision share its parse. Cache only the small handle maps.
    with _LOCKS[hash(source) % len(_LOCKS)]:
        return _read(*key)


@lru_cache(maxsize=96)
def _read(source, signature, drawing, digest):
    import ezdxf
    result = extract(ezdxf.readfile(source), json.loads(drawing.read_bytes())['items'])
    return dict(result, drawingDigest=digest)
