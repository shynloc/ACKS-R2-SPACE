import { apiHint, tr } from "../i18n";
import {
  partDigest,
  R2_PART_BYTES,
  type ResumableUpload,
  DEFAULT_FILE_MIB,
  DIRECT_BYTES,
  MAX_FILE_MIB,
  MIB,
  type Category,
  type ObjectPage,
} from "@shared";
import { api, apiCode, ApiError, errorText, post, sizeLabel } from "./storage";
import { splitName } from "./filename";

export type Source = { path: string; file?: File; url?: string; server?: boolean };
export function urlSources(value: string, server: boolean): Source[] {
  const lines = value
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 20)
    throw Error(tr("一次请输入 1 至 20 个网址。", "Enter 1–20 URLs at a time."));
  return lines.map((line, index) => {
    try {
      const url = new URL(line);
      if (
        line.length > 4096 ||
        url.username ||
        url.password ||
        !(url.protocol === "https:" || (!server && url.protocol === "http:"))
      )
        throw Error();
      const path = decodeURIComponent(url.pathname.split("/").pop() || "download").replaceAll("/", "_");
      if (!path.trim() || path === "." || path === ".." || /[\\\x00-\x1f]/.test(path)) throw Error();
      url.hash = "";
      return { path, url: url.href, server };
    } catch {
      throw new Error(
        tr("请检查第 ", "Check line ") +
          (index + 1) +
          tr(" 行", " for a valid") +
          (server ? " HTTPS" : tr(" HTTP 或 HTTPS", " HTTP or HTTPS")) +
          tr(" 网址。", " URL."),
      );
    }
  });
}
export async function readSource(source: Source, signal: AbortSignal, limit = DEFAULT_FILE_MIB * MIB) {
  const res = await fetch(source.url!, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
  });
  if (!res.ok || !res.body || res.status === 206)
    throw Error(
      tr("无法读取完整文件，请检查来源地址。", "Could not read the complete file. Check the source."),
    );
  const tooBig = () =>
    new Error(tr("来源超过单文件上限 ", "Source exceeds the file limit of ") + limit / MIB + " MiB");
  if (Number(res.headers.get("content-length")) > limit) {
    await res.body.cancel();
    throw tooBig();
  }
  // Limit actual decoded bytes too, including responses without a declared
  // length. Let the browser back the Blob instead of retaining a JS chunk list.
  let received = 0;
  const guard = new TransformStream<Uint8Array, Uint8Array>({
    transform(part, controller) {
      received += part.byteLength;
      if (received > limit) throw tooBig();
      controller.enqueue(part);
    },
  });
  const blob = await new Response(res.body.pipeThrough(guard)).blob();
  return new File([blob], source.path, { type: res.headers.get("content-type")?.split(";")[0] || "" });
}
export type Target = { category: Category; prefix: string; maxBytes?: number };
export type Phase =
  | "已暂停"
  | "待重连"
  | "待选择"
  | "校验中"
  | "取消中"
  | "等待中"
  | "准备中"
  | "拉取中"
  | "上传中"
  | "合并中"
  | "完成"
  | "失败"
  | "已取消";
type Report = (phase: Phase, loaded: number) => void;

export function picked(file: File): Source {
  return { file, path: file.webkitRelativePath || file.name };
}

// Read every page of a directory. Chromium can return as few as 100 entries per call.
async function walk(entry: FileSystemEntry, parent: string, result: Source[]) {
  const path = parent + entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    result.push({ file, path });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const before = result.length;
  while (true) {
    const page = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!page.length) break;
    for (const child of page) await walk(child, path + "/", result);
  }
  if (result.length === before) result.push({ path: path + "/" });
}

export async function dropped(data: DataTransfer) {
  // DataTransfer is protected after the drop handler returns. Capture all roots synchronously.
  const roots = Array.from(data.items)
    .filter((i) => i.kind === "file")
    .map((i) => ({
      entry: i.webkitGetAsEntry?.(),
      file: i.getAsFile(),
    }));
  if (!roots.length) return Array.from(data.files, picked);
  const sources: Source[] = [];
  for (const root of roots) {
    if (root.entry) await walk(root.entry, "", sources);
    else if (root.file) sources.push(picked(root.file));
    else
      throw new Error(
        tr("无法读取拖入的项目，请使用上传菜单。", "Could not read dropped items. Use the upload menu."),
      );
  }
  return sources;
}

export function availableName(name: string, parent: string, existing: Set<string>) {
  const { stem, extension } = splitName(name);
  let candidate = name;
  for (let n = 2; existing.has(parent + candidate) || existing.has(parent + candidate + "/"); n++)
    candidate = stem + " (" + n + ")" + extension;
  return candidate;
}

// Small folders fit in a single batch-local snapshot. For bigger folders,
// probe only candidate paths instead of reading all remaining pages.
const partial = new WeakSet<Set<string>>();
export async function destination(
  source: Source,
  target: Target,
  cache: Map<string, Set<string>>,
  signal: AbortSignal,
) {
  async function names(prefix: string) {
    let entries = cache.get(prefix);
    if (!entries) {
      const page = await api<ObjectPage>(
        "objects?" + new URLSearchParams({ category: target.category, prefix, limit: "100" }),
        { signal },
      );
      entries = new Set(page.items.map((i) => i.key));
      if (page.cursor) partial.add(entries);
      cache.set(prefix, entries);
    }
    return entries;
  }
  async function probe(children: Set<string>, keys: string[]) {
    const response = await post<{ occupied: string[] }>("objects/occupied", { keys }, signal);
    for (const key of response.occupied) children.add(key);
  }
  let parent = target.prefix;
  const parts = source.path.split("/");
  const leaf = parts.pop()!;
  if (
    [...parts, ...(source.file || source.url ? [leaf] : [])].some(
      (p) => !p || p === "." || p === ".." || p.includes("\\"),
    )
  )
    throw new Error(tr("无法读取此路径，请检查文件名。", "Cannot read the path. Check the file name."));
  for (const part of parts) {
    const directory = parent + part + "/";
    const children = await names(parent);
    if (partial.has(children) && !children.has(directory)) await probe(children, [directory]);
    if (!children.has(directory)) {
      await post("objects/folder", { key: directory }, signal);
      children.add(directory);
    }
    parent = directory;
  }
  if (!source.file && !source.url) return parent;
  const children = await names(parent);
  let key = parent + availableName(leaf, parent, children);
  if (partial.has(children)) {
    const { stem, extension } = splitName(leaf);
    let index = 1;
    while (true) {
      const candidates: string[] = [];
      while (candidates.length < 16) {
        const name = parent + (index === 1 ? leaf : stem + " (" + index + ")" + extension);
        index++;
        if (!children.has(name) && !children.has(name + "/")) candidates.push(name);
      }
      await probe(children, candidates);
      const free = candidates.find((k) => !children.has(k) && !children.has(k + "/"));
      if (free) {
        key = free;
        break;
      }
    }
  }
  children.add(key);
  return key;
}

function direct(file: File, key: string, signal: AbortSignal, report: Report) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", "/api/objects?" + new URLSearchParams({ key }));
    xhr.setRequestHeader("If-None-Match", "*");
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.timeout = 300000;
    const cancel = () => xhr.abort();
    signal.addEventListener("abort", cancel, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", cancel);
    xhr.upload.onprogress = (e) => report("上传中", Math.min(file.size, e.loaded));
    xhr.onabort = () => reject(new DOMException(tr("上传已取消", "Upload cancelled"), "AbortError"));
    xhr.onerror = () =>
      reject(
        new Error(
          tr("网络连接中断，请检查连接后重试。", "Connection interrupted. Check your network and retry."),
        ),
      );
    xhr.ontimeout = () =>
      reject(
        new Error(tr("上传超时，请检查网络后重试。", "Upload timed out. Check your connection and retry.")),
      );
    xhr.responseType = "json";
    xhr.onload = () => {
      if (xhr.status === 401) location.replace("/admin/login");
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.ok === true) resolve();
      else
        reject(
          new Error(
            xhr.response?.hint
              ? apiHint(xhr.response.code, xhr.response.hint)
              : tr("上传未被服务器确认（HTTP ", "Upload was not confirmed (HTTP ") + xhr.status + "）",
          ),
        );
    };
    xhr.send(file);
  });
}

type Progress = { status: string; received_bytes: number; next_index: number };
async function reconcile(id: string, signal: AbortSignal) {
  return api<Progress>("uploads/status?" + new URLSearchParams({ upload_id: id }), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
}

// A lost response does not tell us whether the server accepted the part.
// Reconcile with the locked session before replaying the same bytes.
async function sendPart(id: string, index: number, blob: Blob, offset: number, signal: AbortSignal) {
  const path = "uploads/part?" + new URLSearchParams({ upload_id: id, index: String(index) });
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const result = await api<Progress>(path, {
        method: "PUT",
        body: blob,
        signal: AbortSignal.any([signal, AbortSignal.timeout(300000)]),
      });
      if (result.next_index !== index + 1 || result.received_bytes !== offset + blob.size)
        throw new Error(tr("服务器分片进度不匹配", "Server progress mismatch"));
      return result.received_bytes;
    } catch (e) {
      if (
        signal.aborted ||
        attempt >= 3 ||
        !(
          e instanceof TypeError ||
          e instanceof DOMException ||
          e instanceof SyntaxError ||
          ["busy", "chunk_out_of_order", "internal_error"].includes(apiCode(e))
        )
      )
        throw e;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      const state = await reconcile(id, signal).catch(() => null);
      if (state?.next_index === index + 1 && state.received_bytes === offset + blob.size)
        return state.received_bytes;
      if (state && (state.next_index !== index || state.received_bytes !== offset))
        throw new Error(tr("上传会话已改变，请重新上传", "Upload session changed. Please upload again."));
    }
  }
}

// Keep only hashes in memory and only for as long as the browser holds
// this exact File. A reselected file is always read in full before resuming.
const manifests = new WeakMap<File, string[]>();
export async function fileManifest(file: File, signal: AbortSignal) {
  const cached = manifests.get(file);
  if (cached) return cached;
  const hashes: string[] = [];
  for (let offset = 0; offset < file.size; offset += R2_PART_BYTES) {
    signal.throwIfAborted();
    const part = await file.slice(offset, offset + R2_PART_BYTES).arrayBuffer();
    hashes.push(await partDigest(part, crypto.subtle));
  }
  signal.throwIfAborted();
  manifests.set(file, hashes);
  return hashes;
}

export async function cancelUpload(upload_id: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await post("uploads/abort", { upload_id }, AbortSignal.timeout(10000));
      return;
    } catch (e) {
      const code = apiCode(e);
      if (["upload_not_found", "upload_closed", "upload_expired"].includes(code)) return;
      if (attempt >= 3 || code !== "busy") throw e;
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
    }
  }
}

type Recovery = {
  category: Category;
  previous?: ResumableUpload;
  remember: (entry: ResumableUpload) => void;
};

export async function upload(
  file: File,
  key: string,
  signal: AbortSignal,
  report: Report,
  recovery?: Recovery,
) {
  const previous = recovery?.previous;
  if (previous && (file.size !== previous.total_size || previous.key !== key))
    throw new ApiError("file_mismatch", "请选择原文件，原进度已保留。");
  if (file.size > MAX_FILE_MIB * MIB)
    throw new Error(tr("单文件最高支持 ", "Max file size: ") + sizeLabel(MAX_FILE_MIB * MIB));
  if (!previous && file.size <= DIRECT_BYTES) {
    report("上传中", 0);
    return direct(file, key, signal, report);
  }
  if (recovery) report("校验中", previous?.received_bytes ?? 0);
  const hashes = recovery ? await fileManifest(file, signal) : undefined;
  const session = previous
    ? await post<ResumableUpload>(
        "uploads/resume",
        { upload_id: previous.upload_id, key, total_size: file.size, hashes },
        signal,
      )
    : await post<{ upload_id: string; chunk_bytes: number; transport: string; expires_at: number }>(
        "uploads/init",
        {
          key,
          total_size: file.size,
          content_type: file.type || "application/octet-stream",
          transport: "binary",
          hashes,
        },
        signal,
      );
  const { upload_id, chunk_bytes } = session;
  const first = "next_index" in session ? session.next_index : 0;
  const loaded = "received_bytes" in session ? session.received_bytes : 0;
  try {
    if (
      ("transport" in session && session.transport !== "binary") ||
      chunk_bytes !== R2_PART_BYTES ||
      loaded !== Math.min(file.size, first * chunk_bytes) ||
      first > Math.ceil(file.size / chunk_bytes)
    )
      throw new Error(tr("服务器分片进度不匹配", "Server progress mismatch"));
    recovery?.remember({
      upload_id,
      key,
      chunk_bytes,
      category: recovery.category,
      expires_at: session.expires_at,
      next_index: first,
      received_bytes: loaded,
      total_size: file.size,
    });
    report("上传中", loaded);
    for (let index = first; index * chunk_bytes < file.size; index++) {
      const offset = index * chunk_bytes;
      const received = await sendPart(
        upload_id,
        index,
        file.slice(offset, offset + chunk_bytes),
        offset,
        signal,
      );
      report("上传中", received);
    }
    signal.throwIfAborted();
    report("合并中", file.size);
    try {
      await post("uploads/finish", { upload_id }, signal);
    } catch (e) {
      const state = await reconcile(upload_id, AbortSignal.timeout(12000)).catch(() => null);
      if (state?.status !== "completed" || state.received_bytes !== file.size) throw e;
    }
  } catch (error) {
    // An interrupted browser transfer stays resumable. URL jobs are deliberately
    // excluded: never persist signed source URLs or attempt to replay them.
    if (!recovery) {
      try {
        await cancelUpload(upload_id);
      } catch {
        throw new Error(
          uploadError(error) +
            tr(" · 未能确认临时分片清理结果。", " · Could not confirm cleanup of temporary parts."),
        );
      }
    }
    throw error;
  }
}

export function uploadError(error: unknown) {
  return error instanceof TypeError
    ? tr("网络请求失败，请检查连接后重试。", "Network error. Check your connection and retry.")
    : errorText(error);
}
