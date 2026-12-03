import math
import unittest

import ezdxf
from autoflow_objects import pipe_ends
from cad_symbol_geometry import hatch_lobes
from centerlines import extract
from prp_pipe_links import centerline
from sheet_objects import index_drawing


class SymbolCoordinateTests(unittest.TestCase):
    def test_mirrored_valve_matches_wcs_lines_and_its_two_actual_hatch_arcs(self):
        doc=ezdxf.new()
        m=doc.modelspace()
        normal=(0,0,-1)
        circle=m.add_circle((-20,10),1,dxfattribs={'extrusion':normal})
        parts=[]
        loops=[]
        for side in (-1,1):
            inner1=(side*.8944,-.4472)
            outer1=(side*2,-1)
            outer2=(side*2,1)
            inner2=(side*.8944,.4472)
            points=[inner1,outer1,outer2,inner2]
            for a,b in zip(points,points[1:]):
                # A non-default LINE extrusion still leaves its endpoints in WCS.
                parts.append(m.add_line((20+a[0],10+a[1]),(20+b[0],10+b[1]),dxfattribs={'extrusion':normal}))
            # Two half-arcs connect the inner corners along the circle.
            split=math.tan(math.atan(.5)/4)
            loops.append([(-(20+x),10+y,bulge) for (x,y),bulge in
                          zip([*points,(side,0)],(0,0,0,side*split,side*split))])
        hatch=m.add_hatch(dxfattribs={'extrusion':normal})
        hatch.set_pattern_fill('ANSI31')
        for loop in loops:hatch.paths.add_polyline_path(loop,is_closed=True)
        data={'extents':[15,5,25,15],'items':[dict(handle=e.dxf.handle,entity=e.dxftype()) for e in m]}
        index=index_drawing(data,doc)
        h=circle.dxf.handle
        self.assertEqual(index['objects'][h]['title'],'球阀')
        self.assertEqual(set(index['objects'][h]['members']),{h,hatch.dxf.handle,*(p.dxf.handle for p in parts)})
        # The same endpoints with a wrong curved edge do not establish hatch membership.
        hatch.paths[0].vertices[3]=(*hatch.paths[0].vertices[3][:2],1.)
        self.assertNotIn(hatch.dxf.handle,index_drawing(data,doc)['owners'])
        data['extents']=[-25,-10,-15,15]
        self.assertNotIn(h,index_drawing(data,doc)['objects'])
        data['extents']=[15,5,25,15]
        doc.layers.new('OLD').freeze();circle.dxf.layer='OLD'
        self.assertNotIn(h,index_drawing(data,doc)['objects'])

    def test_edge_paths_are_not_polygonal_symbol_hatches(self):
        doc=ezdxf.new()
        hatch=doc.modelspace().add_hatch(dxfattribs={'extrusion':(0,0,-1)})
        for _ in range(2):hatch.paths.add_edge_path().add_line((2,3),(3,4))
        self.assertEqual(hatch_lobes(hatch),[])

    def test_negative_ocs_endpoints_and_curves_match_wcs_centerlines(self):
        doc=ezdxf.new();m=doc.modelspace()
        prop={'layer':'AS_PIPE','extrusion':(0,0,-1)}
        lw=m.add_lwpolyline([(-10,0,1),(-14,0,0)],format='xyb',dxfattribs=prop)
        pl=m.add_polyline2d([(-15,0),(-17,0)],dxfattribs=prop)
        line=m.add_line((20,0),(25,0),dxfattribs=prop)
        arc=m.add_arc((-30,0),2,0,90,dxfattribs=prop)
        rec=('XPI',{lw.dxf.handle,pl.dxf.handle,line.dxf.handle},'JB-AFLOW')
        meta={h:('PMA:MAINPROCESSLINE',set(),'JB-AFLOW') for h in rec[1]}
        self.assertEqual({(p.x,p.y) for p in pipe_ends(doc,rec,meta)},
                         {(10,0),(14,0),(15,0),(17,0),(20,0),(25,0)})
        traces=extract(doc,lambda p:(p.x,p.y),.001)
        path=traces[lw.dxf.handle]
        self.assertEqual((path[0],path[-1]),([10.,0.],[14.,0.]))
        self.assertAlmostEqual(max(y for x,y in path),2.,places=2)
        self.assertEqual((traces[arc.dxf.handle][0],traces[arc.dxf.handle][-1]),([28.,0.],[30.,2.]))
        local=centerline(lw)['points']
        self.assertEqual(local[0],[0.,0.]);self.assertAlmostEqual(local[-1][0],4.);self.assertAlmostEqual(local[-1][1],0.)
        self.assertAlmostEqual(max(y for x,y in local),2.,places=2)
