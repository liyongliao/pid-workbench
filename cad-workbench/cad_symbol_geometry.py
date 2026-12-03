"""World-plane coordinates for matching CAD symbol outlines on engineering sheets."""
def flat(entity):
    normal = entity.dxf.get('extrusion')
    return normal is None or (normal.z != 0 and max(abs(normal.x),abs(normal.y)) <= abs(normal.z)*1e-12)


def visible_layer(document, entity):
    if entity.dxf.get('invisible',0):
        return False
    layer = document.layers.get(entity.dxf.layer) if entity.dxf.layer in document.layers else None
    return layer is None or not (layer.is_frozen() or layer.is_off())


def ring_bounds(entity, frame=None):
    if not flat(entity) or entity.dxf.radius <= 0:
        return None
    center = entity.ocs().to_wcs(entity.dxf.center)
    r = entity.dxf.radius
    box = [center.x-r,center.y-r,center.x+r,center.y+r]
    if frame and (box[2]<frame[0] or box[3]<frame[1] or box[0]>frame[2] or box[1]>frame[3]):
        return None
    return box


def hatch_lobes(entity):
    """Project polygon vertices and the midpoints of their actual circular edges."""
    if not flat(entity) or len(entity.paths) != 2:
        return []
    ocs, elevation = entity.ocs(), entity.dxf.elevation.z
    orientation = 1 if ocs.uz.z > 0 else -1
    # Published upright symbols use the four-vertex solid-fill signature.
    # Mirrored source valves also carry an ANSI31 hatch with a split inner arc.
    extended = orientation < 0
    if not entity.dxf.solid_fill and not (extended and entity.dxf.pattern_name == 'ANSI31'):
        return []
    result = []
    for boundary in entity.paths:
        vertices = getattr(boundary,'vertices',())
        if len(vertices) not in ((4,5) if extended else (4,)) or not boundary.is_closed:
            return []
        points = []
        for x,y,_ in vertices:
            pos = ocs.to_wcs((x,y,elevation))
            points.append(complex(pos.x,pos.y))
        loop = []
        for i,start in enumerate(points):
            end,bulge = points[(i+1)%len(points)],vertices[i][2]*orientation
            loop.append(start)
            if extended and bulge:
                loop.append((start+end)/2 - .5j*(end-start)*bulge)
        result.append(loop)
    return result
