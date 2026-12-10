# 工程图纸与模型工作台

一个面向工程资料管理的自托管网页系统。把 CAD 图纸、设备位号、专业权限和三维模型集中在同一个工作台，使用者通过浏览器查图、检索、查看关联和维护资料，无需安装 CAD 软件。

支持按项目设置系统名称和专业，可用于不同工程或单位。源码仓库不包含任何现场图纸、模型、账号、密码、专用装配配置或商业 DWG 转换器。

![工程图纸与模型工作台功能概览](docs/images/workbench-overview.svg)

*功能示意图，采用虚构图纸与模型。*

**作者：liyongliao** · [MIT 许可证](LICENSE)

## 可以做什么

- 首次访问通过五步网页向导创建管理员、设置名称、配置专业、导入资料并确认功能。
- 上传 DWG，生成浏览视图、设备索引和跨图关联，原件独立保存。支持逐张批量导入。
- 图纸查看、位号搜索、专业筛选、收藏与打印；已访问图纸在页面内按版本缓存。
- 为编辑账号分配专业权限，修改块属性并发布修订，保留修改记录。
- 导入支持的 NWD、二进制 RVM 或 GLB，浏览模型、保存审查视图和批注。模型分块支持浏览器缓存。
- 没有对应资料时不开放相关功能；系统设置中也可手动关闭。三维示意默认关闭。

工艺、动力、机械、电气为内置专业，可新增仪表、土建等专业。高级 CAD 字段规则仍可放在资料盘的 `profiles.json`。因果逻辑沿用项目已有的数据导入流程，尚不支持任意格式因果表的一键识别。

## Docker 部署

**从源码安装当前工作台**时，在解压或克隆的仓库根目录运行以下命令。Compose 会从当前目录的 Dockerfile 构建镜像，并用一个容器运行网页和后台 worker。源码镜像包含 GNU LibreDWG 0.15、中文字体、NWD 及 RVM 工具，首次构建需要联网下载依赖。Windows Docker Desktop 使用 Linux 容器模式。

```sh
docker compose up -d --wait
```

**使用已发布的 3.7.1** 时，在仓库目录运行 `docker compose -f compose.image.yaml up -d --wait`。已有实例若要沿用 `.env` 的 `PID_IMAGE`，使用同一个镜像模式配置文件。只有 Docker 的机器也可直接运行下列命令。公开标签见 [Docker Hub](https://hub.docker.com/r/flb10086/pid-workbench/tags)。

```sh
docker run -d --name pid-workbench --init --restart unless-stopped \
  -p 8765:8765 -v pid-workbench-vault:/vault \
  flb10086/pid-workbench:3.7.1
```

打开 <http://localhost:8765>。如果浏览器提示输入安装码，Compose 部署执行 `docker compose exec workbench cat /vault/data/setup-token.txt`，镜像模式沿用 `-f compose.image.yaml`。直接运行的容器执行 `docker exec pid-workbench cat /vault/data/setup-token.txt`。创建管理员后安装码失效。

默认监听所有 IPv4 接口的 8765 端口。浏览器可使用服务器 IP、域名或反向代理地址访问。仅需本机访问时，在仓库根目录的 `.env` 设置 `PID_BIND_IP=127.0.0.1`；修改宿主机端口可设置 `PID_PUBLISHED_PORT`。

默认使用 Docker 命名卷持久化资料。要指定本地磁盘，提前创建可由 UID/GID 1000 写入的目录，在 `.env` 加入 `PID_VAULT_DIR=/srv/drawing-workbench/vault`。SQLite 工作库请放本地磁盘。已有 Linux x64 ODA 完整运行目录时，可设置 `PID_ENGINE_DIR=/opt/ODAFileConverter` 优先使用该引擎。复杂图纸会逐张校验，失败详情见导入任务。内置 LibreDWG 的对应源代码及许可在镜像的 `/usr/share/doc/libredwg/`。

Linux 安装 Docker Compose 和 Python 3 后，可以把新实例建在独立目录。以下三条命令分别使用当前源码、已发布镜像和本机已载入的镜像，选其中一条。离线安装先运行 `docker load -i 已有镜像.tar`，将示例中的 `pid-workbench:offline` 换成载入输出的实际标签。

```sh
sh scripts/install-linux.sh --directory /srv/drawing-workbench
sh scripts/install-linux.sh --directory /srv/drawing-workbench --image flb10086/pid-workbench:3.7.1
sh scripts/install-linux.sh --directory /srv/drawing-workbench --local-image pid-workbench:offline
```

`--directory` 接受新目录或空目录，`--port` 指定宿主端口，`--origin` 指定浏览器使用的对外访问地址。加 `--dry-run` 可在写文件或调用 Docker 前查看配置和待执行命令。本地镜像模式先检查标签，随后直接使用本机镜像。

首次安装在资料盘初始化或容器启动时中断，可用相同目录继续。恢复会沿用已准备的镜像、资料盘及引擎；已完成的资料盘属主设置也会跳过。如果端口冲突，可以先释放端口，或在恢复时同时指定新端口和对应的访问地址。若使用反向代理，`--origin` 使用其公开地址。

```sh
sh scripts/install-linux.sh --directory /srv/drawing-workbench --resume --dry-run
sh scripts/install-linux.sh --directory /srv/drawing-workbench --resume --port 8870 --origin http://server:8870
```

若 `--resume` 提示 `.env` 与安装记录不一致，请先核对并恢复原配置，再用参数更改端口或访问地址。首次镜像准备失败时，修正构建、网络或本地标签问题后重新运行首次安装命令。安装器在新实例的 `.env` 中记录 Compose 项目名称。已完成安装的实例使用下文的更新、备份步骤。

## Linux / Windows 原生部署

下载并解压源码，或克隆仓库。Linux 在项目目录运行 `sh 启动工作台.sh`。Windows 双击 **启动工作台-Windows.cmd**，也可在 PowerShell 中执行：

```powershell
.\启动工作台-Windows.cmd
```

首次启动会检查 Python 3.12 / 3.13 和 venv。缺少适用的 Python 时，启动器通过 [Astral uv](https://docs.astral.sh/uv/) 下载项目专用的 Python 3.13，在 `cad-workbench/.runtime/` 创建依赖环境。Linux 需要 curl 或 wget，Windows 使用系统 PowerShell。Windows ARM64 使用系统的 x64 兼容层和 x64 Python 运行现有依赖，需要支持 x64 应用的 Windows 11。首次运行需要联网，再次启动复用环境。缺少系统中文字体时会尝试下载并校验 Noto Sans CJK SC，也可用 `PID_CAD_FONT` 指向已有字体。

原生启动器在首次缺少三维外观素材时下载并校验通用天空和钢材、甲板、漆面纹理的来源，在本机生成海面法线。完成后浏览模型可离线使用这些素材。如下载中断，用工作台虚拟环境的 Python 运行 `cad-workbench/scripts/prepare_appearance.py` 可继续准备缺少的文件。迁移离线安装包时，可从已准备好的版本一并复制 `cad-workbench/static/appearance/` 的 `coastal-day.hdr`、`deck.webp`、`steel.webp`、`enamel.webp` 和 `water.webp`。[素材来源](cad-workbench/static/appearance/SOURCES.txt)

新项目默认使用 `instance/vault`。终端保持打开，在浏览器访问 <http://127.0.0.1:8765>，按 Ctrl+C 关闭。用 `PID_VAULT` 可指定已有托管资料盘。原 Windows 桌面版已初始化的图库会继续使用原来的入口与目录。默认可通过局域网 IP 或域名访问。仅需本机访问时可设置 `PID_HOST=127.0.0.1`。

首次设置的「导入资料」及「运行环境」会按**服务端**的系统与架构显示转换器下载链接和完整安装路径。请在运行服务的机器上安装：

| 平台 | 可用转换器 |
| --- | --- |
| Linux x86-64 | ODA Linux x64 完整运行目录，或 GNU LibreDWG 0.15 |
| Linux ARM64 | GNU LibreDWG 0.15，将本机编译的 `dwg2dxf` 和 `dxf2dwg` 放入提示目录或 PATH |
| Windows x64 / Windows 11 ARM64 | ODA Windows x64 安装包，保留 EXE 同目录依赖；ARM64 通过 x64 兼容层运行 |
| macOS | 延用原桌面启动方式，ODA 运行包需适配本机架构 |

安装到非标准位置时，`PID_DWG_CONVERTER` 可指向 ODA 的可执行文件。无桌面 Linux 使用 ODA 时安装 xvfb 和 xauth。重启后在网页点击「重新检查」，自检会生成一张测试 DWG 并回读。没有转换器时仍可初始化、浏览已入库资料。

原生服务先用内置读取器处理 NWD。对需要扩展转换器的文件，Windows 和 Linux 安装 .NET 8 SDK 后可执行 `dotnet tool install --global NwcIO.Cli --version 0.17.0`。也可用 `PID_NWD_CONVERTER` 指向已有的 `nwcio` 可执行文件。macOS 使用 `zsh scripts/install-nwd-macos.sh`。RVM 的原生安装方法见下方“首次使用”。

### Lucky / HTTPS 反向代理

代理上游指向工作台的监听地址。默认接受任意访问域名、IP 和映射端口；更换外部域名或由代理终止 HTTPS 均可直接登录。

如需限制可用访问地址，可显式设置 `PID_PUBLIC_ORIGINS`，例如 `https://drawings.example.com:8880,http://192.168.1.20:8765`。已有实例若保留旧白名单，删除该设置或将值留空后执行 `docker compose up -d --force-recreate workbench` 即可启用新默认值。

## 首次使用

1. 用安装码创建管理员，并设置普通查看用户的共享密码。
2. 设置系统名称、项目名称和欢迎说明。
3. 选择或新增专业；需要时配置设备位号与搜索属性名。
4. 导入 DWG 或模型，也可以稍后再导入。DWG 每张最大 64 MB；NWD / RVM / GLB 最大 2 GB。
5. 确认功能状态并进入工作台。管理员之后可从顶部“系统设置”继续维护。

原图、账号、修订及设置都保存在资料盘。导入 NWD 的支持范围取决于文件布局，无法解析时会保留原件并显示原因，不保证所有 Navisworks 特性均可导入。

从本仓库构建的容器包含 RVM 转换器。macOS 和 Linux 可在源码根目录运行 `sh scripts/install-rvm.sh` 安装固定版本，安装需要 Git、make 和支持 C++20 的编译器。Windows 可通过 `PID_RVM_CONVERTER` 指定 rvmparser 可执行文件。工作台接受 AVEVA PDMS 二进制 RVM，保存原件、源层级和按米计的三维几何。目录按源名称识别设备、仪表、阀门和管线，支持逐个导出带来源和局部原点的 GLB。参数来自模型名称，包络尺寸来自几何。标准 GLB 和 RVM 的包络使用米。对单位未声明的 NWD，导出保留源坐标数值，GLB 的节点附加信息标记为模型单位，实际长度需核实源比例。

## 更新、备份与项目精细模型

从 3.5.x 双容器 Compose 升级到当前源码时，使用原 Compose 项目名称、原 `.env` 和同一资料盘。待正在发布的任务完成，先备份，停止旧 worker 和网页服务，再从旧仓库目录更新并构建。

```sh
docker compose run --rm --no-deps \
  -v /srv/workbench-backups:/backups \
  workbench python backup.py backup /vault /backups/before-update
docker compose stop
git pull --ff-only
docker compose up -d --remove-orphans --wait
```

备份目标须为独立的新目录。使用引导安装的实例时，上述命令要加相同的 `--project-name` 和 `--env-file /实例目录/.env`。选择已发布镜像升级时，在更新后的仓库通过 `-f compose.image.yaml` 选择镜像模式，在 `.env` 指定目标 `PID_IMAGE`，新版执行 `docker compose -f compose.image.yaml pull` 及 `docker compose -f compose.image.yaml up -d --remove-orphans --wait`。同一资料盘只运行一个 worker。回退时使用原版本与对应备份。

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
| 反代提示访问地址未通过校验 | 检查旧配置中的 PID_PUBLIC_ORIGINS；清空后重建容器可接受任意域名，也可补充白名单。 |
| 模型刷新仍需等待 | HTTPS / localhost 下可持久缓存内容分块，但解析和 GPU 上传仍需时间。浏览器空间不足、清理缓存或更换登录会话会重新下载。 |

## 开发与验证

```sh
python -m pip install -r cad-workbench/requirements.txt
python -m unittest discover -s cad-workbench/tests -v
node --test tests/*.test.js
python scripts/check_source_only.py
```

真实 DWG 转换测试需额外配置本机转换器与字体并设置 `PID_TEST_DWG=1`。源码检查限制现场数据与凭据进入仓库。CI 检查通过不等于已经完成某台 NAS 的现场验收。

## 图纸维护与软件更新

具名管理员在「项目工具 → 管理模式 → 图纸维护」选择图号，可替换 DWG 或删除图纸。替换沿用图纸标识和图号，重新生成中文图、原文图与设备索引。转换成功后发布新修订。删除从当前图库移除该图的源图下载、中文成果、草稿及构件绑定，并重新计算跨图引用。共享因果矩阵、其他图纸及历史修订归档独立保存。

管理员打开图纸工作区时会检查 GitHub 的正式版本标签，同一浏览器缓存检查结果 24 小时。在「项目工具 → 检查软件更新」可立即查询。本机 macOS 桌面 Git 安装支持确认后更新并重启。其他原生 Git 安装可在仓库目录运行 `python cad-workbench/software_update.py vX.Y.Z` 后用原入口重启。版本号取自更新窗口。飞牛 Docker 实例接入下述宿主机服务后可在工作台直接升级，源码压缩包安装可从更新窗口下载对应版本。

### 飞牛 Docker 在线升级

使用本项目的飞牛部署工具安装含在线升级功能的工作台时，部署包会同时安装宿主机升级服务。使用已有 Compose 镜像部署的实例，在首次安装含新版界面的镜像后，在 NAS 上从本项目目录执行一次以下命令。第二个参数使用该实例实际运行的 workbench 容器名称或 ID。

```sh
sudo python3 scripts/fnos_update.py install <工作台容器名>
```

接入会重建一次工作台容器。此后管理员在「项目工具 → 检查软件更新 → 更新并重启」操作即可。宿主机服务从 Docker Hub 拉取与 GitHub 标签对应的 `flb10086/pid-workbench` 镜像，核对程序版本，按原项目名、端口、引擎和资料盘挂载重建工作台，并等待健康检查。镜像尚未发布时，界面会显示拉取失败。新版启动失败时服务会尝试恢复原镜像。维护同一实例时使用安装命令输出的 Compose 配置路径，宿主机日志位于 `journalctl -u pid-workbench-update-<项目名>`。工作台通过专用 Unix socket 请求升级，Docker 控制权由宿主机服务持有。

### 数字孪生海况

「环境与照明 → 增强天空与动态海面」沿用工作台的晴天、阴天、海雾、降雨和夜间光照。海浪使用移植自 [Noniv/web-ocean](https://github.com/Noniv/web-ocean/tree/a07c7fd522ef0a897601c114f927a49d93d95520) 的频谱和 FFT，在平台的 WebGL 2 场景中绘制。开启后可调浪高（0–14 m）和风速（0–65 m/s）。关闭后恢复轻量海面。

选择「降雨」可调雨量（0–100%），配合风速和浪高可模拟台风海况。增强效果包含甲板水膜、可见设备倒影和雨滴涟漪。「全平台灯光照射」独立控制夜间照明。

在数字孪生画布内按 W / S 前进或后退，A / D 横移，Shift 加速，E / Q 上升或下降。左键拖动环绕，点击主页可回到平台总览。

开发约定见 [项目开发规范](AGENTS.md)。


## 开源许可

本项目原创代码及文档采用 [MIT 许可证](LICENSE)，版权所有 © 2026 liyongliao。允许商用、修改、再分发和销售，也允许将代码集成到闭源产品。分发软件副本或实质部分时，须同时保留原版权声明与 MIT 许可文本。

第三方组件沿用各自的许可与署名，包括 [Three.js](cad-workbench/static/three-LICENSE.txt)、[web-ocean](cad-workbench/static/web-ocean/LICENSE) 以及[外观素材](cad-workbench/static/appearance/SOURCES.txt)。使用者导入的图纸、模型和项目资料由其各自的权利人授权。
