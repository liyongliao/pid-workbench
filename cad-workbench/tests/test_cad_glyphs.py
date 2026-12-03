import unittest
from xml.etree import ElementTree as ET
from pathlib import Path
import sys
import ezdxf

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from build import point,render_vectors
from cad_glyphs import decode,display_fonts,display_text
from cad_glyph_revision import corrected_svg,apply_edits


class CadGlyphTests(unittest.TestCase):
    def test_declared_pages_unicode_and_escaped_mtext(self):
        self.assertEqual(decode(r'H: 55\M+5A1E3C'), 'H: 55°C')
        self.assertEqual(decode(r'\M+5D6D0\M+5CEC4'), '中文')
        self.assertEqual(decode(r'\M+193FA'), '日')
        self.assertEqual(decode(r'\U+00B1 / \U+D83D\U+DE00'), '± / 😀')
        for raw in [r'\M+60000',r'\M+5FFFF',r'\U+D800',r'\U+DC00']:
            self.assertEqual(decode(raw),raw)
        self.assertEqual(decode(r'\\M+5D6D0',True),r'\\M+5D6D0')
        self.assertEqual(decode(r'\U+007B',True),r'\{')

    def test_native_reference_underlining_and_symbols_share_the_original_handle(self):
        def draw(value,multiline=False):
            doc=ezdxf.new();model=doc.modelspace()
            e=model.add_mtext(value) if multiline else model.add_text(value)
            root,_=render_vectors(doc,(-20,-20,80,60))
            paths=[(p.get('d'),p.get('style')) for p in root.iter('path') if p.get('data-handle')==e.dxf.handle]
            self.assertEqual(e.text if multiline else e.dxf.text,value)
            return paths
        for value,literal,multi in [(r'H: 55\M+5A1E3C','H: 55°C',False),
                (r'{\LTemperature \M+5A1E3C\l}\P\U+00B1',r'{\LTemperature °C\l}\P±',True),
                ('100%%% / %%d / %%c','100% / ° / Ø',False)]:
            self.assertEqual(draw(value,multi),draw(literal,multi))
        plain=draw('A B');marked=draw('A %%uB%%u')
        self.assertEqual(plain,marked[:len(plain)])
        self.assertEqual(len(marked),len(plain)+1)
        self.assertIn('fill: none',marked[-1][1])

    def test_missing_slot_is_limited_to_the_verified_shx_and_preserves_evidence(self):
        for font,expected in [('iso3098b.shx','0.7m?'),('another.shx','0.7m%%133')]:
            doc=ezdxf.new()
            doc.styles.new('ISO3098B',dxfattribs={'font':font})
            field=doc.modelspace().add_text('0.7m%%133',dxfattribs={'style':'ISO3098B'})
            display_fonts(doc,'arial.ttf')
            with display_text(field,render_font=True):self.assertEqual(field.dxf.text,expected)
            self.assertEqual(field.dxf.text,'0.7m%%133')

    def test_mirrored_middle_text_uses_world_alignment_and_keeps_source_normal(self):
        from ezdxf.enums import TextEntityAlignment
        def draw(normal):
            doc=ezdxf.new()
            text=doc.modelspace().add_text('2"BA1CRRGI',dxfattribs={'extrusion':normal,'text_generation_flag':2})
            text.set_placement((-21,12),align=TextEntityAlignment.MIDDLE)
            text.dxf.insert=(-25,11)
            xy=point(text)
            root,_=render_vectors(doc,(0,0,40,24))
            self.assertEqual(tuple(text.dxf.extrusion),normal)
            self.assertEqual(tuple(text.dxf.insert),(-25,11,0))
            return xy,[p.get('d') for p in root.iter('path') if p.get('data-handle')==text.dxf.handle]
        exact,paths=draw((0,0,-1))
        near,rounded=draw((-1.224646799147353e-16,0,-1))
        self.assertEqual((exact.x,exact.y),(21,12))
        self.assertTrue(near.isclose(exact))
        self.assertTrue(paths)
        self.assertEqual(paths,rounded)
        self.assertFalse(draw((.02,0,-1))[1])

    def test_existing_revision_updates_only_verified_glyph_bytes(self):
        original=b'<path d="prior" data-handle="AF" />'
        replacement=b'<path d="glyph" data-handle="AF" />'
        other=b'<path d="geometry" data-handle="01" />'
        svg=b'<svg>'+other+original+b'</svg>'
        edits,handles=corrected_svg(svg,{'AF':[original]},{'AF':[replacement]})
        self.assertEqual(handles,['AF'])
        self.assertEqual(apply_edits(svg,edits),svg.replace(original,replacement))
        with self.assertRaises(ValueError):
            corrected_svg(svg.replace(b'prior',b'edited'),{'AF':[original]},{'AF':[replacement]})


if __name__=='__main__':unittest.main()
