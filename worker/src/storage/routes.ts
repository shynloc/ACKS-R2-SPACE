import { adminSession } from "../auth";
import { objectLinks } from "../media";
import { isHtml, extractHtml, staticView } from "../documents";
import { saveHeader, readHeader, resetHeader } from "./ticketHeader";
import { resumable, resume } from "./resume";
import { importUrl } from "../remote";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  TICKET_MAX_BYTES,
  R2_PART_BYTES,
  DIRECT_BYTES,
  objectCategorySchema,
  objectName,
  parentPrefix,
} from "../../../shared/src/index";
import { Storage, StorageError, checkName, invalid } from "./core";
import {
  replaceImage,
  trashItems,
  resolveTrash,
  MAX_TREE,
  createFolder,
  relocate,
  relocateMany,
  removeItems,
  writeFile,
} from "./objects";
import { serve } from "./serve";
import { list, stats } from "./queries";
import { progress, abort, chunk, finish, init, cleanExpired } from "./uploads";

type StorageEnv = { Bindings: Env; Variables: { storage: Storage } };
export const storageRoutes = new Hono<StorageEnv>();
const key = z.string().min(1).max(1024);
const mime = z
  .string()
  .max(200)
  .regex(/^[\w.+-]+\/[\w.+-]+$/)
  .default("application/octet-stream");
const hashes = z
  .array(z.string().regex(/^[0-9a-f]{64}$/))
  .min(1)
  .max(512);
const upload = z.object({ upload_id: z.uuid() });
const query = z.object({
  prefix: key.optional(),
  category: objectCategorySchema.optional(),
  keyword: z.string().trim().max(256).optional(),
  cursor: key.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const withStorage: MiddlewareHandler<StorageEnv> = async (c, next) => {
  const storage = new Storage(c.env);
  c.set("storage", storage);
  try {
    await next();
  } finally {
    await storage.flushUsage();
  }
};

for (const route of [
  "/api/ticket-header",
  "/api/browse",
  "/api/browse/*",
  "/api/trash/*",
  "/api/objects/*",
  "/api/uploads/*",
  "/api/stats",
  "/files/*",
  "/media/*",
]) {
  storageRoutes.use(route, withStorage);
}

storageRoutes.get("/api/ticket-header", async (c) => {
  const body = await readHeader(c.var.storage);
  if (!body) return c.body(null, 204);
  return new Response(body, {
    headers: { "Content-Type": "image/jpeg", "Content-Security-Policy": "default-src 'none'; sandbox" },
  });
});
storageRoutes.put(
  "/api/ticket-header",
  bodyLimit({
    maxSize: TICKET_MAX_BYTES,
    onError: () => {
      throw new StorageError(413, "header_size", "裁剪结果超过 768 KiB。");
    },
  }),
  async (c) => {
    await saveHeader(
      c.var.storage,
      new Uint8Array(await c.req.arrayBuffer()),
      c.req.header("content-type"),
      c.req.query("source"),
      c.req.query("etag"),
    );
    return c.json({ ok: true });
  },
);
storageRoutes.delete("/api/ticket-header", async (c) => {
  await resetHeader(c.var.storage);
  return c.json({ ok: true });
});

const jsonLimit = bodyLimit({
  maxSize: 96 * 1024,
  onError: () => {
    throw new StorageError(413, "body_too_large", "Send a smaller JSON request.");
  },
});
const directLimit = bodyLimit({
  maxSize: DIRECT_BYTES,
  onError: () => {
    throw new StorageError(413, "file_too_large", "Use /api/uploads/init for files over 20 MiB.");
  },
});

// A bounded, globally sorted workspace page. Existing cursor consumers keep
// the stable key order on /objects.
storageRoutes.get("/api/browse", async (c) => {
  const args = query
    .omit({ cursor: true })
    .extend({
      deep: z.literal("1").optional(),
      count: z.literal("1").optional(),
      pin: z.enum(["0", "1"]).optional(),
      starred: z.literal("1").optional(),
      ext: z
        .string()
        .toLowerCase()
        .regex(/^[a-z0-9]{1,16}$/)
        .optional(),
      state: z
        .enum(["active", "expired", "protected", "private", "public", "soon", "revoked", "agent"])
        .optional(),
      since: z.coerce.number().int().nonnegative().optional(),
      minBytes: z.coerce.number().int().nonnegative().optional(),
      maxBytes: z.coerce.number().int().nonnegative().optional(),
      sort: z
        .enum([
          "recent",
          "az",
          "za",
          "large",
          "small",
          "oldest",
          "created",
          "first",
          "type",
          "typeDesc",
          "visits",
          "fewest",
          "published",
        ])
        .default("recent"),
      filter: z
        .enum([
          "all",
          "image",
          "video",
          "gif",
          "html",
          "word",
          "pdf",
          "zip",
          "files",
          "media",
          "book",
          "text",
          "office",
          "document",
        ])
        .default("all"),
      tag: z.string().trim().min(1).max(64).optional(),
      offset: z.coerce.number().int().min(0).max(100000000).default(0),
      home: z.literal("1").optional(),
    })
    .parse(c.req.query());
  const { items, cursor, total } = await list(c.var.storage, args);
  return c.json({ ok: true, items, total, more: !!cursor });
});

storageRoutes.get("/api/trash", async (c) => {
  const offset = z.coerce.number().int().min(0).max(100000000).default(0).parse(c.req.query("offset"));
  const db = c.var.storage.db;
  const [items, summary] = await db.batch([
    db
      .prepare(
        "SELECT id,root,category,deleted_at,count,bytes,json_extract(entries,'$[0].studio') AS studio FROM trash ORDER BY deleted_at DESC,id LIMIT 40 OFFSET ?",
      )
      .bind(offset),
    db.prepare("SELECT count(*) AS total,coalesce(sum(bytes),0) AS bytes FROM trash"),
  ]);
  return c.json({
    ok: true,
    items: items.results,
    ...(summary.results[0] as { total: number; bytes: number }),
  });
});

storageRoutes.post("/api/trash", jsonLimit, async (c) => {
  const { keys } = z
    .object({ keys: z.array(key).min(1).max(MAX_TREE), confirm: z.literal(true) })
    .parse(await c.req.json());
  return c.json({ ok: true, count: await trashItems(c.var.storage, keys) });
});
storageRoutes.post("/api/trash/:action", jsonLimit, async (c) => {
  const action = z.enum(["purge", "restore"]).parse(c.req.param("action"));
  const { id, publish } = z
    .object({ id: z.uuid(), confirm: z.literal(true), publish: z.boolean().optional() })
    .parse(await c.req.json());
  await resolveTrash(c.var.storage, id, action === "purge", !!publish);
  return c.json({ ok: true });
});

storageRoutes.get("/api/objects/link", async (c) => {
  const k = key.parse(c.req.query("key")),
    s = c.var.storage;
  const row = await s.db
    .prepare("SELECT name,size,content_type,etag FROM objects WHERE key=? AND is_folder=0")
    .bind(k)
    .first<{ name: string; size: number; content_type: string | null; etag: string | null }>();
  if (!row || s.file(k) !== "media") throw new StorageError(404, "not_found", "Media not found.");
  return c.json({ ok: true, ...(await objectLinks(s, k, row)) });
});

storageRoutes.get("/api/objects", async (c) => {
  const params = query.parse(c.req.query());
  return c.json({ ok: true, ...(await list(c.var.storage, params)) });
});

storageRoutes.put("/api/objects", directLimit, async (c) => {
  const path = key.parse(c.req.query("key"));
  const type = mime.parse(c.req.header("content-type")?.split(";")[0].trim().toLowerCase());
  const s = c.var.storage;
  const length = c.req.header("content-length");
  if (length) s.checkSize(Number(length));
  const item = await writeFile(
    s,
    path,
    type,
    () => s.put(path, c.req.raw.body, type),
    undefined,
    c.req.header("if-none-match") === "*",
  );
  return c.json({ ok: true, item });
});

storageRoutes.post("/api/objects/import", jsonLimit, async (c) => {
  const data = z.strictObject({ key, url: z.url().max(4096) }).parse(await c.req.json());
  return c.json({ ok: true, item: await importUrl(c.var.storage, data.key, data.url, true) }, 201);
});

storageRoutes.post("/api/objects/folder", jsonLimit, async (c) => {
  const { key: folder } = z.object({ key }).parse(await c.req.json());
  return c.json({ ok: true, item: await createFolder(c.var.storage, folder) }, 201);
});

storageRoutes.post("/api/objects/rename", jsonLimit, async (c) => {
  const { key: from, name } = z.object({ key, name: key }).parse(await c.req.json());
  checkName(name);
  const to = parentPrefix(from) + name + (from.endsWith("/") ? "/" : "");
  return c.json({ ok: true, item: await relocate(c.var.storage, from, to) });
});

storageRoutes.post("/api/objects/move", jsonLimit, async (c) => {
  const {
    key: from,
    target_folder,
    publish,
  } = z.object({ key, target_folder: key, publish: z.boolean().optional() }).parse(await c.req.json());
  if (c.var.storage.folder(target_folder) === "media" && c.var.storage.category(from) === "files" && !publish)
    throw new StorageError(400, "confirm_publish", "移入图床将公开文件，请先确认。");
  const to = target_folder + objectName(from) + (from.endsWith("/") ? "/" : "");
  return c.json({ ok: true, item: await relocate(c.var.storage, from, to) });
});

storageRoutes.post("/api/objects/occupied", jsonLimit, async (c) => {
  const { keys } = z
    .object({ keys: z.array(z.string().min(1).max(1040)).min(1).max(16) })
    .parse(await c.req.json());
  const s = c.var.storage;
  // A numbered suggestion may exceed the R2 byte limit even when the
  // original name fits. Invalid suggestions cannot exist in the index.
  const candidates = keys
    .flatMap((k) => (k.endsWith("/") ? [k] : [k, k + "/"]))
    .filter((k) => new TextEncoder().encode(k).length <= 1024);
  candidates.forEach((k) => s.category(k));
  const matches = await s.db
    .prepare("SELECT key FROM objects WHERE key IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(candidates))
    .all<{ key: string }>();
  return c.json({ ok: true, occupied: matches.results.map((r) => r.key) });
});

storageRoutes.post("/api/objects/tags", jsonLimit, async (c) => {
  const { keys, tags, mode } = z
    .object({
      keys: z.array(key).min(1).max(MAX_TREE),
      mode: z.enum(["add", "remove", "replace"]).default("add"),
      tags: z.array(z.string().trim().min(1).max(64)).max(32),
    })
    .parse(await c.req.json());
  if (!tags.length && mode !== "replace") invalid("Choose tags first");
  const s = c.var.storage;
  keys.forEach((k) => s.category(k));
  return s.lock("objects", async () => {
    const { results } = await s.db
      .prepare("SELECT key,tags FROM objects WHERE key IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(keys))
      .all<{ key: string; tags: string }>();
    if (results.length !== new Set(keys).size)
      throw new StorageError(404, "not_found", "文件列表已变化，请刷新");
    await s.db.batch(
      results.map((row) => {
        const old: string[] = JSON.parse(row.tags);
        const next =
          mode === "remove"
            ? old.filter((t) => !tags.includes(t))
            : [...new Set([...(mode === "replace" ? [] : old), ...tags])];
        if (next.length > 32) throw new StorageError(400, "tag_limit", "每项最多 32 个标签");
        return s.db
          .prepare("UPDATE objects SET tags=?, updated_at=unixepoch() WHERE key=?")
          .bind(JSON.stringify(next), row.key);
      }),
    );
    return c.json({ ok: true });
  });
});

storageRoutes.post("/api/objects/move-many", jsonLimit, async (c) => {
  const { keys, target_folder, publish } = z
    .object({
      keys: z.array(key).min(1).max(MAX_TREE),
      target_folder: key,
      publish: z.boolean().optional(),
    })
    .parse(await c.req.json());
  const storage = c.var.storage;
  const target = storage.folder(target_folder);
  if (target === "media" && !publish && keys.some((k) => storage.category(k) === "files"))
    invalid("Confirm publication before moving private files to media.");
  const plans = [...new Set(keys)].map((from) => ({
    from,
    to: target_folder + objectName(from) + (from.endsWith("/") ? "/" : ""),
  }));
  const moved = await relocateMany(storage, plans);
  return c.json({ ok: true, moved: moved.map((item) => item.key) });
});

storageRoutes.post("/api/objects/delete", jsonLimit, async (c) => {
  const { keys } = z
    .object({ keys: z.array(key).min(1).max(MAX_TREE), confirm: z.literal(true) })
    .parse(await c.req.json());
  return c.json({ ok: true, deleted: await removeItems(c.var.storage, keys) });
});

storageRoutes.post("/api/uploads/cleanup", async (c) =>
  c.json({ ok: true, ...(await cleanExpired(c.var.storage)) }),
);

storageRoutes.post("/api/uploads/init", jsonLimit, async (c) => {
  const data = z
    .object({
      key,
      content_type: mime,
      transport: z.enum(["binary", "base64"]).optional(),
      hashes: hashes.optional(),
      total_size: z.int().nonnegative().optional(),
    })
    .parse(await c.req.json());
  return c.json(
    {
      ok: true,
      ...(await init(
        c.var.storage,
        data.key,
        data.content_type,
        data.total_size,
        data.transport,
        data.hashes,
      )),
    },
    201,
  );
});

storageRoutes.get("/api/uploads/resumable", async (c) =>
  c.json({ ok: true, items: await resumable(c.var.storage) }),
);
storageRoutes.post("/api/uploads/resume", jsonLimit, async (c) => {
  const p = upload.extend({ key, total_size: z.int().positive(), hashes }).parse(await c.req.json());
  return c.json({ ok: true, ...(await resume(c.var.storage, p.upload_id, p.key, p.total_size, p.hashes)) });
});
storageRoutes.get("/api/uploads/status", async (c) => {
  const { upload_id } = upload.parse(c.req.query());
  return c.json({ ok: true, ...(await progress(c.var.storage, upload_id)) });
});
storageRoutes.put(
  "/api/uploads/part",
  bodyLimit({
    maxSize: R2_PART_BYTES,
    onError: () => {
      throw new StorageError(413, "chunk_too_large", "Part exceeds 8 MiB.");
    },
  }),
  async (c) => {
    const { upload_id, index } = upload
      .extend({ index: z.coerce.number().int().nonnegative() })
      .parse(c.req.query());
    return c.json({
      ok: true,
      ...(await chunk(c.var.storage, upload_id, index, new Uint8Array(await c.req.arrayBuffer()))),
    });
  },
);
storageRoutes.post(
  "/api/uploads/chunk",
  bodyLimit({
    maxSize: 768 * 1024,
    onError: () => {
      throw new StorageError(413, "chunk_too_large", "Use the chunk_bytes from init.");
    },
  }),
  async (c) => {
    const data = upload
      .extend({ index: z.int().nonnegative(), base64_data: z.string() })
      .parse(await c.req.json());
    return c.json({
      ok: true,
      ...(await chunk(c.var.storage, data.upload_id, data.index, data.base64_data)),
    });
  },
);

storageRoutes.post("/api/uploads/finish", jsonLimit, async (c) => {
  const { upload_id } = upload.parse(await c.req.json());
  return c.json({ ok: true, item: await finish(c.var.storage, upload_id) });
});

storageRoutes.post("/api/uploads/abort", jsonLimit, async (c) => {
  const { upload_id } = upload.parse(await c.req.json());
  return c.json({ ok: true, ...(await abort(c.var.storage, upload_id)) });
});

storageRoutes.get("/api/stats", async (c) => c.json({ ok: true, ...(await stats(c.var.storage)) }));

for (const category of ["files", "media"] as const) {
  storageRoutes.get(`/${category}/*`, (c) => {
    const s = c.var.storage;
    const tail = new URL(c.req.url).pathname.slice(category.length + 2);
    let path: string;
    try {
      path = decodeURIComponent(tail);
    } catch {
      invalid("Invalid URL encoding.");
    }
    return serve(s, s.zones[category] + path, c.req.raw, undefined, async () => !!(await adminSession(c)));
  });
}

// These endpoints stay behind the normal administrator session and origin checks.
storageRoutes.post("/api/browse/star", jsonLimit, async (c) => {
  const { key: path, starred } = z.strictObject({ key, starred: z.boolean() }).parse(await c.req.json());
  const s = c.var.storage;
  s.category(path);
  await s.lock("objects", async () => {
    if (starred) {
      const result = await s.db
        .prepare(
          "INSERT INTO favorites(object_key,starred_at) SELECT key,unixepoch() FROM objects WHERE key=? ON CONFLICT(object_key) DO UPDATE SET starred_at=excluded.starred_at",
        )
        .bind(path)
        .run();
      if (!result.meta.changes) throw new StorageError(404, "not_found", "文件已移除。");
    } else await s.db.prepare("DELETE FROM favorites WHERE object_key=?").bind(path).run();
  });
  return c.json({ ok: true });
});
storageRoutes.get("/api/browse/activity", async (c) => {
  const { results } = await c.var.storage.db
    .prepare(
      "SELECT share_id,day,views,downloads,last_event FROM share_daily WHERE day>=date('now','-29 days') ORDER BY last_event DESC",
    )
    .all();
  return c.json({ rows: results, today: new Date().toISOString().slice(0, 10) });
});
storageRoutes.get("/api/browse/cover", async (c) => {
  const s = c.var.storage,
    path = key.parse(c.req.query("key"));
  if (s.file(path) !== "files" || !isHtml(path))
    throw new StorageError(400, "invalid_target", "请选择 HTML 文件。");
  const row = await s.db
    .prepare("SELECT name,size,etag FROM objects WHERE key=? AND category='files' AND is_folder=0")
    .bind(path)
    .first<{ name: string; size: number; etag: string }>();
  if (!row || row.etag !== c.req.query("etag")) throw new StorageError(404, "not_found", "文件已更改。");
  // Never fetch a multi-megabyte inline image just to fill a card.
  const partial = row.size > 384 * 1024;
  const obj = await s.get(path, partial ? { offset: 0, length: 65536 } : undefined);
  if (!obj || obj.etag !== row.etag) throw new StorageError(404, "not_found", "找不到原文件。");
  const html = await obj.text(),
    parsed = extractHtml(html);
  const title = (
    parsed.title ||
    parsed.markdown.match(/^# (.+)/m)?.[1] ||
    row.name.replace(/\.html?$/i, "")
  ).slice(0, 160);
  const layout = partial ? "" : staticView(html).join("");
  return c.json({ title, layout, hasText: partial ? null : !!parsed.text.trim() });
});

const studio = "/api/objects/studio";
storageRoutes.get(studio, async (c) => {
  const path = key.parse(c.req.query("key")),
    s = c.var.storage;
  if (s.file(path) !== "media") invalid("Media only.");
  const { results } = await s.db
    .prepare(
      `SELECT id,bytes,deleted_at FROM trash WHERE root=? AND category='media'
 AND json_extract(entries,'$[0].studio')=1 ORDER BY deleted_at DESC,rowid DESC LIMIT 40`,
    )
    .bind(path)
    .all();
  return c.json({ items: results });
});
for (const method of ["PUT", "POST"] as const) {
  storageRoutes.on(method, studio, method === "PUT" ? directLimit : jsonLimit, async (c) => {
    const path = key.parse(c.req.query("key"));
    const match = c.req.header("if-match")?.match(/^"([^"]+)"$/);
    if (!match || c.req.header("x-confirm-replace") !== "1")
      throw new StorageError(428, "studio_confirm", "替换需要确认原图版本。");
    const input =
      method === "PUT"
        ? { type: c.req.header("content-type") || "", bytes: new Uint8Array(await c.req.arrayBuffer()) }
        : z.strictObject({ version: z.uuid() }).parse(await c.req.json());
    const item = await replaceImage(c.var.storage, path, match[1], input);
    return c.json({ ok: true, item });
  });
}
