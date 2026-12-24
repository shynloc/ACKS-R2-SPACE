import { apiHint, language, tr } from "../i18n";
import { parseMetaResponse, type Category, type StorageItem, type ObjectPage } from "@shared";

export type Item = StorageItem & { path: string; tags?: string[] };
export type Zones = ReturnType<typeof parseMetaResponse>["zones"];
export type Stats = {
  trash_bytes?: number;
  total: { bytes: number; count: number };
  files: { bytes: number; count: number };
  media: { bytes: number; count: number };
  usage: { class_a_ops: number; class_b_ops: number };
  preview_base_url: string;
  html_preview_enabled?: boolean;
  public_base_url: string;
  max_file_bytes?: number;
};
// R2 billing uses decimal GB. Files and transfer limits use binary units.
export function storageLabel(bytes: number) {
  if (!bytes) return "0 B";
  const unit = Math.min(4, Math.max(0, Math.floor(Math.log10(bytes) / 3)));
  return Number((bytes / 1000 ** unit).toFixed(2)) + " " + ["B", "KB", "MB", "GB", "TB"][unit];
}

export function sizeLabel(n: number) {
  const k = Math.min(3, Math.max(0, Math.floor(Math.log2(n) / 10)));
  return Number((n / 1024 ** k).toFixed(k ? 1 : 0)) + " " + ["B", "KiB", "MiB", "GiB"][k];
}
export function dateLabel(seconds: number, short = false) {
  const d = new Date(seconds * 1000);
  if (language === "en")
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      ...(!short ? { year: "numeric", hour: "2-digit", minute: "2-digit" } : {}),
    }).format(d);
  const pad = (i: number) => String(i).padStart(2, "0");
  return short
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}  ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function kind(item: StorageItem) {
  if (item.is_folder) return "文件夹";
  if (item.content_type?.startsWith("image/")) return "图片";
  if (item.content_type?.startsWith("video/")) return "视频";
  const ext = item.name.split(".").pop()!.toUpperCase();
  if (ext === "HTM") return "HTML";
  if (["DOC", "DOCX"].includes(ext)) return "Word";
  if (["HTM", "HTML"].includes(ext)) return "HTML";
  return item.name.includes(".") && ext.length <= 7 ? ext : "文件";
}
// UI wording is localized. Retry, skip and cancellation decisions use codes.
export class ApiError extends Error {
  readonly code: string;
  constructor(code: string, hint: string) {
    super(apiHint(code, hint));
    this.code = code;
  }
}
export function apiCode(e: unknown) {
  return e instanceof ApiError ? e.code : "";
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : tr("操作失败，请重试", "Something went wrong. Try again.");
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch("/api/" + path, init);
  if (response.status === 401) {
    location.replace("/admin/login");
    throw new Error(tr("登录已过期", "Session expired"));
  }
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.code, data.hint);
  return data;
}
export function post<T>(path: string, data: unknown, signal?: AbortSignal) {
  return api<T>(path, {
    method: "POST",
    body: JSON.stringify(data),
    headers: { "Content-Type": "application/json" },
    signal,
  });
}
export async function readFolder(category: Category, prefix: string, keyword: string, signal: AbortSignal) {
  const items: StorageItem[] = [];
  const params = new URLSearchParams({ category, limit: "100" });
  if (keyword) params.set("keyword", keyword);
  else params.set("prefix", prefix);
  // Consume all cursor pages before sorting so filtering also includes later pages.
  while (true) {
    const page = await api<ObjectPage>("objects?" + params, { signal });
    items.push(...page.items);
    if (!page.cursor) return items;
    params.set("cursor", page.cursor);
  }
}
export function asset(item: StorageItem, zones: Zones): Item {
  const encoded = item.key.slice(zones[item.category].length).split("/").map(encodeURIComponent).join("/");
  return { ...item, path: `/${item.category}/${encoded}` };
}
// WebKit requires the clipboard write to begin in the original click event,
// even if the link still needs a short-lived signature from the server.
export async function copyLinks(values: (string | Promise<string>)[]) {
  const text = Promise.all(values).then((lines) => lines.join("\n"));
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
  } else await navigator.clipboard.writeText(await text);
}
export async function link(item: Item, format: string) {
  if (item.category === "media") {
    const data = await api<{ url: string; markdown: string; html: string }>(
      "objects/link?" + new URLSearchParams({ key: item.key }),
    );
    return format === "HTML" ? data.html : format === "Markdown" ? data.markdown : data.url;
  }
  const url = new URL(item.path, location.origin).href;
  const image = kind(item) === "图片";
  const escaped = item.name
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  if (format === "HTML")
    return image ? `<img src="${url}" alt="${escaped}">` : `<a href="${url}">${escaped}</a>`;
  if (format === "Markdown") return `${image ? "!" : ""}[${item.name.replace(/[\\[\]]/g, "\\$&")}](<${url}>)`;
  return url;
}
