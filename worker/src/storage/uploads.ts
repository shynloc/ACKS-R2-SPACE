import { beginNative, appendNative, completeNative, clearNative, type NativeSession } from "./multipart";
import { CHUNK_BYTES, MAX_CHUNKS } from "../../../shared/src/index";
import { Storage, StorageError, now } from "./core";
import { verifyPart } from "./resume";
import { destination, writeFile } from "./objects";

type Session = {
  id: string;
  object_key: string;
  content_type: string;
  status: "pending" | "uploading" | "completed" | "aborted";
  total_size: number | null;
  received_bytes: number;
  chunk_count: number;
  expires_at: number;
} & (NativeSession | { provider_id: null; transport: null });
const selectSession =
  "SELECT u.*,m.provider_id,m.transport,m.part_bytes,m.chunk_bytes,m.parts FROM upload_sessions u LEFT JOIN r2_multipart m ON u.id=m.session_id WHERE u.id=?";
function native(row: Session): row is Session & NativeSession {
  return !!row.provider_id;
}

function tooLarge(): never {
  throw new StorageError(
    413,
    "upload_too_large",
    `Use at most ${MAX_CHUNKS} chunks of ${CHUNK_BYTES} bytes.`,
  );
}

export async function init(
  s: Storage,
  key: string,
  contentType: string,
  size?: number,
  transport: "binary" | "base64" = "base64",
  hashes?: string[],
  preferNative = false,
) {
  const category = s.file(key);
  if (size !== undefined) s.checkSize(size);
  if (hashes && transport !== "binary")
    throw new StorageError(400, "invalid_manifest", "Only binary uploads accept a manifest.");
  if (transport === "binary" && !size)
    throw new StorageError(400, "missing_size", "Provide a positive total_size.");
  await destination(s, key);
  const id = crypto.randomUUID();
  const expires = now() + 86400;
  const insert = s.db
    .prepare(
      `INSERT INTO upload_sessions
    (id,category,object_key,content_type,total_size,status,created_at,updated_at,expires_at)
    VALUES (?,?,?,?,?,'pending',?,?,?)`,
    )
    .bind(id, category, key, contentType, size ?? null, now(), now(), expires);
  if (size && (transport === "binary" || preferNative || size > MAX_CHUNKS * CHUNK_BYTES)) {
    return {
      upload_id: id,
      expires_at: expires,
      ...(await beginNative(s, insert, id, key, contentType, size, transport, hashes)),
    };
  }
  await insert.run();
  return { upload_id: id, chunk_bytes: CHUNK_BYTES, max_chunks: MAX_CHUNKS, expires_at: expires };
}

function part(s: Storage, id: string, index: number) {
  return `${s.zones.system}uploads/${id}/${index}`;
}

async function session(s: Storage, id: string, abort = false) {
  const row = await s.db.prepare(selectSession).bind(id).first<Session>();
  if (!row) throw new StorageError(404, "upload_not_found", "Check upload_id.");
  if (row.status === "completed" || (row.status === "aborted" && !abort)) {
    throw new StorageError(409, "upload_closed", "Start a new upload.");
  }
  if (!abort && row.expires_at <= now()) {
    throw new StorageError(410, "upload_expired", "Abort to remove temporary parts and start again.");
  }
  return row;
}

function decode(data: string, limit: number = CHUNK_BYTES) {
  if (data.length > Math.ceil(limit / 3) * 4) {
    throw new StorageError(
      413,
      "chunk_too_large",
      `Split raw bytes into chunks of at most ${limit} before base64 encoding.`,
    );
  }
  try {
    const binary = atob(data);
    if (!binary.length || btoa(binary) !== data) throw new Error();
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new StorageError(400, "invalid_base64", "Send one non-empty, independently encoded base64 chunk.");
  }
}

export async function progress(s: Storage, id: string) {
  const row = await s.db
    .prepare("SELECT status,chunk_count,received_bytes,total_size,expires_at FROM upload_sessions WHERE id=?")
    .bind(id)
    .first<Session>();
  if (!row || row.expires_at <= now())
    throw new StorageError(404, "upload_not_found", "Session missing or expired.");
  return {
    status: row.status,
    next_index: row.chunk_count,
    received_bytes: row.received_bytes,
    total_size: row.total_size,
    expires_at: row.expires_at,
  };
}

export function chunk(s: Storage, id: string, index: number, data: string | Uint8Array) {
  return s.lock(id, async () => {
    const row = await session(s, id);
    if (index !== row.chunk_count) {
      throw new StorageError(409, "chunk_out_of_order", `Expected index ${row.chunk_count}.`);
    }
    if (native(row)) {
      if ((typeof data === "string") !== (row.transport === "base64"))
        throw new StorageError(400, "invalid_transport", "Use the transport returned by init.");
      if (typeof data !== "string") await verifyPart(s, id, index, data);
      return appendNative(s, row, typeof data === "string" ? decode(data, row.chunk_bytes) : data);
    }
    if (typeof data !== "string")
      throw new StorageError(400, "invalid_transport", "Send base64 for this upload.");
    if (index >= MAX_CHUNKS) tooLarge();
    const bytes = decode(data);
    const received = row.received_bytes + bytes.length;
    s.checkSize(received);
    if (row.total_size !== null && received > row.total_size) {
      throw new StorageError(413, "size_exceeded", "Chunk exceeds the declared total_size.");
    }
    const key = part(s, id, index);
    await s.put(key, bytes, "application/octet-stream");
    try {
      await s.db
        .prepare(
          `UPDATE upload_sessions SET status='uploading',chunk_count=chunk_count+1,
        received_bytes=?,updated_at=? WHERE id=?`,
        )
        .bind(received, now(), id)
        .run();
    } catch (error) {
      await s.remove([key]);
      throw error;
    }
    return { next_index: index + 1, received_bytes: received };
  });
}

function parts(s: Storage, row: Session) {
  return Array.from({ length: row.chunk_count }, (_, i) => part(s, row.id, i));
}

// Feed R2 a known-length stream with backpressure. Only one decoded part is in memory.
async function assemble(s: Storage, row: Session) {
  const { readable, writable } = new FixedLengthStream(row.received_bytes);
  const writer = writable.getWriter();
  async function pump() {
    try {
      for (const key of parts(s, row)) {
        const obj = await s.get(key);
        if (!obj) throw new StorageError(409, "missing_chunk", "Abort and restart the upload.");
        await writer.write(new Uint8Array(await obj.arrayBuffer()));
      }
      await writer.close();
    } catch (error) {
      await writer.abort(error).catch(() => {});
      throw error;
    }
  }
  const [result] = await Promise.all([s.put(row.object_key, readable, row.content_type), pump()]);
  return result;
}

export function finish(s: Storage, id: string) {
  return s.lock(id, async () => {
    const row = await session(s, id);
    if (!row.chunk_count || (row.total_size !== null && row.total_size !== row.received_bytes)) {
      throw new StorageError(409, "upload_incomplete", "Send the remaining chunks before finishing.");
    }
    s.checkSize(row.received_bytes);
    const complete = s.db
      .prepare("UPDATE upload_sessions SET status='completed',updated_at=? WHERE id=?")
      .bind(now(), id);
    const item = await writeFile(
      s,
      row.object_key,
      row.content_type,
      () => (native(row) ? completeNative(s, row) : assemble(s, row)),
      complete,
    );
    if (native(row))
      await s.db
        .prepare("DELETE FROM upload_manifests WHERE session_id=?")
        .bind(id)
        .run()
        .catch(() => console.warn("manifest_cleanup_deferred"));
    // Metadata is committed. Cleanup can safely be retried by the scheduled worker.
    await (native(row) ? clearNative(s, row, false) : s.remove(parts(s, row))).catch(() =>
      console.warn("upload_cleanup_deferred"),
    );
    return item;
  });
}

export function abort(s: Storage, id: string) {
  return s.lock(id, async () => {
    const row = await session(s, id, true);
    if (row.status === "aborted") return { status: "aborted" };
    if (native(row)) await clearNative(s, row, true);
    else await s.remove(parts(s, row));
    await s.db.batch([
      s.db.prepare("UPDATE upload_sessions SET status='aborted',updated_at=? WHERE id=?").bind(now(), id),
      s.db.prepare("DELETE FROM upload_manifests WHERE session_id=?").bind(id),
    ]);
    return { status: "aborted" };
  });
}

// Never list or sweep the bucket. Session locks avoid racing a final chunk or
// commit. Include the one possible orphan written just before a D1 interruption.
export async function cleanExpired(s: Storage) {
  const t = now();
  const rows = await s.db
    .prepare("SELECT id FROM upload_sessions WHERE expires_at<=? ORDER BY expires_at LIMIT 6")
    .bind(t)
    .all<{ id: string }>();
  let cleaned = 0;
  for (const { id } of rows.results) {
    try {
      await s.lock(id, async () => {
        const row = await s.db
          .prepare(selectSession + " AND u.expires_at<=?")
          .bind(id, t)
          .first<Session>();
        if (!row) return;
        if (native(row)) await clearNative(s, row, row.status === "pending" || row.status === "uploading");
        else await s.remove([...parts(s, row), part(s, id, row.chunk_count)]);
        await s.db.prepare("DELETE FROM upload_sessions WHERE id=? AND expires_at<=?").bind(id, t).run();
        cleaned++;
      });
    } catch (e) {
      if (!(e instanceof StorageError && e.code === "busy")) throw e;
    }
  }
  const remaining = await s.db
    .prepare("SELECT count(*) AS count FROM upload_sessions WHERE expires_at<=?")
    .bind(t)
    .first<number>("count");
  return { cleaned, remaining };
}
