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
sudo install -m 0644 frontend/public/relay-layout.css "$release_dir/relay-layout.css"
cmp living-atlas/index.html "$release_dir/index.html"
cmp frontend/public/relay.html "$release_dir/relay.html"
cmp frontend/public/relay-layout.css "$release_dir/relay-layout.css"
```

## 部署 Atlas 首页

如果 Atlas 已上线，把现有内部静态路由的 `alias` 切换为本次发布目录的 `index.html`。如果尚未上线，按 [Atlas 部署手册](ecs-living-atlas-handoff.md) 配置首页和预留 API 路由。切换前备份入口配置，修改后校验并 reload。

## 部署 Relay 页面

确认 `/relay.html` 和 `/relay-layout.css` 的实际文件来源。本次发布同时更新这两个文件。替换前比对线上文件与上一版 `5e4c6bcb3581356ace4854e30e8f0ae3fe104ac3` 和初版 `ec53dc9b18360144821fe1592f58567cb7ef6d69` 的 SHA-256。初版用于尚未部署上手指引的 ECS。

```sh
for release in 5e4c6bcb3581356ace4854e30e8f0ae3fe104ac3 ec53dc9b18360144821fe1592f58567cb7ef6d69; do
  for file in relay.html relay-layout.css relay-live.js; do
    printf '%s %s ' "$release" "$file"
    git show "${release}:frontend/public/$file" | sha256sum
  done
done
```

如果线上 HTML 和 CSS 已与本次发布文件相同，直接验收。若实际文件与两个基线均不同，报告差异并保留当前 Relay 版本，避免覆盖 ECS 上的独立改动。比较时从实际服务文件读取，避免使用缓存或代理注入后的副本。

- 若现有站点从宿主机静态目录提供 Relay，沿用该目录和现有发布方式，备份并在同次发布中切换 HTML 和 CSS。
- 若现有站点从 Compose 的 `nginx` 服务提供 Relay，将这两个文件只读挂载到 `/usr/share/nginx/html/`。更新已有挂载，或给现有 Compose 部署添加持久化覆盖文件。用本次 SHA 替换 `COMMIT_SHA`，以原项目名、原环境文件和原 Compose 文件列表运行校验，在末尾加上覆盖文件。核对配置中的镜像 ID 与正在运行的网关一致，再重建单个网关容器，应用新挂载。后续管理网关时继续加载该覆盖文件。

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
      - type: bind
        source: /var/www/living-atlas/COMMIT_SHA/relay-layout.css
        target: /usr/share/nginx/html/relay-layout.css
        read_only: true
        bind:
          create_host_path: false
```

使用完整的 Compose 参数先执行 `config --quiet`，再执行 `up -d --no-deps --no-build --pull never nginx`。沿用现有 Relay API、SSE 和访问控制。

## 为公开静态文件启用压缩

检查实际 HTTPS 入口的响应。如果入口是 Nginx 且页面未压缩，将以下指令合入提供 Atlas HTML 的内部路由，以及提供 Relay HTML、CSS 和 JavaScript 的现有静态路由。上游或 CDN 已压缩时沿用现有配置。配置只作用于公开静态文件，研究 API 和 SSE 路由沿用现有响应设置。[Nginx gzip 文档](https://nginx.org/en/docs/http/ngx_http_gzip_module.html)

```nginx
gzip on;
gzip_vary on;
gzip_types text/css application/javascript text/javascript;
```

备份配置并执行 `nginx -t` 后再重载。在公网入口发送支持 gzip 的 GET 请求，检查 HTML、CSS 和 JS 返回 `Content-Encoding: gzip`，并再次验收研究进度。

```sh
site=https://varianc.cn
for path in / /relay.html /relay-layout.css /relay-live.js; do
  curl -fsS -H 'Accept-Encoding: gzip' -D - -o /dev/null "$site$path"
done
```

## 验收和回退

1. 在桌面和窄屏浏览器打开公网首页。确认首次访问和刷新都显示整张地图。GitHub 头像应显示在原点，点击头像可回到地图原点。悬停或聚焦节点时，详情保持关闭。点击 RELAY 节点后，确认能阅读项目介绍、用法、功能和价值。确认右下角的比例尺随窗口尺寸和地图缩放调整尺身、刻度及分段数，标尺下方省略说明文字。详情内的「打开 Relay」链接进入同域 `/relay.html`。
2. 在手机和平板浏览器通过首页打开 Relay。确认能建项目，在软键盘打开时输入和提交问题，滚动研究阶段，打开资料、知识库和最终报告，并导出 Markdown。再在桌面确认原有地图和画布交互。使用 Node.js 22 或更新版本和 Chromium 运行 `node frontend/scripts/verify-mobile.mjs` 可以复跑触屏回归。按需设置 `CHROME_PATH`。实机验收时覆盖 iPhone Safari 和 Android Chrome 的软键盘、横竖屏切换及下载。
3. 确认 Relay 的 CSS、JS 和 `/api/health` 正常，实际研究仍能接收 SSE 更新，`/api/atlas/v1/` 在后端接入前返回 `404`。
4. 若验收失败，恢复原 Atlas 入口配置或原 Relay 文件及挂载，再复验。回报发布提交、实际修改的配置及浏览器和 SSE 验收结果。

新增页面时，在同一个触屏回归中加入相应入口和关键操作。至少覆盖窄屏手机、竖屏平板、横屏平板和桌面，检查主要内容、操作按钮和表单都能通过可见界面触达。

若需复测 Atlas 卡顿，运行 `node frontend/scripts/verify-mobile.mjs --atlas-perf`。脚本以 390×844、4 倍 CPU 降速交替加载对照版和当前版。它记录首屏内容绘制、首屏长任务及节点点击后的绘制帧，并检查触屏首页和详情都无需重绘等高线画布。
