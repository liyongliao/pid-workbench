"""Durable, local model imports. Only atomically installed derivatives enter the catalog."""
import hashlib
import json
import os
import re
import shutil
import sqlite3
import struct
import zlib
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

from management import read_json, write_json

NATIVE_READER_VERSION = 2
RVM_TOLERANCE_METRES = .001


def converter():
    configured = os.environ.get('PID_NWD_CONVERTER') or 'nwcio'
    return shutil.which(configured) or shutil.which(str(Path.home()/'.dotnet/tools/nwcio'))


def rvm_converter():
    configured = os.environ.get('PID_RVM_CONVERTER') or 'rvmparser'
    return shutil.which(configured) or shutil.which(str(Path.home()/'.local/bin/rvmparser'))


def receive(root, stream, size, name):
    if not name or name in ('.', '..') or any(ch in '/\\' or ord(ch)<32 for ch in name) or len(name.encode())>240:
        raise ValueError('模型文件名无效')
    suffix = Path(name).suffix.lower()
    if suffix not in ('.nwd', '.glb', '.rvm') or not 0 < size <= 2*1024**3:
        raise ValueError('请选择 2 GB 以内的 NWD、RVM 或 GLB 文件')
    jobs = root/'model-imports'
    jobs.mkdir(exist_ok=True)
    job = uuid.uuid4().hex
    (jobs/'queue').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=jobs) as tmp:
        staged = Path(tmp)/job
        (staged/'source').mkdir(parents=True)
        digest = hashlib.sha256()
        with (staged/'source'/name).open('wb') as out:
            while size:
                block = stream.read(min(size, 1024**2))
                if not block:
                    raise ValueError('模型上传中断，请重新上传')
                out.write(block)
                digest.update(block)
                size -= len(block)
        if suffix=='.glb':
            with (staged/'source'/name).open('rb') as f:
                if f.read(4)!=b'glTF':
                    raise ValueError('文件不是有效的 GLB')
        if suffix=='.rvm':
            with (staged/'source'/name).open('rb') as f:
                if f.read(16)!='HEAD'.encode('utf-32-be'):
                    raise ValueError('文件不是有效的 AVEVA 二进制 RVM')
        record = dict(id=job, name=name, digest=digest.hexdigest(), status='queued', message='已上传，等待建立模型索引')
        write_json(staged/'status.json',record)
        staged.rename(jobs/job)
        (jobs/'queue'/job).touch()
    return record


def status(root, job):
    if not re.fullmatch('[0-9a-f]{32}', job):
        raise ValueError('导入任务无效')
    result = read_json(root/'model-imports'/job/'status.json')
    if not result:
        raise ValueError('找不到导入任务')
    return result


def convert(root, job):
    record = status(root, job)
    folder = root/'model-imports'/job
    def progress(state, message, **fields):
        record.update(status=state, message=message, **fields)
        write_json(folder/'status.json', record)
    models = root/'models'
    models.mkdir(exist_ok=True)
    model = 'm-'+record['digest'][:32]
    for file in models.glob('*/editor/index.json'):
        if read_json(file).get('digest')==record['digest']:
            progress('complete','模型已入库', model=file.parent.parent.name)
            return
    source = folder/'source'/record['name']
    from scripts import prepare_nwd, nwd_native
    sys.path.insert(0, str(Path(__file__).parent/'scripts'))
    # Reclaim only this job's private staging area after a worker restart.
    stage = folder/'building'
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir()
    try:
        output = stage/'model'
        glb = source
        parts = hierarchy = None
        counts = {}
        if source.suffix.lower()=='.rvm':
            engine=rvm_converter()
            if not engine:
                progress('waiting','RVM 原件已保存，等待 rvmparser 转换器。',readerVersion=NATIVE_READER_VERSION)
                return
            progress('processing','正在读取 AVEVA 原始模型层级并生成米制几何')
            glb=stage/'converted.glb'
            with tempfile.TemporaryFile() as log:
                result=subprocess.run([engine,'--output-gltf='+str(glb.resolve()),f'--tolerance={RVM_TOLERANCE_METRES}',
                                       '--cull-scale=-1',str(source.resolve())],
                                      stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,timeout=3600)
                if result.returncode or not glb.is_file():
                    raise ValueError(f'RVM 几何转换失败（退出码 {result.returncode}）')
                log.seek(0)
                counts.update(emptyGeometry=0,degeneratePolygons=0)
                for line in log:
                    counts['emptyGeometry'] += b'tessellation with no triangles' in line
                    counts['degeneratePolygons'] += b'Ignoring polygon with no valid contours' in line
        elif source.suffix.lower()=='.nwd':
            progress('processing','正在读取 NWD 构件、材质和实例位置')
            try:
                parts,hierarchy,counts=nwd_native.extract(source,stage)
                glb=None
            except (nwd_native.UnsupportedNwd, UnicodeError, zlib.error, struct.error, RecursionError) as error:
                engine=converter()
                if not engine:
                    progress('waiting',f'{error}。源文件已保存，等待扩展转换器。',readerVersion=NATIVE_READER_VERSION)
                    return
                progress('processing','正在使用扩展转换器读取 NWD')
                glb = stage/'converted.glb'
                with tempfile.TemporaryFile() as log:
                    env=os.environ.copy()
                    local_runtime=Path.home()/'.dotnet'
                    if (local_runtime/'dotnet').is_file() and 'DOTNET_ROOT' not in env:
                        env['DOTNET_ROOT']=str(local_runtime)
                    result=subprocess.run([engine,str(source),str(glb)],env=env,stdin=subprocess.DEVNULL,
                                          stdout=log,stderr=subprocess.STDOUT,timeout=3600)
                    if result.returncode or not glb.is_file():
                        log.seek(max(0, log.tell()-2048))
                        lines = log.read().decode('utf-8', errors='replace').splitlines()
                        detail = next((line.strip() for line in reversed(lines) if line.strip()), '没有生成 GLB')
                        raise ValueError(f'NWD 读取失败：{error}。扩展转换器退出码 {result.returncode}：{detail[:120]}')
        progress('processing','正在建立构件树、空间分块和审查线稿')
        try:
            display_name = 'G 平台' if re.search(r'(?:^|[-_ ])WHPG(?:$|[-_ ])',source.stem,re.I) else None
            prepare_nwd.prepare(output,hierarchy,source,parts=parts,glb=glb,name=display_name)
        except (OSError, ValueError, sqlite3.Error) as error:
            raise ValueError(f'模型分块或发布索引生成失败：{error}') from error
        from model_assets import asset_counts
        index=read_json(output/'editor/index.json')
        counts['assetCounts']=asset_counts(output/'editor',index)
        if source.suffix.lower()=='.rvm':
            index.update(emptyGeometry=counts['emptyGeometry'],degeneratePolygons=counts['degeneratePolygons'],
                         tessellationToleranceMetres=RVM_TOLERANCE_METRES)
            write_json(output/'editor/index.json',index)
        # Originals travel with ready models in project backups.
        original=output/'original'
        original.mkdir()
        try:
            os.link(source,original/source.name)
        except OSError:
            shutil.copyfile(source,original/source.name)
        output.rename(models/model)
        progress('complete','模型已可浏览和审查', model=model, **counts)
    finally:
        shutil.rmtree(stage, ignore_errors=True)


PENDING = ('queued','processing','waiting')
FINISHED = ('complete','failed')
BUSY_EXIT = 75


def recover_queue(root):
    queue=root/'model-imports/queue'
    for path in queue.parent.glob('*/status.json'):
        if not re.fullmatch('[0-9a-f]{32}',path.parent.name):continue
        try:
            record=read_json(path)
            if isinstance(record,dict) and record.get('status') in PENDING:
                queue.mkdir(exist_ok=True)
                (queue/path.parent.name).touch()
        except (OSError,ValueError):continue


def run_ticket(root,ticket):
    if not ticket.is_file():return
    if not re.fullmatch('[0-9a-f]{32}',ticket.name):
        ticket.unlink(missing_ok=True)
        return
    path=ticket.parent.parent/ticket.name/'status.json'
    try:record=json.loads(path.read_bytes())
    except FileNotFoundError:
        ticket.unlink(missing_ok=True)
        return
    state=record.get('status') if isinstance(record,dict) else None
    if state in FINISHED:
        # A crash can leave a ticket after the child has already committed its result.
        ticket.unlink(missing_ok=True)
        return
    if state not in PENDING:return
    if state=='waiting' and record.get('readerVersion')==NATIVE_READER_VERSION:
        available=rvm_converter if Path(record.get('name','')).suffix.lower()=='.rvm' else converter
        if not available():return
    failure='后台转换已结束，任务未能完成'
    try:
        result=subprocess.run([sys.executable,__file__,str(root),ticket.name],check=False)
        if result.returncode==BUSY_EXIT:return
        if result.returncode:failure='后台转换进程中断，模型未入库'
    except (OSError,subprocess.SubprocessError) as exc:
        failure=str(exc)[:300]
    # Always re-read the child's committed state, including on a nonzero exit.
    latest=read_json(path)
    if not isinstance(latest,dict):return
    if latest.get('status') in ('queued','processing'):
        latest.update(status='failed',message=failure)
        write_json(path,latest)
    if latest.get('status') in FINISHED:ticket.unlink(missing_ok=True)


def poll_queue(root):
    for ticket in sorted((root/'model-imports/queue').glob('*')):
        try:run_ticket(root,ticket)
        except (OSError,ValueError,TypeError,KeyError):
            # Preserve unreadable records and retry after the file is repaired.
            continue


def worker(root):
    recover_queue(root)
    while True:
        poll_queue(root)
        time.sleep(1)


def convert_ticket(root,job):
    from service_lock import acquire
    state=status(root,job)
    if state.get('status') in FINISHED:return 0
    queue=root/'model-imports/queue'
    queue.mkdir(exist_ok=True)
    # The lock belongs to the child, so a replacement worker cannot start a second
    # converter for the same ticket while the first child is finishing.
    try:lock=acquire(queue/job)
    except RuntimeError:return BUSY_EXIT
    with lock:
        if status(root,job).get('status') in FINISHED:return 0
        try:
            convert(root,job)
        except Exception as error:
            record=status(root,job)
            if record.get('status') not in FINISHED:
                record.update(status='failed',message='导入失败 · '+str(error)[:250])
                write_json(root/'model-imports'/job/'status.json',record)
    return 0


if __name__=='__main__':
    sys.exit(convert_ticket(Path(sys.argv[1]),sys.argv[2]))
