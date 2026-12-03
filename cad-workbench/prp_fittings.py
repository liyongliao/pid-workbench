"""Match original PRP block definitions to the approved 351-4-AA-GEN-001 symbols."""
from collections import Counter

# Coordinates are in the block's own frame; insert rotation, scale and mirroring
# are independent. A different same-named definition must be reviewed afresh.
def flanges(x):
    return [((i,2),(i,-2)) for i in x]


FITTINGS={
    'CONR-C':('RDC','同心异径管',[(2,0),(-2,0)],
              [((-2,2),(2,1)),((2,1),(2,-1)),((-2,2),(-2,-2)),((-2,-2),(2,-1))]),
    'FLG-C':('LFI','法兰',[(-1,0),(1,0)],flanges([-1,1])),
    'BFLG-C':('PDF','盲法兰',[(0,0)],flanges([0,2])),
    'YTY1-C':('LFI','Y 型过滤器',[(-6,0),(6,0)],flanges([-6,-5,5,6])+
              [((-5,0),(5,0)),((0,0),(3.5,-6.06)),((2.27,-7.93),(5.73,-5.93)),((1.77,-7.06),(5.23,-5.06))]),
    'ECCR1-C':('RDE','偏心异径管',[(-2,0),(2,0)],[((-2,-2.5),(-2,1.5)),((-2,1.5),(2,1.5)),
              ((2,1.5),(2,-1.5)),((2,-1.5),(-2,-2.5))]),
    'WEC-C':('PDF','管端封头',[(0,0)],[((-2,0),(2,0))]),
    'TES-C':('LFI','锥形过滤器',[(-6,0),(6,0)],flanges([-6,4,6])+[((-6,0),(4,-2)),((-6,0),(4,2))]),
    'SPACER1-C':('LFI','间隔环',[(-1,0),(1,0)],flanges([-1,1])+[((0,-2),(0,4))]),
    'PDAMPER1-C':('LFI','管线式脉动阻尼器',[(0,-6.6),(0,4.6)],[((-2,-4.6),(-2,2.6)),((2,-4.6),(2,2.6))]),
    'FA-C':('LFI','阻火器',[(-3.8,0),(3.8,0)],[((x,-3.12),(x,3.12)) for x in (-3.8,-2.29,2.29,3.8)]+
               [((-2.29,y),(2.29,y)) for y in (-3.12,3.12)]),
    'SPEB1-C':('LFI','眼镜盲板',[(-1,0),(1,0)],flanges([-1,1])+[((0,4),(0,-2))]),
}


def point(p):return round(p[0],2),round(p[1],2)


# The solid end caps and the internal wave are separate arcs on the native symbol.
ARCS={
    'WEC-C':[((0,0),2,0,180)],
    'PDAMPER1-C':[((0,-4.6),2,180,0),((0,2.6),2,0,180),((-1,-.30),1.05,16.96,163.04),((1,.30),1.05,196.96,343.04)]
}
CIRCLES={'SPEB1-C':[((0,5),1),((0,7),1)],'SPACER1-C':[((0,5),1)]}


def flame_grid(lines, frame):
    if frame-lines or sum(lines.values())!=18:return False
    # Twelve independent diagonals terminate on the four edges of the arrestor mesh.
    diagonals=lines-frame
    directions=Counter()
    for edge,n in diagonals.items():
        if n!=1 or len(edge)!=2:return False
        (x,y),(u,v)=sorted(edge)
        if any(abs(a)>2.30 or abs(b)>3.13 or (abs(a)!=2.29 and abs(b) not in (3.12,3.13))
               for a,b in ((x,y),(u,v))):return False
        dx,dy=u-x,v-y
        if dx<=0 or abs(dx-abs(dy))>.02:return False
        directions[dy>0]+=1
    return directions=={True:6,False:6}


def fitting(block):
    if block is None:return None
    name=block.name.upper()
    if name not in FITTINGS:return None
    role,title,ports,edges=FITTINGS[name]
    lines=Counter(frozenset((point(e.dxf.start),point(e.dxf.end))) for e in block if e.dxftype()=='LINE')
    expected=Counter(frozenset(edge) for edge in edges)
    if name=='FA-C':
        if not flame_grid(lines,expected):return None
    elif lines!=expected:return None
    inserts=[e for e in block if e.dxftype()=='INSERT']
    if any(e.dxf.name.upper()!='PORT' for e in inserts):return None
    actual=sorted(point(e.dxf.insert) for e in inserts)
    # Nine original BFLG definitions omit PORT. Their PDF (piping end) role
    # distinguishes the two terminal lines from the through-flange symbol.
    if sorted(ports)!=actual and not (name=='BFLG-C' and not actual):return None
    geometry={'LINE','INSERT','ATTDEF'}
    if name in CIRCLES:
        circles=sorted((point(e.dxf.center),round(e.dxf.radius,2)) for e in block if e.dxftype()=='CIRCLE')
        if circles!=CIRCLES[name]:return None
        geometry.add('CIRCLE')
        if name=='SPEB1-C':geometry.add('HATCH')
    if name in ARCS:
        arcs=[(point(e.dxf.center),round(e.dxf.radius,2),round(e.dxf.start_angle,2),round(e.dxf.end_angle,2)) for e in block if e.dxftype()=='ARC']
        if Counter(arcs)!=Counter(ARCS[name]):return None
        geometry.add('ARC')
    if any(e.dxftype() not in geometry for e in block):return None
    return role,title


def flanged_gate(block):
    if block is None or block.name.upper()!='VAVLE G F' or len(block)!=3:return False
    ends=set();closed=[]
    for entity in block:
        if entity.dxftype()!='LWPOLYLINE' or entity.dxf.get('const_width',0):return False
        vertices=list(entity.get_points('xyseb'))
        if any(any(v[2:]) for v in vertices):return False
        points=[point(v) for v in vertices]
        if entity.closed:
            closed.extend(frozenset((a,b)) for a,b in zip(points,points[1:]+points[:1]))
        elif len(points)==2:
            ends.add(frozenset(points))
        else:return False
    faces={frozenset(edge) for edge in flanges([0,10])}
    outline=[(1,-2),(9,2),(9,-2),(1,2)]
    return ends==faces and Counter(closed)==Counter(frozenset((a,b)) for a,b in zip(outline,outline[1:]+outline[:1]))
