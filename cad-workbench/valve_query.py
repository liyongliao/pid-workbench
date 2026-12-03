"""Match explicit type and engineering fields on the same indexed valve body."""
from functools import lru_cache
from typing import NamedTuple
import re

from inch_dimensions import COMPACT, NUM, dimension, size_key, size_label, spelling

TYPE = re.compile(r'(?<!\S)([\u3400-\u9fff]+阀|阀门)(?!\S)')
NUMBERED_CODE = re.compile(r'[A-Z]\d+[A-Z]?-\d+[A-Z]+')
TAG = re.compile(r'(?:PRP-)?([A-Z]{1,10})-?(\d{2,6}[A-Z]?(?:/[A-Z])?)')
FIELD = re.compile(rf'({NUM})"(?:\s*[X×]\s*({NUM})")?|([A-Z][A-Z0-9/-]*)')


class ValveQuery(NamedTuple):
    title: str
    size: str = ''
    code: str = ''
    tag: str = ''
    second: str = ''
    valid: bool = True


def tag_key(value):
    match = TAG.fullmatch(value.strip().upper())
    return '-'.join(match.groups()) if match else ''


@lru_cache(maxsize=256)
def parse_query(raw):
    if '阀' not in raw:
        return None
    text = spelling(raw)
    titles = list(TYPE.finditer(text))
    if not titles:
        return None
    fields = TYPE.sub(' ', text).strip()
    if not re.search(r'[0-9]', fields) or not re.search(r'(?:^|\s)[+.0-9A-Z-]', fields):
        return None
    title = titles[0][1]
    if len(titles) != 1:
        return ValveQuery(title, valid=False)
    terms = {}
    offset = 0
    for token in FIELD.finditer(fields):
        if fields[offset:token.start()].strip():
            return ValveQuery(title, valid=False)
        offset = token.end()
        if token[1]:
            values = {'size':size_key(token[1])}
            if token[2]:
                values['second'] = size_key(token[2])
        elif COMPACT.fullmatch(token[3]) or NUMBERED_CODE.fullmatch(token[3]):
            values = {'code':token[3]}
        else:
            values = {'tag':tag_key(token[3])}
        for name, value in values.items():
            if not value or (name in terms and terms[name] != value):
                return ValveQuery(title, valid=False)
            terms[name] = value
    if fields[offset:].strip() or not terms:
        return ValveQuery(title, valid=False)
    return ValveQuery(title, **terms)


def matching_fields(row, query):
    if not query.valid or row.get('kind','阀门')!='阀门' or query.title not in ('阀门',row['title']):
        return None
    if query.tag and tag_key(row.get('tag',''))!=query.tag:
        return None
    evidence = []
    if query.size or query.code:
        for field in row.get('specs',()):
            shape = dimension(field['text'], source=True) or size_label(field['text'])
            if not shape:
                continue
            size, code = shape
            if code and not (COMPACT.fullmatch(code) or NUMBERED_CODE.fullmatch(code) or
                             (code.startswith('X') and code.endswith('"'))):
                continue
            if ((query.size and size!=query.size) or (query.code and code!=query.code)
                    or (query.second and code!='X'+query.second)):
                continue
            evidence.append(dict(field, role='spec'))
        if not evidence:
            return None
    if query.tag:
        evidence.extend(row.get('tagFields',()))
    return evidence


def location(row, fields):
    specs = dict.fromkeys(f['text'] for f in fields if f['role']=='spec')
    label = ' · '.join(filter(None,[row['title'],row.get('tag'),*specs]))
    proof = []
    for field in fields:
        basis = field.get('basis') or '原图已归属字段'
        if basis in ('图面位置', '源管段端点与图面位置'):
            basis += '（位置推定）'
        proof.append(basis+' '+field['handle'])
    return dict(handle=row['handle'], text=label, kind=' · '.join(['原图阀体', *proof]), fields=fields)
