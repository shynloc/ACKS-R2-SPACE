# MCP 接入与客户端实测 · Client setup and verification

[中文安装](README.md) · [English setup](README.en.md)

打开「接入中心」，选择客户端并复制命令。手动配置使用 Streamable HTTP。将下面的示例主机替换为自己的工作台地址，四条命令选一条。先检查同名连接，不要把提取码、令牌、登录回调或管理员凭据贴到聊天中。

Choose one client in Connections or replace the sample host below with your own origin. Check for a connection named acks_space first. Never paste credentials, authorization callbacks or tokens into chat.

```sh
codex mcp add acks_space --url https://workspace.example.org/mcp
claude mcp add --transport http acks_space https://workspace.example.org/mcp
hermes mcp add acks_space --url https://workspace.example.org/mcp --auth oauth
grok mcp add --transport http acks_space https://workspace.example.org/mcp
```

下面保留旧版本的客户端实测记录。当前目录共 29 项。本地 OAuth SDK 验收会比对授权读取与匿名 Markdown 的内容。可用 `npm run test:acceptance` 复验。

The client matrix below records earlier versions. The current catalog has 29 tools. Local OAuth SDK acceptance compares authenticated reads with anonymous Markdown. Run `npm run test:acceptance` to repeat the check.

| 客户端 / Client | 通过的本地检查 / Verified locally | 未覆盖 / Untested |
|---|---|---|
| [Codex CLI](https://developers.openai.com/codex/mcp/) 0.163.0 | 独立配置，OAuth 动态注册、登录、发现和调用 23 项。Isolated OAuth DCR, sign-in and all 23 tool calls | 外部公网账号 / Public deployment |
| [Claude Code](https://code.claude.com/docs/en/mcp) 2.1.302 | 隔离用户配置与临时 PAT，mcp list 显示 Connected。Project configuration separately required trust approval | OAuth、工具调用 / OAuth and calls |
| [Hermes Agent](https://hermesagent.com/docs/user-guide/features/mcp/) 1.0.8 | 临时 PAT，按客户端项目锁定的 MCP SDK 2.3.0 隔离运行其连接测试函数，发现 23 项。Client probe discovered 23 tools using the pinned SDK | 标准 CLI 启动超时，OAuth 和调用未验。CLI startup timed out. OAuth and calls unverified |
| Grok CLI 1.0.46 | 临时项目配置与 PAT，grok mcp doctor 报告握手正常、发现 23 项。Healthy handshake and discovery | OAuth、工具调用 / OAuth and calls |

这些结果来自同一套本地 Wrangler 测试工作台。所有 PAT 都是测试用临时凭据，测试后吊销。Hermes 在本机 SDK 2.0.0 下会因 max_sse_event_size 参数不兼容而失败。先检查版本与客户端依赖，不要直接覆盖其他项目共用的 Python 环境。Grok 命令依据该版本的 `grok mcp add --help` 核对。

These checks used a local Wrangler instance. Temporary PATs were revoked. The local Hermes environment with MCP SDK 2.0.0 rejected max_sse_event_size. Check the client's pinned dependencies in a separate environment. Grok syntax was checked against this version's CLI help.

## 授权和验证 · Authorization and checks

优先使用 OAuth。Codex 必要时运行 `codex mcp login acks_space`。Claude Code 可在 `/mcp` 中选择服务。检查应用名、回调地址与权限后由站主确认。发现检查只验证元数据和匿名访问保护。PAT 可读写、分享、永久删除文件，仅在需要时创建，通过客户端安全凭据配置注入。吊销时先在接入中心移除对方应用或令牌，再从本地客户端移除连接。客户端再次操作应收到未授权提示。

Prefer OAuth. If needed, run `codex mcp login acks_space` or choose the server in Claude Code's `/mcp`. The owner verifies the app, callback and permissions. Discovery checks alone cannot establish authorization. A PAT allows reading, writing, sharing and permanent deletion. Use a protected client credential store. Revoke the app or token in Connections before removing the local entry. Confirm that subsequent requests require authorization.

**只读测试 / Read-only example**

> 仅调用 get_storage_stats 汇报文档、媒体和回收站占用空间。再用 list_objects 读取第一个目录页，不要修改数据。
>
> Use get_storage_stats to report storage for documents, media and trash. Then read the first directory page with list_objects. Do not modify data.

**限定范围的写入测试 / Scoped write example**

> 在我指定的空测试目录中新建一个文本样例，读回并添加标签。停在分享之前。不要覆盖或删除任何文件。
>
> Create a text sample inside my designated empty test folder, read it back and add a tag. Stop before sharing. Do not overwrite or delete files.

## 29 个工具 · Complete catalog

| 类别 / Group | 工具 / Tools |
| --- | --- |
| 上传 / Upload | `upload_from_url`, `upload_batch_urls`, `upload_from_base64`, `upload_init`, `upload_chunk`, `upload_finish`, `upload_abort` |
| 阅读与发布 / Read and publish | `read_file`, `read_document`, `get_markdown`, `read_share`, `get_document_outline`, `publish_page` |
| 查询 / Browse | `list_objects`, `list_folders`, `search_objects`, `get_info`, `check_exists`, `get_storage_stats` |
| 管理 / Manage | `create_folder`, `update_tags`, `rename_object`, `move_object`, `delete_objects` |
| 链接 / Links | `get_links` |
| 分享 / Share | `create_share`, `update_share`, `list_shares`, `revoke_share` |

**权限提醒 / Permissions**　令牌持有者可管理完整工作台。MCP 删除是永久操作。先用临时文档验证。Tokens grant workspace-wide access. MCP deletion is permanent. Use disposable data for tests.

**客户端与许可 / Clients and licensing**　客户端兼容记录不向被排除方授予项目权利。独立用户为自身非 Anthropic 目的选择工具的情形见 [LICENSE §2(c)](LICENSE)。A compatibility entry grants no rights to excluded parties. Independent users should review section 2(c) before selecting a tool.
