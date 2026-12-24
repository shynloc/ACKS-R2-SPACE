# ACKS R2 SPACE · 部署、备份与恢复

[English](#english) · [安装与账号准备](../README.md) · [Agent 提示词](AGENT-DEPLOY.md)

**验证范围**　本地 Wrangler 双实例恢复、Miniflare 权限测试和模拟云端流程。独立 Cloudflare 账号上的首次发布、远端绑定、升级、回退与套餐额度仍待验收。M12 需在 0010 后执行 0011_workspace_views.sql，新增收藏和按 UTC 日汇总的分享计数。旧备份缺省为空，回退保留新增表和触发器。M11 发布前在 0009 后应用 0010_share_pages.sql。普通 HTML 分享只需主站，独立域用于可选的管理员预览。M7 未增加迁移。M8 需在 0008 后执行 0009_workspace.sql，先迁移再发布。回退时保留新增表和索引，旧版无法管理回收站。

## 第一次部署

| 起点 | 站主操作 | 可以交给 Agent |
|---|---|---|
| 还没有 Cloudflare 账号 | 可先在本机试用。上线前注册、完成验证、启用 R2 并确认账单 | 安装 Node 24+ 和锁定依赖、执行本地测试 |
| 有账号，没有域名 | 在控制台选定 workers.dev 子域，授权 Wrangler | 使用实际子域，保持独立预览关闭 |
| 使用自己的域名 | 确认区域已激活、DNS 和路由归属。HTML 预览需要另一个独立主机名 | 检查区域和主机冲突，生成自定义域配置 |
| 已有资源或旧站 | 确认账号、数据库 UUID、私有桶、前缀及公开媒体范围 | 已有资源手动绑定，旧站走升级。普通桶需要单独整理索引 |

在可信的本机或 SSH 终端运行，服务实际托管在 Cloudflare。站主自行完成登录、MFA、付费和管理员密钥录入。Agent 只使用已授权的 Wrangler 会话或由凭据管理器注入的限定账号 Token。多账号用 `CLOUDFLARE_ACCOUNT_ID` 明确选择。预检要能读取 Workers、域名、R2、D1 以及自定义域的区域与路由。DNS 无权读取时人工核对通配符和现有记录。创建、迁移、发布分别需要对应写权限。预检成功不能证明写权限、付费状态或证书已经就绪。

全新资源在源码根目录启动交互向导，或将 `workspace.example.json` 复制为 `workspace.local.json` 并填写实际地址。两种写法共用同一套验证。向导只配置非敏感字段，遇到已有计划、生产配置或回执时拒绝写入。自定义前缀、Logo 或导入白名单可在计划文件或首次配置时单独核对。

```sh
npm ci
npm run setup -- configure --lang zh
npm run setup -- plan
npm run typecheck && npm test && npm run build
npm run setup -- preview
# 获准读取目标账号后
npm run setup -- preflight
# 由站主交互录入，确认创建资源、费用和发布范围后再 launch
npm run admin:secrets
npm run setup -- launch
```

- `plan` 离线检查。用 `launch` 一次完成首次发布，或分步用 `init` 创建和迁移、`deploy` 首发。两种流程选一种。签入后在设置页核验绑定，执行 `npm run doctor -- https://实际主机名`。
- 中断先查控制台和私有的 `.acks/setup.json`。仅当账号、计划、桶创建时间和已记录的 D1 UUID 一致且 Worker 尚不存在时，用 `npm run setup -- resume` 接续至迁移结束，再运行 `npm run setup -- deploy`。无回执或记录缺失时人工比对，走手动绑定。已发布的 Worker 走升级，勿重复创建或清空资源。
- 暂缓接入 [Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/)。等干净的公开模板就绪后，用新账号核实建库、迁移、管理员密钥和首次访问保护，再提供按钮。

## 计划和预检边界

- `configure` 默认进入交互模式。参数模式要求 `--worker`，选择 `--subdomain` 或 `--domain` 其中一项。自有域名可配 `--preview`。可选参数有 `--bucket`、`--database`、`--site-name`、`--limit-mib` 和 `--lang zh|en`。自动名称采用 Worker 名前缀加 -objects 或 -db，长名称会截断，确认时检查冲突。
- `node scripts/setup.mjs configure --worker my-space --subdomain team --json` 仅预览。加 `--write` 才会新建私有文件。 `plan --json` 读取已保存的计划。`preview --json` 使用临时配置和虚拟 D1 标识实际执行 Wrangler dry-run，需先构建。命令不会验证真实云端绑定。计划输出含站点与资源名称，留在可信终端。
- `preflight --json` 会读取指定账号，机器调用请直接使用 node。检查退出码和标准输出中的 ok、readOnly 与 unverified，失败时从标准错误读取错误码。不可把 ok 当作上线许可。没有 DNS 读取权限时应在控制台核查。检查所有精确名称的 DNS 分页，对可能覆盖目标 HTTPS 主机的其他 Worker 路由保守报冲突，包括 [Cloudflare 通配路由](https://developers.cloudflare.com/workers/configuration/routing/routes/)。它不模拟所有路径优先级。现有 [CNAME 与自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)需单独核实。脚本不会删除 DNS 或替换其他 Worker。
- `npm run test:setup` 不依赖用户计划。它仅使用合成配置，在真实 Wrangler 试打包与本地 Miniflare 中验证两个域名方案、首次登录、配置持久化、后续修改和自检。真实套餐、域名、资源创建与发布仍需独立验收。

## 备份与对账

先取回回收站中需要保留的文件。归档不包含回收站，切勿将系统前缀下的 trash/ 当作临时缓存清空。先停止写入，结束在途上传。自用环境以外先确认账号、读写范围与费用。备份是逻辑副本，D1 和 R2 没有跨服务原子快照。工具在复制前后比对索引和分享设置，逐段核对对象版本与大小。访问次数、下载次数与月度用量允许变化。

```sh
npm run test:recovery
npm run reconcile -- --local
npm run backup -- --local
# 把 COPY 设置成上一条命令输出的目录，并把 digest 单独存到可信位置
npm run workspace -- verify --from "$COPY" --digest "$DIGEST"
npm run workspace -- compare --local --from "$COPY"
```

演练命令自建并清理两套临时状态。其余示例使用已初始化的本地实例，可加 `--state <目录>` 指向 Wrangler 的 `--persist-to` 根目录。远端操作将 `--local` 替换为 `--remote --config wrangler.production.jsonc`，去掉 `--state`。配置须为无注释的 JSON，显式指定账号，绑定名为 DB 和 BUCKET。[Wrangler API](https://developers.cloudflare.com/workers/wrangler/api/) 的[远端绑定](https://developers.cloudflare.com/workers/development-testing/bindings-per-env/) 会访问真实资源。工具操作不经过业务 Worker，用量页不会记录这些读写。

- 默认创建 `backups/<时间>/`。可用 `--out` 选择 backups 下或仓库外尚不存在的目录。归档**未加密**，包括原文、名称、品牌、来源设置、备注、分享口令摘要、成员、计数与月度数据。保存在加密卷，另存一份离线副本和可信摘要。校验和只能验证内容一致性。不要上传归档、回执、私有配置和密钥到 Git 或聊天。
- 仅备份已索引文档和媒体、带选项的分享及相关元数据。排除系统对象、未完成的上传、登录会话、OAuth、PAT、预览票据、审计和管理员密钥。另行安全保管密钥。可用备份须有完整清单且通过 verify。失败目录单独保留，重试用新目录。
- `verify` 离线核对清单和每个文件的 SHA-256。`compare` 还核对源实例、元数据和 R2 的大小及 ETag。`reconcile` 只读检查索引和桶，缺失、版本变化、受管前缀多余对象或容量汇总不符时退出码为 2。系统与未托管对象单独计数。发现差异后停止切换，核对备份，不自动删除或修复。

## 在新实例演练恢复

仅使用**全新、私有、离线、无并发写入**的目标。先应用 0001–0012，勿先登录或开放访问。先核对摘要、数量、容量、媒体和分享范围，再写入。

```sh
TARGET="$(mktemp -d)"
npx wrangler d1 migrations apply DB --local --persist-to "$TARGET"
npm run restore -- --local --state "$TARGET" --from "$COPY" --digest "$DIGEST" --origin http://127.0.0.1:8788
# 仅在核定图床可公开后添加 --publish-media。无媒体时可以省略。
npm run restore -- --local --state "$TARGET" --from "$COPY" --digest "$DIGEST" --origin http://127.0.0.1:8788 --apply --publish-media
npm run reconcile -- --local --state "$TARGET"
```

远端必须换成**目标**配置，`--origin` 与目标 `PUBLIC_BASE_URL` 完全相同且用 HTTPS。先单独迁移空库。保持原有前缀，检查部署变量中的来源白名单和预览配置。恢复会重置实例的导入来源和预览地址。媒体在站点可访问后公开。默认撤销所有分享，明确添加 `--activate-shares` 才保留原状态与过期时间。访客要重新解锁。要延续原提取码需由站主单独提供原 `SESSION_SECRET`，否则保持撤销并重设提取码。管理员重新登录，客户端重新授权。

恢复按 8 MiB 分段处理大对象并回读校验，最后在一个 D1 批次中写入索引和设置。清单需装入内存，超大目录须先在独立环境验证 D1 批次容量。中断后保持目标离线，按同一份归档、目标、地址和公开参数附加 `--resume` 再预检和写入。已写对象会逐一回读。目标内容或记录不一致时停止，另建干净目标。切换前核对登录拦截、原文件字节、匿名文档拒绝、图床、提取码、禁止下载、撤销、用量与 MCP。保留旧实例至验收完毕。

## 既有实例升级与回退

只适用于已初始化、至少有 0005 的标准实例。先完成构建，核对可信的私有配置和运行中的 Worker。启用 Worker 优先、禁用预览 URL、单版本全流量、单 D1 和单 R2。非标准路由、额外绑定或 TOML 配置请按 README 手动审查。暂停写入及其他发布，先对账。在独立目标验证备份后再升级。

```sh
npm run upgrade -- --config wrangler.production.jsonc
# 单独授权后才写入，COPY 必须来自同一实例且与现状匹配
npm run upgrade -- --config wrangler.production.jsonc --apply --from "$COPY"
# 需要回退时，先将 RECEIPT 设为本次升级回执路径
npm run upgrade -- --config wrangler.production.jsonc --rollback "$RECEIPT"
```

默认核对资源、密钥名称、路由与 Cron，列出迁移并模拟打包。`--apply` 未传 `--from` 时先创建并校验新归档。保存 [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) 书签、备份摘要和前版 ID 至 `.acks/upgrade-*.json`，再迁移、保留变量发布、核对本次版本与公开健康检查。书签只覆盖 D1。升级失败先查回执和线上版本，默认不回退。

仅 `review` 或 `verified` 回执与当前版本和资源一致时允许回退。先确认旧代码可读当前数据，退回 M5 时结束新分片并处理设置中的 `maxFileMiB`。在最后一条命令末尾加 `--apply` 才回退 Worker。不会自动回滚 D1、改写 R2 或切换 DNS。只完成部分步骤、版本不符或健康检查仍失败时，保持维护状态并人工核对实际部署。

## English

**Validation scope.** Local Wrangler and Miniflare drills passed. Cloud account inventory, provisioning, deployment and rollback were simulated. Validate remote bindings, permissions and billing in an isolated account first. M12 requires 0011_workspace_views.sql after 0010. Existing backups default to empty favorites and daily counters. Retain tables and triggers on rollback. Apply 0010_share_pages.sql after 0009 before the M11 Worker. Only the optional admin preview needs a separate host. M7 adds no database migration. M8 requires 0009_workspace.sql after 0008 before publication. Leave the new table and indexes on rollback. Older versions cannot manage trash. Restore any wanted items before a backup. The archive excludes trash. Never clear the trash subfolder of the system prefix as temporary data.

### New installation

Follow the [English guide](../README.en.md) for local and SSH terminals. With no account, use local mode until the owner signs up and enables R2. With no domain, select a workers.dev subdomain and leave HTML preview disabled. With a custom domain, check the active zone, DNS, wildcard routes and a separate preview host. Existing resources require manual binding or an upgrade.

Run `npm ci` and `npm run setup -- configure --lang en`, or create `workspace.local.json` from the example. Existing plans, receipts and production files are preserved. `npm run setup -- plan` validates locally. Build, then run `npm run setup -- preview` to dry-run the proposed Worker configuration with a temporary database identifier. Use `npm run test:setup` to check both synthetic hosting modes locally. With approval, select the intended account via `CLOUDFLARE_ACCOUNT_ID` and run `npm run setup -- preflight`. The inventory needs Workers, R2, D1, domain and applicable zone and route read access. Check DNS manually if visibility is limited. Reads cannot establish write permissions, billing readiness or certificate status.

The owner handles authentication, MFA, payment and `npm run admin:secrets`. Use an authorized Wrangler session or a narrowly scoped token from a secret manager. After testing, building and approving resource creation and publication, run `npm run setup -- launch`. Alternatively use `init` to provision and migrate, then `deploy` for first publication. Inspect the dashboard and private `.acks/setup.json` after interruptions. Use `resume` only for a matching plan, account and verified resources before a Worker exists. It stops after migration. Use manual review if a receipt is missing. Sign in, check Settings and run `npm run doctor -- https://YOUR-HOST`. The deploy button is deferred until a clean public template passes first-install testing.

For automation use `node scripts/setup.mjs configure --worker my-space --subdomain team --json` and add `--write` only to create the plan. Replace the subdomain with `--domain files.example.net` and optionally `--preview pages.example.net` for custom domains. Run configure --help to see overrides. No credentials belong in these flags. Keep the output private. The plan, preview and preflight steps accept --json. Check the exit code and unverified items. Preflight flags potentially overlapping wildcard routes conservatively. Inspect path exceptions and DNS manually.

### Archive and restore

Run `npm run test:recovery` for an isolated, disposable local drill. For an actual backup, pause all changes and finish uploads first. Keep trusted digests separately and use encrypted offline storage. **Archives are plaintext**, including contents, names, notes, settings, share password hashes, permissions and monthly usage. They exclude credentials, sessions, OAuth, PATs, pending uploads, system objects and audit logs. Save secrets separately. No cross-service snapshot is guaranteed. Access and usage counters may drift.

```sh
npm run reconcile -- --local
npm run backup -- --local
# Set COPY and DIGEST from the backup report before proceeding.
npm run workspace -- verify --from "$COPY" --digest "$DIGEST"
npm run workspace -- compare --local --from "$COPY"
TARGET="$(mktemp -d)"
npx wrangler d1 migrations apply DB --local --persist-to "$TARGET"
npm run restore -- --local --state "$TARGET" --from "$COPY" --digest "$DIGEST" --origin http://127.0.0.1:8788
```

The last command previews changes. Only restore into an empty private offline target with migrations 0001–0012 and no concurrent writers. Append `--apply` to write. Include `--publish-media` only after reviewing the media that will become public. Shares are revoked unless you opt into original statuses with `--activate-shares`. Existing passcodes require separate provision of the original `SESSION_SECRET`. Guests must unlock again and clients must reauthorize. Preview and import settings are reset. Recheck deployment overrides, hostnames and storage prefixes.

For real cloud resources, replace local flags with `--remote --config wrangler.production.jsonc` using the appropriate source or destination account and strict JSON configuration. The target HTTPS origin must match PUBLIC_BASE_URL. Remote bindings can incur costs outside the application meter. Local `--state` uses the Wrangler persist-to root. Backups default to backups/ and accept a fresh `--out` directory there or outside the repository.

Restore reads back all objects before a single D1 metadata batch. Large indexes require enough memory and D1 batch capacity. To retry after interruption, add `--resume` with identical archive, target and publication options. Run reconcile against the destination and verify bytes, login, private files, media, sharing, usage and MCP before switching traffic. Reconcile checks sizes, ETags, missing and extra objects and totals without making changes. Exit code 2 signals discrepancies. Retain the source until acceptance.

### Upgrade and rollback

For initialized standard deployments at migration 0005 or later, build first, pause writes and other releases, reconcile and test a backup. Review non-standard bindings, routes or TOML deployments manually. The commands below require the project's Worker-first configuration, a single version at full traffic and preview URLs disabled.

```sh
npm run upgrade -- --config wrangler.production.jsonc
npm run upgrade -- --config wrangler.production.jsonc --apply --from "$COPY"
npm run upgrade -- --config wrangler.production.jsonc --rollback "$RECEIPT"
```

The first command checks inventory and active bindings, lists migrations and performs a dry run. The second requires release approval. Omitting `--from` creates a fresh archive. Upgrade verifies the backup and records a D1 bookmark, prior Worker version and digest under .acks/ before migrations, publication with retained variables and readiness checks. Set RECEIPT to the specific upgrade record. The last command previews a Worker rollback. Check compatibility and finish new multipart tasks before appending `--apply`. Returning to M5 requires removing the newer maxFileMiB setting. Only a matching review or verified receipt is eligible. Partial releases require manual review. No automatic D1, R2 or DNS reversal occurs.

## M14 · Agent media

先备份并核对绑定，再在 0011 后执行 0012_agent_media.sql 并发布 Worker。新表只保存短期凭据摘要和上传状态，逻辑备份不包含这些凭据。无新增环境变量。默认媒体访问策略保持不变。仅在确认全部媒体可以公开且已移除 instance_settings.config 中新增的 mediaPolicy 后，才可以回退到不支持该策略的旧 Worker。否则先阻止公开读取，并使用支持该策略的版本修复。不要删除已写入的 R2 对象。

Verify the backup and bindings. Apply 0012_agent_media.sql after 0011 before publishing. Temporary grant hashes and session data stay out of logical backups. Existing public behavior is unchanged. No additional variables are needed. An older Worker cannot enforce restricted media or parse mediaPolicy. Roll back to such a version only after confirming all media can be public and removing the new optional field. Otherwise block reads first and fix forward. Retain stored files.

## 交互网页、资源和固定链接（迁移 0013）

首次启用前记录当前 Worker 版本、D1 恢复点，备份工作台并检查域名。按顺序应用迁移至 0013_web_publications.sql。保持 assets.run_worker_first=true，保留现有绑定、Secrets 与域名。普通文档继续走静态阅读器，不会因升级执行历史脚本。选择一种 HTTPS 部署方式：

- 单一可信发布者可在私有部署文件的 vars 中配置 PUBLISH_ORIGIN 为独立源，例如 `https://pages.example.org`，并在 routes 添加 `{"pattern":"pages.example.org","custom_domain":true}`。该站只服务发布内容。所有项目共享此源，允许互相信任的代码才能发布，禁止在此域放管理后台或用户凭据。应用请使用相对路径，如 ./js/main.js。
- 需要按项目隔离浏览器存储时，配置 PUBLISH_DOMAIN 为独立的域名后缀，并为其准备通配 DNS、证书和 Worker 路由。每个项目拥有独立主机。检查通配范围，勿覆盖其他站点。不要同时配置两项。更换域名会改变访问地址。
- 使用前检查生产主站登录、预览域、未授权项目路径、带密码访问和撤销。旧 Worker 可回滚，保留新增表与系统区对象。不要在回滚时把发布域转给管理后台。

上传 HTML 后在队列或文件旁点「分享」，选择静态阅读、交互网页或直接下载。交互与下载默认 7 天，生成后自动复制。展开「附带资源与外部来源」可配置依赖。先在文档区上传入口和资源，保留目录结构。仅勾选需要公开的文件，入口与清单合计最多 200 个。页面会提示入口前 64 KiB 中的交互标记。项目公开可读，外部源留空时只加载本项目资源。需要 CDN 或 API 时填写确切的 HTTPS 来源，最多 16 个，目标服务仍须允许跨域访问。支持模块、SVG、Canvas、WebGL、音视频 Range、剪贴板写入和下载。服务工作线程、表单提交、摄像头、麦克风及读剪贴板默认关闭。浏览器权限及 Workers 计划的子请求和时长额度仍适用。

源文件变化后，点「分享 → 更新原链接并复制」。同名上传自动编号时，先从下拉框选择原地址。也可在「分享 → 网页发布与版本管理」核对项目、更新版本或撤销。D1 切换成功前旧版继续服务。源文件被移动或删除也不会下线已有发布；需要停止访问时在发布面板撤销。历史资源在 R2 系统区保留，每次发布都会创建完整快照并消耗容量。回滚前核对旧版本的代码和外部依赖，回滚保留现有密码、过期时间及撤销状态。恢复整库后归档项目默认关闭，必要时重设密码并逐一恢复。

### MCP examples

Use the existing tool catalog. The default renderMode is document. Only publish interactive content when explicitly authorized. New publications and ordinary shares have independent IDs. Obtain file keys and ETags with list_objects. Do not include assets outside the entry directory.

```json
{"key":"files/demo/index.html","renderMode":"interactive","assets":[{"key":"files/demo/js/main.js","etag":"replace-with-current-etag"}],"externalOrigins":["https://cdn.example.org"]}
```

- Use `publish_page` with a file key to inspect the recommended mode, domain availability, existing links and entry ETag. Pass `confirm: true` and `renderMode: "interactive"` for a trusted page, or `"download"` for the original attachment. Copy the returned `url`. Pass `expiresInDays: 7` for a one-week link. Omit expiry on updates to preserve it. Explicit interactive publishing also works for canvas pages with no readable text.
- create_share returns share.id, share.url, share.revision and share.version. Use renderMode=download for one attachment. For a new version repeat create_share with projectId, expectedRevision and the full selected asset list. Optional entryEtag pins the entry. Omitted externalOrigins resets the allowlist.
- list_shares with publications=true lists releases. Add key for one exact source. With projectId it returns files, latest sources and version history. Use update_share with id, expectedRevision and rollbackTo (version UUID), password, expiresAt or status. Null removes a password or expiry. Use revoke_share with the project id to disable all resources. An edit conflict requires a refresh.
- Authenticated REST clients can GET or POST /api/shares/publications, GET /api/shares/publications?id=PROJECT and PATCH /api/shares/publications/PROJECT. Keep the administrative session on the workspace origin. The publishing host does not serve the management API.
