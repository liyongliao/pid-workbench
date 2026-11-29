"""Exercise the public launcher with an empty vault on a CI runner."""
import http.client
import json
import os
from pathlib import Path
import signal
import socket
import sqlite3
import subprocess
import tempfile
import time


def main():
    with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        root = Path(tmp)/"test vault"
        env = dict(os.environ, PID_VAULT=str(root), PID_PORT=str(port))
        command = ["cmd", "/c", "启动工作台-Windows.cmd"] if os.name == "nt" else ["sh", "启动工作台.sh"]
        child = subprocess.Popen(command, env=env, start_new_session=os.name != "nt", stdin=subprocess.DEVNULL)
        try:
            deadline = time.monotonic() + 600
            while time.monotonic() < deadline:
                if child.poll() is not None:
                    raise RuntimeError(f"launcher exited with {child.returncode}")
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
                try:
                    conn.request("GET", "/api/health")
                    if json.load(conn.getresponse())["name"] == "cad-workbench":
                        with sqlite3.connect(root/"workbench.sqlite3") as db:
                            row = db.execute("SELECT stamp FROM heartbeat WHERE id=1").fetchone()
                        db.close()
                        if row and time.time() - row[0] < 25:
                            return
                except (OSError, sqlite3.OperationalError):
                    pass
                finally:
                    conn.close()
                time.sleep(1)
            raise TimeoutError("web and worker did not become ready")
        finally:
            if child.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], check=True)
                else:
                    os.killpg(child.pid, signal.SIGTERM)
                child.wait(timeout=15)


if __name__ == "__main__":
    main()
