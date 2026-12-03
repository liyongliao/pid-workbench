"""Project identified physical P&ID symbols onto their original sheet handles."""
import json

from sheet_objects import load_index


def locations(data, index, kinds=('阀门', '保护元件')):
    if data.get('platform') != 'PRP':
        return []
    items = {item['handle']: item for item in data['items']}
    rows = []
    for handle, obj in index['objects'].items():
        if obj['kind'] not in kinds or handle not in items:
            continue
        row = dict(handle=handle, title=obj['title'])
        if obj['kind'] == '保护元件':
            row['kind'] = obj['kind']
        item = items[handle]
        if item.get('entity') == 'INSERT' and item.get('block'):
            row['block'] = item['block']
        if obj.get('tag'):
            row['tag'] = obj['tag']
            fields = [dict(handle=label['handle'],text=label['text'],role=label['role'],basis=label.get('association',''))
                      for label in obj.get('labels',()) if label.get('role') in ('function','loop','suffix')
                      and index['owners'].get(label['handle'])==handle]
            if fields:
                row['tagFields']=fields
        if obj['kind'] == '管件':
            rows.append(row)
            continue
        specs = [dict(handle=label['handle'], text=label['text'], basis=label.get('association',''))
                 for label in obj.get('labels', ()) if label.get('role') == 'spec'
                 and index['owners'].get(label['handle']) == handle]
        if specs:
            row['specs'] = specs
        rows.append(row)
    return rows


def load_locations(base, record, root, digest, project, kinds=('阀门', '保护元件')):
    data = json.loads((base/'output'/record['id']/'drawing.json').read_bytes())
    return locations(data, load_index(data, base, record, root, digest, project), kinds)
