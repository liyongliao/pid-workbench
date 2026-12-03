"""Render explicitly encoded CAD glyphs without modifying source text or its XDATA."""
import re
from contextlib import contextmanager
from ezdxf.addons.drawing import Frontend
from ezdxf.addons.drawing.text import simplified_text_chunks
from ezdxf.lldxf.encoding import decode_mif_to_unicode
from ezdxf.tools.text import plain_text

# MIF declares its own code page. An unknown page or invalid byte sequence stays literal.
ENCODED = re.compile(r"(\\+)(M\+[1-5][0-9A-Fa-f]{4}|U\+[dD][89abAB][0-9A-Fa-f]{2}\\U\+[dD][c-fC-F][0-9A-Fa-f]{2}|U\+[0-9A-Fa-f]{4})")
STROKE = re.compile(r"%%%|%%([uok])",re.I)
STROKE_HEIGHT = {"u": -.2, "o": 1.2, "k": .5}

def decode(text, mtext=False):
    if "\\" not in text:
        return text
    def replace(match):
        slashes, code = match.groups()
        if mtext and len(slashes) % 2 == 0:
            return match[0]
        if code.startswith("M+"):
            char = decode_mif_to_unicode("\\" + code)
            if char == "\\" + code:
                return match[0]
        else:
            first = int(code[2:6], 16)
            if len(code) > 6:
                if not 0xD800 <= first <= 0xDBFF:
                    return match[0]
                char = chr(0x10000 + ((first - 0xD800) << 10) + int(code[-4:],16) - 0xDC00)
            elif 0xD800 <= first <= 0xDFFF:
                return match[0]
            else:
                char = chr(first)
        if not char.isprintable():
            return match[0]
        if mtext and char in "\\{}":
            char = "\\" + char
        return slashes[:-1] + char
    return ENCODED.sub(replace, text)

def display_fonts(doc,font):
    original={style.dxf.name:(style.dxf.font,style.dxf.get('bigfont','')) for style in doc.styles}
    verified_styles={name for name,(path,_) in original.items() if name.upper()=="ISO3098B"
                     and path.replace("\\","/").rsplit("/",1)[-1].lower()=="iso3098b.shx"}
    doc.glyph_missing_slots={e.dxf.handle for e in doc.entitydb.values() if e.is_alive
        and e.dxftype() in {"TEXT","ATTRIB","ATTDEF"} and e.dxf.get("style","") in verified_styles and "%%133" in e.dxf.text} if verified_styles else set()
    for style in doc.styles:
        style.dxf.font=font
        style.dxf.bigfont=''
    return original


@contextmanager
def display_text(entity, mtext=False, render_font=False):
    # The source handle, document font/style, insertion, xform, and block ownership
    # remain available to the renderer. Restore the raw bytes' text representation
    # before a translated DXF export or any later extraction.
    obj, attr = (entity,"text") if mtext else (entity.dxf,"text")
    raw = getattr(obj, attr)
    visible = decode(raw, mtext)
    # The WHPE-PR-026 stamped original prints this missing ISO3098B slot as '?'.
    # Other SHX files can define completely different glyphs at the same number.
    if render_font and "%%133" in visible and entity.dxf.handle in getattr(entity.doc,"glyph_missing_slots",()):
        visible=visible.replace("%%133","?")
    if visible == raw:
        yield
    else:
        setattr(obj,attr,visible)
        try:
            yield
        finally:
            setattr(obj,attr,raw)

def strokes(raw):
    active = {}
    for match in STROKE.finditer(raw):
        if not match[1]:
            continue
        kind = match[1].lower()
        if kind in active:
            yield kind, active.pop(kind), match.start()
        else:
            active[kind] = match.end()
    for kind, start in active.items():
        yield kind, start, len(raw)

@contextmanager
def planar_text_normal(entity):
    normal=entity.dxf.get('extrusion')
    # CAD transforms can leave a tiny sine term on an otherwise planar normal.
    # ezdxf's 2-D frontend otherwise skips the whole entity as spatial text.
    if normal is None or not (normal.x or normal.y) or max(abs(normal.x),abs(normal.y))>abs(normal.z)*1e-12:
        yield
        return
    entity.dxf.extrusion=(0,0,1 if normal.z>0 else -1)
    try:
        yield
    finally:
        entity.dxf.extrusion=normal


class GlyphFrontend(Frontend):
    def draw_text_entity(self, entity, properties):
        with display_text(entity,render_font=True),planar_text_normal(entity):
            super().draw_text_entity(entity,properties)

    def draw_mtext_entity(self, entity, properties):
        with display_text(entity,True),planar_text_normal(entity):
            super().draw_mtext_entity(entity,properties)

    def draw_text_entity_2d(self, entity, properties):
        raw = entity.dxf.tag if entity.dxftype() == "ATTDEF" else entity.dxf.text
        if not STROKE.search(raw):
            return super().draw_text_entity_2d(entity,properties)
        font = self.get_font_face(properties)
        for line, transform, height in simplified_text_chunks(entity,self.text_engine,font_face=font):
            self.pipeline.draw_text(line,transform,properties,height,entity.dxftype())
            for kind,start,end in strokes(raw):
                # Work in the same baseline coordinates as the glyphs, before
                # alignment, stretching, rotation, mirroring and INSERT placement.
                x0 = self.text_engine.get_text_line_width(plain_text(raw[:start]),font,height)
                x1 = self.text_engine.get_text_line_width(plain_text(raw[:end]),font,height)
                if x1 > x0:
                    y = height * STROKE_HEIGHT[kind]
                    self.pipeline.draw_line(transform.transform((x0,y,0)),transform.transform((x1,y,0)),properties)
