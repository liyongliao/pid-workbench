"""Index immutable job identifiers once and read live status only for requested jobs."""
from functools import lru_cache
import threading
from management import read_json


class JobHistory:
    def __init__(self,folder,pattern='*.json'):
        self.folder=folder
        self.pattern=pattern
        self.directory_stamp=None
        self.keys={}
        self.ordered=lru_cache(maxsize=128)(self._ordered)
        self.lock=threading.RLock()

    def _refresh(self):
        try:stamp=self.folder.stat().st_mtime_ns
        except FileNotFoundError:stamp=0
        if stamp==self.directory_stamp:return
        paths=set(self.folder.glob(self.pattern))
        if stamp and self.pattern=='*/job.json' and any(child.is_dir() and child/'job.json' not in paths for child in self.folder.iterdir()):
            # A batch publisher creates its directory before it atomically installs job.json.
            stamp=None
        if paths!=self.keys.keys():self.ordered.cache_clear()
        for path in self.keys.keys()-paths:
            del self.keys[path]
        for path in paths-self.keys.keys():
            row=read_json(path)
            if row is None:continue
            self.keys[path]={k:row.get(k) for k in ('id','createdAt','batchId','requestId','actor','sha256','team')}
        self.directory_stamp=stamp

    def _ordered(self,filters,ascending):
        paths=(p for p,keys in self.keys.items() if all(keys.get(k)==v for k,v in filters))
        return sorted(paths,key=lambda p:(self.keys[p]['createdAt'] or '',p.as_posix()),reverse=not ascending)

    def rows(self,limit=None,ascending=False,**filters):
        if limit==0:return []
        with self.lock:
            self._refresh()
            ordered=self.ordered(tuple(sorted(filters.items())),ascending)
        return [row for path in ordered[:limit] if (row:=read_json(path)) is not None]
