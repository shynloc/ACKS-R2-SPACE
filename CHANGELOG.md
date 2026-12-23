# 变更记录 · Changelog

## 未发布 · Unreleased

- 实例设置可自定义分享卡头图，支持上传或从图床选图并裁剪构图。Custom share card headers from uploads or Media, with crop and positioning.
- HTML 分享在主站直接阅读，支持固定地址、自定义短链、纯文本回退和离线 PDF 快照。HTML opens at the workspace URL with stable links, aliases, text fallback and optional offline PDF snapshots.
- 同一份分享可提供 Markdown、TXT 和 JSON。新增六项阅读与发布工具，以及「复制给 Agent」。Markdown, TXT and JSON exports share the original permissions. Six new tools and Copy for Agent support reading and publishing.
- 升级前先执行 `0010_share_pages.sql`。Apply this migration before publishing the updated Worker.
- 新增中英文图文指南、客户端目录、架构图和三段操作演示。New illustrated guides, client catalog, architecture and three interface demos.
- 发行版原创部分采用 MITNC-1.0。Original material uses the source-available MITNC-1.0 license.
- 分享列表限制超长文件名和链接宽度，常用操作保留在行内。Long share names and URLs stay inside their column. Secondary actions are grouped under More.

- 单管理员登录、私有文档、公开图床和受控分享。Single-owner login, private documents, public media and revocable sharing.
- 双语工作台、品牌设置、二维码分享卡片、目录分页与标签。Bilingual interface, site branding, share cards, paged folders and tags.
- 可配置上传上限和断点续传。Configurable upload limits and resumable browser transfers.
- MCP 提供 29 个工具及 OAuth 和个人令牌接入。29 MCP tools with OAuth and personal tokens.
- 部署预检、备份、恢复和对账。Deployment checks, backup, restore and reconciliation.

**升级 / Upgrade**　先备份并核对目标，再按顺序应用待执行迁移至 0010。网页回收站仍占用空间且不在归档内。保留所需项目后再备份。旧删除 API、MCP 删除和覆盖会绕过回收站。

Restore wanted items from Trash before backup. Verify the archive and target before applying pending migrations through 0010. Trash uses storage and is excluded from backups. The original delete API, MCP deletion and overwrites bypass Trash.
