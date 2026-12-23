import {
  type Row,
  select,
  missing,
  status,
  lookup,
  resolvePath,
  active,
  mac,
  sharedMembers,
  htmlTarget,
} from "./shareAccess";
import { isHtml, readable, withinLimit, readDocument, type Source } from "./documents";
import { readerFailure, pageUrl, outputFormat, stable, resolveLink, reader } from "./reader";
import type { SiteBrand } from "../../shared/src/setup";
import { encodeSharePath } from "../../shared/src/sharePath";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { Share, SharedFile } from "../../shared/src/shares";
import { Storage, StorageError, now } from "./storage/core";
import { serve, previewType } from "./storage/serve";

type Bindings = { Bindings: Env; Variables: { brand: SiteBrand } };
const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (n) => n.toString(16).padStart(2, "0")).join("");
const password = z.string().min(1).max(128);
const fields = z.strictObject({
  password: password.nullable().optional(),
  expiresAt: z.int().min(0).max(253402300799).nullable().optional(),
  expiresInDays: z.union([z.literal(1), z.literal(7), z.literal(30)]).optional(),
  allowDownload: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
  guidance: z.string().trim().max(1200).optional(),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{2,59}$/)
    .refine((v) => !/^[a-f0-9]{20}$/.test(v))
    .nullable()
    .optional(),
});
export const shareFields = fields.shape;
export const memberSelection = z
  .array(z.strictObject({ key: z.string().max(1024), etag: z.string().min(1).max(256) }))
  .min(1)
  .max(40);
const patch = fields.extend({
  members: memberSelection.optional(),
  status: z.enum(["active", "revoked"]).optional(),
});
const create = fields.extend({ members: memberSelection.optional(), key: z.string().min(1).max(1024) });
function expiry(data: z.infer<typeof fields>, fallback: number | null) {
  if (data.expiresInDays !== undefined) {
    if (data.expiresAt !== undefined) throw new StorageError(400, "invalid_expiry", "请选择一种有效期。");
    return now() + 86400 * data.expiresInDays;
  }
  return data.expiresAt === undefined ? fallback : data.expiresAt;
}
function safeFile(row: Row): SharedFile {
  const contentType =
    row.kind === "folder" ? "inode/directory" : row.content_type || "application/octet-stream";
  const preview = previewType(row.name, contentType);
  return {
    kind: row.kind,
    name: row.name,
    size: row.size,
    contentType,
    preview,
    canPreview: !!preview,
    requiresPassword: !!row.password_hash,
    allowDownload: !!row.allow_download,
    expiresAt: row.expires_at,
  };
}
function admin(env: Env, row: Row): Share {
  return {
    ...safeFile(row),
    id: row.id,
    ...(row.kind === "file" && readable(row.name) && withinLimit(row)
      ? {
          pageUrl: pageUrl(env, row),
          stableUrl: env.PUBLIC_BASE_URL + "/p/" + stable(row.id),
          slug: row.slug || undefined,
          guidance: row.guidance || undefined,
        }
      : {}),
    key: row.object_key,
    url: env.PUBLIC_BASE_URL + "/s/" + encodeSharePath(row.object_key.slice(env.FILES_PREFIX.length)),
    status: status(row),
    accessCount: row.access_count,
    downloadCount: row.download_count,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
const apiPrefix = "/api/public/shares/";
const cookieName = (id: string) => "share_access_" + id;
function grant(c: Context<Bindings>, id: string, value: string, end: number) {
  setCookie(c, cookieName(id), value, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: Math.max(0, end - now()),
  });
}
async function unlocked(c: Context<Bindings>, row: Row) {
  if (!row.password_hash) return true;
  const current = getCookie(c, cookieName(row.id));
  const value = current ?? getCookie(c, "share_access");
  if (!value) return false;
  const [end, signature] = value.split(".");
  if (!signature || !/^\d+$/.test(end) || Number(end) <= now()) return false;
  if ((await mac(c.env, ["cookie", row.id, row.unlock_version, end], signature)) !== true) return false;
  // Browsers only send an M3 path-scoped cookie when revisiting the original ID.
  // Promote a verified legacy grant without extending its signed expiration.
  if (!current) grant(c, row.id, value, Number(end));
  return true;
}
const limit = bodyLimit({
  maxSize: 64 * 1024,
  onError: () => {
    throw new StorageError(413, "request_too_large", "请求过大。");
  },
});
export const shares = new Hono<Bindings>();

// A fresh explicit selection replaces all grants in the same transaction.
// The ETag check and the writes run under the same storage lock as relocations.
async function memberStatements(
  env: Env,
  id: string,
  key: string,
  members?: z.infer<typeof memberSelection>,
) {
  if (!members) return [];
  if (!key.endsWith("/")) throw new StorageError(400, "not_folder", "仅文件夹可调整共享清单。");
  const json = JSON.stringify(members);
  const verified = await env.DB.prepare(
    `SELECT count(DISTINCT o.key) AS n FROM json_each(?) j JOIN objects o
  ON o.key=json_extract(j.value,'$.key') AND o.etag=json_extract(j.value,'$.etag')
  WHERE o.is_folder=0 AND o.category='files' AND o.parent_prefix=?`,
  )
    .bind(json, key)
    .first<number>("n");
  if (verified !== members.length)
    throw new StorageError(409, "selection_changed", "仅可勾选此目录中未发生更改的文件，请刷新后重试。");
  return [
    env.DB.prepare("DELETE FROM share_members WHERE share_id=?").bind(id),
    env.DB.prepare(
      `INSERT INTO share_members(id,share_id,object_key)
 SELECT lower(hex(randomblob(16))),?,json_extract(value,'$.key') FROM json_each(?)`,
    ).bind(id, json),
  ];
}
shares.get("/api/shares/inspect", async (c) => {
  const s = new Storage(c.env);
  const key = c.req.query("key") ?? "";
  if (s.file(key) !== "files") throw missing();
  const item = await s.db
    .prepare("SELECT key AS object_key,name,size,etag FROM objects WHERE key=? AND is_folder=0")
    .bind(key)
    .first<Source>();
  if (!item) throw missing();
  try {
    const doc = await readDocument(s, item);
    return c.json({ characters: doc.text.length, sections: doc.outline.length, warnings: doc.warnings });
  } finally {
    await s.flushUsage();
  }
});
shares.get("/api/shares/:id/members", async (c) => {
  const share = await lookup(c.env, c.req.param("id"));
  if (share.kind !== "folder") throw missing();
  const { results } = await c.env.DB.prepare("SELECT object_key FROM share_members WHERE share_id=?")
    .bind(share.id)
    .all<{ object_key: string }>();
  return c.json({ keys: results.map((m) => m.object_key) });
});

async function pageSettings(env: Env, id: string, key: string, data: z.infer<typeof patch>) {
  if (data.slug === undefined && data.guidance === undefined) return [];
  if (!readable(key)) throw new StorageError(400, "unsupported_page", "此类型不支持阅读链接。");
  if (
    data.slug &&
    (await env.DB.prepare("SELECT 1 FROM share_pages WHERE slug=? AND share_id<>?")
      .bind(data.slug, id)
      .first())
  )
    throw new StorageError(409, "slug_taken", "短链已被占用，请换一个。");
  return [
    env.DB.prepare(
      `INSERT INTO share_pages(share_id,slug,guidance) VALUES(?,?,?)
 ON CONFLICT(share_id) DO UPDATE SET slug=CASE WHEN ? THEN excluded.slug ELSE slug END,guidance=CASE WHEN ? THEN excluded.guidance ELSE guidance END`,
    ).bind(
      id,
      data.slug ?? null,
      data.guidance ?? "",
      Number(data.slug !== undefined),
      Number(data.guidance !== undefined),
    ),
  ];
}

async function updateShare(env: Env, row: Row, data: z.infer<typeof patch>) {
  const id = row.id;
  const hash =
    data.password === undefined
      ? row.password_hash
      : data.password
        ? await mac(env, ["password", id, data.password])
        : null;
  const rotate = !!data.members || data.password !== undefined || data.status === "revoked";
  await env.DB.batch([
    env.DB.prepare("UPDATE shares SET status=?,password_hash=?,expires_at=?,updated_at=? WHERE id=?").bind(
      data.status ?? row.status,
      hash,
      expiry(data, row.expires_at),
      now(),
      id,
    ),
    env.DB.prepare("UPDATE share_options SET allow_download=?,note=?,unlock_version=? WHERE share_id=?").bind(
      Number(data.allowDownload ?? row.allow_download),
      data.note ?? row.note,
      rotate ? token() : row.unlock_version,
      id,
    ),
    env.DB.prepare("DELETE FROM reader_cache WHERE share_id=?").bind(id),
    ...(await pageSettings(env, id, row.object_key, data)),
    ...(await memberStatements(env, id, row.object_key, data.members)),
  ]);
}

shares.post("/api/shares", limit, async (c) => {
  const data = create.parse(await c.req.json());
  const env = c.env,
    s = new Storage(env);
  const folder = data.key.endsWith("/");
  if (s.category(data.key) !== "files" || folder !== !!data.members)
    throw new StorageError(400, "invalid_target", "只可分享文档区的文件，分享文件夹时请明确选择文件。");
  return s.lock("objects", async () => {
    if (
      !(await s.db
        .prepare("SELECT 1 FROM objects WHERE key=? AND category='files' AND is_folder=?")
        .bind(data.key, Number(folder))
        .first())
    )
      throw missing();
    if (
      c.req.header("if-match") &&
      !(await s.db
        .prepare("SELECT 1 FROM objects WHERE key=? AND etag=?")
        .bind(data.key, c.req.header("if-match"))
        .first())
    )
      throw new StorageError(412, "file_changed", "文件已更新，请重新检查。");
    // Serialize the existence check and insert with relocations/deletes.
    const existing = await s.db
      .prepare(select + " AND s.object_key=?")
      .bind(data.key)
      .first<Row>();
    if (existing) {
      if (folder) throw new StorageError(409, "existing_share", "已有文件夹分享，请先管理现有链接。");
      if (c.req.header("if-none-match") === "*")
        return c.json({ ok: false, code: "existing_share", hint: "保留现有分享" }, 412);
      await updateShare(env, existing, data);
      return c.json({ ok: true, share: admin(env, await lookup(env, existing.id)) });
    }
    const id = token();
    const hash = data.password ? await mac(env, ["password", id, data.password]) : null;
    await s.db.batch([
      s.db
        .prepare(
          `INSERT INTO shares(id,kind,object_key,prefix,password_hash,expires_at,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,'active',?,?)`,
        )
        .bind(
          id,
          folder ? "folder" : "file",
          data.key,
          folder ? data.key : null,
          hash,
          expiry(data, null),
          now(),
          now(),
        ),
      s.db
        .prepare("INSERT INTO share_options(share_id,allow_download,note,unlock_version) VALUES(?,?,?,?)")
        .bind(id, Number(data.allowDownload ?? true), data.note ?? "", token()),
      ...(await pageSettings(env, id, data.key, data)),
      ...(await memberStatements(env, id, data.key, data.members)),
    ]);
    return c.json({ ok: true, share: admin(env, await lookup(env, id)) }, 201);
  });
});

shares.get("/api/shares", async (c) => {
  const filter = z.enum(["all", "active", "inactive"]).default("all").parse(c.req.query("status"));
  const keyword = z.string().max(256).default("").parse(c.req.query("keyword"));
  const { results } = await c.env.DB.prepare(
    select + " AND instr(lower(o.name),lower(?))>0 ORDER BY s.created_at DESC,s.rowid DESC",
  )
    .bind(keyword)
    .all<Row>();
  const items = results
    .filter(
      (r) =>
        r.object_key.startsWith(c.env.FILES_PREFIX) &&
        (filter === "all" || (status(r) === "active") === (filter === "active")),
    )
    .map((row) => admin(c.env, row));
  return c.json({ ok: true, items });
});

shares.patch("/api/shares/:id", limit, async (c) => {
  const env = c.env,
    id = c.req.param("id"),
    data = patch.parse(await c.req.json());
  return new Storage(env).lock("objects", async () => {
    const row = await lookup(env, id);
    await updateShare(env, row, data);
    return c.json({ ok: true, share: admin(env, await lookup(env, id)) });
  });
});
shares.delete("/api/shares/:id", async (c) => {
  const id = c.req.param("id");
  await new Storage(c.env).lock("objects", async () => {
    const row = await lookup(c.env, id);
    // Retire historical duplicates too: deleting the winner must never unmask them.
    await c.env.DB.prepare(
      "DELETE FROM shares WHERE object_key=? AND id IN (SELECT share_id FROM share_options)",
    )
      .bind(row.object_key)
      .run();
  });
  return c.json({ ok: true });
});

shares.on("GET", ["/s/*", "/p/*"], async (c) => {
  const url = new URL(c.req.url);
  const row = await resolveLink(c.env, url);
  const short = url.pathname.startsWith("/p/");
  const info = url.searchParams.get("info") === "1";
  const format = outputFormat(url, c.req.header("accept"));
  try {
    if (short && info && row && format === "html")
      return c.redirect(
        "/s/" + encodeSharePath(row.object_key.slice(c.env.FILES_PREFIX.length)) + "?info=1",
        303,
      );
    if (short || (!info && format !== "html")) {
      const item = active(row);
      if (!readable(item.name) && item.kind === "file") throw missing();
      return reader(c.env, c.req.raw, item, await unlocked(c, item));
    }
    if (row && !info && status(row) === "active") {
      const target = await htmlTarget(c.env, row, url.searchParams.get("entry"));
      if (target && isHtml(target.name) && withinLimit(target))
        return reader(c.env, c.req.raw, row, await unlocked(c, row));
    }
  } catch (error) {
    if (error instanceof StorageError && format === "html") return readerFailure(c.req.raw, error);
    throw error;
  }
  if (!c.env.ASSETS) return c.notFound();
  const asset = await c.env.ASSETS.fetch(new Request(new URL("/", url), { method: c.req.method }));
  // Keep the visitor UI for missing files but send a real HTTP 404 for stale paths.
  return new Response(asset.body, { status: row ? asset.status : 404, headers: asset.headers });
});

shares.post("/api/public/shares/*", limit, async (c) => {
  const path = new URL(c.req.url).pathname.slice(apiPrefix.length);
  if (!path.endsWith("/verify")) throw missing();
  const row = active(
    await resolvePath(c.env, path.slice(0, -"/verify".length) + (c.req.query("folder") === "1" ? "/" : "")),
  );
  if (!row.password_hash) return c.json({ ok: true });
  const source = await mac(c.env, ["attempt", row.id, c.req.header("cf-connecting-ip") || "local"]);
  const db = c.env.DB;
  const time = now();
  await db.prepare("DELETE FROM login_attempts WHERE expires_at<=?").bind(time).run();
  const tries = await db
    .prepare(
      `INSERT INTO login_attempts(source,attempts,expires_at) VALUES(?,1,?)
 ON CONFLICT(source) DO UPDATE SET attempts=login_attempts.attempts+1 RETURNING attempts`,
    )
    .bind(source, time + 600)
    .first<{ attempts: number }>();
  if (!tries || tries.attempts > 8) {
    c.header("Retry-After", "600");
    throw new StorageError(429, "rate_limited", "尝试过于频繁，请稍后再试。");
  }
  const data = z.strictObject({ password }).parse(await c.req.json());
  if ((await mac(c.env, ["password", row.id, data.password], row.password_hash)) !== true)
    throw new StorageError(403, "wrong_password", "提取码不正确，请重试。");
  await db.prepare("DELETE FROM login_attempts WHERE source=?").bind(source).run();
  const end = Math.min(time + 3600, row.expires_at ?? Infinity);
  const signature = await mac(c.env, ["cookie", row.id, row.unlock_version, String(end)]);
  grant(c, row.id, end + "." + signature, end);
  return c.json({ ok: true });
});

shares.get("/api/public/shares/*", async (c) => {
  const path = new URL(c.req.url).pathname.slice(apiPrefix.length);
  // A document can itself be named "content". An exact path takes precedence;
  // the UI explicitly requests metadata in that ambiguous case.
  const content = path.endsWith("/content") && c.req.query("meta") !== "1";
  const exact = await resolvePath(c.env, path);
  if (!content || exact) {
    const row = active(exact);
    const allowed = await unlocked(c, row);
    if (row.kind === "folder" && allowed) {
      const entry = c.req.query("entry");
      const files = await sharedMembers(c.env, row, entry);
      if (entry !== undefined) {
        const file = files.find((item) => item.member_id === entry);
        if (!file) throw missing();
        return shareContent(c, file);
      }
      return c.json({
        ok: true,
        ...safeFile(row),
        brand: c.var.brand,
        unlocked: true,
        members: files.map((file) => ({
          ...safeFile(file),
          entry: file.member_id,
          htmlPreview: isHtml(file.name) && withinLimit(file),
        })),
      });
    }
    if (c.req.query("entry") !== undefined)
      throw new StorageError(403, "password_required", "请先解锁分享。");
    return c.json({
      ok: true,
      ...safeFile(row),
      stableUrl:
        isHtml(row.name) && withinLimit(row) ? c.env.PUBLIC_BASE_URL + "/p/" + stable(row.id) : undefined,
      htmlPreview: isHtml(row.name) && withinLimit(row),
      brand: c.var.brand,
      unlocked: allowed,
    });
  }
  const row = active(await resolvePath(c.env, path.slice(0, -"/content".length)));
  if (row.kind !== "file") throw missing();
  if (!(await unlocked(c, row))) throw new StorageError(403, "password_required", "请先输入提取码。");
  return shareContent(c, row);
});

async function shareContent(c: Context<Bindings>, row: Row) {
  if (c.req.query("preview") === "html" && c.req.query("download") !== "1") {
    if (!isHtml(row.name)) throw missing();
    const path = row.member_id
      ? row.object_key.slice(0, row.object_key.lastIndexOf("/") + 1)
      : row.object_key;
    return c.redirect(
      "/s/" +
        encodeSharePath(path.slice(c.env.FILES_PREFIX.length)) +
        (row.member_id ? "?entry=" + row.member_id : ""),
      303,
    );
  }
  const download = c.req.query("download") === "1" || !safeFile(row).canPreview;
  if (download && !row.allow_download) throw new StorageError(403, "download_disabled", "分享者未开放下载。");
  const s = new Storage(c.env);
  try {
    const response = await serve(s, row.object_key, c.req.raw, { etag: row.etag, download });
    if (!download && safeFile(row).preview === "pdf") c.header("X-Frame-Options", "SAMEORIGIN");
    // Do not count HEAD, conditional hits, errors or subsequent playback ranges.
    if (
      c.req.method === "GET" &&
      (response.status === 200 || response.headers.get("Content-Range")?.startsWith("bytes 0-"))
    ) {
      const sql = download
        ? "UPDATE share_options SET download_count=download_count+1 WHERE share_id=?"
        : "UPDATE shares SET access_count=access_count+1 WHERE id=?";
      await s.db.prepare(sql).bind(row.id).run();
    }
    return response;
  } finally {
    await s.flushUsage();
  }
}
