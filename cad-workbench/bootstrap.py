"""Prepare the local runtime, then launch this project's workbench."""
import hashlib
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import urllib.request

from cad_runtime import BASE, drawing_font


def prepare_font():
    try:
        drawing_font()
        return
    except ValueError:
        if os.getenv("PID_CAD_FONT"):
            return
    target = BASE / "tools/fonts/NotoSansCJKsc-Regular.otf"
    target.parent.mkdir(parents=True, exist_ok=True)
    url = ("https://raw.githubusercontent.com/notofonts/noto-cjk/"
           "f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/OTF/SimplifiedChinese/" + target.name)
    try:
        with tempfile.TemporaryDirectory(dir=target.parent) as temp:
            file = Path(temp)/target.name
            with urllib.request.urlopen(url, timeout=30) as src, file.open("wb") as dest:
                shutil.copyfileobj(src, dest)
            with file.open("rb") as src:
                if hashlib.file_digest(src, "sha256").hexdigest() != "2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b":
                    raise ValueError("字体校验失败")
            file.replace(target)
    except (OSError, ValueError) as exc:
        print(f"中文字体下载未完成，可在运行环境页面指定本机字体。{exc}", flush=True)


def main():
    if sys.version_info[:2] not in ((3, 12), (3, 13)):
        sys.exit("请使用项目启动脚本安装 Python 3.13")
    folder = BASE/".runtime"/f"{sys.platform}-{platform.machine().lower()}-{sys.implementation.cache_tag}"
    python = folder/("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        subprocess.run([sys.executable, "-m", "venv", str(folder)], check=True)
    requirements = BASE/"requirements.txt"
    marker = folder/"requirements.installed"
    if not marker.exists() or marker.read_bytes() != requirements.read_bytes():
        print("正在安装本机 Python 依赖…", flush=True)
        subprocess.run([str(python), "-m", "pip", "install", "-r", str(requirements)], check=True)
        marker.write_bytes(requirements.read_bytes())
    appearance = BASE / "static/appearance"
    assets = ("coastal-day.hdr", "deck.webp", "enamel.webp", "steel.webp", "water.webp")
    attempted = folder / "appearance.attempted"
    if not attempted.exists() and any(not (appearance / name).is_file() for name in assets):
        script = BASE / "scripts/prepare_appearance.py"
        print("正在准备三维显示素材…", flush=True)
        if subprocess.run([str(python), str(script)]).returncode:
            print(f'可稍后重试："{python}" "{script}"', flush=True)
        attempted.touch()
    prepare_font()
    env = dict(os.environ, PYTHONUTF8="1")
    if sys.platform == "darwin":
        script = "desktop.py"
        env.setdefault("PID_VAULT", str(BASE.parent.parent/"工作台资料盘"))
    elif os.name == "nt" and not env.get("PID_VAULT") and (Path(env.get("PID_DATA_ROOT", BASE))/"data/manifest.json").exists():
        script = "launch.py"  # Keep pre-vault desktop libraries accessible.
    else:
        script = "service.py"
        legacy = BASE.parent.parent/"工作台资料盘"
        default = legacy if sys.platform.startswith("linux") and (legacy/"workbench.sqlite3").is_file() else BASE.parent/"instance/vault"
        env.setdefault("PID_VAULT", str(default))
    if env.get("PID_VAULT"):
        env["PID_VAULT"] = str(Path(env["PID_VAULT"]).expanduser().resolve())
    args = [str(python), "-X", "utf8", str(BASE/script)]
    if os.name == "nt":
        sys.exit(subprocess.call(args, env=env))
    os.execve(str(python), args, env)


if __name__ == "__main__":
    main()
