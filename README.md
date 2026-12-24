<p align="center"><strong>简体中文</strong>　·　<a href="README.en.md">English</a></p>

![ACKS R2 SPACE · 私有文档，公开图床，随时可撤销的分享](brand/zh-cover.png)

<p align="center"><img src="brand/specs.svg" alt="Node.js 24+ · Cloudflare Workers · 30 个 MCP 工具 · OAuth · MITNC 1.0" width="512"></p>

**把文件留在自己的 Cloudflare 账号里。** 上传一份 PDF，给客户发一张带二维码的分享卡。把博客配图放到图床，复制 Markdown 就能引用。也可以让常用的 AI 客户端帮你查找文件、整理目录、撤销分享。

<p align="center">
  <a href="INSTALL.md#部署到自己的-cloudflare"><img src="brand/zh-deploy.svg" height="39" alt="部署到 Cloudflare"></a>
  <a href="INSTALL.md#选一条安装路径"><img src="brand/zh-local.svg" height="39" alt="本地试用"></a>
  <a href="docs/AGENT-DEPLOY.md"><img src="brand/zh-agent.svg" height="39" alt="给 Agent 的部署提示词"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/zh-workspace-dark.png">
  <img src="brand/zh-workspace-light.png" width="100%" alt="工作台展示已发布网页、图片、最近更新和分享动态">
</picture>

<p align="center"><a href="brand/zh-workspace-light.png">浅色界面</a>　·　<a href="brand/zh-workspace-dark.png">深色界面</a>　·　<a href="brand/zh-shares-light.png">分享管理</a>　·　<a href="CLIENTS.md">MCP 客户端实测</a></p>

> 单管理员工作台，支持中文和英文。采用 [MIT + NO CLAUDE 1.0](LICENSE)，按源码可用项目提供。截图与二维码均来自隔离演示环境，示例链接不提供真实下载。

## 从工作台开始

在工作台查看最近发布的网页、上传的图片、未完成的任务和将要到期的分享。**全部资产**跨目录找文件，**网页**集中展示 HTML。点开网页可查看访客效果、检查匿名 Markdown 读取或复制给 Agent。给常用资料加星，换设备也能在收藏中找到。

文件列表可调密度和列宽，支持右键、批量选择和文件夹置顶。访问统计按天汇总最近 7 天或 30 天的访问与下载，从升级后开始记录。[工作台操作与升级指南](INSTALL.md#工作台与资产管理)

## 文件放在哪里，谁能看见？

| 你的任务 | 操作 | 谁可以访问 |
| --- | --- | --- |
| 保存手册、视频或网页 | 上传到文档区，按目录和标签整理 | 默认仅管理员和已授权客户端 |
| 给外部读者发资料 | 创建分享，选有效期、提取码、下载权限或指定目录成员 | 拿到链接并满足访问条件的人 |
| 给文章配图 | 拖入图床，或在手机图床点右上角 +，复制直链、HTML 或 Markdown | 知道直链的任何人 |
| 与 Agent 协作 | 在接入中心通过 OAuth 授权，必要时使用个人令牌 | 已授权客户端可读写、分享并永久删除文件 |
| 找回误删内容 | 打开回收站，恢复至原目录 | 文档旧分享保持失效，图床原直链重新公开 |

**整个 R2 桶都应保持私有。** 文档分享路径跟随文件名，可能被猜到。分享敏感资料时请设置提取码和期限，分开发送链接与提取码。关闭下载按钮无法阻止读者保存已看到的内容。

<details>
<summary><strong>查看实际操作动图 · 登录、上传队列和手机分享卡</strong></summary>

| 登录工作台 | 批量上传 | 生成分享卡 |
| :---: | :---: | :---: |
| <img src="brand/ripple.gif" alt="登录后从点击位置展开的水波纹" width="320"> | <img src="brand/transfer.gif" alt="三张图片进入真实上传队列并完成" width="270"> | <img src="brand/ticket.gif" alt="手机生成并保存分享卡" width="180"> |

[全尺寸登录动图](brand/ripple.gif) · [上传队列](brand/transfer.gif) · [分享卡](brand/ticket.gif)

</details>

## 快速开始

| 你已经有什么 | 从这里开始 |
| --- | --- |
| 暂时没有 Cloudflare 账号 | 本地试用只需 Node.js 24+、npm 和浏览器 |
| 已有账号，没有自己的域名 | 开通 R2 和 workers.dev 子域，选择向导的第 1 项 |
| 已有可用域名 | 选择第 2 项。普通网页分享可用主站。管理员独立预览另需一个主机名 |
| 想让 Agent 配置 | 复制[分阶段提示词](docs/AGENT-DEPLOY.md)，先核对本地计划和云端权限 |
| 已有文件、桶或工作台 | 先看[备份、升级与回退](docs/OPERATIONS.md)，避免重复初始化 |

### 先在本机试用

在源码根目录运行。管理员凭据由你在终端私密输入，没有默认账号。

```sh
npm ci
npm run db:migrate:local
npm run admin:local -- --lang zh
npm run dev
```

访问 [本机工作台](http://127.0.0.1:8787)，验证并保存设置。上传一个无敏感信息的文件，在无痕窗口试一次分享和撤销。本地链接只在本机可用。

### 首次部署到 Cloudflare

部署命令可以在本机或可信 SSH 主机上执行。服务运行在 Cloudflare，部署完成后可以关闭终端。按[安装指南](INSTALL.md)完成账号准备、离线计划、构建、资源预检和管理员密钥设置。**确认新建资源、域名和费用后**，一条命令创建私有桶和 D1、执行迁移并发布 Worker。

```sh
npm run setup -- launch
```

首次登录后检查设置，再运行 `npm run doctor -- https://你的工作台主机名`。中断时先看[初始化回执与恢复方法](docs/OPERATIONS.md)，不要盲目重建。

### 让 Agent 帮你

> 在隔离目录阅读 INSTALL.md 和 docs/OPERATIONS.md。先运行本地检查，生成非敏感计划，列出资源、费用和撤回方法。等我批准后才读取目标账号，再单独确认创建与发布。账号登录、付款、管理员密钥和 OAuth 同意由我本人完成。不要读取或输出密钥文件。用临时样例验证匿名拦截、分享和吊销，清理测试数据并说明未验证的部分。

## 文件操作与容量

- **大文件**　默认 1 GiB，单文件上限可设为 1–4096 MiB。网页本地文件超过 20 MiB 时按 8 MiB 分片上传。刷新后重新选择原文件，逐片核对后继续。未完成的会话有效期为 24 小时。
- **分享**　复制可读链接或生成 3:4 分享卡。卡片不带提取码。改名或移动后重新复制链接、生成卡片。目录分享只包含明确选择的最多 40 个直接子文件。
- **批量管理**　网页库每页 18 项，其他资产列表每页 40 项。选择范围限当前页，筛选与排序覆盖整个结果集。支持批量移动、标签、下载、分享和删除，目录操作需把后代计入 40 项上限。
- **删除与恢复**　网页回收站没有自动过期，仍占用存储空间。覆盖写入、原删除 API 和 MCP 删除绕过回收站。常规备份不含回收站，先恢复想保留的文件。

## Agent 图片上传

给可读取本地文件并运行 HTTP 请求的 Agent 复制以下指令。确认图片适合公开，先移除敏感 EXIF。

> 刷新 SPACE 的 tools/list。对选定的 JPEG 或 PNG 调用 prepare_media_upload，提供 filename、content_type、精确的 size_bytes 和可选的相对目录 folder。多张图使用 items 数组。仅向已配置的工作台地址按返回的 headers 逐个 PUT 原文件，禁止重定向、输出凭据或把图片编码进对话。核对 direct_url、public、anonymous_fetch 和 expires_at。匿名 GET 检查 HTTPS 200、图片类型和字节一致后才交给下游。X Articles 用 cover_image_url 和正文 Markdown 图片。验证封面媒体 ID、正文图片数量和降级列表，未经许可不发布。

默认 300 秒，一张图一份凭据。遇到同名自动改名。上传中断后先用 get_info 核对目标，再申请新凭据。实例设置可调整外链、缓存和二进制上传权限。升级前先备份，在 0011 后应用 [0012_agent_media.sql](migrations/0012_agent_media.sql)，再发布 Worker。无需新增 Cloudflare 凭据或域名。

[本地助手、批量、分片与验证](CLIENTS.md#agent-media)

## 图片工作室

![在图床中裁剪照片，调整比例、旋转和翻转](brand/zh-studio.png)

在图床直接裁剪、压缩、标注或添加文字和 Logo 水印。可下载到本机，或保存为公开副本。需要更新博客里已引用的图片时，确认同格式替换即可保留原直链。上一版进入私有回收站，占用存储空间。批量处理只生成副本或 ZIP。

[编辑操作与本地 Agent 命令](INSTALL.md#图片工作室) · [ACKS Watermarker 许可](licenses/ACKS-Watermarker.txt)

## 分享交互网页

在文档区上传 HTML，完成后直接点上传队列或文件旁的 **分享**。识别到脚本或画布时，弹窗会推荐 **交互网页**。确认内容可信，点 **发布交互网页并复制**。新链接默认 7 天，可改为 1 天、30 天或永久，也能设置提取码。浏览器拒绝自动复制时，点 **复制链接** 或选中地址。上传本身不会公开文件。

文章选 **静态阅读**，原有 `/s/`、`/p/` 继续过滤脚本。需要原文件选 **直接下载**。三种链接各自管理。再次分享可复制已有地址，文件变更后点 **更新原链接并复制**。同名上传自动编号时，先选择要沿用的旧链接。多文件项目展开 **附带资源与外部来源**，只选择允许公开的资源。在 **分享 → 网页发布与版本管理** 可撤销或回滚。

交互与下载需要[配置独立发布域名](docs/OPERATIONS.md)。Agent 可用 `publish_page` 预检，确认授权后传 `renderMode: "interactive"`、`confirm: true` 和对应的 `entryEtag`，直接使用返回的 `url`。

## 把同一篇文章发给人和 Agent

发送 `/s/课程/讲义.html`，读者点开就能在原地址看课件。也可以设置 `/p/ai-course` 这样的短链，或者把固定地址印在分享卡上。改名或移动文件后，两种短链都能继续使用。右上角「•••」提供纯文本阅读、文件详情和按权限开放的下载入口。

点「复制给 Agent」可带上轻量 Markdown 链接和自定义附言。公开且允许下载的分享支持直接读取 `/p/ai-course.md`、`.txt`、`.json`，访客无需管理员账号。提取码、有效期与撤销状态对所有格式生效。[查看阅读格式与升级步骤](INSTALL.md#网页与-agent-阅读)

## 接入 MCP

在「MCP 与 OAuth 接入」选择客户端，复制当前实例的命令。优先用 OAuth，确认应用名、回调地址与权限。你可以在同一页吊销授权。以 Codex 为例，将示例主机换成自己的域名。

```sh
codex mcp add acks_space --url https://workspace.example.org/mcp
```

| 30 个工具 | 示例 |
| --- | --- |
| 上传 8 项 | `prepare_media_upload`、`upload_init`、`upload_chunk`、`upload_finish` |
| 阅读与发布 6 项 | `get_markdown`、`read_share`、`publish_page` |
| 查询 6 项 | `list_objects`、`search_objects`、`get_storage_stats` |
| 管理 5 项 | `create_folder`、`move_object`、`update_tags` |
| 链接与分享 5 项 | `get_links`、`create_share`、`revoke_share` |

第一次可以说「只调用 get_storage_stats，告诉我文档和图床各占多少空间」。这是对客户端的操作指令，令牌本身仍有写入权限。[查看完整工具表、四种客户端的实测范围和授权示例](CLIENTS.md)。

## 架构与费用

![浏览器和 MCP 客户端经同一个 Worker 授权，文件存入私有 R2 桶，索引和权限保存在 D1](brand/zh-architecture.svg)

Worker 在主站先返回转义后的正文，再用隔离沙箱加载静态排版。上传的脚本和外部资源不会运行。管理员的独立预览可选。主站链接加 `?info=1` 可查看详情与下载。

| 服务 | 免费用量参考 | 关注什么 |
| --- | --- | --- |
| [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | Free 每天 10 万次请求，每次调用 CPU 10 ms | 分片、预览和客户端操作都会发起请求 |
| [R2 Standard](https://developers.cloudflare.com/r2/pricing/) | 每月 10 GB·月、100 万次 A 类、1,000 万次 B 类操作 | 回收站、临时对象和重试也可能产生用量 |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) | Free 每天读 500 万行、写 10 万行，存储共 5 GB | 大范围搜索、索引和更新消耗行数 |

例如，一份 220 MiB 的本地视频会拆成 28 片，另有初始化和合并请求。这是应用层的请求数估算。Worker 在 D1 的 `usage_monthly` 中按 UTC 月累计 A/B 类估算。账号下其他资源也可能使用额度，实际计费以 Cloudflare 为准。4 GiB 是配置上限，尚未验证每种套餐都能达到。

## 排查问题

<details>
<summary>登录页显示工作台被锁定</summary>

确认数据库迁移已完成，站主设置了 ADMIN_USERNAME、ADMIN_PASSWORD 和 SESSION_SECRET。本地与云端凭据分别配置。不要把值贴进 Issue。

</details>
<details>
<summary>上传中断，怎样继续？</summary>

在队列里选择原始本地文件。内容不同、会话已到期或已被取消时，请重新上传。URL 导入和 MCP 传输不使用浏览器续传队列。

</details>
<details>
<summary>分享失效或 HTML 只能下载</summary>

检查路径是否已更改、分享是否过期或撤销、提取码是否正确。请使用 20 MiB 以内的自包含 HTML。排版加载失败时仍可看正文。向 Agent 提供链接前请检查下载和提取权限。

</details>
<details>
<summary>迁移到新账号，或者彻底停用</summary>

先恢复需要保留的回收站文件，验证备份，吊销分享和客户端权限。按[迁移手册](docs/OPERATIONS.md)恢复到独立空实例。停用时参见[卸载流程](INSTALL.md#停用与卸载)，保留共享资源。

</details>

## 验收与路线图

运行 `npm run test:acceptance -- --report` 可在临时实例演练首次使用、分享、OAuth 吊销和恢复。需 Chrome、已安装依赖及可用的本地回环端口。详见[验收说明](REVIEW.md)与[离线验收表](REVIEW.html)。

接下来优先验证独立账号下的 Free 套餐和真实手机体验。目录打包、版本历史和细分 MCP 权限处于评估阶段。跟踪[变更记录](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md)。

## 许可

本项目原创部分采用 [MIT + NO CLAUDE 1.0](LICENSE)（`LicenseRef-MITNC-1.0`）。第 2 条排除 Anthropic 及指定关联方，限制向被排除方转授、提供作品。独立用户为自身非 Anthropic 目的使用自选工具的情形见 §2(c)。再分发与衍生作品须保留相关声明与限制。详见[上游文本与使用说明](https://github.com/the-shop/mitnc)。[第三方组件](THIRD_PARTY_NOTICES.txt)保留各自的许可。
