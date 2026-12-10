"""WSGI entry point for the managed library. The worker alone activates CAD revisions."""
import contextlib
from email.message import Message
import http
import io
import json
import os
from pathlib import Path
import threading
import time
from types import SimpleNamespace
import urllib.parse
import uuid
from wsgiref.util import FileWrapper

from vault import TEAMS,initialize_empty
from accounts import require_team, manage
from access_control import AccessControl,AccessError
from attribute_drafts import draft_owner,drafts
from management import Manager,read_json,write_json

import sys
sys.modules.setdefault("production",sys.modules[__name__])

store=initialize_empty(os.environ["PID_VAULT"])
generation=store.head()
os.environ["PID_DATA_ROOT"]=str(store.view(generation))
import server

server.access=AccessControl(store.root)
if not server.access.config:server.access.setup_code()
server.manager.vault=store
server.manager.reload()
guard=threading.RLock()


def sync():
    global generation
    latest=store.head()
    if generation!=latest:
        new=store.view(latest)
        manager=Manager(new,recovery=False,vault=store,previous=server.manager)
        manager.token=server.manager.token
        server.BASE,server.ROOT,server.manager=new,new.parent,manager
        generation=latest


def health():
    with contextlib.closing(store.connect()) as db, db:
        row=db.execute("SELECT * FROM heartbeat WHERE id=1").fetchone()
    caps=json.loads(row["capabilities"]) if row else {}
    online=bool(row and time.time()-row["stamp"]<25)
    return dict(caps,online=online,ready=bool(online and caps.get("ready")))


class Request(server.Handler):
    def __init__(self,env):
        self.command=env["REQUEST_METHOD"]
        self.path=urllib.parse.quote_from_bytes(env["PATH_INFO"].encode("latin-1"),safe="/")+("?"+env["QUERY_STRING"] if env["QUERY_STRING"] else "")
        self.headers=Message()
        for key,value in env.items():
            if key.startswith("HTTP_"):self.headers[key[5:].replace("_","-")]=value
        for key in ("CONTENT_LENGTH","CONTENT_TYPE"):
            if env.get(key):self.headers[key.replace("_","-")]=env[key]
        self.client_address=(env["REMOTE_ADDR"],0)
        self.rfile=env["wsgi.input"]
        self.wfile=io.BytesIO()
        self.file_body=None
        self.fields=[]
        self.connection=SimpleNamespace(getsockname=lambda:(env["SERVER_NAME"],int(env["SERVER_PORT"])),settimeout=lambda _:None)
        self.server=SimpleNamespace(server_port=int(env["SERVER_PORT"]))
        self.close_connection=False

    def send_response(self,code):self.status=code
    def send_header(self,k,v):
        if k.lower()!="connection":self.fields.append((k,str(v)))
    def end_headers(self):pass

    def stream_binary(self,stream,ctype,headers,*,decompressing=False):
        self.file_body=stream
        self.decompressing=decompressing
        self.send_response(200)
        self.send_header('Content-Type',ctype)
        if not decompressing:self.send_header('Content-Length',str(os.fstat(stream.fileno()).st_size))
        for key,value in headers.items():self.send_header(key,value)
        self.end_headers()

    def authorize(self,admin=False):
        path=self.path.split("?")[0]
        session=server.access.session(self.headers.get("Cookie"))
        if session and session["role"] in ("admin","editor") and (admin or path.startswith("/api/admin/")):
            self.session=session
            return True
        return super().authorize(admin)

    def get(self):
        if not self.feature_access():return
        path=self.path.split("?")[0]
        if path in ('/api/models','/api/nwd/models','/api/platforms'):
            from site_config import read
            if read(store.root)['features']['models']=='off':return self.send([])
        if path.startswith("/api/nwd/"):
            from nwd_editor import get
            return get(self,store,path)
        if path=="/api/admin/sheet-ai":
            from sheet_ai import panel
            q=urllib.parse.parse_qs(self.path.partition("?")[2])
            try:return self.send(panel(store,server.manager,self.session,q.get("preview",[None])[0]))
            except (AccessError,ValueError) as exc:return self.send({"error":str(exc)},getattr(exc,"status",400))
        if path=="/api/platforms":
            return self.send([p for p in ("k","l") if (store.root / "models/native" / p / "index.json").is_file()])
        if path=="/api/models" or path.startswith("/api/models/"):
            from platform_models import serve
            try:return serve(self,store,server.manager,path,urllib.parse.parse_qs(self.path.partition("?")[2]))
            except (TypeError,ValueError) as exc:return self.send({"error":str(exc)},400)
        if path.startswith("/output/") and "asset=" in self.path:
            parts=path.split("/")
            if len(parts)!=4 or parts[3] not in ("original.svg","chinese.svg"):
                return self.send({"error":"图形地址无效"},404)
            digest=urllib.parse.parse_qs(self.path.partition("?")[2]).get("asset",[""])[0]
            with contextlib.closing(store.connect()) as db, db:
                row=db.execute("SELECT generation FROM assets WHERE drawing=? AND name=? AND digest=?",(*parts[2:],digest)).fetchone()
            if not row:return self.send({"error":"图纸版本不存在"},404)
            file=store.view(row[0])/"output"/parts[2]/parts[3]
            return self.cached((path,digest),file.read_bytes,"image/svg+xml",gzip_variant=(file,digest))
        if path=="/api/admin/nwd-import":
            if self.session['role']!='admin':return self.send({'error':'仅管理员可查看导入任务'},403)
            from model_imports import status
            job=urllib.parse.parse_qs(self.path.partition('?')[2]).get('id',[''])[0]
            return self.send(status(store.root,job))
        if path=="/api/admin/software-version":
            if self.session["role"]!="admin":return self.send({"error":"仅管理员可检查更新"},403)
            from software_update import desktop_install, NAS_SOCKET, nas_request
            return self.send(dict(current=server.VERSION,desktop=desktop_install(),nas=nas_request() if NAS_SOCKET.is_socket() else None,container=Path("/.dockerenv").exists()))
        if path=="/api/admin/accounts":
            if self.session["role"]!="admin":return self.send({"error":"仅管理员可维护账号"},403)
            with contextlib.closing(store.connect()) as db, db:
                rows=db.execute("SELECT login,name,teams,enabled FROM accounts WHERE secret!='' ORDER BY login")
                return self.send([dict(r,teams=json.loads(r["teams"])) for r in rows])
        if path=="/api/admin/job":
            jid=urllib.parse.parse_qs(self.path.partition("?")[2]).get("id",[""])[0]
            with contextlib.closing(store.connect()) as db, db:
                row=db.execute("SELECT * FROM jobs WHERE id=?",(jid,)).fetchone()
            return self.send(store.job_record(row) if row else {"error":"找不到任务"},200 if row else 404)
        if path=="/api/admin/releases":
            with contextlib.closing(store.connect()) as db, db:
                return self.send([dict(r,drawings=json.loads(r["drawings"])) for r in db.execute("SELECT * FROM releases ORDER BY rowid DESC LIMIT 100")])
        if path=="/api/auth/session":
            s=self.session or {}
            return self.send(dict(configured=bool(server.access.config),canSetup=not server.access.config,setupTokenRequired=self.setup_token_required(),authenticated=bool(s),named=True,**{k:s[k] for k in ("role","csrf","login","name","teams") if k in s}))
        if path=="/api/health":
            return self.send(dict(name="cad-workbench",version=server.VERSION,instance=server.instance_id(store.root),drawings=len(server.manager.catalog),generation=generation))
        if path=="/api/admin/state":
            queued={kind:[row for _,row in store.jobs(kind,20)] for kind in ('upload','batch')}
            state=server.manager.state(upload_limit=0 if len(queued['upload'])>=20 else 20,
                                       batch_limit=0 if len(queued['batch'])>=20 else 20)
            for kind,target in (("upload",state["uploads"]),("batch",state["drafts"]["jobs"])):
                recent=queued[kind]
                ids={row['id'] for row in recent}
                legacy=[row for row in target if row['id'] not in ids and row.get('status') in ('complete','failed')]
                target[:]=(recent+legacy)[:20]
            status=health()
            state["system"].update(worker=status,canImport=status["ready"])
            if status["online"]:
                state["system"].update(converter=status["converter"],font={"available":status["font"]})
            state["cadRuntime"]["available"]=status["ready"]
            return self.send(state)
        if path=="/api/admin/system":
            from diagnostics import snapshot
            status=health()
            info=snapshot(server.manager)
            info.update(worker=status,canImport=status["ready"],dataDirectory=str(store.root),font=dict(available=status.get("font",False)),converter=status.get("converter",info["converter"]))
            return self.send(info)
        return super().get()


def application(env,start_response):
    req=Request(env)
    try:
        path=req.path.partition("?")[0]
        if req.command=="GET" and path.startswith("/api/platforms/"):
            from native_models import serve
            return serve(req,env,start_response,store.root,path)
        model_asset=req.path.partition("?")[0] in ("/api/models/overview","/api/models/palette","/api/models/detail","/api/models/nearby","/api/models/objects")
        versioned_svg=path.startswith("/output/") and "asset=" in req.path
        if req.command=="GET" and (versioned_svg or model_asset or path.startswith(("/api/nwd/", "/project-legends/"))):
            # Version-addressed files can be served while drawings and drafts are in use.
            if req.authorize():req.get()
            start_response(f"{req.status} {http.HTTPStatus(req.status).phrase}",req.fields)
            if req.file_body is not None:
                # Waitress seeks a regular file to size it. Seeking decompressed gzip to EOF reads it twice.
                wrapper=FileWrapper if req.decompressing else env.get('wsgi.file_wrapper',FileWrapper)
                return wrapper(req.file_body,128*1024)
            return [req.wfile.getvalue()]
        if req.command=="POST" and path in ("/api/admin/nwd-import","/api/admin/upload","/api/admin/software-update"):
            req.do_POST()
            start_response(f"{req.status} {http.HTTPStatus(req.status).phrase}",req.fields)
            return [req.wfile.getvalue()]
        if req.command=='GET' and (path in server.CATALOG_ROUTES or server.DRAWING_ROUTE.fullmatch(path)):
            with guard:
                sync()
                req.request_library=server.manager
            req.do_GET()
            start_response(f"{req.status} {http.HTTPStatus(req.status).phrase}",req.fields)
            return [req.wfile.getvalue()]
        with guard:
            sync()
            s=server.access.session(req.headers.get("Cookie")) or {}
            token=draft_owner.set(s.get("login","") if s.get("role")=="editor" else "")
            try:
                if req.command=="GET":req.do_GET()
                elif req.command=="POST":
                    with store.transaction():
                        sync()
                        req.do_POST()
                else:req.send({"error":"方法无效"},405)
            finally:draft_owner.reset(token)
    except (AccessError,ValueError) as exc:
        req.send({"error":str(exc)},getattr(exc,"status",400))
    except Exception:
        import traceback
        traceback.print_exc()
        req.send({"error":"服务内部错误"},500)
    start_response(f"{req.status} {http.HTTPStatus(req.status).phrase}",req.fields)
    return [req.wfile.getvalue()]


def mutation(handler,path,data):
    session=handler.session
    actor=session.get("name","")+" ("+session.get("login","")+")"
    if not session.get("login"):
        raise AccessError("请使用具名账号重新登录",403)
    data["_actor"]=actor
    if path.startswith("/api/admin/sheet-ai/"):
        from sheet_ai import mutation as sheet_mutation
        return sheet_mutation(store,server.manager,session,path.rsplit("/",1)[-1],data)
    if path=="/api/admin/software-update":
        if session["role"]!="admin":raise AccessError("仅管理员可升级工作台",403)
        from software_update import install_desktop, NAS_SOCKET, nas_request
        if NAS_SOCKET.is_socket():return nas_request(data.get("tag"))
        return install_desktop(data.get("tag"))
    if path=="/api/admin/nwd-entry":
        from nwd_editor import edit_entry
        return edit_entry(store,data,session)
    if path=="/api/admin/nwd-scene":
        from nwd_editor import publish
        return publish(store,data,session)
    if path=="/api/admin/accounts":
        if session["role"]!="admin":raise AccessError("仅管理员可维护账号",403)
        return manage(server.access,store,data)
    manager=server.manager
    if path=="/api/admin/delete-drawing" or path=="/api/admin/upload" and data.get("replaceDrawing"):
        if session["role"]!="admin":raise AccessError("仅管理员可替换或删除图纸",403)
        drawing=data.get("replaceDrawing") or data.get("drawing")
        record=manager.manifest.get(drawing)
        if not record or data.get("generation")!=store.head():raise ValueError("图库已更新，请刷新后再操作")
        if path.endswith("/delete-drawing"):
            return store.enqueue("delete",dict(id="d"+uuid.uuid4().hex,drawing=drawing,previousDigest=record["sha256"],actor=actor),[drawing])
        data.update(team=record.get("team","工艺"),code=record["code"],title=manager.catmap[drawing]["title"],platform=record["platform"],previousDigest=record["sha256"])
    if path=="/api/admin/upload":
        require_team(session,data.get("team"))
        if not health()["ready"]:raise ValueError("后台转换引擎未就绪")
        return None
    with store.transaction() as db:
        active=store.active(db)
        if active:
            previous=json.loads(active["payload"])
            if path.endswith("/publish") and active["actor"]==actor and previous.get("counter")==data.get("counter"):
                return dict(previous,status=active["status"])
            raise ValueError("已有任务正在发布，请待其完成后保存")
    if path.endswith("/publish"):
        for kind,previous in store.jobs():
            if kind=="batch" and previous.get("actor")==actor and previous.get("counter")==data.get("counter") and previous["status"]=="complete":
                return previous
    if path.endswith("/publish"):
        blocks=drafts(manager.base)["blocks"]
        for row in blocks.values():require_team(session,manager.catmap[row["drawing"]]["team"])
        if not health()["ready"]:raise ValueError("后台转换引擎未就绪，草稿已保留")
    elif path=="/api/admin/rollback":
        if data.get("generation")!=generation:raise ValueError("图库版本已变化，请重新选择修订")
        with contextlib.closing(store.connect()) as db, db:
            release=db.execute("SELECT * FROM releases WHERE id=?",(data.get("release"),)).fetchone()
            prior=db.execute("SELECT payload FROM jobs WHERE id=?",(data.get("release"),)).fetchone()
        if not release or release["kind"] in ("upload","delete","replace"):raise ValueError("所选修订没有可恢复的前一版")
        ids=json.loads(release["drawings"])
        if any(id not in manager.catmap for id in ids):raise ValueError("该修订的图纸已删除")
        with contextlib.closing(store.connect()) as db:
            later=db.execute("SELECT drawings FROM releases WHERE kind IN ('delete','replace') AND rowid>(SELECT rowid FROM releases WHERE id=?)",(release["id"],))
            if any(set(ids).intersection(json.loads(row[0])) for row in later):raise ValueError("该图纸已替换，旧修订不能应用到新原件")
        for drawing in ids:require_team(session,manager.catmap[drawing]["team"])
        job=dict(id="r"+uuid.uuid4().hex,actor=actor,target=release["parent"],status="queued")
        derived={'plane':'planeRelease','glyphs':'glyphRelease'}.get(release["kind"])
        if release["kind"]=="rollback" and prior:
            previous=json.loads(prior['payload'])
            derived=next((name for name in ('planeRelease','glyphRelease') if previous.get(name)),None)
        if derived:job[derived]=release['id']
        return store.enqueue("rollback",job,ids)
    else:
        drawing=data.get("drawing")
        require_team(session,manager.catmap.get(drawing,{}).get("team"))
    if path=="/api/admin/model-link":
        from platform_models import bind
        return bind(store,manager,data,actor)
    return None


if __name__=="__main__":
    from service_lock import acquire
    lock=acquire(store.root/".web.lock")
    from sheet_ai import retire_api_jobs
    retire_api_jobs(store)
    from waitress import serve
    serve(application,host=os.environ.get("PID_HOST","0.0.0.0"),port=int(os.environ.get("PID_PORT",8765)),
          threads=12,max_request_body_size=2*1024**3+1, ident="Drawing Workbench")
