"""Index named model-space INSERT instances, preserving the exact CAD spelling and handle."""
import json
from typing import NamedTuple

import index_cache
from management import write_json


class BlockIndex(NamedTuple):
    digest: str
    names: dict


def named_blocks(items):
    names = {}
    for item in items:
        name = item.get('block')
        if item.get('entity') == 'INSERT' and name and not name.startswith('*'):
            names.setdefault(name, []).append(item['handle'])
    return names


def load_blocks(base, record, root, digest):
    cache = root / 'cache' / 'cad-blocks-v1' / (digest + '.json')
    data = index_cache.read(cache, '')
    if data is None or not isinstance(data.get('names'), dict):
        with index_cache.building(cache):
            data = index_cache.read(cache, '')
            if data is None or not isinstance(data.get('names'), dict):
                drawing = base / 'output' / record['id'] / 'drawing.json'
                data = {'names': named_blocks(json.loads(drawing.read_bytes())['items'])}
                write_json(cache, data)
    names = {}
    for name, handles in data['names'].items():
        names.setdefault(name.casefold(), []).append((name, handles))
    return BlockIndex(digest, names)
