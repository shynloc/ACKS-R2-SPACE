# 变更记录 · Changelog

## 未发布 · Unreleased

- 新增 Agent 一次性图片 PUT、批量申请、本地助手与视频分片。New one-use image PUT grants, batch preparation, local helper and binary video parts.
- 图床支持公开、限制来源和限时签名。Media now supports public, referrer-filtered and expiring signed links.
- 先备份，在 0011 后应用 0012_agent_media.sql。Back up and apply migration 0012 after 0011 before deploying. No new secrets are required.


- 新增图片工作室，支持裁剪、图层水印、标注、目标体积压缩、批量副本与 ZIP。Image Studio adds cropping, layered watermarks, markup, target-size compression, batch copies and ZIP downloads.
- 同格式替换保留直链并保存编辑前版本，支持恢复。新增离线图片处理命令。Same-format replacements keep the public URL and save recoverable revisions. Local processing is available via `npm run image`.
- 此次图片更新沿用 0011 后的现有结构，无额外迁移或密钥。Image Studio requires no new migrations or credentials beyond the existing 0011 setup.

- 工作台聚合最近发布、公开图片、分享动态和待处理上传。新增网页库、收藏、跨目录索引和访问统计。The workspace now groups recent publications, public media, share activity and unfinished uploads. New Pages, Favorites, cross-folder search and Analytics views.
- 列表增加列宽、密度、筛选、右键菜单和快捷操作。Mobile and desktop libraries add access filters, density settings for desktop, range selection and quick actions.
- 在 0010 后先应用 `0011_workspace_views.sql`，访问趋势从此开始累计。Apply 0011 after 0010 before upgrading the Worker. Daily counters start at migration.

- 实例设置可自定义分享卡头图，支持上传或从图床选图并裁剪构图。Custom share card headers from uploads or Media, with crop and positioning.
- HTML 分享在主站直接阅读，支持固定地址、自定义短链、纯文本回退和离线 PDF 快照。HTML opens at the workspace URL with stable links, aliases, text fallback and optional offline PDF snapshots.
- 同一份分享可提供 Markdown、TXT 和 JSON。新增六项阅读与发布工具，以及「复制给 Agent」。Markdown, TXT and JSON exports share the original permissions. Six new tools and Copy for Agent support reading and publishing.
- 阅读短链依赖 `0010_share_pages.sql`。Reader URLs require migration 0010.
- 新增中英文图文指南、客户端目录、架构图和三段操作演示。New illustrated guides, client catalog, architecture and three interface demos.
- 发行版原创部分采用 MITNC-1.0。Original material uses the source-available MITNC-1.0 license.
- 分享列表限制超长文件名和链接宽度，常用操作保留在行内。Long share names and URLs stay inside their column. Secondary actions are grouped under More.

- 单管理员登录、私有文档、公开图床和受控分享。Single-owner login, private documents, public media and revocable sharing.
- 双语工作台、品牌设置、二维码分享卡片、目录分页与标签。Bilingual interface, site branding, share cards, paged folders and tags.
- 可配置上传上限和断点续传。Configurable upload limits and resumable browser transfers.
- MCP 提供 30 个工具及 OAuth 和个人令牌接入。30 MCP tools with OAuth and personal tokens.
- 部署预检、备份、恢复和对账。Deployment checks, backup, restore and reconciliation.

**升级 / Upgrade**　先备份并核对目标，再按顺序应用待执行迁移至 0012。网页回收站仍占用空间且不在归档内。保留所需项目后再备份。旧删除 API、MCP 删除和覆盖会绕过回收站。

Restore wanted items from Trash before backup. Verify the archive and target before applying pending migrations through 0012. Trash uses storage and is excluded from backups. The original delete API, MCP deletion and overwrites bypass Trash.
