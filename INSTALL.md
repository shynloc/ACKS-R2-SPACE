<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/acks-dark.svg">
  <img src="brand/acks-light.svg" alt="ACKS R2 SPACE" width="320">
</picture>

[首页](README.md) · [English](INSTALL.en.md) · [客户端命令与实测范围](CLIENTS.md)

把文档、图片和分享放在自己的 Cloudflare 账号中。单管理员通过网页或 MCP 管理文件。文档默认私有，图床直链公开。先用一个不含隐私的样例文件试运行。

## 选一条安装路径

**只在本机试用**　安装 Node.js 24 或更高版本，在源码根目录运行以下命令。站主在终端交互输入唯一管理员账号、密码和独立会话密钥。妥善保管生成的 .dev.vars。

```sh
npm ci
npm run db:migrate:local
npm run admin:local
npm run dev
```

打开 [本机工作台](http://127.0.0.1:8787)，登录后进入实例设置，主地址填 `http://127.0.0.1:8787`。预览地址留空，保留三个不同前缀，验证并保存。本地数据留在本机，链接只能在本机使用。

## 部署到自己的 Cloudflare

可在可信本机或 SSH 服务器运行。上线后由 Cloudflare 托管。全新资源可使用终端向导，也可以由 Agent 生成同一份计划。已有数据请先看[恢复与升级](docs/OPERATIONS.md)，不要重新初始化。

1. **离线准备**　在源码根目录运行以下命令。填写 Worker 名称。没有自己的域名时选择 workers.dev，只填账号子域前缀。例如地址为 my-space.team.workers.dev 时，填 my-space 和 team。有自有域名时填主机名，不带协议或路径。可另填独立的 HTML 预览主机名。向导会生成桶名和数据库名，并在写入前展示结果。输入 y 才会新建 workspace.local.json。也可复制 workspace.example.json 后手动编辑。

```sh
npm ci
npm run setup -- configure --lang zh
npm run setup -- plan
npm run typecheck && npm test && npm run build
npm run setup -- preview
```

2. **账号核对**　站主注册账号、核准费用、启用 R2，完成登录与二次认证。没有域名时还需开通 workers.dev 子域。多账号时用 CLOUDFLARE_ACCOUNT_ID 选定目标。获准后运行 `npx wrangler login` 和 `npm run setup -- preflight`。这一步读取云端资源，不会创建资源。检查路由和 DNS，人工核对提示中未验证的权限、证书和费用。
3. **首次发布**　站主在交互终端运行 `npm run admin:secrets -- --lang zh`，保护好生成的私有明文文件。确认创建和发布范围后执行 `npm run setup -- launch`，创建私有桶与 D1、执行迁移并发布。首次登录后核对站名和上传上限，运行 `npm run doctor -- https://实际主机名`。若中断，按[恢复手册](docs/OPERATIONS.md)核对已有资源。
4. 偏好手动配置时，自行创建私有桶、D1 和 Worker 配置。从 wrangler.jsonc.example 复制出 wrangler.production.jsonc，填入真实的 DB、BUCKET、主机名和域名设置，保留 ASSETS 和 run_worker_first。先构建并设置管理员密钥，再执行 `npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc` 和 `npx wrangler deploy --config wrangler.production.jsonc --secrets-file admin.secrets.json`。登录后在设置页验证保存。已有数据按运维手册先备份再升级。

### 交给 Agent

以下示例仅输出计划。把示例值替换为自己的非敏感信息。需要保存时在同一条命令末尾加 `--write`。使用自己的域名时以 `--domain files.example.net --preview pages.example.net` 替代 `--subdomain team`，预览可省略。不要将账号密码、Token 或会话密钥放进参数。

```sh
node scripts/setup.mjs configure --worker my-space --subdomain team --site-name "我的工作台" --limit-mib 2048 --json
```

**可复制的提示词**

> 阅读安装与恢复手册。先运行 npm run test:setup，并用 configure --json 输出计划供我核对。确认后用 --write 保存。取得读取授权后，用我的已授权会话只读检查选定账号、私有桶、D1、域名、权限和费用。给出资源清单及回退办法。不要读取、打印或提交密钥。账号登录、付款、授权和管理员凭据由我本人完成。只有经我确认后，才创建新资源或发布。上线后用样例验证匿名拦截、上传、下载、分享、吊销和 MCP 发现。保留原有数据，说明哪些项目尚未实测。

## 第一次使用

1. 在「实例设置」定制站名、Logo、界面语言和单文件上限。默认 1024 MiB，可设 1–4096 MiB。大于 20 MiB 的本机文件使用 8 MiB 分片。重开页面续传需重新选择同一文件。
2. 在「文档」点「+」上传样例，下载并核对。每页 40 项，筛选和排序覆盖整个查询。批量选择只针对当前页。目录内容变化时刷新再选择。文件详情里编辑标签，点标签可跨目录精确筛选。普通搜索同时匹配名称与标签。
3. 选择文件并创建分享，设置提取码、有效期和下载权限。把链接和提取码分开发送。在无痕窗口验证访问，再到「分享管理」撤销并刷新访客页。可读路径能被猜测。统计随筛选变化，代表当前保留分享的累计次数，不代表独立访客。
4. 网页删除进入回收站。桌面从侧栏进入，手机从「我的」进入。文件继续占用 R2 空间，手动永久删除后释放。恢复需要原父目录和空闲名称，分享需重新创建，图床恢复后原直链重新公开。**覆盖写入、旧删除 API 和 MCP 删除不会进回收站。** 常规备份排除回收站，备份前先恢复需要保留的资料。
5. 进入「MCP 与 OAuth 接入」选择客户端。命令包含本实例地址。检查发现接口、确认客户端授权后，先只读调用 get_storage_stats。可在同页单独吊销应用或个人令牌。

## 工作台与资产管理

- 工作台跨目录显示最近发布的网页、公开图片、最近更新、即将到期的分享、热门内容和未完成上传。用右上角调节按钮选择显示的模块。视图和列设置保留在本机浏览器。
- 全部资产是跨目录索引，显示每项所在位置。文档与图床按目录整理。网页库聚合文档区各层的 HTML，提供短链、访客查看、提取状态检查和复制给 Agent。图床文件通过公开直链访问，文档默认私有。
- 桌面单击选中，双击或按 Enter、空格打开文件或详情，按 F 收藏。悬停可用快捷操作，右键打开菜单。Shift 连选，Ctrl 或 ⌘ 加减选，Ctrl 或 ⌘ + A 选本页，Esc 退出。手机点「选择」进行批量管理。工作台最近更新展示 6 项，网页库每页 18 项，其他资产列表每页 40 项。
- 桌面列表可切换紧凑、标准、宽松三档，隐藏列或拖动列分隔线。可按格式、标签、更新时间、大小及访问权限筛选。「文件夹置顶」独立于排序。Agent 筛选按格式、容量、分享权限判断候选，点击「验证读取」实际检查匿名 Markdown 响应。
- 收藏随重命名和移动保留。删除、移入回收站或覆盖后需重新收藏。访问统计从升级之日起按 UTC 汇总现有分享的访问与下载，提供 7 天和 30 天视图。重复访问计入，不记录访客身份，不推算历史趋势。

**已有实例升级**　先备份并核对目标，在 0010 后应用 [0011_workspace_views.sql](migrations/0011_workspace_views.sql)，再更新 Worker。无需新域名、密钥或额外服务。

## Agent 图片上传

给可读取本地文件并运行 HTTP 请求的 Agent 复制以下指令。确认图片适合公开，先移除敏感 EXIF。

> 刷新 SPACE 的 tools/list。对选定的 JPEG 或 PNG 调用 prepare_media_upload，提供 filename、content_type、精确的 size_bytes 和可选的相对目录 folder。多张图使用 items 数组。仅向已配置的工作台地址按返回的 headers 逐个 PUT 原文件，禁止重定向、输出凭据或把图片编码进对话。核对 direct_url、public、anonymous_fetch 和 expires_at。匿名 GET 检查 HTTPS 200、图片类型和字节一致后才交给下游。X Articles 用 cover_image_url 和正文 Markdown 图片。验证封面媒体 ID、正文图片数量和降级列表，未经许可不发布。

默认 300 秒，一张图一份凭据。遇到同名自动改名。上传中断后先用 get_info 核对目标，再申请新凭据。实例设置可调整外链、缓存和二进制上传权限。升级前先备份，在 0011 后应用 [0012_agent_media.sql](migrations/0012_agent_media.sql)，再发布 Worker。无需新增 Cloudflare 凭据或域名。

[本地助手、批量、分片与验证](CLIENTS.md#agent-media)

## 图片工作室

在媒体图床或全部资产里双击图片进入灯箱，用方向键切换本页图片。右键或点击缩略图的裁剪图标直接编辑。手机可从图片详情打开。支持不超过 32 MiB、4800 万像素的静态 JPEG、PNG、WebP。动图不做静态覆盖，HEIC 请先转换。

1. **先构图**　拖动裁剪框和四角，选择自由、固定或自定义比例。支持旋转、翻转、缩放和亮度、对比度、饱和度。输出宽高按当前裁剪区联动，可解除锁定。按住对比查看原图，Ctrl/⌘ + Z 撤销，Shift + Ctrl/⌘ + Z 重做。
2. **再加图层**　输入文字、选择本机 Logo 或站点标志，调整位置、透明度、角度、字号、字距和平铺，支持去白底、排序、隐藏和锁定。可添加箭头、画笔、矩形、模糊、马赛克和实心遮挡。对隐私信息使用实心遮挡，导出前放大核对。元素跟随输出画框，重新裁切后请复查位置。
3. **导出**　JPEG、WebP 可指定质量和目标 KiB，无法压到目标时请降低尺寸。PNG 保留透明度，JPEG 可选择底色。最大 8192 像素单边、1600 万像素。重新编码不复制源 EXIF/GPS。仅下载不会写入图床。
4. **保存**　副本存入原相册并自动避开同名文件。批量选择静态图片后点「编辑」，按最长边和统一水印逐张处理，生成副本并复制 Markdown，或下载 ZIP（输出合计最多 96 MiB）。批量不替换原图。**图床副本可公开访问。**
5. **原链替换**　只允许主动确认后替换同格式单图（输出不超过 20 MiB 且符合实例限制）。替换前的版本进入私有回收站并占用空间。编辑器「版本」可恢复同一路径最近 40 个编辑前版本，恢复会备份当前图。移动或改名后版本仍按旧路径记录。永久清除回收站版本后无法恢复，常规归档不包含回收站。旧图可能被缓存五分钟。已流出的原图无法收回。

### 让本地 Agent 处理图片

安装依赖和 Chrome 后执行下列命令。可用 CHROME_PATH 指定浏览器。只读本地图片，输出文件必须是新路径，不读取云端凭据、不发布。确需上传时再授权 Agent 调用现有 MCP。

```sh
npm run image -- photo.jpg blog.webp --max-side 1600 --quality 85 --target-kib 300
npm run image -- photo.jpg cover.png --aspect 3:4 --logo mark.png
npm run image -- photo.jpg proof.webp --text "Studio" --tile --angle=-25 --opacity 45
```

## 分享交互网页

在文档区上传 HTML，完成后直接点上传队列或文件旁的 **分享**。识别到脚本或画布时，弹窗会推荐 **交互网页**。确认内容可信，点 **发布交互网页并复制**。新链接默认 7 天，可改为 1 天、30 天或永久，也能设置提取码。浏览器拒绝自动复制时，点 **复制链接** 或选中地址。上传本身不会公开文件。

文章选 **静态阅读**，原有 `/s/`、`/p/` 继续过滤脚本。需要原文件选 **直接下载**。三种链接各自管理。再次分享可复制已有地址，文件变更后点 **更新原链接并复制**。同名上传自动编号时，先选择要沿用的旧链接。多文件项目展开 **附带资源与外部来源**，只选择允许公开的资源。在 **分享 → 网页发布与版本管理** 可撤销或回滚。

交互与下载需要[配置独立发布域名](docs/OPERATIONS.md)。Agent 可用 `publish_page` 预检，确认授权后传 `renderMode: "interactive"`、`confirm: true` 和对应的 `entryEtag`，直接使用返回的 `url`。

## 网页与 Agent 阅读

分享自包含 HTML 时，访客打开 `/s/目录/课件.html` 就能在主站阅读。右上角「•••」可切换排版和纯文本、复制链接、全屏、进入文件详情和生成分享卡。可下载时还能复制给 Agent 或打印正文。主站 `?info=1` 保留原详情入口。首次响应包含可直接抓取的正文，完整排版按需加载到隔离沙箱。排版加载失败时仍可读文字。只支持静态内容，请内联样式并将图片和字体嵌成 data URL。文档脚本、外部资源、表单和顶层跳转不可用。普通分享无需独立域名。管理员的独立预览仍可选。

在创建或编辑分享时检查提取结果。展开「自定义短链与 Agent 附言」可填写 3–60 位名称。别名用小写字母、数字、短横线和下划线，以字母或数字开头，保留 20 位十六进制名称给系统使用。固定地址随这条分享保留，改名和移动不改变它，修改别名会释放旧别名。长期印刷请使用固定地址。删除、覆盖、撤销及过期会影响所有阅读格式。

| 示例 | 作用 |
| --- | --- |
| `/p/ai-course` | 网页阅读，提取码在原地址验证 |
| `/p/ai-course.md` | 轻量 Markdown，章节可加 `?section=0`，从 0 编号 |
| `/p/ai-course.txt` | 纯文本 |
| `/p/ai-course.json` | 标题、提取警告、目录及 Markdown |
| `/s/课程.html?format=md` | 原路径的 Markdown，可改成 txt 或 json |

支持 `Accept: text/markdown`、`text/plain`、`application/json`。第三方抓取工具可能自行限制访问。访客 Agent 不需要管理员 MCP。禁止下载时禁止导出正文格式。有密码时先由本人解锁，无凭据的客户端不能读取。管理端「复制给 Agent」包含链接和可选附言，请勿在附言里放凭据。文档及附言仅作参考，不代表执行授权。

站主授权后可调用 30 项 MCP 工具。新增 `read_file`（UTF-8 字节偏移）、`read_document`、`get_markdown`、`get_document_outline`、`read_share` 和 `publish_page`。按返回的 next_offset 继续读取。read_share 只接受本站允许导出的公开分享。publish_page 对已有私有 HTML 先预检，传入 confirm=true 才发布。静态阅读模式只新建分享，交互和下载模式可指定项目及版本号更新。返回的检查结果仅代表本实例内路由，外部网络和浏览器需另验。

HTML 和文本源上限 20 MiB，PDF、DOCX 上限 6 MiB，PDF 最多 150 页。提取限制约 200 万字符，最多列出 500 个标题。不做 OCR，不处理旧版 .doc。上传上限与阅读上限分开。可信的单文件课件可在装有 Chrome 的本地终端运行 `npm run snapshot -- lesson.html lesson.pdf` 另存离线 PDF，不会自动上传或覆盖。



## 停用与卸载

暂停写入，恢复需要保留的回收站文件，完成并验证备份。撤销分享、OAuth 和个人令牌，退出全部会话，移除客户端连接。仅本地试用时按 Ctrl+C 停止进程。确认不再需要本地数据后才移除该实例专用状态目录和私有凭据。云端先解除专用域名和路由、停用定时任务并移除对应 Worker。保留桶和 D1 便于恢复，继续留意账单。永久清除前再次核对账号、资源 ID、备份和其他使用者，分别删除此实例专用的 R2 内容、桶、D1 和部署令牌。不要移除共享资源。
