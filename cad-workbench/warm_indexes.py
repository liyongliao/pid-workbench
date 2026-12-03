"""Warm missing PRP indexes off the HTTP threads with two bounded CAD readers."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import pickle
import subprocess
import sys
import tempfile
import threading

lanes = ThreadPoolExecutor(max_workers=2, thread_name_prefix='prp-index')


def schedule(manager):
    from drawing_marks import cache_path, VERSION
    from index_cache import read
    from sheet_objects import project_types
    if getattr(manager,'warming_index',None) is manager.search_index:
        return
    manager.warming_index=manager.search_index
    if (os.cpu_count() or 1)<2:return
    work = deque()
    records, project = manager.manifest, manager.legend_project
    for record in records.values():
        source=record.get('workingDxf') or record.get('dxf')
        if record.get('platform')!='PRP' or not source:continue
        try:digest=manager.drawing_digest(record['id'])
        except FileNotFoundError:continue
        if read(cache_path(manager.asset_root,digest),project[1]) is None:
            work.append((record,digest,source))
    if len(work)<2:return

    queue_lock=threading.Lock()
    def run_lane():
        child=None
        try:
            while project_types(manager.asset_root,'PRP')[1]==project[1]:
                with queue_lock:
                    if not work:break
                    record,digest,source=work.pop()  # Foreground search starts at the other end.
                if read(cache_path(manager.asset_root,digest),project[1]) is not None:continue
                contents=None
                if not manager.vault:
                    # The local publisher replaces files in place. Pin both inputs at one
                    # revision, then release the publication lock before parsing any CAD.
                    with manager.lock:
                        if manager.manifest is not records:return
                        try:
                            contents=((manager.base/'output'/record['id']/'drawing.json').read_bytes(),
                                      (manager.base/source).read_bytes())
                        except FileNotFoundError:continue
                if child is None:
                    child=subprocess.Popen([sys.executable,str(Path(__file__).resolve())],
                                           stdin=subprocess.PIPE,stdout=subprocess.PIPE)
                pickle.dump((VERSION,manager.base,record,manager.asset_root,digest,project,contents),child.stdin,
                            protocol=pickle.HIGHEST_PROTOCOL)
                child.stdin.flush()
                if child.stdout.read(1)!=b'.':break
        except OSError:
            # A stopped prewarmer leaves the ordinary, synchronous request path available.
            pass
        finally:
            if child is not None:
                child.stdin.close()
                child.stdout.close()
                child.wait()
    for _ in range(2):lanes.submit(run_lane)


def serve():
    from drawing_marks import load_marks,VERSION
    if hasattr(os,'nice'):os.nice(3)
    while True:
        try:version,base,record,root,digest,project,contents=pickle.load(sys.stdin.buffer)
        except EOFError:return
        if version!=VERSION:return
        try:
            if contents is None:
                load_marks(base,record,root,digest,project)
            else:
                with tempfile.TemporaryDirectory(prefix='prp-index-') as tmp:
                    base=Path(tmp)
                    drawing=base/'output'/record['id']/'drawing.json'
                    drawing.parent.mkdir(parents=True)
                    drawing.write_bytes(contents[0])
                    (base/'source.dxf').write_bytes(contents[1])
                    load_marks(base,dict(record,workingDxf='source.dxf'),root,digest,project)
        except Exception:
            import traceback
            traceback.print_exc()
        try:
            sys.stdout.buffer.write(b'.')
            sys.stdout.buffer.flush()
        except BrokenPipeError:return


if __name__=='__main__':serve()
