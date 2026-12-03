# 在 ECS 为 Atlas 首页和 Relay 工作台补充使用指引

在运行 `varianc.cn` 的 ECS 上实现、部署并验收本次前端改动。Atlas 首页负责解释 Relay 的用途和价值。Relay 工作台负责示范第一步，并把访客带到现有功能。

## 获取任务和确认部署版本

在独立目录从 GitHub 拉取 `codex/living-atlas`，并按交付消息检出固定提交。先试 HTTPS。如果 HTTPS 拉取失败，用 ECS 已配置的 GitHub SSH 凭据重试。第二次克隆使用未占用的目录。

```sh
git clone --branch codex/living-atlas --single-branch \
  https://github.com/VariianWrynn/AgentProject.git "$HOME/living-atlas-onboarding"
```

```sh
git clone --branch codex/living-atlas --single-branch \
  git@github.com:VariianWrynn/AgentProject.git "$HOME/living-atlas-onboarding-ssh"
```

确认线上 Atlas 静态文件、Relay 网关镜像、当前源码版本和实际启用的功能。在与线上 Relay 匹配的源码上实现 Relay 改动，避免用任务分支覆盖 ECS 上的部署差异。如果 Atlas 尚未上线，按 [Atlas 部署手册](ecs-living-atlas-handoff.md) 完成首页切换。

## 在 Living Atlas 首页介绍 Relay

在 `living-atlas/index.html` 现有图册里加入一段直接可读的 RELAY 介绍。访客首次打开桌面或移动端首页时，无需悬停或展开项目节点就能看到它。沿用现有主题、地图和节点交互。

可用文案如下。

> **Relay · 能源研究工作台**
>
> 输入一个研究问题，Relay 会拟定计划、检索资料并分析数据，生成带引用的报告。你可以回查关键结论的来源，并将报告导出为 Markdown。
>
> **打开 Relay →**

「打开 Relay」复用同域 `/relay.html` 地址。现有页眉和项目详情里的 Relay 链接也应继续可用。

## 在 Relay 工作台补充上手指引

在当前 `/relay.html` 的工作台里，给首次访问或处于空白项目状态的用户显示一段简短指引。保留直接进入现有项目的流程，让首次访问者也能直接使用输入框。提示文案可以用这个例子。

> 提出一个研究问题，例如「比较近两年国内光伏装机的变化，并解释主要驱动因素。」提交后，在工作台查看研究进度、报告和引用。

在指引里提供两个可点击入口，并复用当前视图切换逻辑。

- **项目管理** — 新建研究项目，或回到已有项目查看进度和结果。
- **知识库** — 查看当前项目已采纳的资料。

如果线上版本对不同用户提供不同功能，按当前会话的访问权限展示对应动作。示例问题由用户主动提交。沿用现有访问控制、研究 API 和 SSE。

## 发布和验收

用 ECS 现有前端发布方式部署。将最终页面改动保存在 Git 中，记录 Atlas 和 Relay 的实现提交及部署版本。切换前保留上一版 Atlas 文件、Relay 前端构建或镜像，以及需要改动的入口配置。

1. 用桌面和窄屏浏览器打开公网首页，确认 Relay 简介可见、地图节点可用，页眉、简介和项目详情都能进入同域 `/relay.html`。
2. 用新会话直接打开 Relay，检查使用指引。从指引分别点击「项目管理」和「知识库」，确认打开真实视图。从有已有项目的会话检查项目恢复和返回工作台。
3. 核对 `/api/health`、一次实际研究的 SSE 进度，以及 `/api/atlas/v1/` 当前的预留响应。若关键检查失败，恢复受影响页面的上一版本并复查。
4. 回报实现提交、部署版本、首页和 Relay 的实测结果，以及具体回退方式。
