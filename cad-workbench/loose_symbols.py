"""Group loose P&ID geometry against dimensionless project symbol shapes."""
from collections import defaultdict
from statistics import median
from cad_symbol_geometry import flat, hatch_lobes, visible_layer


def match_edges(lines, a, b, tolerance):
    def close(p, q):
        return abs(p-q) <= tolerance
    return [h for h, p, q in lines if (close(p, a) and close(q, b)) or (close(p, b) and close(q, a))]


def ball_valve(lines, fills):
    # Unit circle, with end faces at two radii on either side of the centre.
    # Infer orientation from an end face, which also supports rotated or mirrored valves.
    for _, start, end in lines:
        axis = (start+end)/2
        if abs(abs(axis)-2) > .06 or abs(abs(start-end)-2) > .09:
            continue
        axis /= abs(axis)
        local = [(h, a/axis, b/axis) for h, a, b in lines]
        body = set()
        corners = []
        for side in (-1, 1):
            face = [side*2+1j, side*2-1j]
            edges = [(face[0], face[1])]
            for sign, corner in zip((1,-1), face):
                inner = side*.8944 + sign*.4472j
                edges.append((corner, inner))
                corners.extend([corner, inner])
            hits = [match_edges(local, a, b, .065) for a,b in edges]
            if not all(hits):
                break
            body.update(h for group in hits for h in group)
            body.update(match_edges(local, side*2.5+1j, side*2.5-1j, .085))
        else:
            for handle, loops in fills:
                # A fill must have the two lobes bounded by these particular outlines.
                expected = [{point for point in corners if point.real*side > 0} for side in (-1,1)]
                normalized = [[point/axis for point in loop] for loop in loops]
                # The inside rim may be one circular edge or two. Extra vertices and
                # arc midpoints must follow this circle between the same inner corners.
                def bounded(loop,lobe):
                    side = 1 if next(iter(lobe)).real>0 else -1
                    return (all(min(abs(q-p) for q in loop)<.065 for p in lobe)
                            and all(min(abs(q-p) for p in lobe)<.065 or
                                    (.86<side*q.real<1.04 and abs(q.imag)<.49 and abs(abs(q)-1)<.03)
                                    for q in loop))
                if len(normalized)==2 and all(any(bounded(loop,lobe) for loop in normalized) for lobe in expected):
                    body.add(handle)
            return body
    return set()


def instrument_frame(lines):
    result = set()
    # A diameter separating the tag and number, and an optional enclosing square.
    for h, a, b in lines:
        if abs(a.real+b.real)<.09 and abs(abs(a.real)-1)<.07 and max(abs(a.imag),abs(b.imag))<.1 and abs(a.imag-b.imag)<.05:
            result.add(h)
    corners = [-1-1j,1-1j,1+1j,-1+1j]
    sides = [match_edges(lines,a,b,.08) for a,b in zip(corners,corners[1:]+corners[:1])]
    if all(sides):
        result.update(h for side in sides for h in side)
    return result


def instrument_outline(block):
    if block is None or len(block) not in (1,2,5,6):
        return False
    circles=[e for e in block if e.dxftype()=='CIRCLE']
    lines=[e for e in block if e.dxftype()=='LINE']
    if len(circles)!=1 or len(lines)+1!=len(block):
        return False
    circle=circles[0]
    c,r=circle.ocs().to_wcs(circle.dxf.center),circle.dxf.radius
    if r<=0 or not flat(circle):
        return False
    def local(p):
        return complex(p.x-c.x,p.y-c.y)/r
    segments=[(e.dxf.handle,local(e.dxf.start),local(e.dxf.end)) for e in lines]
    return len(instrument_frame(segments))==len(lines)


def circle_members(document, rings, allowed, instruments):
    """Index nearby primitive centres once. All shape comparisons use circle-relative coordinates."""
    circles = [(item['handle'],box) for item,box in rings if item['entity']=='CIRCLE']
    if not circles:
        return {}, {}
    cell = median(b[2]-b[0] for _,b in circles)*3
    primitives = defaultdict(list)
    def add(handle, points, geom):
        middle = sum(points)/len(points)
        primitives[int(middle.real//cell),int(middle.imag//cell)].append((handle,middle,geom))
    for entity in document.modelspace():
        handle = entity.dxf.handle
        kind=entity.dxftype()
        if handle not in allowed or kind not in ('LINE','LWPOLYLINE','HATCH') or not visible_layer(document,entity):
            continue
        if kind=='LINE':
            a,b = (complex(p.x,p.y) for p in (entity.dxf.start,entity.dxf.end))
            add(handle,[a,b],(a,b))
        elif kind=='LWPOLYLINE' and len(entity)==4 and not entity.closed and flat(entity):
            vertices=list(entity.get_points('xyb'))
            if all(abs(v[2])<1e-8 for v in vertices):
                a,b,c,d=[complex(v.x,v.y) for v in entity.vertices_in_wcs()]
                face=c-b
                if not face:
                    continue
                # A single open four-vertex lobe: two symmetric sides and their end face.
                p,q=(a-b)/face,(d-c)/face
                if abs(p.real-.276)<.035 and abs(q.real+.276)<.035 and abs(abs(p.imag)-.553)<.04 and abs(p.imag-q.imag)<.035:
                    for edge in ((a,b),(b,c),(c,d)):
                        add(handle,edge,edge)
        elif kind=='HATCH':
            loops = hatch_lobes(entity)
            if loops:
                add(handle,loops[0]+loops[1],loops)
    valves,frames = {}, {}
    claims = defaultdict(set)
    for handle,box in circles:
        r=(box[2]-box[0])/2
        c=complex(box[0]+r,box[1]+r)
        lines,fills=[],[]
        extent=2.7*r
        # For exceptionally large circles use occupied cells instead of iterating empty space.
        left,right=int((c.real-extent)//cell),int((c.real+extent)//cell)
        low,high=int((c.imag-extent)//cell),int((c.imag+extent)//cell)
        cells=((x,y) for x in range(left,right+1) for y in range(low,high+1)) if (right-left+1)*(high-low+1)<len(primitives) else primitives.keys()
        for key in cells:
            for h,middle,geom in primitives.get(key,()):
                if abs(middle-c)>extent:
                    continue
                if isinstance(geom,tuple):
                    lines.append((h,(geom[0]-c)/r,(geom[1]-c)/r))
                else:
                    fills.append((h,[[(p-c)/r for p in loop] for loop in geom]))
        if handle in instruments:
            members=instrument_frame(lines)
            frames[handle]=members
        else:
            members=ball_valve(lines,fills)
            if members:
                points=[p for h,a,b in lines if h in members for p in (a*r+c,b*r+c)]
                bounds=[min(p.real for p in points),min(p.imag for p in points),
                        max(p.real for p in points),max(p.imag for p in points)]
                valves[handle]=(members,bounds)
        for h in members:
            claims[h].add(handle)
    # A line shared by two touching symbols cannot identify either one on click.
    for h,owners in claims.items():
        if len(owners)>1:
            for owner in owners:
                if owner in frames:frames[owner].discard(h)
                else:valves[owner][0].discard(h)
    return valves,frames
