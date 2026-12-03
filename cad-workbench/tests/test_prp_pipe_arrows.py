import unittest
import ezdxf
from prp_pipe_links import extract


class PipeArrowTests(unittest.TestCase):
    def setUp(self):
        self.doc = ezdxf.new()
        self.doc.appids.new('JB-AFLOW-TEST')
        self.model = self.doc.modelspace()
        self.block = self.doc.blocks.new('ARROW2-C')
        self.stroke = self.block.add_polyline2d([(0, 0), (4, 0)], dxfattribs={'default_end_width': 2})
        self.arrow = self.model.add_blockref('ARROW2-C', (2, 0), dxfattribs={'layer':'AS_PIPE'})
        self.pipe = self.model.add_lwpolyline([(-1, 0), (8, 0)], dxfattribs={'layer':'AS_PIPE'})
        self.tag(self.arrow, 'PFA')
        self.tag(self.pipe, 'PMA:MAINPROCESSLINE')

    def tag(self, entity, role, peers=()):
        entity.set_xdata('JB-AFLOW-TEST', [(1000,role), *((1005,h) for h in peers)])

    def data(self):
        items = [{'handle':e.dxf.handle, 'entity':e.dxftype()} for e in self.model]
        return extract(self.doc, items)

    def result(self):
        return self.data()['arrows'][self.arrow.dxf.handle]

    def test_source_tip_sets_direction_independent_of_vertex_order(self):
        self.assertEqual(self.result()['angle'], 180)
        self.assertEqual(self.result()['tip'], [3., 0.])
        self.pipe.set_points([(8,0),(-1,0)])
        result = self.result()
        self.assertEqual((result['angle'],result['tip'],result['tail']), (180,[-6.,0.],[-2.,0.]))
        self.assertEqual(self.data()['segments'], {})  # Unnumbered pipes never acquire a label.
        self.arrow.dxf.insert = (6, 0)
        self.arrow.dxf.xscale = -1
        self.assertEqual(self.result()['angle'], 0)
        self.assertEqual(self.result()['segment'], self.pipe.dxf.handle)

    def test_overlap_parallel_offset_partial_span_and_unknown_roles_have_no_owner(self):
        duplicate = self.model.add_line((0,0),(7,0),dxfattribs={'layer':'OTHER'})
        self.assertEqual(self.result()['status'], 'overlap')
        self.model.delete_entity(duplicate)
        self.pipe.set_points([(-1,.001),(8,.001)])
        self.assertEqual(self.result()['status'], 'unplaced')
        self.pipe.set_points([(-1,0),(5,0)])
        self.assertEqual(self.result()['status'], 'unplaced')
        self.pipe.set_points([(-1,0),(8,0)])
        self.tag(self.pipe,'PLK:LINK')
        self.assertEqual(self.result()['status'], 'unverified-pipe')
        self.tag(self.pipe,'PMA:MAINPROCESSLINE')
        self.tag(self.arrow,'PFA',['FF'])
        self.assertEqual(self.result()['status'],'handle-conflict')
        self.arrow.discard_xdata('JB-AFLOW-TEST')
        self.assertEqual(self.result()['status'], 'no-role')
        self.assertEqual(self.data()['directionSegments'], {})

    def test_cross_sheet_names_and_curved_pipe_chords_are_not_inline_arrows(self):
        self.pipe.set_points([(-1,0,.7),(8,0,0)],'xyb')
        self.assertEqual(self.result()['status'], 'unplaced')
        self.block.delete_entity(self.stroke)
        self.block.add_line((0,0),(-.15,.15))
        self.block.add_attdef('DWG_NO', insert=(0,0))
        self.assertEqual(self.data()['arrows'], {})
