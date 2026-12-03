"""Create a new Docker instance or resume only an interrupted first installation."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
from urllib.parse import urlsplit


def origins(value):
    entries = [s.strip() for s in value.split(',')]
    for entry in entries:
        url = urlsplit(entry)
        if (url.scheme not in ('http', 'https') or not url.hostname or url.port == 0
                or url.path not in ('', '/') or url.query or url.fragment or url.username is not None):
            raise ValueError('访问地址应为 http(s)://主机:端口，不能包含路径或账号')
    return ','.join(v.rstrip('/') for v in entries)


def atomic_write(path, contents, *, create=False):
    stream = tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', newline='', dir=path.parent, delete=False)
    tmp = Path(stream.name)
    try:
        with stream:
            stream.write(contents)
            stream.flush()
            os.fsync(stream.fileno())
        if create:
            os.link(tmp, path)
        else:
            os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


@contextmanager
def installation_lock(instance):
    # On Linux/macOS the directory itself is a stable lock across atomic checkpoint replacements.
    if os.name == 'nt':
        import msvcrt
        # Short Windows names and junctions can designate the same directory.
        key = hashlib.sha256(os.path.normcase(str(instance.resolve())).encode()).hexdigest()
        with (Path(tempfile.gettempdir())/('pid-install-'+key+'.lock')).open('a+b') as lock:
            lock.seek(0)
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as error:
                raise ValueError('该实例正在安装或恢复，请等待当前操作结束') from error
            yield
        return
    import fcntl
    fd = os.open(instance, os.O_RDONLY)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError('该实例正在安装或恢复，请等待当前操作结束') from error
        if not os.path.samestat(os.fstat(fd), instance.stat()):
            raise ValueError('实例目录已变更，请重新运行安装命令')
        yield
    finally:
        os.close(fd)


def env_file(values):
    # Double quotes permit spaces and CJK paths and match Compose's dotenv reader.
    return ''.join(k+'='+json.dumps(v, ensure_ascii=False)+'\n' for k, v in values.items())


def existing_config(path):
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise ValueError('实例 .env 不是普通文件，请核对现场配置')
    return path.read_text(encoding='utf-8') if path.exists() else None


def project_name(instance):
    slug = re.sub('[^a-z0-9_-]+', '-', instance.name.lower()).strip('-') or 'instance'
    return 'pid-'+slug+'-'+hashlib.sha256(str(instance).encode()).hexdigest()[:8]


def check_settings(values, instance):
    required = {'PID_VAULT_DIR', 'PID_ENGINE_DIR', 'PID_BIND_IP', 'PID_PUBLISHED_PORT', 'PID_PUBLIC_ORIGINS'}
    if not isinstance(values, dict) or not required <= set(values) <= required|{'PID_IMAGE','COMPOSE_PROJECT_NAME'}:
        raise ValueError('安装记录中的配置项不完整')
    if any(not isinstance(v, str) or any(c in v for c in '\0\n\r$`') for v in values.values()):
        raise ValueError('配置值包含不支持的字符')
    if not values['PID_PUBLISHED_PORT'].isdecimal() or not 1 <= int(values['PID_PUBLISHED_PORT']) <= 65535:
        raise ValueError('端口须在 1–65535 之间')
    if (values['PID_VAULT_DIR'] != str(instance/'vault')
            or values.get('COMPOSE_PROJECT_NAME', project_name(instance)) != project_name(instance)):
        raise ValueError('安装记录与当前实例目录不符')
    engine = Path(values['PID_ENGINE_DIR'])
    if engine != instance/'engine' and (not engine.is_absolute() or not (engine/'ODAFileConverter').is_file()):
        raise ValueError('转换器目录内未找到 ODAFileConverter，请选择完整运行目录')
    if values['PID_PUBLIC_ORIGINS']:
        origins(values['PID_PUBLIC_ORIGINS'])
    if 'PID_IMAGE' in values and (not values['PID_IMAGE'] or values['PID_IMAGE'].startswith('-')):
        raise ValueError('请指定有效的镜像名或标签')


def settings(args, instance):
    pending, config = instance/'.pid-installing.json', instance/'.env'
    if args.resume:
        if args.image is not None or args.local_image is not None or args.engine is not None:
            raise ValueError('镜像和引擎沿用安装记录。继续安装时可更改 --port 或 --origin')
        if not pending.is_file() or pending.is_symlink():
            raise ValueError('该目录没有可继续的首次安装；更新已有项目请按 README 操作')
        state = json.loads(pending.read_bytes())
        if not isinstance(state, dict) or state.get('step') not in (2, 3):
            raise ValueError('首次安装记录无效，请核对目录与安装记录')
        values = state.get('settings')
        check_settings(values, instance)
        mode = state.get('mode', 'image' if 'PID_IMAGE' in values else 'source')
        if mode not in ('source','image','local') or (mode=='source') != ('PID_IMAGE' not in values):
            raise ValueError('安装记录中的镜像来源不一致')
        previous = state.get('previous')
        if previous is not None:
            # Only the published port and public origins can change after image preparation.
            if not isinstance(previous, dict) or set(previous) != {'PID_PUBLISHED_PORT','PID_PUBLIC_ORIGINS'}:
                raise ValueError('安装记录中的端口变更无效')
        contents = existing_config(config)
        prior = dict(values, **(previous or {}))
        check_settings(prior, instance)
        if contents is not None and contents not in (env_file(values), env_file(prior)):
            raise ValueError('实例 .env 与安装记录不一致，已保留现场配置。请恢复原配置后使用 --resume')
        if state['step']==3 and (contents is None or not (instance/'vault').is_dir()):
            raise ValueError('已准备的 .env 或资料盘目录缺失，请核对首次安装目录')
        # An interruption can leave either side of a port/origin change in .env.
        base = prior if contents == env_file(prior) else values
        values = dict(values)
        if args.port is not None:
            values['PID_PUBLISHED_PORT'] = str(args.port)
        if args.origin is not None:
            values['PID_PUBLIC_ORIGINS'] = origins(args.origin) if args.origin else ''
        state['settings'] = values
        if base != values:
            state['previous'] = {k:base[k] for k in ('PID_PUBLISHED_PORT','PID_PUBLIC_ORIGINS')}
        else:
            state.pop('previous', None)
    else:
        if pending.exists():
            raise ValueError('该目录有未完成的安装，可加 --resume 继续')
        if instance.exists() and (not instance.is_dir() or any(instance.iterdir())):
            raise ValueError('实例目录不是空目录；更新已有项目请按 README 操作')
        engine = Path(args.engine).expanduser().resolve() if args.engine else instance/'engine'
        if args.engine and not (engine/'ODAFileConverter').is_file():
            raise ValueError('转换器目录内未找到 ODAFileConverter，请选择完整运行目录')
        mode = 'local' if args.local_image is not None else 'image' if args.image is not None else 'source'
        values = dict(COMPOSE_PROJECT_NAME=project_name(instance), PID_VAULT_DIR=str(instance/'vault'), PID_ENGINE_DIR=str(engine),
                      PID_BIND_IP=os.environ.get('PID_BIND_IP') or '0.0.0.0',
                      PID_PUBLISHED_PORT=str(8765 if args.port is None else args.port),
                      PID_PUBLIC_ORIGINS=origins(args.origin) if args.origin else '')
        if mode != 'source':
            values['PID_IMAGE'] = args.local_image if mode=='local' else args.image
        state = dict(step=2, settings=values, mode=mode)
    check_settings(values, instance)
    vault = instance/'vault'
    if vault.is_symlink() or (vault.exists() and not vault.is_dir()):
        raise ValueError('资料盘挂载点不是本实例目录内的普通目录')
    if state['step']==2 and vault.is_dir() and any(vault.iterdir()):
        raise ValueError('待初始化的资料盘中已有内容，请核对实例目录；现有资料保持原样')
    if values['PID_ENGINE_DIR']==str(instance/'engine') and (instance/'engine').is_symlink():
        raise ValueError('本实例的 engine 目录已变更，请核对挂载点')
    return state, mode


def commands(instance, repo, values, mode):
    manifest = repo/('compose.yaml' if mode=='source' else 'compose.image.yaml')
    compose = ['docker','compose','--project-name',project_name(instance),'--env-file']
    preflight = compose+[os.devnull,'-f',str(manifest)]
    cmd = compose+[str(instance/'.env'),'-f',str(manifest)]
    prepare = (['docker','image','inspect','--format','{{.Id}}',values['PID_IMAGE']] if mode=='local'
               else preflight+['build' if mode=='source' else 'pull','workbench'])
    return [preflight+['config','--quiet'], prepare,
            cmd+['run','--rm','--pull','never','--no-deps','--user','0','--cap-add','CHOWN','workbench','chown','1000:1000','/vault'],
            cmd+['up','--no-build','--pull','never','-d','--wait']]


def install(args, instance, repo):
    state, mode = settings(args, instance)
    values = state['settings']
    plan = commands(instance, repo, values, mode)
    if args.dry_run:
        print(json.dumps(dict(mode=mode, environment=values, commands=plan[state['step']:] if args.resume else plan),
                         ensure_ascii=False, indent=2))
        return
    env = dict(os.environ, **values)
    subprocess.run(['docker','compose','version'], check=True)
    pending, config = instance/'.pid-installing.json', instance/'.env'
    if not args.resume:
        for command in plan[:2]:
            subprocess.run(command, check=True, env=env)
        if any(instance.iterdir()):
            raise ValueError('实例目录在准备期间已被使用，请选择空目录')
    def checkpoint(create=False):
        atomic_write(pending, json.dumps(state, ensure_ascii=False), create=create)
    checkpoint(create=not args.resume)
    target = env_file(values)
    current = existing_config(config)
    if current is None:
        atomic_write(config, target, create=True)
    elif current != target:
        if not state.get('previous') or current != env_file(dict(values, **state['previous'])):
            raise ValueError('实例 .env 在准备期间已变更，与安装记录不一致')
        atomic_write(config, target)
    if state.pop('previous', None):
        checkpoint()
    vault = instance/'vault'
    vault.mkdir(exist_ok=True)
    if values['PID_ENGINE_DIR']==str(instance/'engine'):
        (instance/'engine').mkdir(exist_ok=True)
    retry = shlex.join(['sh',str(repo/'scripts/install-linux.sh'),'--directory',str(instance),'--resume'])
    for step in range(state['step'],len(plan)):
        if step==2 and (vault.is_symlink() or any(vault.iterdir())):
            raise ValueError('待初始化的资料盘中已有内容或挂载点已变更，请核对目录')
        try:
            subprocess.run(plan[step], check=True, env=env)
        except (subprocess.CalledProcessError, KeyboardInterrupt) as error:
            port_hint = '\n若宿主端口已占用，可在上述命令后加 --port 新端口。' if step==3 else ''
            raise SystemExit(f'首次安装进度已保存。处理 Docker 错误后执行\n{retry}{port_hint}') from error
        if step==2:
            state['step']=3
            checkpoint()
    pending.unlink()
    url = values['PID_PUBLIC_ORIGINS'].split(',')[0] or f"http://服务器地址:{values['PID_PUBLISHED_PORT']}"
    print('启动完成。请打开 '+url+' ，安装码位于 '+str(vault/'data/setup-token.txt'))


def main():
    parser=argparse.ArgumentParser(description='创建新的 Docker 图纸工作台实例，或继续未完成的首次安装')
    parser.add_argument('--directory',default='./instance')
    parser.add_argument('--port',type=int,help='宿主端口，首次默认 8765')
    parser.add_argument('--origin',help='对外访问地址，多个用逗号隔开')
    parser.add_argument('--engine',help='已有 ODAFileConverter 的完整目录')
    parser.add_argument('--dry-run',action='store_true',help='只打印当前配置及待执行命令')
    parser.add_argument('--resume',action='store_true',help='继续该目录中尚未完成的首次安装')
    images=parser.add_mutually_exclusive_group()
    images.add_argument('--image',help='拉取并运行指定镜像；省略镜像参数时构建当前源码')
    images.add_argument('--local-image',help='只使用本机 Docker 已载入的镜像，适合离线安装')
    args=parser.parse_args()
    instance=Path(args.directory).expanduser().resolve()
    repo=Path(__file__).resolve().parents[1]
    if args.dry_run:
        return install(args,instance,repo)
    if args.resume and not instance.is_dir():
        raise ValueError('该目录没有可继续的首次安装')
    created=not instance.exists()
    instance.mkdir(parents=True,exist_ok=True)
    with installation_lock(instance):
        try:
            install(args,instance,repo)
        finally:
            if created and not any(instance.iterdir()):
                instance.rmdir()


if __name__=='__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error))
