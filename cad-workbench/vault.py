"""Durable job queue, immutable originals and transactional publication pointers."""
import contextlib
import errno
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from types import SimpleNamespace
import threading
import time
import uuid
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

TEAMS = ("工艺", "动力", "机械", "电气")


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def clone(src, dst):
    """Clone a directory on APFS or reflink-capable Linux filesystems."""
    if dst.exists():
        raise FileExistsError(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if sys.platform == "darwin":
        # APFS can clone the entire directory tree in one call. cp -cR issues
        # a separate clone for each file. Other volumes retain the cp fallback.
        import ctypes
        clonefile=getattr(ctypes.CDLL(None),"clonefile",None)
        if clonefile is not None:
            clonefile.argtypes=(ctypes.c_char_p,ctypes.c_char_p,ctypes.c_uint32)
            clone_acl=0x0004
            if clonefile(os.fsencode(src),os.fsencode(dst),clone_acl)==0:return
        args = ["cp", "-cRp", str(src), str(dst)]
    elif sys.platform.startswith("linux"):
        args = ["cp", "-a", "--reflink=auto", str(src), str(dst)]
    else:
        shutil.copytree(src, dst)
        return
    if subprocess.run(args, stderr=subprocess.DEVNULL).returncode:
        shutil.rmtree(dst, ignore_errors=True)
        shutil.copytree(src, dst)


def original(base, record, *, vault_root=None):
    if record.get("archived"):
        digest = record["sha256"]
        if not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError("原件摘要无效")
        root = Path(vault_root) if vault_root is not None else Path(os.environ["PID_VAULT"])
        return root / "originals" / digest[:2] / (digest + ".dwg")
    root = Path(os.environ.get('PID_IMPORT_SOURCE_ROOT',base.parent)).resolve()
    path = (root / record["source"]).resolve()
    if not path.is_relative_to(root):
        raise ValueError("原件路径无效")
    return path


def archive(root, source, digest, *, received=False):
    """Archive a source, optionally consuming a private upload already hashed during reception."""
    if not received and sha(source) != digest:
        raise ValueError("原件校验失败：" + source.name)
    target = root / "originals" / digest[:2] / (digest + ".dwg")
    if target.exists():
        if sha(target) != digest:
            raise ValueError("资料盘原件校验失败")
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    if received:
        if sha(source)!=digest:raise ValueError("传输暂存原件校验失败")
        source.chmod(0o444)
        try:
            os.replace(source,target)
            return target
        except OSError as error:
            if error.errno!=errno.EXDEV:raise
    temp = target.with_suffix("." + uuid.uuid4().hex)
    try:
        shutil.copyfile(source, temp)
        if sha(temp) != digest:
            raise ValueError("原件复制过程中发生变化")
        temp.chmod(0o444)
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)
    return target


@lru_cache(maxsize=2)
def published_files(path, stamp):
    manifest=json.loads(path.read_bytes())
    return frozenset((r.get('team','工艺'),r['sha256']) for r in manifest if r.get('sha256'))


class Vault:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.db = self.root / "workbench.sqlite3"
        self.local = threading.local()
        self.wait_for_writer = False
        with contextlib.closing(self.connect()) as db, db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS head(id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS assets(drawing TEXT NOT NULL,name TEXT NOT NULL,digest TEXT NOT NULL,generation TEXT NOT NULL,
                    PRIMARY KEY(drawing,name,digest));
                CREATE TABLE IF NOT EXISTS drawings(id TEXT PRIMARY KEY, team TEXT NOT NULL, code TEXT NOT NULL, revision INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, kind TEXT NOT NULL, parent TEXT NOT NULL,
                    status TEXT NOT NULL, actor TEXT NOT NULL, payload TEXT NOT NULL, created TEXT NOT NULL, message TEXT NOT NULL);
                DROP INDEX IF EXISTS one_active_job;
                CREATE INDEX IF NOT EXISTS job_queue ON jobs(kind,status);
                CREATE INDEX IF NOT EXISTS job_history_kind ON jobs(kind);
                CREATE INDEX IF NOT EXISTS upload_requests ON jobs(actor,json_extract(payload,'$.batchId'),json_extract(payload,'$.requestId')) WHERE kind='upload';
                CREATE INDEX IF NOT EXISTS upload_batches ON jobs(json_extract(payload,'$.batchId')) WHERE kind='upload';
                CREATE INDEX IF NOT EXISTS upload_content ON jobs(json_extract(payload,'$.team'),json_extract(payload,'$.sha256')) WHERE kind='upload';
                CREATE TABLE IF NOT EXISTS releases(id TEXT PRIMARY KEY, parent TEXT NOT NULL, actor TEXT NOT NULL,
                    created TEXT NOT NULL, kind TEXT NOT NULL, drawings TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS accounts(login TEXT PRIMARY KEY, name TEXT NOT NULL, secret TEXT NOT NULL,
                    teams TEXT NOT NULL, enabled INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS sheet_ai_config(id INTEGER PRIMARY KEY CHECK(id=1),endpoint TEXT,model TEXT,secret TEXT);
                CREATE TABLE IF NOT EXISTS sheet_ai_jobs(
                    id INTEGER PRIMARY KEY, drawing TEXT NOT NULL, digest TEXT NOT NULL, generation TEXT NOT NULL,
                    state TEXT NOT NULL, actor TEXT NOT NULL, model TEXT NOT NULL, created TEXT NOT NULL,
                    recipe TEXT, message TEXT DEFAULT '', reviewer TEXT, reviewed TEXT);
                CREATE UNIQUE INDEX IF NOT EXISTS sheet_ai_active ON sheet_ai_jobs(drawing,digest)
                    WHERE state IN ('queued','running');
                DROP INDEX IF EXISTS sheet_ai_pending;
                CREATE UNIQUE INDEX IF NOT EXISTS sheet_ai_live ON sheet_ai_jobs(drawing) WHERE state='published';
                CREATE INDEX IF NOT EXISTS sheet_ai_queue ON sheet_ai_jobs(state,id);
                CREATE TABLE IF NOT EXISTS nwd_scenes(model TEXT,digest TEXT,revision INTEGER,document TEXT NOT NULL,actor TEXT NOT NULL,stamp TEXT NOT NULL,PRIMARY KEY(model,digest,revision));
                CREATE TABLE IF NOT EXISTS model_links(drawing TEXT, handle TEXT, model TEXT, digest TEXT, object INTEGER NOT NULL, PRIMARY KEY(drawing,handle,model,digest));
                CREATE TABLE IF NOT EXISTS manual_links(id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS drawing_references(drawing TEXT NOT NULL, handle TEXT NOT NULL, code TEXT NOT NULL, targets TEXT NOT NULL, preferred TEXT);
                CREATE INDEX IF NOT EXISTS references_by_source ON drawing_references(drawing,handle);
                CREATE TABLE IF NOT EXISTS audit(event TEXT PRIMARY KEY, stamp TEXT NOT NULL, record TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS audit_by_time ON audit(stamp);
                CREATE TABLE IF NOT EXISTS heartbeat(id INTEGER PRIMARY KEY CHECK(id=1), stamp REAL NOT NULL, capabilities TEXT NOT NULL);
            """)

        self.db.chmod(0o600)

    def connect(self):
        db = sqlite3.connect(self.db, timeout=20)
        db.row_factory = sqlite3.Row
        return db

    @contextlib.contextmanager
    def transaction(self):
        if getattr(self.local, "db", None) is not None:
            yield self.local.db
            return
        with contextlib.closing(self.connect()) as db, db:
            while True:
                try:
                    db.execute("BEGIN IMMEDIATE")
                    break
                except sqlite3.OperationalError as error:
                    code=getattr(error,'sqlite_errorcode',0)&255
                    if not self.wait_for_writer or code not in (sqlite3.SQLITE_BUSY,sqlite3.SQLITE_LOCKED):raise
                    time.sleep(.05)
            self.local.db = db
            try:
                yield db
            finally:
                self.local.db = None

    def head(self):
        with contextlib.closing(self.connect()) as db, db:
            row = db.execute("SELECT generation FROM head").fetchone()
        return row[0] if row else None

    def view(self, generation):
        if not generation or not re.fullmatch("[a-zA-Z0-9_-]+", generation):
            raise ValueError("资料盘尚未初始化或修订号无效")
        return self.root / "revisions" / generation / "library"

    def index(self, db, base, changed=None, added=None):
        def read(name, default):
            path = base / "data" / name
            return json.loads(path.read_text()) if path.exists() else default
        manifest=read("manifest.json",[])
        names=("drawing.json","chinese.svg","original.svg")
        validators=read("validators.json",{}) if added is not None else {}
        inherited=[item["id"] for item in manifest if item["id"]!=added]
        incremental=added is not None and all(id+"/"+name in validators for id in inherited for name in names)
        if incremental:
            targets=[(id,"drawing.json") for id in sorted(changed or ()) if id!=added]
            targets.extend((added,name) for name in names)
        else:
            validators={}
            targets=[(item["id"],name) for item in manifest for name in names]
        for id,name in targets:
            validators[id+"/"+name]=sha(base/"output"/id/name)
        (base/"data/validators.json").write_text(json.dumps(validators))
        db.executemany("INSERT OR IGNORE INTO assets VALUES(?,?,?,?)",[
            (*key.split("/"),digest,base.parent.name) for key,digest in validators.items() if key.endswith(".svg")
        ])
        revisions = read("attribute-edits.json", {}).get("revisions", {})
        db.execute("DELETE FROM drawings")
        db.executemany("INSERT INTO drawings VALUES(?,?,?,?)", [
            (r["id"], r.get("team","工艺"), r["code"], revisions.get(r["id"],0))
            for r in manifest
        ])

        self.seed_metadata(db,base)

    def overrides(self):
        with contextlib.closing(self.connect()) as db:
            row=db.execute("SELECT document FROM manual_links WHERE id=1").fetchone()
        return json.loads(row[0]) if row else {"revision":0,"links":{},"history":[]}

    def seed_metadata(self, db, base):
        from management import read_json
        catalog=read_json(base/"data/catalog.json",[])
        links=read_json(base/"data/manual-links.json",{"revision":0,"links":{},"history":[]})
        self.index_links(db,catalog,links)
        self.sync_audit(db,SimpleNamespace(base=base,overrides=links,catmap={d["id"]:d for d in catalog}))

    def index_links(self, db, catalog, overrides):
        db.execute("INSERT OR REPLACE INTO manual_links VALUES(1,?)",(json.dumps(overrides,ensure_ascii=False),))
        db.execute("DELETE FROM drawing_references")
        manual={}
        for key,ref in overrides["links"].items():
            manual.setdefault(ref["drawing"],{})[(ref["handle"],ref["code"])]=ref
        rows=[]
        for drawing in catalog:
            patches=manual.get(drawing["id"],{})
            refs={(r["handle"],r["code"]):r for r in drawing.get("references",[])}
            refs.update(patches)
            for key,ref in refs.items():
                targets=ref.get("targets",[])
                preferred=ref.get("preferredTarget") if key in patches else targets[0] if len(targets)==1 else None
                rows.append((drawing["id"],*key,json.dumps(targets),preferred))
        db.executemany("INSERT INTO drawing_references VALUES(?,?,?,?,?)",rows)

    def sync_audit(self, db, manager):
        from change_log import entries
        for event in entries(manager,limit=None)["records"]:
            self.audit_event(db,event)

    def audit_event(self, db, event):
        record=json.dumps(event,ensure_ascii=False,sort_keys=True)
        key=hashlib.sha256(record.encode()).hexdigest()
        db.execute("INSERT OR IGNORE INTO audit VALUES(?,?,?)",(key,event["time"],record))

    def history(self, query, offset):
        with contextlib.closing(self.connect()) as db:
            where="WHERE instr(lower(record),lower(?))>0"
            total=db.execute("SELECT count(*) FROM audit "+where,(query,)).fetchone()[0]
            rows=db.execute("SELECT record FROM audit "+where+" ORDER BY stamp DESC,rowid DESC LIMIT 50 OFFSET ?",(query,offset))
            return {"total":total,"records":[json.loads(row[0]) for row in rows]}

    def active(self, db):
        return db.execute("SELECT * FROM jobs WHERE status IN ('queued','processing','ready','publishing') ORDER BY rowid LIMIT 1").fetchone()

    @staticmethod
    def job_record(row):
        status = 'processing' if row['status'] in ('ready','publishing') else row['status']
        return dict(json.loads(row['payload']),status=status,message=row['message'])

    def receive_upload(self, job, *, skip_existing=False):
        from drawing_uploads import replay
        with self.transaction() as db:
            if job.get('requestId'):
                query="""SELECT * FROM jobs WHERE kind='upload' AND actor=? AND
                    json_extract(payload,'$.batchId') IS ? AND json_extract(payload,'$.requestId')=?"""
                batch=job.get('batchId') or None
                row=db.execute(query,(job['actor'],batch,job['requestId'])).fetchone()
                if not row and batch is None:
                    row=db.execute(query,(job['actor'],'',job['requestId'])).fetchone()
                if row:return replay(self.job_record(row),job)
            row=db.execute("""SELECT status FROM jobs WHERE kind='upload' AND status IN ('queued','processing','ready','publishing')
                AND json_extract(payload,'$.team')=? AND json_extract(payload,'$.sha256')=? LIMIT 1""",
                (job['team'],job['sha256'])).fetchone()
            if row:
                if skip_existing:return {'duplicate':'processing'}
                raise ValueError('该专业已接收相同 DWG，请查看已有任务或图纸')
            head=db.execute('SELECT generation FROM head WHERE id=1').fetchone()[0]
            path=self.view(head)/'data/manifest.json'
            stat=path.stat()
            if (job['team'],job['sha256']) in published_files(path,(stat.st_ino,stat.st_mtime_ns,stat.st_ctime_ns,stat.st_size)):
                if skip_existing:return {'duplicate':'present'}
                raise ValueError('该专业中已有相同的 DWG 原件')
            payload=dict(job,drawing=job['id'],affected=[job['id']])
            db.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)",(job['id'],'upload',head,'queued',job['actor'],json.dumps(payload,ensure_ascii=False),now(),'等待后台转换'))
            return job

    def batch_uploads(self, batch):
        with contextlib.closing(self.connect()) as db:
            rows=db.execute("""SELECT * FROM jobs WHERE kind='upload' AND json_extract(payload,'$.batchId')=? ORDER BY rowid""",(batch,))
            return [self.job_record(r) for r in rows]

    def enqueue(self, kind, job, drawings):
        with self.transaction() as db:
            if self.active(db):
                raise ValueError("已有发布任务正在处理")
            payload = dict(job, affected=list(drawings))
            db.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)", (
                job["id"], kind, self.head(), "queued", job["actor"],
                json.dumps(payload, ensure_ascii=False), now(), "等待后台处理"))
        return job

    def jobs(self,kind=None,limit=40):
        with contextlib.closing(self.connect()) as db, db:
            if kind is None:
                rows=db.execute("SELECT * FROM jobs ORDER BY rowid DESC LIMIT ?",(limit,)).fetchall()
            else:
                rows=db.execute("SELECT * FROM jobs WHERE kind=? ORDER BY rowid DESC LIMIT ?",(kind,limit)).fetchall()
        return [(r["kind"], self.job_record(r)) for r in rows]

    def commit(self, job, base, changed=None):
        payload = json.loads(job["payload"])
        with self.transaction() as db:
            if db.execute("SELECT generation FROM head").fetchone()[0] != job["parent"]:
                raise ValueError("发布所依据的图库版本已变化")
            if job["kind"] in ("delete","replace"):
                for table in ("assets","model_links","sheet_ai_jobs"):
                    db.execute(f"DELETE FROM {table} WHERE drawing=?", (payload["drawing"],))
            self.index(db, base, changed, job["id"] if job["kind"]=="upload" and changed is not None else None)
            db.execute("INSERT INTO releases VALUES(?,?,?,?,?,?)", (job["id"],job["parent"],job["actor"],now(),job["kind"],json.dumps(payload["affected"])))
            if job["kind"]=="rollback":
                for drawing in payload["affected"]:
                    self.audit_event(db,dict(type="回滚图纸",drawing=drawing,code=db.execute("SELECT code FROM drawings WHERE id=?",(drawing,)).fetchone()[0],
                        title="",handle="",time=now(),actor=job["actor"],changes=[dict(field="修订",before=job["parent"],after=job["id"])],description="恢复来源 "+payload["target"]))
            db.execute("UPDATE head SET generation=?",(job["id"],))
            db.execute("UPDATE jobs SET status='complete',message='已发布' WHERE id=?", (job["id"],))


def initialize_empty(root):
    from workspace import initialize
    store=Vault(root)
    with store.transaction() as db:
        if not db.execute("SELECT 1 FROM head").fetchone():
            initialize(store.view("baseline"))
            (store.root/"data").mkdir(exist_ok=True)
            db.execute("INSERT INTO head VALUES(1,'baseline')")
        if not db.execute("SELECT 1 FROM manual_links").fetchone():
            store.seed_metadata(db,store.view(db.execute("SELECT generation FROM head").fetchone()[0]))
    return store
