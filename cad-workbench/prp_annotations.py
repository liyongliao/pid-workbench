"""Read literal PRP annotation fields and source notes without assigning an owner by proximity."""
import re
import json
import unicodedata

VALUE = r'[+-]?\d+(?:\.\d+)?\s*(?:(?:kPa|MPa|bar)(?:G|\s*\(\s*G\s*\))?|mm|°C)'
SCALAR = re.compile(VALUE,re.I)
PARAMETER = re.compile(r'(HH|LL|H|L|ON|OFF|REF)\s*:\s*('+VALUE+r'|HOLD(?:\s*\d+)?)?',re.I)
PARAMETER_PREFIX = re.compile(r'(?:HH|LL|H|L|ON|OFF|REF)\s*:',re.I)
SETPOINT = re.compile(r'SP\s*:\s*('+VALUE+r')',re.I)
HOLD = re.compile(r'(?:SIZE|SP)\s*:\s*(HOLD(?:\s*\d+)?)',re.I)
DIMENSIONS = r'[\d /]+["″](?:\s*[x×]\s*[\d /]+["″])?'
COMPOUND = re.compile(r'SIZE\s*:\s*('+DIMENSIONS+r')\s+SP\s*:\s*('+VALUE+r')\s+(\((?:FIRE|BLOCKAGE|TUBE RUPTURE)\))',re.I)
SIZE_NOTE = re.compile(r'SIZE\s*:\s*(?:HOLD\s+\d+|[\d /]+["″](?:\s*[x×]\s*[\d /]+["″])?)',re.I)
CONDITION = re.compile(r'\((?:FIRE|BLOCKAGE|TUBE RUPTURE)\)',re.I)
END_NOTE = re.compile(r'(?:\d+[.)]\s*)?(?:FOR\s+)?THE DETAIL END TYPE OF VALVES?(?: CONNECTION)?[, ]+REFERS? TO SPECIFICATION (?:OF|FOR) PIPING MATERIAL\.*',re.I)

def parameter_text(raw):
    text=unicodedata.normalize('NFKC',raw).strip().replace('−','-')
    # Code page 5 (CP936) A1E3 is the degree character in the source DXF MIF encoding.
    return re.sub(r'\\M\+5A1E3|%%D|\\U\+00B0','°',text,flags=re.I)


def value_key(text):
    return re.sub(r'\s+','',text.upper()).replace('(G)','G')


def parameter_key(raw):
    if ':' not in raw and '：' not in raw:return ''
    m=PARAMETER.fullmatch(parameter_text(raw))
    return m[1].upper()+':'+value_key(m[2] or '') if m else ''


def quantity_key(raw):
    if not raw or raw[:1] not in '+-−0123456789':return ''
    text=parameter_text(raw)
    return value_key(text) if SCALAR.fullmatch(text) else ''


def field_role(text):
    if parameter_key(text):return 'instrumentParameter'
    if SETPOINT.fullmatch(text):return 'setpoint'
    if HOLD.fullmatch(text) or COMPOUND.fullmatch(text):return 'note'
    if CONDITION.fullmatch(text):return 'condition'
    if SIZE_NOTE.fullmatch(text):return 'note' if 'HOLD' in text.upper() else 'spec'
    return None


def field_terms(raw):
    if key:=parameter_key(raw):return [key.partition(':')[2]] if not key.endswith(':') else []
    for pattern in (COMPOUND,SETPOINT,HOLD):
        match=pattern.fullmatch(raw)
        if match:return list(match.groups())
    if SIZE_NOTE.fullmatch(raw):return [raw.partition(':')[2].strip()]
    return []


def legend_notes(items,document):
    texts=[(i,' '.join(i.get('texts',[])).strip()) for i in items if i['entity'] in ('TEXT','MTEXT') and i.get('xy')]
    result=[]
    for item,raw in texts:
        words=' '.join(raw.split());handles=[item['handle']]
        if not END_NOTE.fullmatch(words):
            if document is None or not re.search(r'END TYPE OF VALVES?.*SPECIFICATION(?: FOR)?$',words,re.I):continue
            cad=document.entitydb.get(item['handle'])
            if cad is None or cad.dxftype()!='TEXT' or abs(cad.dxf.get('rotation',0))>.1:continue
            height=cad.dxf.height
            x,y=item['xy']
            matches=[]
            for other,tail in texts:
                xx,yy=other['xy']
                if other.get('layer')!=item.get('layer') or not (.4*height<y-yy<4*height and abs(xx-x)<4*height):continue
                if END_NOTE.fullmatch(words+' '+tail):matches.append((other['handle'],tail))
            if len(matches)!=1:continue
            handle,value=matches[0];handles.append(handle);words+=' '+value
        result.append(dict(topic='valveEnds',handles=handles,text=words))
    return result


def review_annotations(items, index):
    ambiguous = set(index.get('ambiguous', ()))
    candidates = index.get('candidates', {})
    result = []
    for item in items:
        handle = item['handle']
        if item['entity'] not in ('TEXT', 'MTEXT') or handle in index['owners']:
            continue
        text = ' '.join(item.get('texts', ())).strip()
        record = index['objects'].get(handle, {})
        if not text or record.get('kind')=='仪表参数标注' or (record.get('kind') != '原图标注' and handle not in ambiguous
                        and unicodedata.normalize('NFKC', text).upper() not in ('SC1', 'SC2')):
            continue
        count = len(candidates.get(handle, ()))
        if count:
            reason = f'{count} 处位置候选'
        elif handle in ambiguous:
            reason = '归属有歧义'
        else:
            reason = record.get('evidence') or '缺少所属记录'
        result.append(dict(handle=handle, text=text, role=record.get('sourceRole', ''), reason=reason))
    return result


def load_review(base, record, root, digest, project):
    from sheet_objects import load_index
    data = json.loads((base / 'output' / record['id'] / 'drawing.json').read_bytes())
    index = load_index(data, base, record, root, digest, project)
    return review_annotations(data['items'], index)
