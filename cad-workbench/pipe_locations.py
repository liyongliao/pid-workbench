"""Find exact source pipe numbers within a drawing's platform and discipline."""
from functools import lru_cache
from pathlib import Path
import re
import unicodedata

from scripts.references import keys

_SIZE = r'(?:DN)?\d+(?: \d+/\d+|/\d+)?["]?'
NUMBER = re.compile(rf'{_SIZE}-[A-Z][A-Z0-9]{{0,3}}-(?:\d+-)?\d+-[A-Z]\d[A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*')
DASHES = str.maketrans({'″': '"', '”': '"', '“': '"', '–': '-', '—': '-', '‐': '-', '‑': '-'})


def normal(value):
    text = unicodedata.normalize('NFKC', str(value or '').translate(DASHES)).strip().upper()
    return re.sub(r'\s+', ' ', re.sub(r'\s*-\s*', '-', text))


# The catalog already includes the searchable CAD text. Verify each hit against
# its actual source handle before returning it to the reader.
catalog_text = lru_cache(maxsize=256)(normal)


def occurrences(drawing, number, pattern):
    found = []
    for item in drawing.get('items', ()):
        fields = (a.get('value') for a in item.get('attributes', ()) if a.get('key') in ('LN_TAG', 'LINE-TAG', 'LINE_NO'))
        if any(normal(value) == number for value in fields):
            found.append({'handle': item['handle'], 'role': 'attribute'})
            continue
        texts = [normal(value) for value in [item.get('tag'), *item.get('texts', ())] if value]
        if number in texts:
            found.append({'handle': item['handle'], 'role': 'label'})
        elif any(pattern.search(text) for text in texts):
            found.append({'handle': item['handle'], 'role': 'mention'})
    return found


def reference_handles(refs):
    return [{'handle': r['handle'], 'unique': len(r['targets']) == 1} for r in refs]


def find(manager, origin, raw):
    number = normal(raw)
    if len(number) > 100 or not NUMBER.fullmatch(number):
        raise ValueError('需要带公称尺寸、介质代号及管道等级的完整管号')
    current = manager.catmap[origin]
    if not current.get('team') or current.get('platform') in (None, '', '未知', '未识别', '未分类'):
        return {'number': number, 'drawings': []}
    # A standalone fractional size cannot start inside a larger mixed-inch size.
    fraction_boundary = r'(?<!\d )' if re.match(r'\d+/', number) else ''
    pattern = re.compile(fraction_boundary + r'(?<![A-Z0-9"\-/])' + re.escape(number) + r'(?![A-Z0-9"\-/])')
    rows = []
    code_groups = {}
    for doc in manager.catalog:
        if doc.get('platform') != current.get('platform') or doc.get('team') != current.get('team'):
            continue
        if doc['id'] == origin:
            continue
        if doc.get('search') and number not in catalog_text(doc['search']):
            continue
        hits = occurrences(manager.drawing(doc['id']), number, pattern)
        if not hits:
            continue
        origins = [r for r in current.get('references', ()) if doc['id'] in r.get('targets', ())]
        back = [r for r in doc.get('references', ()) if origin in r.get('targets', ())]
        for code in keys(doc['code']) or [doc['code']]:
            code_groups.setdefault(code, set()).add(doc['id'])
        rows.append({'id': doc['id'], 'platform': doc.get('platform'), 'code': doc['code'], 'title': doc['title'],
                     'drawingDigest': manager.validators.get(doc['id']+'/drawing.json'),
                     'assemblyDigest': getattr(manager, 'assembly_digests', {}).get(doc['id']), 'hits': hits,
                     'source': Path(doc.get('source', '')).name, 'fromRefs': reference_handles(origins), 'backRefs': reference_handles(back),
                     'sameNumber': bool(set(keys(doc['code'])) & set(keys(current['code']))) or doc['code'] == current['code']})
    for row in rows:
        row['versionCandidates'] = any(len(code_groups[k]) > 1 for k in keys(row['code']) or [row['code']])
    return {'number': number, 'drawings': rows}
