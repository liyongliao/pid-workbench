import unittest
import ezdxf
from prp_pipe_links import extract


class SourcePipeTests(unittest.TestCase):
    def setUp(self):
        self.doc = ezdxf.new()
        self.model = self.doc.modelspace()
        self.items = []
        self.app = 'JB-AFLOW-TEST'
        self.doc.appids.new(self.app)
        self.label = self.add(self.model.add_text('1"-N2-38051-A2AG'))
        self.pipe = self.add(self.model.add_lwpolyline([(0, 0), (2, 0)]))

    def add(self, ent):
        self.items.append(dict(handle=ent.dxf.handle, entity=ent.dxftype(),
                               texts=[ent.plain_text()] if ent.dxftype() == 'TEXT' else []))
        return ent

    def tag(self, ent, role, peers, app=None):
        ent.set_xdata(app or self.app, [(1000, role), *((1005, p.dxf.handle) for p in peers)])

    def link(self, label=None, pipe=None):
        label = label or self.label
        pipe = pipe or self.pipe
        self.tag(label, 'XPI', [pipe])
        self.tag(pipe, 'PMA:UTLITYLINE', [label])

    def test_exact_reciprocal_geometry_and_unchanged_printed_text(self):
        self.link()
        self.tag(self.label, 'XPI', [self.pipe, self.pipe])
        result = extract(self.doc, self.items)
        p, h = self.pipe.dxf.handle, self.label.dxf.handle
        self.assertEqual(result['segments'], {p: [h]})
        self.assertEqual(result['labels'][h], dict(text='1"-N2-38051-A2AG', segment=p))
        self.label.dxf.text = 'X"-N2-41039 -A5AZ'
        self.items[0]['texts'] = [self.label.dxf.text]
        self.assertEqual(extract(self.doc, self.items)['labels'][h]['text'], self.label.dxf.text)

    def test_other_app_block_space_and_nested_handles_do_not_qualify(self):
        self.link()
        self.doc.appids.new('JB-AFLOW-OTHER')
        self.pipe.discard_xdata(self.app)
        self.tag(self.pipe, 'PMA:UTLITYLINE', [self.label], 'JB-AFLOW-OTHER')
        self.assertEqual(extract(self.doc, self.items)['segments'], {})
        self.pipe.discard_xdata('JB-AFLOW-OTHER')
        self.pipe.set_xdata(self.app, [(1000,'PMA:UTLITYLINE'),(1002,'{'),(1005,self.label.dxf.handle),(1002,'}')])
        self.assertEqual(extract(self.doc, self.items)['segments'], {})
        nested = self.add(self.doc.blocks.new('inside').add_line((0, 0), (0, 2)))
        self.link(pipe=nested)
        self.assertEqual(extract(self.doc, self.items)['segments'], {})

    def test_conflicting_numbers_dangling_or_one_way_handle_degenerate_or_missing_geometry(self):
        h = self.label.dxf.handle
        self.tag(self.label, 'XPI', [self.pipe])
        self.assertIsNone(extract(self.doc, self.items)['labels'][h]['segment'])
        for missing in ('0', 'FFFFFF'):
            self.label.set_xdata(self.app, [(1000, 'XPI'), (1005, missing)])
            self.assertIsNone(extract(self.doc, self.items)['labels'][h]['segment'])
        self.link()
        self.label.set_xdata(self.app, [(1000, 'XPI'), (1005, '0'), (1005, self.pipe.dxf.handle)])
        self.assertIsNone(extract(self.doc, self.items)['labels'][h]['segment'])
        other = self.add(self.model.add_text('2"-NG-25002-A5AZ'))
        self.link()
        self.tag(other, 'XPI', [self.pipe])
        self.tag(self.pipe, 'PMA:MAINPROCESSLINE', [self.label, other])
        self.assertEqual(extract(self.doc, self.items)['segments'], {})
        self.link()
        self.assertEqual(extract(self.doc, self.items[:1])['segments'], {})
        self.pipe.set_points([(1, 0), (1, 0)])
        self.assertEqual(extract(self.doc, self.items)['segments'], {})

    def test_valve_spec_and_edited_text_never_become_pipe_numbers(self):
        self.link()
        self.items[0]['texts'] = ['2"-N2-38051-A2AG']
        self.assertEqual(extract(self.doc, self.items)['labels'], {})
        self.label.dxf.text = '2"BA8ERFI'
        self.items[0]['texts'] = [self.label.dxf.text]
        self.assertEqual(extract(self.doc, self.items)['labels'], {})

    def test_printed_sizes_keep_their_handles_without_assigning_a_pipe_bore_or_number(self):
        small = self.add(self.model.add_text('1 1/2"', dxfattribs={'layer': 'AS_LAB'}))
        large = self.add(self.model.add_text('2"', dxfattribs={'layer': 'AS_LAB'}))
        spec = self.add(self.model.add_text('2"BA8ERFI', dxfattribs={'layer': 'AS_LAB'}))
        note = self.add(self.model.add_text('1"', dxfattribs={'layer': 'OTHER'}))
        for label in (small, large, spec, note):
            self.tag(label, 'XPI', [self.pipe])
        self.tag(self.pipe, 'PMA:UTILITYLINE', [small, large, spec, note])
        result = extract(self.doc, self.items)
        segment = self.pipe.dxf.handle
        self.assertEqual(result['segmentSizes'], {segment: [small.dxf.handle, large.dxf.handle]})
        self.assertEqual(result['sizeLabels'][small.dxf.handle], {'text': '1 1/2"', 'segment': segment})
        self.assertEqual(result['segments'], {})
        self.assertEqual(result['labels'], {})
        self.tag(self.pipe, 'PMA:UTILITYLINE', [large])
        self.items[-3]['texts'] = ['4"']
        self.assertEqual(extract(self.doc, self.items)['sizeLabels'], {})

    def test_shorter_than_native_stroke_does_not_supply_a_3d_pipe(self):
        self.pipe.set_points([(4., 9.), (4.000004, 9.)])
        self.pipe.dxf.const_width = .8
        self.link()
        result = extract(self.doc, self.items)
        h = self.pipe.dxf.handle
        self.assertEqual(result['labels'][self.label.dxf.handle]['segment'], h)
        self.assertTrue(result['geometry'][h]['short'])
        self.assertNotIn('points', result['geometry'][h])
        self.pipe.set_points([(4.,9.), (12.,9.), (12.,12.)])
        self.assertEqual(extract(self.doc, self.items)['geometry'][h]['points'], [[0.,0.],[8.,0.],[8.,3.]])
