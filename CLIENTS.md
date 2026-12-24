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

下面保留旧版本的客户端实测记录。当前目录共 30 项。本地 OAuth SDK 验收会比对授权读取与匿名 Markdown 的内容。可用 `npm run test:acceptance` 复验。

The client matrix below records earlier versions. The current catalog has 30 tools. Local OAuth SDK acceptance compares authenticated reads with anonymous Markdown. Run `npm run test:acceptance` to repeat the check.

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

## 30 个工具 · Complete catalog

| 类别 / Group | 工具 / Tools |
| --- | --- |
| 上传 / Upload | `prepare_media_upload`, `upload_from_url`, `upload_batch_urls`, `upload_from_base64`, `upload_init`, `upload_chunk`, `upload_finish`, `upload_abort` |
| 阅读与发布 / Read and publish | `read_file`, `read_document`, `get_markdown`, `read_share`, `get_document_outline`, `publish_page` |
| 查询 / Browse | `list_objects`, `list_folders`, `search_objects`, `get_info`, `check_exists`, `get_storage_stats` |
| 管理 / Manage | `create_folder`, `update_tags`, `rename_object`, `move_object`, `delete_objects` |
| 链接 / Links | `get_links` |
| 分享 / Share | `create_share`, `update_share`, `list_shares`, `revoke_share` |

**权限提醒 / Permissions**　令牌持有者可管理完整工作台。MCP 删除是永久操作。先用临时文档验证。Tokens grant workspace-wide access. MCP deletion is permanent. Use disposable data for tests.

**客户端与许可 / Clients and licensing**　客户端兼容记录不向被排除方授予项目权利。独立用户为自身非 Anthropic 目的选择工具的情形见 [LICENSE §2(c)](LICENSE)。A compatibility entry grants no rights to excluded parties. Independent users should review section 2(c) before selecting a tool.

<a id="agent-media"></a>
## Agent 图片上传 · Binary media

### 远程 MCP · Remote MCP

已有 OAuth 的客户端刷新工具列表即可。选择允许公开的原图，注意 EXIF 信息。远程服务无法读取本地路径。需要能访问该文件的本地执行器，或使用下方的本地助手。

Refresh the tool catalog after upgrading. A remote server cannot open a local path. Use a local HTTP runner or the helper below. Only upload approved images, including their embedded metadata.

调用 / Call `prepare_media_upload`

```json
{
  "filename": "cover.jpg",
  "folder": "articles/demo",
  "content_type": "image/jpeg",
  "size_bytes": 563214,
  "conflict": "rename",
  "expires_in": 300
}
```

- 用实际字节数。仅 JPEG、PNG，最大 20 MiB，同时受实例设置约束。目录可省略，最多 8 层，申请时创建空目录。同名默认改名，可选 `reject`。批量仅传 `{"items":[…]}`，每批 1–20 项，逐项检查返回的 items 和 error。格式错误会拒绝整个请求。
- Use the exact byte count. JPEG and PNG only, up to 20 MiB and subject to instance limits. Optional relative folders are created on preparation, up to eight levels deep. Conflicts rename by default or use `reject`. For batches send only `items` with 1–20 input objects. Check individual errors. Schema errors reject the batch.
- 每项返回 upload_id、key、upload_url、method、headers、expires_at、expires_in、single_use。有效期上限由设置控制，默认 300 秒。每份凭据只允许一次已认证请求，校验失败也需重新申请。关闭原授权将使未用凭据失效。
- Each result contains upload_id, key, upload_url, method, headers, expires_at, expires_in and single_use. The configured lifetime defaults to 300 seconds. An authenticated attempt consumes the grant even if validation fails. Revoking the parent credential invalidates outstanding grants.

在受信任的执行器中将单份申请结果作为 JSON 交给下例的标准输入。先配置正确的 SPACE_ORIGIN，避免把凭据写入 shell 历史或调试日志。依次执行 PUT，响应丢失先用 get_info 检查申请返回的 key。

Pipe one grant as JSON to this example through a trusted runner with SPACE_ORIGIN configured. Keep credentials out of shell history and debug logs. Upload sequentially. If the response is lost, check get_info for the reserved key before retrying.

```python
import json, os, pathlib, sys, urllib.request

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

grant = json.load(sys.stdin)
base = os.environ["SPACE_ORIGIN"].rstrip("/")
url = base + "/api/agent/uploads/" + grant["upload_id"]
if not base.startswith("https://") or url != grant["upload_url"]:
    raise ValueError("Unexpected upload destination")
data = pathlib.Path(sys.argv[1]).read_bytes()
http = urllib.request.build_opener(NoRedirect)
req = urllib.request.Request(url, data, grant["headers"], method="PUT")
with http.open(req, timeout=120) as r:
    out = json.load(r)
if not out["public"] or not out["anonymous_fetch"] or not out["direct_url"].startswith(base + "/media/"):
    raise ValueError("Check media settings before embedding")
with http.open(out["direct_url"], timeout=30) as r:
    if r.status != 200 or r.headers.get_content_type() != out["content_type"] or r.read() != data:
        raise ValueError("Image verification failed")
print(out["direct_url"])
```

### 本地助手 · Local helper

优先在宿主内复用 OAuth SDK。传入已连接的 client、受信任的 origin 和限定的绝对目录 root。上传后自动匿名回读并逐字节比对。仅对受信任的本机生成目录开放读取，避免允许其他用户修改目录或链接。

Prefer the host's connected OAuth SDK client. Configure the trusted workspace origin and an absolute output directory controlled by the owner. The helper verifies every byte via an anonymous GET. Avoid shared, writable directory trees.

```js
import { makeUploader } from "./scripts/agent-image.mjs";
const upload = makeUploader({ client, origin, root });
const image = await upload({ path: "cover.jpg", folder: "articles/demo" });
console.log(image.direct_url);
```

独立命令和 stdio 需 Node.js 24+、npm ci。由宿主安全注入 SPACE_ORIGIN、SPACE_IMAGE_ROOT 及 SPACE_MCP_TOKEN。不要把令牌交给模型。令牌继承工作台 MCP 权限，包含永久删除能力。仅有远程 OAuth 连接时无需另建 PAT，直接走上方远程路径。

For CLI and stdio, use Node.js 24+ and npm ci. Inject SPACE_ORIGIN, SPACE_IMAGE_ROOT and SPACE_MCP_TOKEN securely through the host. Never give the model a PAT. It grants broad MCP access including permanent deletion. An existing remote OAuth client can use the remote flow without a PAT.

```sh
npm run --silent agent:image -- cover.jpg --folder articles/demo
node scripts/agent-image.mjs --stdio
```

第二条命令作为本机 MCP 服务启动，唯一工具为 `upload_local_image({path, folder?, filename?})`。路径相对于批准目录。只返回 key、direct_url、public、visibility、content_type、size_bytes、expires_at、verified。

The second command starts a local MCP with one tool, `upload_local_image`. Give it a relative path, optional destination folder and optional filename. It returns verified metadata and the URL without exposing the upload grant.

### 视频分片 · Multipart video

在已有媒体目录调用 upload_init，传入 key、匹配的 content_type、total_size、transport="binary"。MP4、MOV 和 WebM 使用 video/mp4、video/quicktime 和 video/webm。按 next_index 从 0 开始，用实际序号替换 part_url_template 中的 {index}，携带返回的 headers 顺序 PUT，每片 8 MiB，尾片除外。凭据轮换或断线时用原参数加 resume_id=upload_id 重新调用 upload_init，检查 next_index。必须继续使用相同原文件。全部成功后由授权 MCP 调用 upload_finish，取消用 upload_abort。未完成会话 24 小时后可清理。

Call upload_init in an existing media folder with key, matching content_type, total_size and transport="binary". Supported containers are MP4, MOV and WebM. PUT raw 8 MiB parts in order except the last, using the returned headers and substituting the zero-based index in part_url_template. After a disconnect or grant expiry, repeat upload_init with the same arguments and resume_id set to upload_id. Continue the same file from next_index. Only the authenticated client can call upload_finish or upload_abort. Sessions expire after 24 hours.

### 外链与验收 · Link policy

- 默认公开，缓存 300 秒，设为 0 可禁用。来源限制按完整域名匹配，可允许无 Referer 请求，不能用于保密。签名模式使用绑定路径与 ETag 的限时链接。切换影响所有媒体，外部缓存不会立即消失。受限响应不缓存。所有 expires_at 为 Unix 秒，null 表示没有定时过期。
- Public media defaults to 300 seconds of caching. Set zero to disable. Referrer filtering uses exact hosts, optionally allowing absent Referer headers. It does not protect secrets. Signed URLs bind path, ETag and expiry. Policy changes affect all media and do not recall old cached copies. Restricted responses are not cached. Expiration timestamps are Unix seconds or null for no scheduled expiry.
- X Publisher 使用长期公开 direct_url，封面传 cover_image_url，正文插入 Markdown 图片。先存草稿，核对 cover_media_id、inline_image_count 和 degraded_images 为空，再人工查看。不要提供上传凭据或私有文件地址。
- Give X Publisher only public direct URLs, using cover_image_url and Markdown images. Check cover_media_id, match inline_image_count to the intended count, verify no degraded_images and inspect the draft. Never pass upload credentials or private file URLs to a publisher.
