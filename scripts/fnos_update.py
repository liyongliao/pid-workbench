"""Bind one fnOS Compose workbench to its host-side image updater."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import socketserver
import subprocess
import sys
import threading

IMAGE = 'flb10086/pid-workbench'
BASE = Path('/etc/pid-workbench-updater')
TAG = re.compile(r'v([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})')


def run(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=1200)
    if result.returncode:
        raise ValueError((result.stderr or result.stdout or 'Docker 命令失败').strip()[-1000:])
    return result.stdout.strip()


def save(path, value, compose=False):
    text = json.dumps(value, ensure_ascii=False, indent=2)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(text.replace('$','$$') if compose else text)
    tmp.replace(path)


def compose(folder, *args):
    return run('docker','compose','-p',folder.name,'-f',str(folder/'compose.json'),*args)


def mount_id(m):
    return (m['Type'],m.get('Name') if m['Type']=='volume' else m['Source'],m['Destination'],m['RW'])


def health(folder):
    return json.loads(compose(folder,'exec','-T','workbench','python','-c',
        "import json,urllib.request,os;print(urllib.request.urlopen('http://127.0.0.1:'+os.getenv('PID_PORT','8765')+'/api/health',timeout=5).read().decode())"))


def active_mounts(folder):
    cid=compose(folder,'ps','-q','workbench')
    mounts=json.loads(run('docker','inspect','--format','{{json .Mounts}}',cid))
    return sorted(list(mount_id(m)) for m in mounts if m['Destination'] in ('/vault','/engine'))


class Updater:
    def __init__(self,folder):
        self.folder=folder
        self.lock=threading.Lock()
        self.file=folder/'update.json'
        self.state=json.loads(self.file.read_text()) if self.file.exists() else {'phase':'idle'}

    def report(self, **changes):
        self.state={**self.state,**changes}
        save(self.file,self.state)

    def start(self,tag):
        if not isinstance(tag,str) or not TAG.fullmatch(tag):
            raise ValueError('正式版本标签无效')
        with self.lock:
            if self.state['phase'] in ('pulling','switching'):
                if self.state.get('tag')!=tag:raise ValueError('正在更新其他版本')
                return self.state
            current=health(self.folder)['version']
            if tuple(map(int,tag[1:].split('.'))) <= tuple(map(int,current.split('.'))):
                raise ValueError('所选版本已安装或较旧')
            self.report(tag=tag,phase='pulling',message='正在拉取新版镜像')
            threading.Thread(target=self.apply,daemon=True).start()
            return self.state

    def apply(self):
        folder=self.folder
        tag=self.state['tag']
        image=IMAGE+':'+tag[1:]
        active=folder/'compose.json'
        previous=folder/'before-update.json'
        try:
            if self.state['phase']=='pulling':
                run('docker','pull',image)
                version=run('docker','run','--rm','--network','none','--entrypoint','python',image,'-c','from workspace import VERSION;print(VERSION)')
                if 'v'+version!=tag:raise ValueError('镜像中的工作台版本与所选标签不符')
                old=health(folder)
                busy=compose(folder,'exec','-T','workbench','python','-c',"""
import json, os, sqlite3
from pathlib import Path
root=Path(os.environ['PID_VAULT'])
with sqlite3.connect(root/'workbench.sqlite3') as db:
    drawing=db.execute("SELECT 1 FROM jobs WHERE status IN ('queued','processing','ready','publishing') LIMIT 1").fetchone()
    assembly=db.execute("SELECT 1 FROM sheet_ai_jobs WHERE state IN ('queued','running') LIMIT 1").fetchone()
model=any(json.loads(p.read_text()).get('status') in ('queued','processing') for p in (root/'model-imports').glob('*/status.json'))
print(int(bool(drawing or assembly or model)))
""")
                if int(busy):raise ValueError('图纸或模型任务正在运行，请在处理完成后更新')
                shutil.copyfile(active,previous)
                self.report(phase='switching',instance=old['instance'],mounts=active_mounts(folder),message='正在重建工作台')
            config=json.loads(active.read_text())
            service=config['services']['workbench']
            service.update(image=image,pull_policy='never')
            # This manifest already contains Compose-escaped dollar signs.
            save(active,config)
            compose(folder,'up','-d','--no-deps','--wait','--wait-timeout','240','workbench')
            result=health(folder)
            if result['version']!=tag[1:] or result['instance']!=self.state['instance'] or active_mounts(folder)!=self.state['mounts']:
                raise ValueError('新版健康检查或资料盘标识不匹配')
            self.report(phase='complete',message='升级完成')
        except Exception as error:
            message=str(error)
            if self.state['phase']=='switching':
                try:
                    save(active,json.loads(previous.read_text()))
                    compose(folder,'up','-d','--no-deps','--wait','--wait-timeout','240','workbench')
                    message+='；已恢复原镜像'
                except Exception as rollback:
                    message+='；恢复原镜像失败：'+str(rollback)
            self.report(phase='failed',message=message)


def serve(folder):
    updater=Updater(folder)
    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            try:
                req=json.loads(self.rfile.readline(256))
                state=updater.start(req['tag']) if 'tag' in req else updater.state
                result={key:state[key] for key in ('tag','phase','message') if key in state}
            except (ValueError, OSError, subprocess.SubprocessError) as error:
                result={'error':str(error)}
            self.wfile.write((json.dumps(result)+'\n').encode())
    path=folder/'socket/control.sock'
    path.unlink(missing_ok=True)
    with socketserver.ThreadingUnixStreamServer(str(path),Handler) as server:
        os.chown(path,1000,1000);os.chmod(path,0o600)
        if updater.state['phase'] in ('pulling','switching'):
            threading.Thread(target=updater.apply,daemon=True).start()
        server.serve_forever()


def install(container):
    info=json.loads(run('docker','inspect',container))[0]
    labels=info['Config']['Labels']
    name=labels.get('com.docker.compose.project','')
    if not re.fullmatch(r'[a-z0-9][a-z0-9_-]*',name) or labels.get('com.docker.compose.service')!='workbench':
        raise ValueError('请选择当前 Compose 项目的 workbench 容器')
    folder=BASE/name
    folder.mkdir(parents=True,exist_ok=True,mode=0o700)
    (folder/'socket').mkdir(exist_ok=True)
    (folder/'socket').chmod(0o711)
    unit='pid-workbench-update-'+name+'.service'
    source=labels['com.docker.compose.project.config_files'].split(',')
    args=['docker','compose','-p',name,'--project-directory',labels['com.docker.compose.project.working_dir']]
    for path in source:args+=['-f',path]
    config=json.loads(run(*args,'config','--format','json'))
    svc=config['services']['workbench']
    mounts={m['Destination']:mount_id(m) for m in info['Mounts']}
    volumes=svc.get('volumes',[])
    for target in ('/vault','/engine'):
        binding=next((m for m in volumes if m['target']==target),None)
        if not binding:raise ValueError('Compose 缺少原挂载 '+target)
        src=binding['source']
        if binding['type']=='volume':src=config['volumes'][src]['name']
        if mounts.get(target)!=(binding['type'],src,target,not binding.get('read_only',False)):
            raise ValueError('Compose 与运行中的挂载不一致：'+target)
    svc.pop('build',None);svc.update(image=info['Config']['Image'],pull_policy='never')
    if not any(m['target']=='/run/pid-update' for m in volumes):
        volumes.append(dict(type='bind',source=str(folder/'socket'),target='/run/pid-update',read_only=True))
    save(folder/'compose.json',config,compose=True)
    if Path(__file__).resolve()!=folder/'agent.py':
        shutil.copy2(__file__,folder/'agent.py')
    unitfile=Path('/etc/systemd/system')/unit
    unitfile.write_text(f'[Unit]\nAfter=docker.service\nRequires=docker.service\n[Service]\nExecStart=/usr/bin/python3 {folder}/agent.py serve {folder}\nRestart=always\nRestartSec=3\n[Install]\nWantedBy=multi-user.target\n')
    run('systemctl','daemon-reload');run('systemctl','enable',unit);run('systemctl','restart',unit)
    compose(folder,'up','-d','--no-deps','--wait','workbench')
    print('在线更新已接入。当前 Compose 配置',folder/'compose.json')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['install','serve']);parser.add_argument('target')
    args=parser.parse_args()
    if args.action=='install':install(args.target)
    else:serve(Path(args.target))
