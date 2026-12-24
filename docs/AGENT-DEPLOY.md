# ACKS R2 SPACE · 给部署 Agent 的提示词

以下内容可分别复制。把尖括号中的说明替换为非敏感选项。不要在提示词里写密码、提取码、Token、密钥或完整 OAuth 回调地址。Agent 不需要生产后台密码。若你不愿授予部署凭据，可只让 Agent 生成配置并由本人执行云端步骤。

## 第一次尝试 · 完全本地

> 请从当前仓库的 README、package.json、wrangler.jsonc.example 和 migrations 确认安装要求。目标是在我的电脑上体验 ACKS R2 SPACE。先列出当前 Node/npm 版本、包管理器、是否已存在本地配置和测试数据。保留现有文件，安装锁定依赖，运行类型检查、测试、构建和本地 D1 迁移。我要自己在交互终端用 npm run admin:local 设置唯一管理员。请勿读取或输出 .dev.vars。完成后只在回环地址启动本地 Worker，告诉我登录地址并指导首次设置。不要登录 Cloudflare、使用 --remote 或部署。用本地测试文件验证上传、下载、分享和撤销，最后清理你创建的测试数据。

## 自动生成非敏感配置

> 使用 `npm run test:setup` 验证本地打包和两种域名配置。将我的非敏感参数代入 `node scripts/setup.mjs configure --worker my-space --subdomain team --limit-mib 2048 --json`。如使用自有域名，改用 --domain 并按需要指定 --preview。只在我确认计划后加 --write，已有配置保留。构建后调用 `node scripts/setup.mjs preview --json` 做本地试打包。只有我授权读取云端后，才运行 `node scripts/setup.mjs preflight --json`。列出 unverified，禁止把试打包或读取成功当作创建、迁移和发布许可。命令参数和反馈不要包含凭据。

## 新实例 · 先制定计划

> 目标是在我拥有的 Cloudflare 账号上自行部署 ACKS R2 SPACE。操作终端为 <本机或 SSH 服务器>，资源模式为 <全新资源或复用已有实例>，地址模式为 <workers.dev 或自己的域名>，目标主机为 <实际主机名>。HTML 预览 <关闭或独立主机名>，单文件上限 <1024> MiB。请先阅读 README、部署脚本、配置模板与迁移，检查版本和命令是否实际存在。只对我选定的账号做只读预检。确认当前 CLI 账号、R2 订阅、域名归属、现有资源冲突、所需权限和可能的费用。不要输出秘密或读取生产密钥文件内容。全新资源可依据 workspace.example.json 创建被忽略的 workspace.local.json，执行 npm run setup -- plan。获准读取目标账号后运行 npm run setup -- preflight。已有桶、D1 或 Worker 时改走手动绑定，别用 init。给我资源与路由变更清单、备份和回滚方法，说明需要我亲自操作的步骤。此阶段不执行云端写入。

## 确认方案后 · 授权执行

> 我批准刚才核对过的目标账号、资源和路由方案。请按计划执行，目标或费用范围变化时先说明差异。Agent 可以安装依赖、创建已批准的桶和 D1、生成被忽略的私有配置、执行迁移、检查构建并发布 Worker。账号登录、付款、OAuth 同意、管理员账号密码和独立会话密钥由我本人安全输入。不得生成默认管理员，不得把凭据放入终端命令参数、聊天、Git 或日志。保留 R2 私有、Worker 优先路由、原有管理员保护和 HTML 域隔离。不启用未经确认的公开来源、桶或域名。首次发布应在管理员密钥可用后进行。若初始化部分成功，先核对私有回执与已创建的资源，只在完全匹配且尚未发布时用 npm run setup -- resume。发布后运行 npm run doctor，核验流量版本、管理员未登录拦截、匿名私有文件拒绝、分享过期与撤销、MCP OAuth 发现、定时任务和可选的隔离预览。需要我在网页登录的环节请提示，勿尝试读取我的密码。只用新建且可识别的测试对象，完成后清理。报告已验证项、未覆盖项与回滚版本。

## 已有实例升级

> 我需要升级已有的 ACKS R2 SPACE。先以只读方式核对当前代码、线上版本、R2、D1、已应用迁移、域名、Cron 和凭据名称，避免输出值。标注新旧协议、存量上传会话及设置 JSON 的兼容性。确认 D1 恢复点和 R2 备份能用，再给出迁移顺序和回滚步骤。不要重新 init、覆盖私有配置、擅自轮换管理员密钥或迁移真实数据。得到发布授权后，从确认过的版本运行 npm ci、类型检查、测试、构建、当前私有配置的 dry-run，以及仅待应用的迁移。核对域名和绑定后部署。回退前先结束不兼容的上传并处理新版设置字段，不得删除 D1 表或批量删除用户文件。

## 仅演练备份和恢复

> 阅读[运维手册](OPERATIONS.md)。先运行 npm run test:recovery 验证临时环境。只汇报文件大小、校验和对账结果，不展示私有文件名、内容或凭据。不要访问我的真实实例、登录云端、切换路由或执行升级。若另行授权恢复真实数据，只使用指定的全新离线目标，先核对可信摘要并预演，分别确认写入、媒体公开和分享恢复。出现差异保留现场，禁止自动删改源数据。

## 连接 Codex

> 我已部署工作台，主地址为 <HTTPS 源地址>。先检查 Codex 是否已有同名 MCP 连接。若没有，使用 codex mcp add r2_workspace --url <HTTPS 源地址>/mcp 接入。走 OAuth，让我本人在工作台页面确认应用名、回调域和权限。不要索要密码、复制回调链接或创建 PAT。验证 30 项工具发现和只读统计。没有独立测试目录授权时不要执行写操作。

## English · deployment agent prompt

> Deploy ACKS R2 SPACE to my own Cloudflare account from <local terminal or SSH host>. I have <new resources or existing deployment>, <workers.dev or a custom hostname>, <no preview or a separate preview hostname>, and a file limit of <1024> MiB. Read the actual README, scripts, migrations and configuration templates. Start with a read-only plan. Verify account selection, permissions, R2 activation, resource conflicts, domain ownership, billing implications and rollback steps. Read [operations](OPERATIONS.md#english), run npm run test:recovery locally and keep real archives private. Use configure --json for proposed non-secret values, --write only after review, then plan and preview. With separate permission run preflight --json and explain unverified items for new resources and manual bindings for existing ones. Do not provision or change remote state until I approve the plan. I will handle sign-in, MFA, billing, OAuth consent and entering the unique admin secrets in my own terminal. Never request credentials in chat, log them, generate default admin credentials or commit local configurations. Once approved, use the locked dependencies, test, build, back up existing data, apply pending migrations, preserve private storage and Worker-first routing, then deploy. Verify the active version, public readiness checks, authentication, controlled sharing, scheduler, optional preview isolation and MCP discovery. Only remove test objects you created. Report what you verified and any gaps.

## Agent media

部署完成后，刷新 tools/list，核对 prepare_media_upload。经用户授权后才向图床写入示例，检查匿名直链。不要在日志或对话中输出上传凭据。测试 X Articles 时只保存草稿。
After deployment refresh tools/list and check prepare_media_upload. Only upload approved examples. Verify public bytes without login. Do not log credentials. Use drafts only for X Articles tests.
