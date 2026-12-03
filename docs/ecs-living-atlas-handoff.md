# 在 ECS 将 Living Atlas 切换为 varianc.cn 首页

在运行 Relay 的 ECS 上执行本手册。切换后，`https://varianc.cn/` 显示 Living Atlas V1.3，页眉和 RELAY 项目详情都链接到同域的 `/relay.html`。沿用现有 HTTPS 入口和 Relay 后端。

## 核对当前入口

1. 找出处理 `varianc.cn` HTTPS 请求的虚拟主机、配置文件及其生效方式。如果是 Nginx，用 `nginx -T` 核对已合并的配置。记录原来的首页映射、Relay 网关和访问控制。备份待修改的配置。
2. 用现有访问方式确认公网 `/relay.html`、`/relay-layout.css`、`/relay-live.js` 和 `/api/health` 均可访问，记录状态码和响应类型。如果 Relay 目前只能通过 `/` 访问，先为 `/relay.html` 建立同等代理规则，再验证 CSS、JS 和 API。沿用现有网关地址、访问控制和 SSE 配置。
3. 检查入口和 Relay 日志或路由配置，确认 `/api/atlas` 与 `/api/atlas/` 前缀可用于 Atlas。

## 从 GitHub 取出静态文件

在独立目录克隆发布分支。若目录已存在，核对其 `origin` 后执行 `git fetch origin codex/living-atlas`，再用 `git switch --detach FETCH_HEAD` 检出。若交付消息提供了固定提交 SHA，检出并核对该 SHA。

```sh
git clone --branch codex/living-atlas --single-branch \
  https://github.com/VariianWrynn/AgentProject.git "$HOME/living-atlas-release"
cd "$HOME/living-atlas-release"
git rev-parse HEAD
git status --porcelain
```

记录提交 SHA，然后执行以下命令。若 Nginx 在容器内运行，将该发布目录以只读方式挂载到容器内，并在路由配置中使用容器内路径。

```sh
release_dir="/var/www/living-atlas/$(git rev-parse HEAD)"
sudo install -d -m 0755 "$release_dir"
sudo install -m 0644 living-atlas/index.html "$release_dir/index.html"
cmp living-atlas/index.html "$release_dir/index.html"
printf '%s\n' "$release_dir/index.html"
```

此版本的样式和脚本都在 HTML 内。发布只需复制该文件，无需构建前端镜像或修改 Relay Compose 项目。

## 切换 HTTPS 首页

在现有 `varianc.cn` HTTPS `server` 块里替换当前的 `location = /`。同一块内添加下面的内部静态路由和预留 API 路由。用上一节打印的完整路径替换 `alias` 的值。若旧首页使用 `location /`，保留该通用规则并添加下面的精确匹配。若入口使用其他代理，应用相同的路由语义。

```nginx
location = / {
    rewrite ^ /_living-atlas/index.html last;
}

location = /_living-atlas/index.html {
    internal;
    alias /var/www/living-atlas/COMMIT_SHA/index.html;
    expires -1;
}

location = /api/atlas {
    return 404;
}

location ^~ /api/atlas/ {
    return 404;
}
```

如访问控制原本写在首页 `location` 内，把适用的规则放到实际提供 HTML 的内部静态路由，并确认入口的安全响应头仍然生效。保留既有的 Relay 页面、静态资源和其余 `/api/` 代理规则。用正在服务的 Nginx 实例执行配置检查和 reload。宿主机 Nginx 示例为 `sudo nginx -t && sudo systemctl reload nginx`。

Atlas 后端接入时，将上述预留前缀替换为实际的同源代理。第一版接口使用 `/api/atlas/v1/`，由新服务定义请求和响应。当前首页无需调用 API。若切换 Relay 的访问地址，编辑 `index.html` 中 `id="relay-link"` 的 `href`，项目详情会复用该地址。

## 验收与回退

从公网或已授权的访问入口执行以下检查。若站点需要登录，使用对应会话完成页面和 API 检查。

```sh
site=https://varianc.cn
curl -fsS "$site/" | grep -o '<title>Living Atlas[^<]*</title>'
curl -fsSI "$site/relay.html"
curl -fsSI "$site/relay-layout.css"
curl -fsSI "$site/relay-live.js"
curl -fsS "$site/api/health"
curl -sS -o /dev/null -w '%{http_code}\n' "$site/api/atlas/v1/"
```

- 确认首页返回 Atlas 标题和 HTML，Relay 页面及 CSS、JS 返回 `200` 和各自的内容类型，Relay 健康结果和切换前一致，Atlas 预留路径返回 `404`。
- 在浏览器打开首页，检查地图和项目节点。点击页眉 RELAY，再返回首页并从项目详情点击「在线工作台」。两处都应打开同域 `/relay.html`。在 Relay 用现有验收方式确认研究状态能通过 SSE 更新。
- 任一关键检查失败时，恢复此前备份的入口配置，重新检查并 reload，再验证旧首页和 Relay。发布目录可以留在原位供排查。
- 交付时记录提交 SHA、生效的入口配置、各 URL 的结果和浏览器验收结果。
