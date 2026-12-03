import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

import ezdxf
from ezdxf.addons.drawing import Frontend
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import build
from cad_plane_vectors import corrected_svg
from cad_runtime import drawing_font
from cad_glyph_revision import HANDLE, PATH


class PlaneVectorTests(unittest.TestCase):
    def setUp(self):
        self.doc = ezdxf.new()
        model = self.doc.modelspace()
        self.left = model.add_line((0,0),(0,2)).dxf.handle
        self.text = []
        for x in (2,4):
            ent = model.add_text('B',dxfattribs={'insert':(-x,1), 'height':.8, 'text_generation_flag':2,
                                              'extrusion':(-1.224646799e-16,0,-1)})
            self.text.append(ent.dxf.handle)
        self.right = model.add_line((9,0),(9,2)).dxf.handle
        build.display_fonts(self.doc,drawing_font())
        self.ext = [-2,-2,12,6]
        old,_ = build.render_vectors(self.doc,self.ext,Frontend)
        new,_ = build.render_vectors(self.doc,self.ext)
        self.old,self.new = [ET.tostring(tree,encoding='utf-8') for tree in (old,new)]

    def test_consecutive_missing_text_goes_between_original_neighbours(self):
        fixed,added = corrected_svg(self.doc,self.ext,self.old,reversed(self.text))
        self.assertEqual(added,self.text)
        def non_target(match):
            return b'' if HANDLE.search(match[0])[1].decode() in self.text else match[0]
        self.assertEqual(PATH.sub(non_target,fixed),self.old)
        self.assertEqual([m[1] for m in HANDLE.finditer(fixed)],[m[1] for m in HANDLE.finditer(self.new)])
        self.assertEqual(corrected_svg(self.doc,self.ext,fixed,self.text),(fixed,[]))

    def test_already_visible_text_is_never_replaced(self):
        one,two = self.text
        pub = PATH.sub(lambda m:b'' if m[0].find(f'data-handle="{two}"'.encode())>=0 else m[0],self.new)
        fixed,added = corrected_svg(self.doc,self.ext,pub,self.text)
        self.assertEqual(added,[two])
        self.assertEqual(fixed,self.new)
        self.assertIn(f'data-handle="{one}"'.encode(),fixed)

    def test_misaligned_source_order_geometry_or_frame_fails_closed(self):
        a,b = [m[0] for m in PATH.finditer(self.old)]
        for foreign in (self.old.replace(a+b,b+a),self.old.replace(a,a.replace(b'fill:',b'other:')),
                        self.old.replace(b'viewBox="0',b'viewBox="1')):
            with self.assertRaises(ValueError):corrected_svg(self.doc,self.ext,foreign,self.text)
        with self.assertRaisesRegex(ValueError,'独立文字'):
            corrected_svg(self.doc,self.ext,self.old,[self.left])
