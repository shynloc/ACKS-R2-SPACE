import type { ShareStatus } from "../../shared/src/shares";
import { decodeSharePath } from "../../shared/src/sharePath";
import { StorageError, now } from "./storage/core";

export type Row = {
  id: string;
  slug: string | null;
  guidance: string | null;
  kind: "file" | "folder";
  member_id?: string;
  object_key: string;
  password_hash: string | null;
  expires_at: number | null;
  status: string;
  access_count: number;
  download_count: number;
  allow_download: number;
  note: string;
  unlock_version: string;
  created_at: number;
  updated_at: number;
  name: string;
  size: number;
  content_type: string | null;
  etag: string;
};
// M3 permitted duplicate links. Only the newest M3 record per key is authoritative,
// even when expired/revoked. Never fall back to a previous, less restrictive policy.
export const select = `SELECT s.*,p.slug,p.guidance,x.allow_download,x.download_count,x.note,x.unlock_version,
 o.name, CASE WHEN s.kind='folder' THEN (SELECT coalesce(sum(f.size),0) FROM share_members m JOIN objects f ON f.key=m.object_key WHERE m.share_id=s.id) ELSE o.size END AS size,o.content_type,o.etag FROM shares s JOIN share_options x ON x.share_id=s.id
 LEFT JOIN share_pages p ON p.share_id=s.id JOIN objects o ON o.key=s.object_key WHERE o.category='files' AND ((s.kind='file' AND o.is_folder=0) OR (s.kind='folder' AND o.is_folder=1 AND s.prefix=s.object_key))
 AND s.rowid=(SELECT latest.rowid FROM shares latest JOIN share_options opt ON opt.share_id=latest.id
 WHERE latest.kind=s.kind AND latest.object_key=s.object_key
 ORDER BY latest.created_at DESC,latest.rowid DESC LIMIT 1)`;
export const missing = () => new StorageError(404, "share_not_found", "分享链接不存在或已删除。");
export function status(row: Row): ShareStatus {
  if (row.status !== "active") return "revoked";
  return row.expires_at !== null && row.expires_at <= now() ? "expired" : "active";
}
const legacyId = /^[0-9a-f]{48}$/;
export async function lookup(env: Env, id: string) {
  if (!legacyId.test(id)) throw missing();
  const row = await env.DB.prepare(select + " AND s.id=?")
    .bind(id)
    .first<Row>();
  if (!row?.object_key.startsWith(env.FILES_PREFIX)) throw missing();
  return row;
}
export async function resolvePath(env: Env, encoded: string) {
  const relative = decodeSharePath(encoded);
  if (!relative) return null;
  // Prefer an actual filename. A bare old token still works when no such path is shared.
  const row = await env.DB.prepare(select + " AND s.object_key=?")
    .bind(env.FILES_PREFIX + relative + (encoded.endsWith("/") ? "/" : ""))
    .first<Row>();
  if (row || encoded.endsWith("/") || !legacyId.test(relative)) return row;
  const legacy = await env.DB.prepare(select + " AND s.id=?")
    .bind(relative)
    .first<Row>();
  return legacy?.object_key.startsWith(env.FILES_PREFIX) ? legacy : null;
}
export function active(row: Row | null) {
  if (!row) throw missing();
  if (status(row) === "revoked") throw new StorageError(410, "share_revoked", "分享已被撤销。");
  if (status(row) === "expired") throw new StorageError(410, "share_expired", "分享已过期。");
  return row;
}

const encoder = new TextEncoder();
// Domain-separated HMACs. The random ID salts each password. Verification uses
// Web Crypto rather than string equality. No password or cookie is stored in cleartext.
export async function mac(env: Env, parts: string[], signature?: string) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
    throw new StorageError(503, "unavailable", "服务暂不可用。");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  const data = encoder.encode(JSON.stringify(["share-v1", ...parts]));
  if (signature !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(signature)) return false;
    return crypto.subtle.verify(
      "HMAC",
      key,
      Uint8Array.from(signature.match(/../g)!, (n) => parseInt(n, 16)),
      data,
    );
  }
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, data)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// Resolve selected members from the live index, never from a client-supplied object key.
export async function sharedMembers(env: Env, folder: Row, entry?: string) {
  const { results } = await env.DB.prepare(
    `SELECT m.id AS member_id,o.key AS object_key,o.name,o.content_type,o.etag,o.size
     FROM share_members m JOIN objects o ON o.key=m.object_key
     WHERE m.share_id=? AND o.parent_prefix=? AND o.category='files' AND o.is_folder=0
     AND (? IS NULL OR m.id=?) ORDER BY o.name`,
  )
    .bind(folder.id, folder.object_key, entry ?? null, entry ?? null)
    .all<Pick<Row, "member_id" | "object_key" | "name" | "content_type" | "etag" | "size">>();
  return results.map((m) => ({ ...folder, ...m, kind: "file" as const }));
}

export async function htmlTarget(env: Env, row: Row, entry: string | null) {
  if (row.kind === "folder") return entry ? (await sharedMembers(env, row, entry))[0] : undefined;
  return entry === null ? row : undefined;
}
