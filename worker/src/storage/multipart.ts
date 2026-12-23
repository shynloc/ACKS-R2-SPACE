import { MCP_CHUNK_BYTES, R2_PART_BYTES } from "../../../shared/src/index";
import { Storage, StorageError, now } from "./core";

type Transport = "binary" | "base64";
export type NativeSession = {
  id: string;
  object_key: string;
  total_size: number;
  received_bytes: number;
  chunk_count: number;
  provider_id: string;
  transport: Transport;
  part_bytes: number;
  chunk_bytes: number;
  parts: string;
};

export async function beginNative(
  s: Storage,
  insert: D1PreparedStatement,
  id: string,
  key: string,
  type: string,
  size: number,
  transport: Transport,
  hashes?: string[],
) {
  if (hashes && (transport !== "binary" || hashes.length !== Math.ceil(size / R2_PART_BYTES)))
    throw new StorageError(400, "invalid_manifest", "Provide one digest per binary part.");
  const upload = await s.beginMultipart(key, type);
  const bytes = transport === "binary" ? R2_PART_BYTES : MCP_CHUNK_BYTES;
  try {
    await s.db.batch([
      insert,
      s.db
        .prepare(
          "INSERT INTO r2_multipart(session_id,provider_id,transport,part_bytes,chunk_bytes) VALUES (?,?,?,?,?)",
        )
        .bind(id, upload.uploadId, transport, R2_PART_BYTES, bytes),
      ...(hashes
        ? [
            s.db
              .prepare("INSERT INTO upload_manifests(session_id,hashes) VALUES (?,?)")
              .bind(id, JSON.stringify(hashes)),
          ]
        : []),
    ]);
  } catch (e) {
    await upload.abort().catch(() => {});
    throw e;
  }
  return { chunk_bytes: bytes, max_chunks: Math.ceil(size / bytes), transport, part_bytes: R2_PART_BYTES };
}

function provider(s: Storage, row: NativeSession) {
  return s.env.BUCKET.resumeMultipartUpload(row.object_key, row.provider_id);
}
function slot(s: Storage, row: NativeSession, i: number) {
  return s.zones.system + "uploads/" + row.id + "/buffer-" + i;
}
function partList(row: NativeSession): R2UploadedPart[] {
  return JSON.parse(row.parts);
}

// Small MCP messages are coalesced into one R2 part at a time. Reuse at
// most 15 staging keys per session. Browser parts go straight to R2.
export async function appendNative(s: Storage, row: NativeSession, bytes: Uint8Array) {
  s.checkSize(row.total_size);
  const remaining = row.total_size - row.received_bytes;
  const expected = Math.min(remaining, row.chunk_bytes);
  if (!remaining || bytes.byteLength !== expected)
    throw new StorageError(400, "invalid_chunk_size", "Expected " + expected + " bytes in this chunk.");
  const received = row.received_bytes + bytes.length;
  const within = row.received_bytes % row.part_bytes;
  const index = within / row.chunk_bytes;
  const parts = partList(row);
  const writingPart = received === row.total_size || received % row.part_bytes === 0;
  if (writingPart) {
    let block = bytes;
    if (index > 0) {
      block = new Uint8Array(within + bytes.length);
      for (let i = 0; i < index; i++) {
        const temp = await s.get(slot(s, row, i));
        if (!temp || temp.size !== row.chunk_bytes)
          throw new StorageError(409, "missing_chunk", "Abort and restart the upload.");
        block.set(new Uint8Array(await temp.arrayBuffer()), i * row.chunk_bytes);
      }
      block.set(bytes, within);
    }
    const { partNumber, etag } = await s.writePart(provider(s, row), parts.length + 1, block);
    parts.push({ partNumber, etag });
  } else {
    await s.put(slot(s, row, index), bytes, "application/octet-stream");
  }
  await s.db.batch([
    ...(writingPart
      ? [
          s.db
            .prepare("UPDATE r2_multipart SET parts=? WHERE session_id=?")
            .bind(JSON.stringify(parts), row.id),
        ]
      : []),
    s.db
      .prepare(
        "UPDATE upload_sessions SET " +
          (row.chunk_count === 0 ? "status='uploading'," : "") +
          "chunk_count=chunk_count+1,received_bytes=?,updated_at=? WHERE id=?",
      )
      .bind(received, now(), row.id),
  ]);
  return { next_index: row.chunk_count + 1, received_bytes: received };
}

export async function completeNative(s: Storage, row: NativeSession) {
  const parts = partList(row);
  if (parts.length !== Math.ceil(row.total_size / row.part_bytes))
    throw new StorageError(409, "upload_incomplete", "Missing R2 parts.");
  return s.completeMultipart(provider(s, row), parts);
}

export async function clearNative(s: Storage, row: NativeSession, cancel: boolean) {
  if (cancel) await provider(s, row).abort();
  if (row.transport === "base64")
    await s.remove(Array.from({ length: row.part_bytes / row.chunk_bytes - 1 }, (_, i) => slot(s, row, i)));
}
