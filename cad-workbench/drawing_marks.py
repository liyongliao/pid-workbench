"""Search the printed PRP identifiers and the CAD objects which own them."""
import json
from pathlib import Path
import re
import unicodedata

from sheet_objects import VERSION, VALVE_MARK, load_index, project_types
from management import write_json
from inch_dimensions import dimension,spelling,size_label,suffix_matches,COMPACT,SIGNS
from prp_annotations import SETPOINT,field_terms,field_role,parameter_key,quantity_key

TAG = re.compile(r'[A-Z]{1,10}-?\d{2,6}[A-Z]?(?:/[A-Z])?', re.I)
SAMPLE_MARKS = {'SC1','SC2'}
CACHE_DIR = f'prp-marks-v{VERSION}-5'
STATES = {'FB','RB','FC','FO','FL','LO','LC','CSO','CSC','NO','NC'}
SUFFIX = re.compile(r'(?<![A-Z])[A-Z]{1,3}\d[A-Z][A-Z0-9]{0,8}', re.I)


def printed_key(raw):
    return ' '.join(unicodedata.normalize('NFC', raw).casefold().split())


def normalized_query(raw):
    value=spelling(raw)
    shape=dimension(value)
    if shape:return ''.join(shape)
    if tagged:=size_label(value):return 'SIZE: '+''.join(tagged)
    return re.sub(r'(?<=")\s*[×X]\s*(?=\d)', 'X', value)


def printed_fields(base, record, root, digest):
    # Whole CAD text is independent of the symbols or drawing notes selected for the engineering index.
    items=json.loads((base/'output'/record['id']/'drawing.json').read_bytes())['items']
    fields={}
    for item in items:
        entity=item.get('entity')
        if entity not in ('TEXT','MTEXT'):continue
        text=' '.join(item.get('texts',())).strip()
        if text:fields.setdefault(printed_key(text),[]).append((item['handle'],text,entity))
    return fields


def mark_key(value):
    key=parameter_key(value) or quantity_key(value)
    if key:return key
    if ':' in value and (m:=SETPOINT.fullmatch(value)):
        return 'SP:'+quantity_key(m[1])
    shape=dimension(value)
    if shape:value=''.join(shape)
    elif tagged:=size_label(value):value='SIZE: '+''.join(tagged)
    # Keep the fraction bar: 1/2 inch and 12 inches must be distinct.
    text = unicodedata.normalize('NFKC', value.translate(SIGNS)).upper()
    return re.sub(r'[\s"-]', '', text)


def query_key(term):
    value = normalized_query(term)
    if field_role(value) or quantity_key(value) or value.upper() in {'FIRE','BLOCKAGE','TUBE RUPTURE'}:
        return mark_key(value)
    if value.split() and all(token.upper() in STATES for token in value.split()):
        return mark_key(value)
    if re.search(r'[^\w\s\-"/]', value) or re.search(r'[^\x00-\x7f]', unicodedata.normalize('NFKC', value)):
        return ''
    key = mark_key(value)
    if key.startswith('PRP') and TAG.fullmatch(key[3:]):
        key = key[3:]
    if key=='SC' or key in SAMPLE_MARKS:
        return key if unicodedata.normalize('NFKC',value).upper()==key else ''
    if key in STATES or (re.search(r'[A-Z]',key) and re.search(r'\d',key)):
        return key
    if '"' in value or '/' in value:
        return key
    return ''


def drawing_marks(data, index):
    rows = {}
    def add(value, handle, kind, label=None, tag=False, alias=None):
        key = mark_key(alias or value)
        if key:
            rows.setdefault((key, handle, label), (key, value, handle, kind, label, tag))

    def add_field(raw,handle,kind,label,role):
        add(raw,handle,kind,label)
        for term in field_terms(raw):add(raw,handle,kind,label,alias=term)
        if role=='state':
            for token in raw.upper().split():
                if token in STATES:add(raw,handle,kind,label,alias=token)

    owners = index['owners']
    objects = index['objects']
    for handle, obj in objects.items():
        kind = obj['kind']
        tag = obj.get('tag') or obj['title']
        if (kind in {'阀门','仪表','保护元件'} and TAG.fullmatch(tag)) or (kind=='设备' and obj.get('tag')):
            add(tag, handle, kind, tag=True)
        if kind in ('管线标注','仪表参数标注') or (kind=='原图标注' and obj.get('sourceRole')):
            add_field(obj['title'],handle,kind,None,obj.get('labelRole'))
        for entry in obj.get('labels', ()):
            raw=entry['text']
            if entry.get('role') in {'spec','state','setpoint','condition'} or VALVE_MARK.fullmatch(raw) or field_role(raw) or entry.get('sourceRole')=='XVT':
                add_field(raw,handle,kind,entry['handle'],entry.get('role'))
    for item in data['items']:
        if item['entity'] not in ('TEXT','MTEXT'):
            continue
        value = ' '.join(item.get('texts', ())).strip()
        tag=item.get('tag')
        if tag:
            printed=mark_key(value).removeprefix('PRP')
            kind='位号文字' if printed==mark_key(tag).removeprefix('PRP') else '文字引用'
            add(tag,item['handle'],kind)
        if data.get('platform')=='PRP' and value in SAMPLE_MARKS and item['handle'] not in owners:
            add(value,item['handle'],'原图标注')
            continue
        shape=dimension(value,source=True) if data.get('platform')=='PRP' else None
        if not VALVE_MARK.fullmatch(value) and not SUFFIX.fullmatch(value) and not (shape and COMPACT.fullmatch(shape[1])):
            continue
        owner = owners.get(item['handle'])
        if owner in objects:
            add(value, owner, objects[owner]['kind'], item['handle'])
        else:
            add(value, item['handle'], '原图标注')
    return list(rows.values())


def cache_path(vault, digest):
    return Path(vault)/'cache'/CACHE_DIR/(digest+'.json') if vault and digest else None


def load_marks(base, record, vault, digest, project=None):
    import index_cache
    cache=cache_path(vault,digest)
    if project is None:project=project_types(vault,record.get('platform'))
    legend_key=project[1]
    cached=index_cache.read(cache,legend_key)
    if cached is not None and isinstance(cached.get('rows'),list):return cached['rows']
    with index_cache.building(cache):
        cached=index_cache.read(cache,legend_key)
        if cached is not None and isinstance(cached.get('rows'),list):return cached['rows']
        data = json.loads((base/'output'/record['id']/'drawing.json').read_bytes())
        index = load_index(data,base,record,vault,digest,project)
        marks = drawing_marks(data,index)
        object_cache=(Path(vault)/'cache'/f'cad-objects-v{VERSION}'/(digest+'.json')) if cache else None
        if cache and legend_key==project_types(vault,record.get('platform'))[1] and index_cache.read(object_cache,legend_key) is not None:
            write_json(cache, dict(legendKey=legend_key,rows=marks))
        return marks


def exact_spec(value, key):
    shape=dimension(value,source=True)
    return bool(shape and COMPACT.fullmatch(shape[1]) and key in (mark_key(''.join(shape)),shape[1]))


def equipment_prefix(text):
    from autoflow_objects import EQUIPMENT_TAG
    return text.split('-',1)[0].upper() if EQUIPMENT_TAG.fullmatch(text) else ''


def matches(rows, needle, raw):
    result = []
    raw = normalized_query(raw)
    prefix = equipment_prefix(raw)
    exact_field=parameter_key(raw) or quantity_key(raw)
    shape=dimension(raw)
    for key, value, handle, kind, label, is_tag in rows:
        if kind in {'位号文字','文字引用'}:continue
        if kind=='设备' and prefix and equipment_prefix(value)!=prefix:continue
        # A leading numeral is a complete nominal size. Substring search would
        # incorrectly include 12-inch valves for a 2-inch query.
        if exact_field:
            found=key==exact_field
        elif needle=='SC' or needle in SAMPLE_MARKS:
            printed=unicodedata.normalize('NFKC',value).strip().upper()
            found=printed in SAMPLE_MARKS if needle=='SC' else printed==needle
        elif shape:
            source=dimension(value.strip(),source=True)
            found=bool(source and source[0]==shape[0] and suffix_matches(source[1],shape[1]))
        elif needle[0].isdigit():
            found=key.startswith(needle)
        else:
            found = key == needle if needle in STATES else needle in key
        if found:
            result.append((key != needle, dict(text=value,handle=label or handle,kind=kind)))
    result.sort(key=lambda r:(r[0], r[1]['text'], r[1]['handle']))
    return [entry for _,entry in result]
