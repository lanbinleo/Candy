# Candy

Candy 是一个可以自托管的多用户待办清单。随手记下任务，拆成子任务并跟踪完成进度。设置截止日期后，可在周历、双周历或月历中查看和拖动改期。完成一项顶层任务就往糖果罐里放一颗糖。同一账号的手机和电脑共用一份清单，离线改动会在恢复联网后同步。

快速输入支持 `T1 明天下午三点 讨论发布计划` 和 `Fri 1800 提交报告` 等写法，点掉识别标签可保留原文。在清单中按方向键跨标题移动，按 Shift+Enter 编辑 Markdown 备注，再按一次回到标题。手机可点速记栏的备注图标或进入任务详情。

Linux 用户可使用[桌面速记与 NixOS 安装说明](desktop/README.md)。完整交互和验收目标见[产品设计规格](docs/07-capture-outline.md)。

## 邀请使用

原账号用原密码登录即可，用户名可留空。手机和电脑都从「设置 → 管理中心」生成一次性邀请。每个人有自己的清单、日迹、对话、记忆和离线队列。管理员设定可用功能，用户可在设置中自由组合。

简洁模式默认进入助理。手机按住说话、松开发送、上滑取消，电脑默认打字。两端都能切换输入方式。例如「明天下午三点提醒我取眼镜」。首次使用请在本机主动开启通知，iPhone 上先用 Safari 添加到主屏幕，再从图标打开。完整模式保留原有清单首页。详见[多用户与提醒规格](docs/08-accounts-reminders.md)。

## 部署

在装有 Git、Docker 和 Docker Compose v2 的服务器上运行。

```bash
git clone https://github.com/lanbinleo/Candy.git
cd Candy
bash scripts/setup.sh
```

按提示设置登录密码。脚本会构建镜像、把密码哈希写入 `.env`，并启动服务。Candy 默认监听服务器的 `127.0.0.1:3000`。要从手机或其他设备访问，按[部署手册](docs/02-runbook.md)配置 HTTPS 反向代理。时区、端口等配置见 [`.env.example`](.env.example)。

SQLite 存在 Docker 命名卷中。设置页可以导出并预览恢复 JSON 备份。v2 包含任务与日迹，v1 只恢复任务。

「语音速记」可以把一段口述整理成一项带优先级和子任务的待办。在服务器的 `.env` 中配置 `DEEPSEEK_API_KEY` 后，清单速记栏会显示麦克风。支持点击录音、按住说话和上滑取消。详见[配置和验收示例](docs/05-voice.md)。

「AI 助理」支持跨设备对话、多层任务、任务截止日期、跨日期日迹检索和计划查询。没有固定的工具调用轮数上限，执行中可在当前步骤结束后追加指令。AI 设置可开启部分待办、日迹和计划写入自动执行，其他写入仍需审批。完整模式的聊天语音会先转成可检查的文字。它复用 `DEEPSEEK_API_KEY`，联网 Search / Fetch 默认开启并按服务商调用量计费，可在 AI 设置中关闭。详见[功能、记忆与数据处理](docs/06-assistant.md)。

「日迹」支持按 10 分钟连续快录，按日复盘快乐分、人物和地点。忘记记或不想记的时段可以「略过」，不计入统计。设置页可调整录入单位、睡眠区间和日迹分类，并切换浅色、深色或跟随系统。已查看的近期日期与小结可离线回看，写入需要联网。刷新页面会保留所选日期和复盘范围。外部课表可通过[批量记录接口](docs/03-api.md)接入。

## 用自己的 AI 定制

Fork 本仓库，在你用的 AI 编程工具中打开自己的副本。可以直接从下面这段提示开始。

> 这是我的 Candy 待办应用。请先读 README 和 `docs/01-prd.md`，把界面强调色改成我指定的颜色。保留任务同步和原有数据，再运行相关检查。

- 界面和配色在 [`web/src/`](web/src/)，其中 [`app.css`](web/src/app.css) 定义全局颜色。
- 任务、同步和数据逻辑在 [`server/src/`](server/src/)，设计说明见[产品与数据模型](docs/01-prd.md)。
- 外部自动化 Agent 可以接入 [Candy API](docs/03-api.md)。在服务器上配置 `CANDY_AGENT_TOKEN`，在 Agent 的凭据设置中保存该值。该令牌只作用于原账号，限任务、同步、统计、导入导出与日迹接口，受原账号功能开关限制。

定制代码只需要仓库副本。保留自己的 `.env`、数据库和备份在私有环境中。仅启用语音速记时需要模型 API Key。

## 开发检查

源码开发使用 Node 24 和 pnpm 11。安装依赖后可运行构建、类型检查及测试。

```bash
pnpm --dir server install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir server check
pnpm --dir server test
pnpm --dir web check
pnpm --dir web build
pnpm --dir web exec playwright install chromium
pnpm --dir web test:e2e
```

在 NixOS 上，可用 `CANDY_CHROMIUM_BIN=$(command -v chromium)` 指定系统 Chromium。
