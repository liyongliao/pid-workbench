"""Publish verified whole-library generations. Web restarts never own CAD jobs."""
from service_lock import acquire
import contextlib
import json
import os
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path

from vault import Vault, clone, sha
from drawing_uploads import prepared, prepare_managed, install_artifacts, merge, finish_record, parallelism, carry_geometry_cache
from management import Manager, read_json, write_json
from attribute_drafts import draft_owner, run
from cad_runtime import converter_status, drawing_font


def capabilities():
    info=converter_status()
    try:
        font=bool(drawing_font())
    except ValueError:
        font=False
    from workspace import VERSION
    return {"converter":info,"font":font,"ready":bool(font and info["available"]),"workbenchVersion":VERSION}


def restore_drawings(vault, stage, payload):
    import references
    past=vault.view(payload["target"])
    previous={r["id"]:r for r in read_json(past/"data/manifest.json")}
    for index in ("manifest","catalog"):
        prior={r["id"]:r for r in read_json(past/f"data/{index}.json")}
        current=read_json(stage/f"data/{index}.json")
        write_json(stage/f"data/{index}.json",[prior[r["id"]] if r["id"] in payload["affected"] else r for r in current])
    state=read_json(stage/"data/attribute-edits.json",{"revisions":{},"blocks":{},"history":[]})
    old_state=read_json(past/"data/attribute-edits.json",{})
    for drawing in payload["affected"]:
        dest=stage/"output"/drawing
        shutil.rmtree(dest)
        clone(past/"output"/drawing,dest)
        for key in ("workingDxf","workingRoundtrip","dxf"):
            rel=previous[drawing].get(key)
            if rel:
                (stage/rel).parent.mkdir(parents=True,exist_ok=True)
                shutil.copy2(past/rel,stage/rel)
        state["revisions"][drawing]=state["revisions"].get(drawing,0)+1
        state["blocks"][drawing]=old_state.get("blocks",{}).get(drawing,{})
    write_json(stage/"data/attribute-edits.json",state)
    references.BASE=stage
    references.rebuild()


def execute(vault, job):
    payload=json.loads(job["payload"])
    work=vault.root/"work"
    work.mkdir(exist_ok=True)
    destination=vault.view(job["id"])
    # A restarted worker owns the exclusive worker lock and can reclaim its interrupted attempt.
    for abandoned in work.glob(job["id"]+"-*"):
        if abandoned.is_dir() and not abandoned.is_symlink():
            shutil.rmtree(abandoned)
    with tempfile.TemporaryDirectory(dir=work,prefix=job["id"]+"-") as attempt:
        stage=Path(attempt)/"library"
        clone(vault.view(job["parent"]),stage)
        write_json(stage/"data/manual-links.json",vault.overrides())
        changed=None
        token=draft_owner.set(payload.get("owner",""))
        try:
            if job["kind"]=="rollback":
                if payload.get("planeRelease"):
                    from cad_plane_revision import restore
                    restore(vault,stage,payload,job['parent'])
                elif payload.get("glyphRelease"):
                    from cad_glyph_revision import restore
                    restore(vault,stage,payload)
                else:
                    restore_drawings(vault,stage,payload)
            elif job["kind"] in ("delete","replace"):
                from drawing_maintenance import publish
                publish(vault,stage,job,payload)
            elif job["kind"]=="glyphs":
                from cad_glyph_revision import install
                install(vault,stage,job)
            elif job["kind"]=="plane":
                from cad_plane_revision import install
                install(vault,stage,job)
            elif job["kind"]=="upload":
                artifacts=prepared(vault.root,job['id'])
                install_artifacts(artifacts,stage,job['id'])
                changed=merge(stage,payload)
                parent=vault.view(job['parent'])
                carry_geometry_cache(vault,parent,stage,changed,job['id'])
                from assembly_identity import record_append
                record_append(vault,parent,stage,changed,job['id'])
                finish_record(stage,payload)
                (stage/"uploads"/job["id"]/payload["filename"]).unlink(missing_ok=True)
            else:
                manager=Manager(stage,recovery=False)
                manager.import_lock.acquire()
                run(manager,job["id"])
                result=read_json(stage/"data/attribute-batches"/job["id"]/"job.json")
                if result["status"]!="complete":
                    logs=vault.root/"logs"
                    logs.mkdir(exist_ok=True)
                    for report in stage.rglob("*.log"):
                        if job["id"] in str(report.relative_to(stage)):
                            shutil.copy2(report,logs/(job["id"]+"-"+report.name))
                    raise ValueError(result["message"])
        finally:
            draft_owner.reset(token)
        # Readers can open the PRP catalog immediately after this revision goes live.
        from drawing_marks import load_marks
        for record in read_json(stage/"data/manifest.json",[]):
            if record["id"] in payload["affected"] and record["platform"]=="PRP":
                path=stage/"output"/record["id"]/"drawing.json"
                load_marks(stage,record,vault.root,sha(path))
        # A killed worker may leave a fully staged generation without a committed pointer.
        if destination.exists():
            shutil.rmtree(destination)
        destination.parent.mkdir(exist_ok=True)
        stage.rename(destination)
        try:
            vault.commit(job,destination,changed)
        except Exception:
            # A failed pointer transaction must not grow subsequent backups with an unused revision.
            if vault.head()!=job["id"]:
                shutil.rmtree(destination.parent)
            raise


def serve(vault):
    vault.wait_for_writer=True
    lock=acquire(vault.root/".worker.lock")
    from model_imports import worker as import_models
    threading.Thread(target=import_models,args=(vault.root,),daemon=True).start()
    status=capabilities()
    status["test"]="引擎或字体缺失"
    if status["ready"]:
        from cad_runtime import probe
        try:
            status["test"]=probe()
        except Exception as error:
            status.update(ready=False,test=str(error))
    engine=Path(status["converter"].get("path") or ".")
    candidates=[Path("/engine/build.txt"),engine.parent/"build.txt",engine.parent.parent/"Resources/build.txt"]
    status["version"]=next((p.read_text(errors="replace").strip()[:120] for p in candidates if p.is_file()),"未提供版本号")
    if status["converter"]["driver"]=="libredwg":
        import subprocess
        result=subprocess.run([str(engine),"--version"],capture_output=True,text=True,timeout=5)
        status["version"]=result.stdout.strip()[:120] or "GNU LibreDWG"
    plist=engine.parent.parent/"Info.plist"
    if plist.is_file():
        import plistlib
        with plist.open("rb") as stream:status["version"]=plistlib.load(stream).get("CFBundleShortVersionString",status["version"])
    def heartbeat():
        while True:
            with vault.transaction() as db:
                db.execute("INSERT OR REPLACE INTO heartbeat VALUES(1,?,?)",(time.time(),json.dumps(status)))
            time.sleep(5)
    threading.Thread(target=heartbeat,daemon=True).start()
    # The process owns the vault worker lock. An interrupted preparation gets a
    # fresh isolated workspace. An already verified bundle survives requeues.
    with vault.transaction() as db:
        db.execute("UPDATE jobs SET status='queued',message='正在恢复导入任务' WHERE kind='upload' AND status IN ('processing','publishing')")
    for _ in range(parallelism()):
        threading.Thread(target=prepare_loop,args=(vault,),daemon=True).start()
    query="""SELECT * FROM jobs WHERE
        (kind='upload' AND status='ready') OR (kind!='upload' AND status IN ('queued','processing'))
        ORDER BY rowid LIMIT 1"""
    for _ in poll_queue(vault,query,.25):
        with vault.transaction() as db:
            job=db.execute(query).fetchone()
            if job:
                if job['kind']=='upload':
                    # Append to the *current* head only after conversion. Other
                    # successful imports may have published during preparation.
                    parent=db.execute("SELECT generation FROM head WHERE id=1").fetchone()[0]
                    db.execute("UPDATE jobs SET parent=?,status='publishing',message='正在发布图纸与关联' WHERE id=?",(parent,job['id']))
                else:
                    db.execute("UPDATE jobs SET status='processing',message='正在准备、转换和校验' WHERE id=?",(job['id'],))
                job=db.execute('SELECT * FROM jobs WHERE id=?',(job['id'],)).fetchone()
        if not job:continue
        try:
            execute(vault,job)
        except Exception as exc:
            fail_job(vault,job,str(exc))
        finally:
            if job['kind']=='upload':shutil.rmtree(prepared(vault.root,job['id']),ignore_errors=True)


def fail_job(vault,job,message):
    with vault.transaction() as db:
        db.execute("UPDATE jobs SET status='failed',message=? WHERE id=? AND status!='complete'",(message,job['id']))
    print('任务失败',job['id'],message,file=sys.stderr,flush=True)


def poll_queue(vault,query,interval):
    # A WAL reader can observe the queue without reserving a writer. The caller claims
    # the job under BEGIN IMMEDIATE after any work appears, allowing competing workers.
    with contextlib.closing(vault.connect()) as reader:
        while True:
            if reader.execute(query).fetchone():yield
            else:time.sleep(interval)


def prepare_loop(vault):
    query="SELECT * FROM jobs WHERE kind='upload' AND status='queued' ORDER BY rowid LIMIT 1"
    for _ in poll_queue(vault,query,.3):
        with vault.transaction() as db:
            job=db.execute(query).fetchone()
            if job:
                db.execute("UPDATE jobs SET status='processing',message='正在转换 CAD 并回读校验' WHERE id=?",(job['id'],))
        if not job:continue
        try:
            prepare_managed(vault,json.loads(job['payload']))
            with vault.transaction() as db:
                db.execute("UPDATE jobs SET status='ready',message='已通过 CAD 校验，等待顺序发布' WHERE id=?",(job['id'],))
        except Exception as exc:
            fail_job(vault,job,str(exc))


if __name__=="__main__":
    serve(Vault(os.environ["PID_VAULT"]))
