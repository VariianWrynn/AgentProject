# 在 ECS 部署新版 Living Atlas 和 Relay 指引

从 GitHub 取得交付消息指定的提交，部署仓库内已经实现的两个静态页面，再验收公网入口。

## 获取发布文件

在独立路径克隆 `codex/living-atlas`。HTTPS 拉取失败时，改用 ECS 已配置的 GitHub SSH 凭据重试，第二次克隆使用未占用的目录。

```sh
git clone --branch codex/living-atlas --single-branch \
  https://github.com/VariianWrynn/AgentProject.git "$HOME/living-atlas-onboarding"
```

```sh
git clone --branch codex/living-atlas --single-branch \
  git@github.com:VariianWrynn/AgentProject.git "$HOME/living-atlas-onboarding-ssh"
```

进入拉取成功的目录，检出并核对交付消息中的完整 SHA，确认工作树干净。记录当前 Atlas 与 Relay 的入口、部署文件来源及回退版本。

```sh
release_sha=$(git rev-parse HEAD)
release_dir="/var/www/living-atlas/$release_sha"
sudo install -d -m 0755 "$release_dir"
sudo install -m 0644 living-atlas/index.html "$release_dir/index.html"
sudo install -m 0644 frontend/public/relay.html "$release_dir/relay.html"
cmp living-atlas/index.html "$release_dir/index.html"
cmp frontend/public/relay.html "$release_dir/relay.html"
```

## 部署 Atlas 首页

如果 Atlas 已上线，把现有内部静态路由的 `alias` 切换为本次发布目录的 `index.html`。如果尚未上线，按 [Atlas 部署手册](ecs-living-atlas-handoff.md) 配置首页和预留 API 路由。切换前备份入口配置，修改后校验并 reload。

## 部署 Relay 页面

确认 `/relay.html` 的实际文件来源。替换前比对线上 HTML、`relay-layout.css` 和 `relay-live.js` 与基线提交 `ec53dc9b18360144821fe1592f58567cb7ef6d69` 的对应文件。比如在发布 checkout 中运行以下命令来取得 SHA-256，再与线上文件比较。

```sh
for file in relay.html relay-layout.css relay-live.js; do
  git show "ec53dc9b18360144821fe1592f58567cb7ef6d69:frontend/public/$file" | sha256sum
done
```

如果上一轮已部署 Relay，且线上 HTML 与本次发布文件相同，跳过本节的网关改动，直接验收。若实际文件与基线不同，报告差异并保留当前 Relay 版本，避免覆盖 ECS 上的独立改动。比较时从实际服务文件读取，避免使用缓存或代理注入后的副本。

- 若现有站点从宿主机静态目录提供 Relay，沿用该目录和现有发布方式，备份并原子替换 `relay.html`。
- 若现有站点从 Compose 的 `nginx` 服务提供 Relay，将本次发布的 `relay.html` 作为只读文件挂载到 `/usr/share/nginx/html/relay.html`。若已有该文件或整个站点目录的挂载，更新现有挂载指向的发布文件。若当前由镜像提供，给现有 Compose 部署添加持久化覆盖文件，内容如下。用本次 SHA 替换 `COMMIT_SHA`，以原项目名、原环境文件和原 Compose 文件列表运行校验，在末尾加上新覆盖文件。核对配置中的镜像 ID 与正在运行的网关一致，再重建单个网关容器，应用新挂载。后续管理网关时也要加载该覆盖文件。

```yaml
services:
  nginx:
    volumes:
      - type: bind
        source: /var/www/living-atlas/COMMIT_SHA/relay.html
        target: /usr/share/nginx/html/relay.html
        read_only: true
        bind:
          create_host_path: false
```

使用完整的 Compose 参数先执行 `config --quiet`，再执行 `up -d --no-deps --no-build --pull never nginx`。沿用现有 Relay API、SSE 和访问控制。

## 验收和回退

1. 在桌面和窄屏浏览器打开公网首页。确认首次访问和刷新都显示整张地图。GitHub 头像应显示在原点，点击头像可回到地图原点。悬停或聚焦节点时，详情保持关闭。点击 RELAY 节点后，确认能阅读项目介绍、用法、功能和价值。确认右下角的比例尺随窗口尺寸和地图缩放调整尺身、刻度及分段数，标尺下方省略说明文字。详情内的「打开 Relay」链接进入同域 `/relay.html`。
2. 用新浏览器会话打开 Relay。确认空工作台显示示例、输入框可用，「项目管理」和「知识库」打开原有视图。用已有项目的会话检查工作台和项目知识库。
3. 确认 Relay 的 CSS、JS 和 `/api/health` 正常，实际研究仍能接收 SSE 更新，`/api/atlas/v1/` 在后端接入前返回 `404`。
4. 若验收失败，恢复原 Atlas 入口配置或原 Relay 文件及挂载，再复验。回报发布提交、实际修改的配置及浏览器和 SSE 验收结果。
