"""Restore missing model-space text paths without rewriting previously published artwork."""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from cad_glyph_revision import HANDLE, PATH, apply_edits


def corrected_svg(doc, extents, published, handles):
    """Return (published bytes with missing paths inserted, handles in drawing order).

    The caller applies the source or localized display fonts before calling, using
    the same font and missing-font-slot evidence as the normal drawing builder.
    """
    requested = set(handles)
    if not requested:
        return published, []
    modelspace = doc.modelspace().layout_key
    for handle in requested:
        entity = doc.entitydb.get(handle)
        if not entity or entity.dxftype() not in ('TEXT', 'MTEXT') or entity.dxf.owner != modelspace:
            raise ValueError(f'{handle} 不是模型空间独立文字')
        normal = entity.dxf.get('extrusion')
        if normal is None or not normal.z or max(abs(normal.x),abs(normal.y)) > abs(normal.z)*1e-12:
            raise ValueError(f'{handle} 的文字平面与图纸不平行')

    paths = list(PATH.finditer(published))
    original = []
    for match in paths:
        handle = HANDLE.search(published,match.start(),match.end())
        if not handle:
            raise ValueError('现行矢量路径缺少原图句柄')
        original.append(handle[1].decode())
    missing = requested.difference(original)
    if not missing:
        return published, []

    scripts = str(Path(__file__).resolve().parent/'scripts')
    if scripts not in sys.path:
        sys.path.insert(0,scripts)
    from build import render_vectors
    rendered, _ = render_vectors(doc,extents)
    active = ET.fromstring(published)
    if any(active.get(key) != rendered.get(key) for key in ('viewBox','width','height')):
        raise ValueError('待补绘的 CAD 图幅与现行 SVG 不一致')
    groups = active.findall('{*}g')
    reference = rendered.findall('g')
    if len(groups) != 1 or len(reference) != 1 or groups[0].attrib != reference[0].attrib:
        raise ValueError('待补绘的 CAD 绘图组与现行 SVG 不一致')
    if len(groups[0]) != len(paths) or any(child.tag.rsplit('}',1)[-1] != 'path' for child in groups[0]):
        raise ValueError('现行 SVG 包含无法核验绘图次序的元素')
    ink = list(reference[0])
    sequence = [path.get('data-handle') for path in ink]
    if missing.difference(sequence):
        raise ValueError('部分待补文字未在源 CAD 中生成可见轮廓')
    if [handle for handle in sequence if handle not in missing] != original:
        raise ValueError('源 CAD 的非目标路径次序与现行 SVG 不一致')

    edits, inserted = [], {}
    existing = 0
    start = 0
    while start < len(ink):
        if sequence[start] not in missing:
            start += 1
            existing += 1
            continue
        end = start
        while end < len(ink) and sequence[end] in missing:
            inserted[sequence[end]] = None
            end += 1
        # Verify both immediate boundaries in addition to the complete handle order.
        # One block may contribute many interleaved paths with the same handle.
        if ((existing and paths[existing-1][0] != ET.tostring(ink[start-1],encoding='utf-8'))
                or (existing < len(paths) and paths[existing][0] != ET.tostring(ink[end],encoding='utf-8'))):
            raise ValueError('缺失文字前后的原始路径与现行版不能互证')
        if existing < len(paths):
            where = paths[existing].start()
        elif paths:
            where = paths[-1].end()
        else:
            close = re.search(rb'</g>\s*</svg>\s*$',published)
            if close is None:
                raise ValueError('无法定位现行 CAD 的空绘图组')
            where = close.start()
        edits.append((where,where,b''.join(ET.tostring(path,encoding='utf-8') for path in ink[start:end])))
        start = end
    return apply_edits(published,edits), list(inserted)
