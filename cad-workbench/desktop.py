"""Start the Mac workbench, CAD worker."""
import fcntl
import http.client
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
import webbrowser
from workspace import instance_id,VERSION

CODE=Path(__file__).resolve().parent

def owners_of(*args):
    result=subprocess.run(["/usr/sbin/lsof","-nP","-t",*args],capture_output=True,text=True)
    if result.returncode not in (0,1):
        raise RuntimeError("无法核对本机服务进程")
    return {int(pid) for pid in result.stdout.split()}

def wait_for_unlock(path):
    with path.open("a") as lock:
        for _ in range(100):
            try:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                return
            except BlockingIOError:
                time.sleep(.1)
    raise RuntimeError("工作台服务仍在退出，请稍后再重启")

def local_web_pid(root,port):
    lock=root/".web.lock"
    owners=owners_of(str(lock)) & owners_of(f"-iTCP:{port}","-sTCP:LISTEN")
    if len(owners)!=1:
        raise RuntimeError("无法确认该图库的监听进程，已保留原服务")
    return owners.pop()

def stop_local_web(root,port):
    os.kill(local_web_pid(root,port),signal.SIGTERM)
    wait_for_unlock(root/".web.lock")

def stop_idle_worker(vault):
    lock=vault.root/".worker.lock"
    owners=owners_of(str(lock)) if lock.exists() else set()
    if not owners:return
    if len(owners)!=1:raise RuntimeError("无法确认该资料盘的后台进程")
    pid=owners.pop()
    command=subprocess.check_output(["ps","-p",str(pid),"-o","command="],text=True)
    if "cad-workbench/worker.py" not in command:raise RuntimeError("无法确认该进程是图纸转换服务")
    announced=False
    while True:
        # The SQLite write lock keeps a queued drawing from starting between
        # this check and shutdown. Queued files remain available to the new worker.
        with vault.transaction() as db:
            active=db.execute("SELECT 1 FROM jobs WHERE status IN ('processing','publishing') LIMIT 1").fetchone()
            models=vault.root/'model-imports'
            model_busy=any(json.loads(p.read_bytes()).get('status') in ('queued','processing') for p in models.glob('*/status.json'))
            if not active and not model_busy:
                try:os.kill(pid,signal.SIGTERM)
                except ProcessLookupError:return
                break
        if not announced:print("正在等待后台完成当前转换，图纸仍可浏览。",flush=True);announced=True
        time.sleep(.5)
        if pid not in owners_of(str(lock)):return
    wait_for_unlock(lock)

def start(restart=False):
    root=Path(os.environ["PID_VAULT"]).resolve()
    from vault import initialize_empty
    vault=initialize_empty(root)
    port=int(os.environ.get("PID_PORT",8765))
    host=os.environ.get("PID_HOST","0.0.0.0")
    address="127.0.0.1" if host=="0.0.0.0" else host
    env=dict(os.environ,PID_DESKTOP_RUNTIME="1",PID_HOST=host,PID_PORT=str(port))
    def health(*,recover=False):
        connection=http.client.HTTPConnection(address,port,timeout=1)
        try:
            connection.request("GET","/api/health")
            response=connection.getresponse()
            if recover and 500<=response.status<600:
                # The health endpoint also needs SQLite. Identify a failed local
                # instance by its vault lock and listening socket before restarting.
                local_web_pid(root,port)
                return "unhealthy"
            data=json.load(response)
            if data.get("instance")!=instance_id(root) or data.get("name")!="cad-workbench" or not data.get("version"):
                raise RuntimeError("该端口正在运行其他服务或另一图库")
            return data["version"]
        except (ConnectionRefusedError,ConnectionResetError):
            return False
        except PermissionError as exc:
            raise RuntimeError("当前环境无权访问本机工作台端口") from exc
        finally:connection.close()
    with (root/".launch.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        running=health(recover=restart)
        if restart or running and running!=VERSION:
            # Check that a replacement can listen before interrupting the live service.
            try:
                with socket.socket() as probe:
                    probe.bind((host,0))
                running=health(recover=restart)
            except PermissionError as exc:
                raise RuntimeError("当前环境无权监听或访问本机端口，已保留运行中的工作台") from exc
            stop_idle_worker(vault)
            if running:
                stop_local_web(root,port)
        def spawn(script):
            with (root/"data"/(script+".log")).open("a") as log:
                return subprocess.Popen([sys.executable,"-u",str(CODE/script)],cwd=CODE,env=env,stdout=log,stderr=log,stdin=subprocess.DEVNULL,start_new_session=True)
        with (root/".worker.lock").open("a") as worker_lock:
            try:fcntl.flock(worker_lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError:pass
            else:
                fcntl.flock(worker_lock,fcntl.LOCK_UN)
                spawn("worker.py")
        if not health():
            child=spawn("production.py")
            for _ in range(100):
                if health():break
                if child.poll() is not None:raise RuntimeError("网页服务启动失败，请查看资料盘 data/production.py.log")
                time.sleep(.15)
            else:raise RuntimeError("网页服务未及时启动")
    url=f"http://{address}:{port}/"
    if not os.environ.get("PID_NO_BROWSER"):webbrowser.open(url)
    print(url)

if __name__=="__main__":
    try:
        start(restart="--restart" in sys.argv[1:])
    except RuntimeError as error:
        sys.exit(str(error))
