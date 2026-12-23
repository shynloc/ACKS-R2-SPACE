import { partDigest, type ResumableUpload } from "../../../shared/src/index";
import { now, Storage, StorageError } from "./core";

const pending = `SELECT s.id AS upload_id,s.object_key AS key,s.category,s.total_size,s.received_bytes,
s.chunk_count AS next_index,s.expires_at,m.chunk_bytes
FROM upload_sessions s JOIN r2_multipart m ON s.id=m.session_id JOIN upload_manifests h ON h.session_id=s.id
WHERE s.status IN ('pending','uploading') AND s.expires_at>? AND m.transport='binary'`;

export async function resumable(s: Storage) {
  const { results } = await s.db
    .prepare(pending + " ORDER BY s.created_at DESC,s.id LIMIT 100")
    .bind(now())
    .all<ResumableUpload>();
  return results;
}

function mismatch(): never {
  throw new StorageError(409, "file_mismatch", "文件内容不匹配。请重新选择原文件，已上传的分片会保留。");
}

export async function resume(s: Storage, id: string, key: string, size: number, hashes: string[]) {
  const row = await s.db
    .prepare(pending + " AND s.id=? AND s.object_key=? AND s.total_size=? AND h.hashes=?")
    .bind(now(), id, key, size, JSON.stringify(hashes))
    .first<ResumableUpload>();
  if (!row) {
    const active = await s.db
      .prepare(pending + " AND s.id=?")
      .bind(now(), id)
      .first();
    if (!active) throw new StorageError(410, "upload_closed", "会话已结束或过期，请重新上传。");
    mismatch();
  }
  s.checkSize(row.total_size);
  return row;
}

// Compare each part with the original manifest before it reaches R2, even
// when a different tab sends a stale request after the initial comparison.
export async function verifyPart(s: Storage, id: string, index: number, bytes: Uint8Array) {
  const row = await s.db
    .prepare("SELECT json_extract(hashes,?) AS hash FROM upload_manifests WHERE session_id=?")
    .bind("$[" + index + "]", id)
    .first<{ hash: string | null }>();
  if (!row) return;
  const data =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;
  if (!row.hash || (await partDigest(data, crypto.subtle)) !== row.hash) mismatch();
}
