"""Install an official stable tag into a native Git checkout."""
import json
import socket
import os
from pathlib import Path
import re
import subprocess
import sys
import threading

from workspace import VERSION

REPO = Path(__file__).resolve().parent.parent
UPSTREAM = 'https://github.com/liyongliao/pid-workbench.git'
LOCK = threading.Lock()


def git(*args):
    try:
        result = subprocess.run(['git', '-C', str(REPO), *args], capture_output=True,
                                text=True, timeout=90, env=dict(os.environ, GIT_TERMINAL_PROMPT='0'))
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ValueError('无法完成 Git 操作，请检查 Git 和 GitHub 网络连接') from error
    if result.returncode:
        raise ValueError(result.stderr.strip() or 'Git 更新失败')
    return result.stdout.strip()


NAS_SOCKET = Path('/run/pid-update/control.sock')


def nas_request(tag=None):
    try:
        with socket.socket(socket.AF_UNIX) as client:
            client.settimeout(12)
            client.connect(str(NAS_SOCKET))
            client.sendall((json.dumps({} if tag is None else {'tag':tag})+'\n').encode())
            with client.makefile('rb') as stream:
                result=json.loads(stream.readline(16384))
    except (OSError, ValueError) as error:
        raise ValueError('无法连接飞牛升级服务') from error
    if 'error' in result:raise ValueError(result['error'])
    return result


def desktop_install():
    return os.environ.get('PID_DESKTOP_RUNTIME') == '1' and (REPO/'.git').exists()


def install(tag):
    if not isinstance(tag,str) or not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', tag):
        raise ValueError('请选择正式版本标签')
    if tuple(map(int,tag[1:].split('.'))) <= tuple(map(int,VERSION.split('.'))):
        raise ValueError('该版本已安装或较旧')
    with LOCK:
        if git('status','--porcelain','--untracked-files=no'):
            raise ValueError('源码目录有本地修改，请先在部署主机处理后再升级')
        git('fetch','--no-tags',UPSTREAM,'refs/tags/'+tag)
        # The project owns local untracked site extensions. Refuse a tag that
        # would overwrite one, including ignored files normally replaced by Git.
        git('merge','--ff-only','--no-overwrite-ignore','FETCH_HEAD')


def install_desktop(tag):
    if not desktop_install():
        raise ValueError('请在部署主机更新此实例')
    install(tag)
    with (Path(os.environ['PID_VAULT'])/'data/software-update.log').open('a') as log:
        subprocess.Popen([sys.executable,str(REPO/'cad-workbench/desktop.py'),'--restart'],
                         env=dict(os.environ,PID_NO_BROWSER='1'), cwd=REPO, stdin=subprocess.DEVNULL,
                         stdout=log,stderr=log,start_new_session=True)
    return {'version':tag}


if __name__=='__main__':
    if len(sys.argv)!=2:sys.exit('用法：python cad-workbench/software_update.py vX.Y.Z')
    try:install(sys.argv[1])
    except ValueError as error:sys.exit(str(error))
    print('源码已更新至 '+sys.argv[1]+'。请通过原启动入口重启工作台。')
