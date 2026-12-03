"""Exact, unit-qualified inch dimensions from printed CAD text."""
from functools import lru_cache
from fractions import Fraction
import json
import re
import unicodedata
from pathlib import Path

NUM = r'(?:[0-9]+ [0-9]+/[0-9]+|[0-9]+/[0-9]+|[0-9]*\.[0-9]+|[0-9]+)'
PREFIX = re.compile(rf'^({NUM})"')
PAIR = re.compile(rf'^[X×]\s*({NUM})"$')
CODE = re.compile(r'[A-Z][A-Z0-9]*(?:-[0-9]+[A-Z]+)?')
COMPACT = re.compile(r'[A-Z]{1,3}\d[A-Z][A-Z0-9]{0,8}')
PIPE = re.compile(r'-\s*[A-Z][A-Z0-9]*\s*-\s*[A-Z0-9]+')
SIGNS = str.maketrans({'″':'"', '“':'"', '”':'"', '＂':'"', '⁄':'/', '∕':'/', '‐':'-', '‑':'-', '‒':'-', '–':'-', '—':'-', '−':'-'})
CACHE_DIR = 'cad-inch-text-v1'
SIZE_LABEL = re.compile(r'^SIZE\s*:\s*(.+)$', re.I)


def spelling(raw):
    text = re.sub(r'(\d)([¼½¾⅐-⅞])', r'\1 \2', raw.translate(SIGNS))
    text = unicodedata.normalize('NFKC', text).upper().translate(SIGNS)
    text = re.sub(r"""(?<=\d)\s*(?:['′’]{2}(?!['′’])|英寸|吋|寸|INCH(?:ES)?\b\.?|IN\b\.?)""", '"', text)
    text = re.sub(r'(?<=\d)\s*-\s*(\d+\s*/\s*\d+)(?=\s*")', r' \1', text)
    text = re.sub(r'\s*/\s*', '/', text)
    return ' '.join(re.sub(r'(?<=\d)\s+"', '"', text).split())


@lru_cache(maxsize=512)
def size_key(number):
    if len(number) > 80:
        return ''
    try:
        value = sum(map(Fraction, number.split()))
    except (ValueError, ZeroDivisionError):
        return ''
    whole, remainder = divmod(value.numerator, value.denominator)
    if not remainder:
        return f'{whole}"'
    partial = f'{remainder}/{value.denominator}"'
    return f'{whole} {partial}' if whole else partial


@lru_cache(maxsize=8192)
def dimension(raw, *, source=False):
    """Return the normalized first size and its original code or ordered second size."""
    if not raw or not (raw[0].isdecimal() or raw[0] in '.．¼½¾' or '⅐' <= raw[0] <= '⅞'):
        return None
    text = spelling(raw)
    if not source and re.fullmatch(r'[0-9]+/[0-9]+', text):
        text += '"'
    first = PREFIX.match(text)
    if not first:
        return None
    size = size_key(first[1])
    if not size:
        return None
    suffix = text[first.end():].strip()
    if not suffix or CODE.fullmatch(suffix):
        return size, suffix
    if pair := PAIR.fullmatch(suffix):
        second = size_key(pair[1])
        return (size, 'X' + second) if second else None
    if source and PIPE.match(suffix):
        return size, suffix
    return None


def size_label(raw):
    """Recognize a complete printed SIZE field without treating pressure as a dimension."""
    if raw[:4].upper() != 'SIZE':
        return None
    label = SIZE_LABEL.fullmatch(raw)
    return dimension(label[1].strip(), source=True) if label else None


def suffix_matches(code, wanted):
    if not wanted:
        return True
    if COMPACT.fullmatch(wanted) or '-' in wanted or '"' in wanted:
        return code == wanted
    return code.startswith(wanted)


def is_invalid_dimension(text):
    # Keep a signed or invalid inch size and a foot mark out of fuzzy number searches.
    if label := SIZE_LABEL.fullmatch(text):
        text = label[1]
    if '-' in text and dimension(text, source=True):
        return False
    return bool(re.fullmatch(r"""[-+.\d /]+(?:["'′’]+(?:[A-Z0-9 ./×"-]*)?)""", text))


def load_dimensions(base, record, root, digest):
    from management import write_json
    import index_cache

    path = Path(root) / 'cache' / CACHE_DIR / (digest + '.json') if root and digest else None
    cached = index_cache.read(path, '')
    if cached is not None and isinstance(cached.get('sizes'), dict):
        return cached['sizes']
    with index_cache.building(path):
        cached = index_cache.read(path, '')
        if cached is not None and isinstance(cached.get('sizes'), dict):
            return cached['sizes']
        sizes = {}
        drawing = base / 'output' / record['id'] / 'drawing.json'
        for item in json.loads(drawing.read_bytes())['items']:
            if item['entity'] not in ('TEXT', 'MTEXT'):
                continue
            raw = ' '.join(item.get('texts', ())).strip()
            parsed = dimension(raw, source=True) or size_label(raw)
            if parsed:
                size, suffix = parsed
                sizes.setdefault(size, []).append((suffix, raw, item['handle'], item['entity']))
        if path:
            write_json(path, dict(sizes=sizes))
        return sizes
