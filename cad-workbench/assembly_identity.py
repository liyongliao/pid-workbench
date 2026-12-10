"""Preserve reviewed geometry identities across reference-only library appends."""
import contextlib
import hashlib
import json
from pathlib import Path

from management import read_json, write_json

IDENTITIES = 'assembly-identities-v1.json'


def same_drawing(parent, current, drawing, old_digest, new_digest):
    path=Path('output')/drawing/'drawing.json'
    before=(parent/path).read_bytes()
    after=(current/path).read_bytes()
    if hashlib.sha256(before).hexdigest()!=old_digest or hashlib.sha256(after).hexdigest()!=new_digest:
        return False
    old=json.loads(before)
    new=json.loads(after)
    old.pop('references',None)
    new.pop('references',None)
    return old==new


def current_aliases(rows, validators):
    return {id:value for id,value in rows.items() if isinstance(value,list) and len(value)==2
            and validators.get(id+'/drawing.json')==value[0]}


def add_verified(rows, parent, current, old, changes):
    for id,digest in changes.items():
        source=old.get(id+'/drawing.json')
        if not source or source==digest:continue
        ancestor=rows.pop(id,[source,source])
        if same_drawing(parent,current,id,source,digest):
            rows[id]=[digest,ancestor[1]]


def known(vault, base, validators):
    """Existing releases from before the upgrade can be proven from their immutable parents."""
    if not vault:return {}
    generation=base.parent.name
    cache=vault.root/'cache/assembly-identities-v1'
    history=[]
    with contextlib.closing(vault.connect()) as db:
        while True:
            stamp=base/'data'/IDENTITIES
            memo=cache/(generation+'.json')
            if stamp.is_file() or memo.is_file():
                rows=read_json(stamp if stamp.is_file() else memo,{})
                break
            release=db.execute('SELECT parent,kind,drawings FROM releases WHERE id=?',(generation,)).fetchone()
            if not release:
                rows={}
                break
            history.append((generation,release))
            generation=release['parent']
            base=vault.view(generation)
    for generation,release in reversed(history):
        parent=vault.view(release['parent'])
        dest=vault.view(generation)
        old=read_json(parent/'data/validators.json',{})
        new=read_json(dest/'data/validators.json',{})
        rows=current_aliases(rows,old)
        if release['kind']=='upload':
            appended=set(json.loads(release['drawings']))
            changes={k.split('/')[0]:v for k,v in new.items() if k.endswith('/drawing.json') and k in old
                     and old[k]!=v and k.split('/')[0] not in appended}
            add_verified(rows,parent,dest,old,changes)
        rows=current_aliases(rows,new)
        write_json(cache/(generation+'.json'),rows)
    return current_aliases(rows,validators)


def record_append(vault, parent, stage, changed, new_id):
    old=read_json(parent/'data/validators.json',{})
    rows=known(vault,parent,old)
    rows.pop(new_id,None)
    changes={id:hashlib.sha256((stage/'output'/id/'drawing.json').read_bytes()).hexdigest()
             for id in changed-{new_id}}
    add_verified(rows,parent,stage,old,changes)
    write_json(stage/'data'/IDENTITIES,rows)
