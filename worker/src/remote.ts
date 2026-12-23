import { DIRECT_BYTES, importDomains, publicHost } from "../../shared/src/index";
import { Storage, StorageError } from "./storage/core";
import { writeFile } from "./storage/objects";

// Only an operator can designate trusted, public import origins. No redirects,
// ambient cookies, arbitrary ports or credentials in the URL.
export async function importUrl(s: Storage, key: string, source: string, createOnly = false) {
  s.file(key);
  const url = new URL(source);
  const limit = Math.min(s.fileLimit, DIRECT_BYTES);
  const hosts = importDomains(s.env.MCP_IMPORT_HOSTS);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !hosts.includes(url.hostname) ||
    !publicHost(url.hostname) ||
    url.hostname === new URL(s.env.PUBLIC_BASE_URL).hostname
  )
    throw new StorageError(400, "untrusted_source", "请在实例设置中添加可信 HTTPS 主机，或直接上传文件。");
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) }).catch(() => {
    throw new StorageError(502, "import_failed", "来源连接失败或超时，请检查 HTTPS 地址。");
  });
  if (!response.ok || !response.body || response.status === 206) {
    await response.body?.cancel();
    throw new StorageError(
      400,
      "import_failed",
      "来源未返回完整文件（HTTP " + response.status + "），请使用无需跳转的地址。",
    );
  }
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body.cancel();
    throw new StorageError(413, "file_too_large", "超过服务端拉取上限 " + limit / 1048576 + " MiB");
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new StorageError(413, "file_too_large", "超过服务端拉取上限 " + limit / 1048576 + " MiB");
    }
    parts.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  const type = response.headers.get("content-type")?.split(";")[0] || "";
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(type) && type.length <= 200 ? type : "application/octet-stream";
  return writeFile(s, key, mime, () => s.put(key, bytes, mime), undefined, createOnly);
}
