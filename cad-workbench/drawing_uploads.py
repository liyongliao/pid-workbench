"""Per-drawing CAD conversion. Only the publisher merges results into the library."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from management import read_json, write_json, stamp

CODE = Path(__file__).resolve().parent
ACTIVE = ('queued','processing','ready','publishing')
PARALLEL = 3


def validate_keys(meta):
    result = {}
    for key in ('batchId','requestId'):
        value = meta.get(key)
        if value:
            if not isinstance(value,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}',value):
                raise ValueError('批次或文件请求编号无效')
            result[key] = value
    return result


def replay(prior, job):
    fields = ('sha256','team','code','platform','filename','title')
    if any(prior.get(key)!=job.get(key) for key in fields):
        raise ValueError('同一文件请求编号已用于不同的文件或图纸信息')
    return prior


def parallelism():
    value=os.environ.get('PID_CAD_IMPORT_THREADS',str(PARALLEL))
    try: return min(8,max(1,int(value)))
    except ValueError: return PARALLEL


def convert(folder, job, resources, source_root=None):
    """Run CAD and roundtrip validation in a workspace unique to this attempt."""
    from workspace import initialize
    initialize(folder)
    uid=job['id']
    target=folder/'uploads'/uid
    target.mkdir(parents=True,exist_ok=True)
    write_json(folder/'data/upload-jobs'/(uid+'.json'), job)
    env=dict(os.environ,PID_DATA_ROOT=str(resources),PID_IMPORT_SOURCE_ROOT=str(source_root or folder.parent))
    with (target/'import.log').open('w') as log:
        run=subprocess.run([sys.executable,str(CODE/'scripts/import_drawing.py'),str(folder),uid],
                           stdout=log,stderr=log,timeout=600,env=env)
    if run.returncode:
        raise ValueError('CAD 转换或回读校验失败，已保留原件和该任务的 import.log。')
    if not (target/'result.json').is_file() or not (target/'verification.json').is_file():
        raise ValueError('图纸转换结果不完整')
    return folder


def prepared(root, uid):
    return root/'work'/'drawing-uploads'/uid


def prepare_managed(vault, payload):
    uid=payload['id']
    ready=prepared(vault.root,uid)
    if (ready/'uploads'/uid/'result.json').is_file():
        return
    ready.parent.mkdir(parents=True,exist_ok=True)
    # Only one preparer can claim a given id. Reclaim private attempts left by a killed worker.
    for previous in ready.parent.glob(uid+'-*'):
        if previous.is_dir() and not previous.is_symlink():shutil.rmtree(previous)
    with tempfile.TemporaryDirectory(dir=ready.parent,prefix=uid+'-') as tmp:
        stage=Path(tmp)/'library'
        try:
            convert(stage,payload,vault.view(vault.head()))
        except Exception:
            log=stage/'uploads'/uid/'import.log'
            if log.exists():
                logs=vault.root/'logs'
                logs.mkdir(exist_ok=True)
                shutil.copy2(log,logs/(uid+'-import.log'))
            raise
        stage.rename(ready)


def install_artifacts(source, destination, uid):
    """Patch an unpublished generation or a new local drawing's private paths."""
    for relative in (Path('output')/uid,Path('data/source-dxf/uploads')/uid,Path('data/roundtrip-check')/uid):
        dest=destination/relative
        dest.parent.mkdir(parents=True,exist_ok=True)
        if dest.exists():shutil.rmtree(dest)
        shutil.copytree(source/relative,dest)
    uploads=destination/'uploads'/uid
    uploads.mkdir(parents=True,exist_ok=True)
    for name in ('result.json','verification.json','import.log'):
        shutil.copy2(source/'uploads'/uid/name,uploads/name)


def merge(base, job, before_change=None):
    """Called under the single publication lock, against the latest manifest."""
    import references
    uid=job['id']
    bundle=read_json(base/'uploads'/uid/'result.json')
    manifest=read_json(base/'data/manifest.json')
    if any(r['id']==uid for r in manifest):
        return set()
    if any(r.get('sha256')==job['sha256'] and r.get('team','工艺')==job['team'] for r in manifest):
        raise ValueError('该专业已有相同的 DWG 原件')
    catalog=read_json(base/'data/catalog.json')+[bundle['catalog']]
    write_json(base/'data/titles.json',{**read_json(base/'data/titles.json',{}),uid:job['title']})
    previous=references.BASE
    try:
        references.BASE=base
        return references.rebuild(records=manifest+[bundle['manifest']],catalog=catalog,append=True,before_change=before_change)
    finally:
        references.BASE=previous


def carry_geometry_cache(vault,parent,stage,changed,new_id):
    """A newly resolved link does not change a historical drawing's CAD geometry."""
    from sheet_objects import VERSION
    from drawing_marks import CACHE_DIR
    from vault import sha
    validators=read_json(parent/'data/validators.json',{})
    cache=vault.root/'cache'
    for id in changed-{new_id}:
        old=validators.get(id+'/drawing.json')
        if not old:continue
        sources=[cache/folder/(old+'.json') for folder in
                 ('cad-centerlines-v1',f'cad-objects-v{VERSION}',CACHE_DIR)]
        if not any(src.is_file() for src in sources):continue
        relative=Path('output')/id/'drawing.json'
        digest=sha(stage/relative)
        if digest==old:continue
        # Object selection excludes reference text handles, even though its
        # resolved sheet targets do not affect symbols or printed marks.
        if any(src.exists() for src in sources[1:]):
            def object_inputs(base):
                doc=read_json(base/relative)
                return doc.get('platform'),{r['handle'] for r in doc.get('references',[])}
            if object_inputs(parent)!=object_inputs(stage):sources=sources[:1]
        for source in sources:
            try:
                # The cache files are immutable. Linking publishes the alias atomically.
                os.link(source,source.with_name(digest+'.json'))
            except (FileExistsError,FileNotFoundError):pass
            except OSError:
                # Volumes without hard links can copy this optional derivative.
                with tempfile.NamedTemporaryFile(dir=source.parent,delete=False) as temp:
                    tmp=Path(temp.name)
                try:
                    shutil.copyfile(source,tmp)
                    os.replace(tmp,source.with_name(digest+'.json'))
                finally:tmp.unlink(missing_ok=True)


def finish_record(base, job):
    write_json(base/'data/upload-jobs'/(job['id']+'.json'),
               dict(job,status='complete',message='导入完成，已建立图形、设备与关联索引',drawing=job['id'],finishedAt=stamp()))


def backup_local(base, job):
    # The resolver journals each changed historical drawing immediately before writing it.
    uid=job['id']
    journal=base/'data/upload-recovery'/uid
    journal.mkdir(parents=True,exist_ok=True)
    names=[Path('data')/name for name in ('manifest.json','catalog.json','titles.json','link-evidence.json','reference-audit.json','reference-inputs-v1.json')]
    absent=[]
    for relative in names:
        path=base/relative
        if not path.exists():
            absent.append(str(relative))
            continue
        dst=journal/'before'/relative
        dst.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(path,dst)
    write_json(journal/'ready.json',absent)
    return journal


def backup_drawing(base, journal, drawing):
    if drawing==journal.name:return  # The new drawing is removed during recovery.
    relative=Path('output')/drawing/'drawing.json'
    destination=journal/'before'/relative
    destination.parent.mkdir(parents=True,exist_ok=True)
    staging=journal/'copying'
    shutil.copy2(base/relative,staging)
    os.replace(staging,destination)


def recover_local(base, journal):
    marker=journal/'ready.json'
    if marker.is_file():
        uid=journal.name
        for relative in (Path('output')/uid,Path('data/source-dxf/uploads')/uid,Path('data/roundtrip-check')/uid):
            shutil.rmtree(base/relative,ignore_errors=True)
        for relative in read_json(marker): (base/relative).unlink(missing_ok=True)
        before=journal/'before'
        for file in before.rglob('*'):
            if file.is_file():
                path=base/file.relative_to(before)
                shutil.copy2(file,path)
    shutil.rmtree(journal)
