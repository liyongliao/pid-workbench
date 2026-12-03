"""Read inline AutoFLOW arrowheads, retaining their local drawing evidence."""
import math
from bisect import bisect_left, bisect_right

BLOCKS = {'ARROW2-C', 'ARROW2'}


def arrow_axis(doc, insert):
    """A single tapered two-vertex stroke, from its wide base toward its zero-width tip."""
    if insert.dxf.name.upper() not in BLOCKS or insert.mcount != 1:
        return
    block = doc.blocks.get(insert.dxf.name)
    ink = [e for e in block if e.dxftype() != 'ATTDEF'] if block else []
    if len(ink) != 1 or ink[0].dxftype() != 'POLYLINE':
        return
    stroke = ink[0]
    if stroke.is_closed or not stroke.is_2d_polyline or len(stroke.vertices) != 2:
        return
    a, b = stroke.vertices
    if a.dxf.get('bulge', 0) or a.dxf.get('flags', 0):
        return
    start = a.dxf.get('start_width', stroke.dxf.get('default_start_width', 0))
    end = a.dxf.get('end_width', stroke.dxf.get('default_end_width', 0))
    if min(start, end) != 0 or max(start, end) <= 0:
        return
    transform = insert.matrix44()
    first, last = (transform.transform(p) for p in stroke.points_in_wcs())
    tail, tip = (last, first) if start == 0 else (first, last)
    if abs(tail.z-tip.z) > 1e-8 or (tail-tip).magnitude < 1e-7:
        return
    return tail, tip


def straight_segments(entity):
    kind = entity.dxftype()
    if kind == 'LINE':
        pts, bulges = [entity.dxf.start, entity.dxf.end], [0]
    elif kind == 'LWPOLYLINE':
        pts = list(entity.vertices_in_wcs())
        bulges = [row[0] for row in entity.get_points('b')]
        if entity.closed and pts:
            pts.append(pts[0])
    elif kind == 'POLYLINE' and entity.is_2d_polyline:
        pts = list(entity.points_in_wcs())
        bulges = [v.dxf.get('bulge', 0) for v in entity.vertices]
        if entity.is_closed and pts:
            pts.append(pts[0])
    else:
        return
    for a, b, bulge in zip(pts, pts[1:], bulges):
        if not bulge and abs(a.z-b.z) < 1e-8:
            length = math.hypot(b.x-a.x, b.y-a.y)
            if length > 1e-7:
                yield pts[0], a, b, length


def on_edge(point, a, b, length, eps):
    if not (min(a.x,b.x)-eps <= point.x <= max(a.x,b.x)+eps
            and min(a.y,b.y)-eps <= point.y <= max(a.y,b.y)+eps and abs(point.z-a.z) <= eps):
        return False
    return abs((point.x-a.x)*(b.y-a.y)-(point.y-a.y)*(b.x-a.x)) <= eps*length


def evidence(doc, items, checked_record, pipe_roles, named_geometry, centerline):
    arrows, segments, pending = {}, {}, []
    for ent in doc.modelspace().query('INSERT'):
        if ent.dxf.layer.upper() != 'AS_PIPE' or ent.dxf.handle not in items:
            continue
        axis = arrow_axis(doc, ent)
        if not axis:
            continue
        tail, tip = axis
        rec = checked_record(ent)
        angle = math.degrees(math.atan2(tip.y-tail.y, tip.x-tail.x))
        row = {'angle': round(angle % 360, 5) % 360, 'source': rec[0] if rec else ''}
        arrows[ent.dxf.handle] = row
        if not rec or rec[0] != 'PFA':
            row['status'] = 'no-role'
            continue
        eps = min(1e-5, 1e-7*(tip-tail).magnitude)
        pending.append((ent, rec, tail, tip, eps, []))

    if not pending:
        return {'arrows': arrows, 'directionSegments': segments}
    pending.sort(key=lambda mark: mark[3].x)
    xs = [mark[3].x for mark in pending]
    # A competing centerline on any layer stops attribution. Check only arrows in its x range.
    for pipe in doc.modelspace().query('LINE LWPOLYLINE POLYLINE'):
        for origin, a, b, length in straight_segments(pipe):
            left = bisect_left(xs, min(a.x,b.x)-1e-5)
            right = bisect_right(xs, max(a.x,b.x)+1e-5)
            for _, _, tail, tip, eps, matches in pending[left:right]:
                if len(matches)<2 and on_edge(tip,a,b,length,eps) and on_edge(tail,a,b,length,eps):
                    matches.append((pipe, origin))

    for ent, rec, tail, tip, _, matches in pending:
        handle = ent.dxf.handle
        row = arrows[handle]
        if len(matches) != 1:
            row['status'] = 'overlap' if matches else 'unplaced'
            continue
        pipe, origin = matches[0]
        key, role = pipe.dxf.handle, checked_record(pipe)
        if (key not in items or pipe.dxf.layer.upper() != 'AS_PIPE' or not role
                or role[0] not in pipe_roles or role[2] != rec[2] or pipe.dxf.owner != ent.dxf.owner):
            row['status'] = 'unverified-pipe'
            continue
        if rec[1] and (rec[1] != {key} or handle not in role[1]):
            row['status'] = 'handle-conflict'
            continue
        if key not in segments:
            curve = named_geometry.get(key) or centerline(pipe)
            if not curve or curve.get('short'):
                row['status'] = 'unverified-pipe'
                continue
            segments[key] = {'arrows': []}
            if key not in named_geometry:
                segments[key]['geometry'] = curve
        row.update(segment=key, tail=[tail.x-origin.x, tail.y-origin.y], tip=[tip.x-origin.x, tip.y-origin.y])
        segments[key]['arrows'].append(handle)
    return {'arrows': arrows, 'directionSegments': segments}
