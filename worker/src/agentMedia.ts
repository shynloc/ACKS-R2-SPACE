import { z } from "zod";
import { Hono } from "hono";
import { abort, chunk, init, progress } from "./storage/uploads";
import { MIB, R2_PART_BYTES } from "../../shared/src/storage";
import { fingerprint, randomToken } from "./access";
import { objectLinks, policy } from "./media";
import { checkName, now, Storage, StorageError } from "./storage/core";
import { createFolder, writeFile } from "./storage/objects";

const imageFields = {
  filename: z.string().min(1).max(255),
  folder: z.string().max(512).optional(),
  content_type: z.enum(["image/jpeg", "image/png"]),
  size_bytes: z
    .int()
    .min(1)
    .max(20 * MIB),
  conflict: z.enum(["rename", "reject"]).optional(),
  expires_in: z.int().min(30).max(600).optional(),
};
const image = z.strictObject(imageFields);
export const prepareFields = {
  ...image.partial().shape,
  items: z.array(image).min(1).max(20).optional(),
};
type Input = z.infer<typeof image>;
type Grant = { object_key: string; content_type: string; size_bytes: number; expires_at: number };

function checkPolicy(s: Storage, size: number) {
  const p = policy(s.env);
  if (!p.agentEnabled)
    throw new StorageError(403, "agent_upload_disabled", "Image PUT uploads are disabled.");
  s.checkSize(size);
  if (size > p.uploadMiB * MIB)
    throw new StorageError(413, "upload_too_large", "Exceeds the agent image limit.");
}

async function ensureFolder(s: Storage, prefix: string) {
  const row = await s.db.prepare("SELECT is_folder FROM objects WHERE key=?").bind(prefix).first();
  if (!row) await createFolder(s, prefix);
}

async function prepareOne(s: Storage, grant: string, input: Input, known: Set<string>) {
  const { filename, content_type, size_bytes } = input;
  checkPolicy(s, size_bytes);
  checkName(filename);
  if (!(content_type === "image/jpeg" ? /\.jpe?g$/i : /\.png$/i).test(filename))
    throw new StorageError(400, "invalid_extension", "Use a matching .jpg, .jpeg or .png filename.");
  const parts = input.folder ? input.folder.replace(/\/$/, "").split("/") : [];
  if (parts.length > 8) throw new StorageError(400, "folder_depth", "Use at most eight relative folders.");
  parts.forEach(checkName);
  let prefix = s.zones.media;
  s.file([prefix.slice(0, -1), ...parts, filename].join("/"));
  for (const part of parts) {
    prefix += part + "/";
    if (!known.has(prefix)) {
      await ensureFolder(s, prefix);
      known.add(prefix);
    }
  }
  const id = crypto.randomUUID();
  const secret = randomToken("put_");
  const hash = await fingerprint(s.env, secret);
  const ttl = Math.min(input.expires_in ?? 600, policy(s.env).uploadSeconds);
  const expires = now() + ttl;
  // Reserve against both live objects and other in-flight grants. A regular web
  // upload may still win later, hence create-only checks at both D1 and R2.
  for (let i = 0; i < 2; i++) {
    const key = prefix + (i ? filename.replace(/(\.[^.]+)$/, "-" + id + "$1") : filename);
    if (s.file(key) !== "media") throw new StorageError(400, "invalid_key", "Choose a media path.");
    const result = await s.db
      .prepare(
        `INSERT OR IGNORE INTO agent_media_uploads
      (id,token_hash,grant_hash,object_key,content_type,size_bytes,expires_at)
      SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM objects WHERE key IN (?,?))`,
      )
      .bind(id, hash, grant, key, content_type, size_bytes, expires, key, key + "/")
      .run();
    if (result.meta.changes)
      return {
        upload_id: id,
        method: "PUT",
        upload_url: s.env.PUBLIC_BASE_URL + "/api/agent/uploads/" + id,
        headers: { Authorization: "Bearer " + secret, "Content-Type": content_type },
        key,
        expires_in: ttl,
        expires_at: expires,
        single_use: true,
      };
    if (input.conflict === "reject") break;
  }
  throw new StorageError(409, "file_exists", "Name in use. Choose another filename.");
}

export async function prepare(s: Storage, grant: string, input: z.infer<z.ZodObject<typeof prepareFields>>) {
  const { items, ...one } = input;
  if (items && Object.keys(one).length)
    throw new StorageError(400, "invalid_request", "Use items or one image.");
  await s.db.prepare("DELETE FROM agent_media_uploads WHERE expires_at<=?").bind(now()).run();
  const known = new Set<string>();
  if (!items) return prepareOne(s, grant, image.parse(one), known);
  const result = [];
  for (const entry of items) {
    try {
      result.push(await prepareOne(s, grant, entry, known));
    } catch (e) {
      result.push({
        error: e instanceof StorageError ? { code: e.code, hint: e.message } : { code: "prepare_failed" },
      });
    }
  }
  return { items: result };
}

// Validate the container before persisting untrusted bytes. No pixel decoding
// or allocation based on dimensions supplied by the client.
function validImage(bytes: Uint8Array, type: string) {
  const n = bytes.length;
  const v = new DataView(bytes.buffer, bytes.byteOffset, n);
  if (type === "image/png") {
    if (
      n < 57 ||
      v.getUint32(0) !== 0x89504e47 ||
      v.getUint32(4) !== 0x0d0a1a0a ||
      v.getUint32(8) !== 13 ||
      v.getUint32(12) !== 0x49484452 ||
      !v.getUint32(16) ||
      !v.getUint32(20)
    )
      return false;
    let data = false;
    for (let i = 33; i + 12 <= n;) {
      const len = v.getUint32(i),
        tag = v.getUint32(i + 4);
      if (tag === 0x49444154 && len > 0) data = true;
      if (tag === 0x49454e44) return data && len === 0 && i + 12 === n;
      i += 12 + len;
    }
    return false;
  }
  if (n < 32 || v.getUint16(0) !== 0xffd8 || v.getUint16(n - 2) !== 0xffd9) return false;
  let frame = false;
  for (let i = 2; i + 4 < n;) {
    if (bytes[i++] !== 255) return false;
    while (bytes[i] === 255) i++;
    if (i + 3 >= n) return false;
    const marker = bytes[i++],
      len = v.getUint16(i);
    if (len < 2 || i + len > n - 2) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker))
      frame = len >= 11 && !!v.getUint16(i + 3) && !!v.getUint16(i + 5);
    if (marker === 0xda) return frame && len >= 8 && i + len < n - 2;
    i += len;
  }
  return false;
}

async function readBytes(req: Request, size: number) {
  const length = req.headers.get("content-length");
  const mismatch = () => new StorageError(400, "size_mismatch", "Send the declared byte count.");
  if (!req.body || (length !== null && Number(length) !== size)) throw mismatch();
  const reader = req.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) {
      await reader.cancel();
      throw mismatch();
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== bytes.length) throw mismatch();
  return bytes;
}

async function readImage(req: Request, row: Grant) {
  if (
    req.headers.get("content-type")?.toLowerCase() !== row.content_type ||
    req.headers.has("content-encoding")
  )
    throw new StorageError(415, "wrong_type", "Send the declared image type as raw bytes.");
  const bytes = await readBytes(req, row.size_bytes);
  if (!validImage(bytes, row.content_type))
    throw new StorageError(415, "invalid_image", "Expected JPEG or PNG image bytes.");
  return bytes;
}

const live = `(EXISTS(SELECT 1 FROM pats WHERE token_hash=grant_hash AND revoked=0)
    OR EXISTS(SELECT 1 FROM oauth_tokens WHERE access_token_hash=grant_hash AND revoked=0
      AND access_expires_at>unixepoch() AND scope='mcp'))`;

export const agentMedia = new Hono<{ Bindings: Env }>();
agentMedia.put("/api/agent/uploads/:id", async (c) => {
  const id = c.req.param("id");
  const secret = c.req.header("authorization")?.match(/^Bearer (put_[a-f0-9]{64})$/)?.[1];
  const denied = () =>
    new StorageError(
      401,
      "invalid_upload",
      "Grant missing, expired, revoked or already used. Prepare a new upload.",
    );
  if (!secret || !z.uuid().safeParse(id).success) throw denied();
  const s = new Storage(c.env);
  const hash = await fingerprint(s.env, secret);
  const row = await s.db
    .prepare(
      `UPDATE agent_media_uploads SET consumed=1
    WHERE id=? AND token_hash=? AND consumed=0 AND expires_at>unixepoch() AND ${live}
    RETURNING object_key,content_type,size_bytes,expires_at`,
    )
    .bind(id, hash)
    .first<Grant>();
  if (!row) throw denied();
  try {
    checkPolicy(s, row.size_bytes);
    if (s.file(row.object_key) !== "media") throw denied();
    const bytes = await readImage(c.req.raw, row);
    const key = row.object_key;
    const item = await writeFile(
      s,
      key,
      row.content_type,
      async () => {
        if (
          !(await s.db
            .prepare(`SELECT 1 FROM agent_media_uploads WHERE id=? AND expires_at>unixepoch() AND ${live}`)
            .bind(id)
            .first())
        )
          throw denied();
        return s.putNew(key, bytes, row.content_type);
      },
      undefined,
      true,
    );
    return c.json(
      { ok: true, key, filename: item.name, etag: item.etag, ...(await objectLinks(s, key, item)) },
      201,
    );
  } finally {
    await Promise.all([
      s.db.prepare("DELETE FROM agent_media_uploads WHERE id=?").bind(id).run(),
      s.flushUsage(),
    ]);
  }
});

// Use the same native R2 multipart implementation as the browser. Only MCP can
// open, renew or finalize a session. A leaked part credential cannot publish it.
export async function prepareVideo(
  s: Storage,
  grant: string,
  key: string,
  type: string,
  size: number,
  resumeId?: string,
) {
  if (!policy(s.env).agentEnabled)
    throw new StorageError(403, "agent_upload_disabled", "Binary PUT uploads are disabled.");
  const supported =
    (type === "video/mp4" && /\.mp4$/i.test(key)) ||
    (type === "video/quicktime" && /\.mov$/i.test(key)) ||
    (type === "video/webm" && /\.webm$/i.test(key));
  if (!size || s.file(key) !== "media" || !supported)
    throw new StorageError(
      400,
      "invalid_video",
      "Provide a media MP4, MOV or WebM key, matching MIME type and total_size.",
    );
  s.checkSize(size);
  const id = resumeId ?? (await init(s, key, type, size, "binary")).upload_id;
  try {
    return await s.lock(id, async () => {
      const session = await progress(s, id);
      const until = Math.min(session.expires_at, now() + policy(s.env).uploadSeconds);
      const secret = randomToken("part_");
      const hash = await fingerprint(s.env, secret);
      const result = await s.db
        .prepare(
          `INSERT INTO agent_media_parts(session_id,token_hash,grant_hash,expires_at)
        SELECT id,?,?,? FROM upload_sessions WHERE id=? AND object_key=? AND content_type=? AND total_size=?
        AND status IN ('pending','uploading') AND (?=0 OR EXISTS(SELECT 1 FROM agent_media_parts WHERE session_id=?))
        ON CONFLICT(session_id) DO UPDATE SET token_hash=excluded.token_hash,grant_hash=excluded.grant_hash,expires_at=excluded.expires_at`,
        )
        .bind(hash, grant, until, id, key, type, size, Number(!!resumeId), id)
        .run();
      if (!result.meta.changes)
        throw new StorageError(409, "upload_mismatch", "Use the same agent upload ID, name, type and size.");
      return {
        ...session,
        upload_id: id,
        key,
        transport: "binary",
        chunk_bytes: R2_PART_BYTES,
        max_chunks: Math.ceil(size / R2_PART_BYTES),
        method: "PUT",
        part_url_template: s.env.PUBLIC_BASE_URL + "/api/agent/uploads/" + id + "/parts/{index}",
        headers: { Authorization: "Bearer " + secret, "Content-Type": "application/octet-stream" },
        grant_expires_at: until,
      };
    });
  } catch (e) {
    if (!resumeId)
      await abort(s, id).catch(() => {
        /* maintenance reclaims expired sessions */
      });
    throw e;
  }
}

agentMedia.put("/api/agent/uploads/:id/parts/:index", async (c) => {
  const id = c.req.param("id"),
    index = Number(c.req.param("index"));
  const secret = c.req.header("authorization")?.match(/^Bearer (part_[a-f0-9]{64})$/)?.[1];
  const denied = () =>
    new StorageError(
      401,
      "invalid_part_grant",
      "Expired or invalid. Renew through upload_init with resume_id.",
    );
  if (!secret || !policy(c.env).agentEnabled) throw denied();
  const s = new Storage(c.env);
  const hash = await fingerprint(c.env, secret);
  const query = s.db
    .prepare(
      `SELECT u.total_size,u.content_type,u.chunk_count FROM agent_media_parts a JOIN upload_sessions u
    ON a.session_id=u.id WHERE a.session_id=? AND a.token_hash=? AND a.expires_at>unixepoch()
    AND u.category='media' AND u.status IN ('pending','uploading') AND ${live}`,
    )
    .bind(id, hash);
  const row = await query.first<{ total_size: number; content_type: string; chunk_count: number }>();
  if (!row) throw denied();
  const size = Math.min(R2_PART_BYTES, row.total_size - index * R2_PART_BYTES);
  if (index !== row.chunk_count || size <= 0)
    throw new StorageError(409, "chunk_out_of_order", "Expected index " + row.chunk_count);
  if (c.req.header("content-type") !== "application/octet-stream" || c.req.header("content-encoding"))
    throw new StorageError(415, "wrong_type", "Send raw application/octet-stream parts.");
  const bytes = await readBytes(c.req.raw, size);
  if (
    !index &&
    (size < 12 ||
      (row.content_type === "video/webm"
        ? new DataView(bytes.buffer).getUint32(0) !== 0x1a45dfa3
        : String.fromCharCode(...bytes.subarray(4, 8)) !== "ftyp"))
  )
    throw new StorageError(415, "invalid_video", "Expected an ISO media or WebM header.");
  if (!(await query.first())) throw denied();
  try {
    return c.json({ ok: true, ...(await chunk(s, id, index, bytes)) });
  } finally {
    await s.flushUsage();
  }
});
