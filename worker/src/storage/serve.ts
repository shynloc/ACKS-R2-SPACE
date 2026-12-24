import { cacheControl, mediaAllowed, policy } from "../media";
import { objectName, type PreviewType } from "../../../shared/src/index";
import { Storage, StorageError } from "./core";

export function previewType(name: string, mime: string): PreviewType {
  if (/\.(?:html?|xhtml|svgz?|xml|m?js|css|xsl|shtml)$/i.test(name)) return null;
  const type = mime.split(";")[0].trim().toLowerCase();
  if (/^image\/(jpeg|png|gif|webp|avif|bmp)$/.test(type)) return "image";
  if (/^video\/(mp4|webm|quicktime|ogg)$/.test(type)) return "video";
  if (/^audio\/(mpeg|mp4|ogg|wav|aac|flac|webm)$/.test(type)) return "audio";
  if (type === "application/pdf") return "pdf";
  if (type === "text/plain") return "text";
  return null;
}

// Single byte ranges, including open ends and suffixes. Bind offsets to D1's
// object size and check the returned R2 ETag before releasing the stream.
export function byteRange(raw: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(raw.trim());
  if (!match || !size || (!match[1] && !match[2])) return null;
  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (offset > end) return null;
  return { offset, length: end - offset + 1 };
}
type Access = { etag: string; download: boolean };
export async function serve(
  s: Storage,
  key: string,
  req: Request,
  share?: Access,
  admin?: () => Promise<boolean>,
) {
  const category = s.file(key);
  const row = await s.db
    .prepare("SELECT etag,size,content_type FROM objects WHERE key=? AND is_folder=0 AND category=?")
    .bind(key, category)
    .first<{ etag: string; size: number; content_type: string | null }>();
  if (!row || (share && share.etag !== row.etag)) throw new StorageError(404, "not_found", "文件不存在。");
  if (category === "media" && !(await mediaAllowed(s.env, key, row.etag, req)) && !(await admin?.()))
    throw new StorageError(403, "media_restricted", "This media link is restricted or expired.");
  const name = objectName(key);
  const filename = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16));
  const type = row.content_type || "application/octet-stream";
  const preview = previewType(name, type);
  const inline = share
    ? !share.download && !!preview
    : category === "media" && ["image", "video", "audio"].includes(preview ?? "");
  const headers = new Headers({
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${filename}`,
    "Content-Security-Policy":
      inline && share && preview === "pdf"
        ? "default-src 'none'; frame-ancestors 'self'; base-uri 'none'"
        : "default-src 'none'; sandbox",
    ETag: '"' + row.etag + '"',
  });
  if (category === "media") headers.set("Cache-Control", cacheControl(policy(s.env)));
  if (share && preview === "pdf") headers.set("X-Frame-Options", "SAMEORIGIN");
  const etag = headers.get("ETag");
  const matched = req.headers
    .get("if-none-match")
    ?.split(",")
    .some((tag) => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag);
  const requested = req.headers.get("range");
  const ifRange = req.headers.get("if-range");
  const range = requested && (!ifRange || ifRange === etag) ? byteRange(requested, row.size) : undefined;
  const head = req.method === "HEAD";
  const obj = head || matched || range === null ? await s.head(key) : await s.get(key, range);
  if (!obj || obj.etag !== row.etag || obj.size !== row.size)
    throw new StorageError(404, "not_found", "文件不存在。");
  if (matched) return new Response(null, { status: 304, headers });
  if (range === null) {
    headers.set("Content-Range", "bytes */" + row.size);
    return new Response(null, { status: 416, headers });
  }
  if (range)
    headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${row.size}`);
  headers.set("Content-Length", String(range?.length ?? row.size));
  return new Response(head ? null : (obj as R2ObjectBody).body, { status: range ? 206 : 200, headers });
}
