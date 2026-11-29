# 工程图纸与模型工作台

一个面向工程资料管理的自托管网页系统。把 CAD 图纸、设备位号、专业权限和三维模型集中在同一个工作台，使用者通过浏览器查图、检索、查看关联和维护资料，无需安装 CAD 软件。

支持按项目设置系统名称和专业，可用于不同工程或单位。源码仓库不包含任何现场图纸、模型、账号、密码、专用装配配置或商业 DWG 转换器。

## 可以做什么

- 首次访问通过五步网页向导创建管理员、设置名称、配置专业、导入资料并确认功能。
- 上传 DWG，生成浏览视图、设备索引和跨图关联，原件独立保存。支持逐张批量导入。
- 图纸查看、位号搜索、专业筛选、收藏与打印；已访问图纸在页面内按版本缓存。
- 为编辑账号分配专业权限，修改块属性并发布修订，保留修改记录。
- 导入支持的 NWD 或 GLB，浏览模型、保存审查视图和批注。模型分块支持浏览器缓存。
- 没有对应资料时不开放相关功能；系统设置中也可手动关闭。三维示意默认关闭。

工艺、动力、机械、电气为内置专业，可新增仪表、土建等专业。高级 CAD 字段规则仍可放在资料盘的 `profiles.json`。因果逻辑沿用项目已有的数据导入流程，尚不支持任意格式因果表的一键识别。

## Docker 部署

公开镜像 [flb10086/pid-workbench](https://hub.docker.com/r/flb10086/pid-workbench) 包含网页、后台 worker、GNU LibreDWG 0.15、中文字体及 NWD 工具。Docker 根据宿主选择原生 `linux/amd64` 或 `linux/arm64`，运行一个容器即可。Windows Docker Desktop 使用 Linux 容器模式。

在仓库根目录执行：

```sh
docker compose up -d --wait
```

也可以在仅安装 Docker 的机器上直接运行：

```sh
docker run -d --name pid-workbench --init --restart unless-stopped \
  -p 127.0.0.1:8765:8765 -v pid-workbench-vault:/vault \
  flb10086/pid-workbench:3.6.0
```

打开 <http://localhost:8765>。如果浏览器提示输入安装码，Compose 部署执行 `docker compose exec workbench cat /vault/data/setup-token.txt`，直接运行的容器执行 `docker exec pid-workbench cat /vault/data/setup-token.txt`。创建管理员后安装码失效。

局域网 / NAS 部署可在仓库根目录创建 `.env`：

```dotenv
PID_BIND_IP=0.0.0.0
PID_PUBLISHED_PORT=8765
PID_PUBLIC_ORIGINS=http://192.168.1.20:8765,https://drawings.example.com
```

默认使用 Docker 命名卷持久化资料。要指定本地磁盘，提前创建可由 UID/GID 1000 写入的目录，在 `.env` 加入 `PID_VAULT_DIR=/srv/drawing-workbench/vault`。SQLite 工作库请放本地磁盘。已有 Linux x64 ODA 完整运行目录时，可设置 `PID_ENGINE_DIR=/opt/ODAFileConverter` 优先使用该引擎。复杂图纸会逐张校验，失败详情见导入任务。内置 LibreDWG 的对应源代码及许可在镜像的 `/usr/share/doc/libredwg/`。

Linux 如需交互创建新 Docker 实例，安装 Docker Compose 和 Python 3 后运行 `sh scripts/install-linux.sh`，可用 `--dry-run --origin http://localhost:8765` 预览配置。源码构建命令为 `docker build -t pid-workbench:local .`，在 Compose 的 `.env` 设置 `PID_IMAGE=pid-workbench:local` 即可使用本地镜像。

## Linux / Windows 原生部署

下载并解压源码，或克隆仓库。Linux 在项目目录运行 `sh 启动工作台.sh`。Windows 双击 **启动工作台-Windows.cmd**，也可在 PowerShell 中执行：

```powershell
.\启动工作台-Windows.cmd
```

首次启动会检查 Python 3.12 / 3.13 和 venv。缺少适用的 Python 时，启动器通过 [Astral uv](https://docs.astral.sh/uv/) 下载项目专用的 Python 3.13，在 `cad-workbench/.runtime/` 创建依赖环境。Linux 需要 curl 或 wget，Windows 使用系统 PowerShell。Windows ARM64 使用系统的 x64 兼容层和 x64 Python 运行现有依赖，需要支持 x64 应用的 Windows 11。首次运行需要联网；再次启动复用环境。缺少系统中文字体时会尝试下载并校验 Noto Sans CJK SC，也可用 `PID_CAD_FONT` 指向已有字体。

新项目默认使用 `instance/vault`。终端保持打开，在浏览器访问 <http://127.0.0.1:8765>，按 Ctrl+C 关闭。用 `PID_VAULT` 可指定已有托管资料盘。原 Windows 桌面版已初始化的图库会继续使用原来的入口与目录。局域网使用时将 `PID_HOST` 设置为 `0.0.0.0`，将 `PID_PUBLIC_ORIGINS` 设置为浏览器实际访问的完整来源。

首次设置的「导入资料」及「运行环境」会按**服务端**的系统与架构显示转换器下载链接和完整安装路径。请在运行服务的机器上安装：

| 平台 | 可用转换器 |
| --- | --- |
| Linux x86-64 | ODA Linux x64 完整运行目录，或 GNU LibreDWG 0.15 |
| Linux ARM64 | GNU LibreDWG 0.15，将本机编译的 `dwg2dxf` 和 `dxf2dwg` 放入提示目录或 PATH |
| Windows x64 / Windows 11 ARM64 | ODA Windows x64 安装包，保留 EXE 同目录依赖；ARM64 通过 x64 兼容层运行 |
| macOS | 延用原桌面启动方式，ODA 运行包需适配本机架构 |

安装到非标准位置时，`PID_DWG_CONVERTER` 可指向 ODA 的可执行文件。无桌面 Linux 使用 ODA 时安装 xvfb 和 xauth。重启后在网页点击「重新检查」，自检会生成一张测试 DWG 并回读。没有转换器时仍可初始化、浏览已入库资料。

### Lucky / HTTPS 反向代理

`PID_PUBLIC_ORIGINS` 必须包含浏览器真正访问的完整来源，包括协议和非默认端口。例如：

```dotenv
PID_PUBLIC_ORIGINS=http://192.168.1.20:8765,https://drawings.example.com:8880
```

代理上游使用已配置的内部主机地址。不要把 `/login` 等路径写入来源，不要使用 `*` 或关闭来源校验。更改 `.env` 后执行 `docker compose up -d --force-recreate workbench`，仅重启旧容器不会更新环境变量。

## 首次使用

1. 用安装码创建管理员，并设置普通查看用户的共享密码。
2. 设置系统名称、项目名称和欢迎说明。
3. 选择或新增专业；需要时配置设备位号与搜索属性名。
4. 导入 DWG 或模型，也可以稍后再导入。DWG 每张最大 64 MB；NWD / GLB 最大 2 GB。
5. 确认功能状态并进入工作台。管理员之后可从顶部“系统设置”继续维护。

原图、账号、修订及设置都保存在资料盘。导入 NWD 的支持范围取决于文件布局，无法解析时会保留原件并显示原因，不保证所有 Navisworks 特性均可导入。

## 更新、备份与项目精细模型

从 3.5.x 双容器 Compose 升级时，使用原 Compose 项目名称、原 `.env` 和同一资料盘。待正在发布的任务完成，先备份，再停止旧 worker 和网页服务。以下命令应从旧仓库目录开始执行：

```sh
docker compose run --rm --no-deps \
  -v /srv/workbench-backups:/backups \
  workbench python backup.py backup /vault /backups/before-update
docker compose stop
git pull --ff-only
docker compose pull
docker compose up -d --remove-orphans --wait
```

备份目标须为独立的新目录。使用引导安装的实例时，上述命令要加相同的 `--project-name` 和 `--env-file /实例目录/.env`。同一资料盘只运行一个 worker。回退时使用原版本与对应备份。

### 专用精细模型为什么可能不显示

整个平台模型、逐图发布记录与专门编写的装配脚本是不同资料。仅保留 GLB 或几个 `*-assembly.js`，不代表已经完整保留现场精细模型。特别需要保留 `project-settings.js`，它注册图号、视角及装配加载方法。

从 3.5.1 起推荐把项目私有扩展放在资料盘内：

```text
vault/
  site/
    project_assemblies.py          # 可选的项目规则
    static/
      project-settings.js         # 项目注册入口
      test-separator.js           # 示例：现场私有装配模块
      ...                         # 注册入口依赖的模块
  models/                         # 模型、构件库与派生资源
  data/                           # 账号与系统配置
  revisions/                      # 图纸修订
  workbench.sqlite3               # 发布记录等
```

迁移旧项目的扩展时，在有原始项目目录的机器执行：

```sh
python3 scripts/preserve_site.py /旧项目/cad-workbench /目标资料盘
```

工具会保留已知项目扩展，缺少注册入口或目标有不同版本时拒绝覆盖。此脚本不复制图纸、模型或数据库，完整迁移仍需资料盘备份。资料盘内 `site`、`models` 和 `legends` 都纳入备份。项目扩展属于可信管理员维护的代码，不应接受普通用户上传的任意脚本，也不应提交到公共仓库。

## 常见问题

| 现象 | 检查方法 |
| --- | --- |
| 服务在线，DWG 自检失败 | 在「运行环境」查看实际引擎、字体和回读结果，执行 `docker compose logs --tail 100 workbench` 查看原因。可用 `docker compose exec workbench dwg2dxf --version` 检查内置引擎。 |
| 精细模型消失 | 检查 `site/static/project-settings.js` 及其依赖模块、图纸同版发布记录、模型构件库。不要用空通用安装包替换资料盘。 |
| 反代提示访问地址未通过校验 | 检查完整外部来源、端口与协议，保存环境变量后重建网页容器。 |
| 模型刷新仍需等待 | HTTPS / localhost 下可持久缓存内容分块，但解析和 GPU 上传仍需时间。浏览器空间不足、清理缓存或更换登录会话会重新下载。 |

## 开发与验证

```sh
python -m pip install -r cad-workbench/requirements.txt
python -m unittest discover -s cad-workbench/tests -v
node --test tests/*.test.js
python scripts/check_source_only.py
```

真实 DWG 转换测试需额外配置本机转换器与字体并设置 `PID_TEST_DWG=1`。源码检查限制现场数据与凭据进入仓库。CI 检查通过不等于已经完成某台 NAS 的现场验收。
