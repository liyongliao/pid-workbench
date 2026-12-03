# Docker 部署

在仓库根目录执行 `docker compose up -d --wait`，从当前源码构建含 GNU LibreDWG、中文字体和 NWD、RVM 工具的工作台镜像。

使用已发布镜像时执行 `docker compose -f compose.image.yaml up -d --wait`，其版本可通过 `PID_IMAGE` 指定。各发布标签及平台见 [Docker Hub](https://hub.docker.com/r/flb10086/pid-workbench/tags)。访问地址、资料盘挂载、原双容器实例迁移与备份步骤见[项目部署说明](../README.md)。
