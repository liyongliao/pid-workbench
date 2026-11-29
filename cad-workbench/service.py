"""Supervise the web and worker processes for a single local or container instance."""
import json
import os
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
import time
import urllib.request

BASE = Path(__file__).resolve().parent


def healthy():
    from workspace import instance_id
    root = Path(os.environ["PID_VAULT"])
    with urllib.request.urlopen(f"http://127.0.0.1:{os.getenv('PID_PORT', '8765')}/api/health", timeout=3) as response:
        if json.load(response).get("instance") != instance_id(root):
            return False
    with sqlite3.connect(root / "workbench.sqlite3", timeout=1) as db:
        row = db.execute("SELECT stamp FROM heartbeat WHERE id=1").fetchone()
    return bool(row and time.time() - row[0] < 25)


def main():
    from vault import initialize_empty
    store = initialize_empty(os.environ["PID_VAULT"])
    port = int(os.getenv("PID_PORT", "8765"))
    print(f"工作台 http://127.0.0.1:{port}/  ·  资料盘 {store.root}", flush=True)
    children = []
    stopping = False

    def stop(signum, frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        for script in ("production.py", "worker.py"):
            children.append(subprocess.Popen([sys.executable, "-u", str(BASE / script)], cwd=BASE))
        while not stopping:
            for child in children:
                if child.poll() is not None:
                    return child.returncode or 1
            time.sleep(0.25)
        return 0
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for child in children:
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    if sys.argv[1:] == ["--health"]:
        sys.exit(0 if healthy() else 1)
    sys.exit(main())
