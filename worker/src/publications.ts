import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { mac } from "./shareAccess";
import { now, Storage, StorageError } from "./storage/core";
import { byteRange } from "./storage/serve";

const idSchema = z.string().regex(/^web-[0-9a-f]{32}$/);
const key = z.string().min(1).max(1024);
const rev = z.int().positive();
const controls = {
  password: z.string().min(1).max(128).nullable().optional(),
  expiresAt: z.int().min(0).max(253402300799).nullable().optional(),
  expiresInDays: z.union([z.literal(1), z.literal(7), z.literal(30)]).optional(),
};
const origin = z
  .string()
  .max(256)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "https:" && u.origin === v && !v.includes("*");
    } catch {
      return false;
    }
  });
export const publishFields = {
  renderMode: z.enum(["document", "interactive", "download"]).optional(),
  projectId: idSchema.optional(),
  expectedRevision: rev.optional(),
  assets: z
    .array(z.strictObject({ key, etag: z.string().min(1).max(256) }))
    .max(199)
    .optional(),
  entryEtag: z.string().min(1).max(256).optional(),
  externalOrigins: z.array(origin).max(16).optional(),
};
export const publicationEdit = { expectedRevision: rev.optional(), rollbackTo: z.uuid().optional() };
const publishSchema = z.strictObject({
  ...controls,
  ...publishFields,
  key,
  allowDownload: z.literal(true).optional(),
  restore: z.literal(true).optional(),
  renderMode: z.enum(["interactive", "download"]),
});
const changeSchema = z.strictObject({
  ...controls,
  ...publicationEdit,
  status: z.enum(["active", "revoked"]).optional(),
});
type Project = {
  id: string;
  source: string;
  mode: string;
  current: string;
  password_hash: string | null;
  expires_at: number | null;
  active: number;
  revision: number;
  updated: number;
};
type Asset = { object: string; etag: string; size: number; path: string; source: string; original: string };
type Version = { version: string; entry: string; manifest: string; origins: string; created: number };
function fail(status: number, hint: string): never {
  throw new StorageError(status, "publication_error", hint);
}
function fixedOrigin(env: Env) {
  const base = env.PUBLISH_ORIGIN;
  if (!base || !origin.safeParse(base).success || [env.PUBLIC_BASE_URL, env.PREVIEW_BASE_URL].includes(base))
    return "";
  return base;
}
function domain(env: Env) {
  const d = env.PUBLISH_DOMAIN?.toLowerCase();
  if (!d || d.length > 210 || !/^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(d)) return "";
  return d;
}
function url(env: Env, id: string) {
  if (fixedOrigin(env)) return fixedOrigin(env) + "/" + id + "/";
  const d = domain(env);
  if (!d) fail(409, "请先配置独立发布域名 PUBLISH_ORIGIN 或 PUBLISH_DOMAIN。");
  const target = "https://" + id + "." + d;
  if ([env.PUBLIC_BASE_URL, env.PREVIEW_BASE_URL].includes(target))
    fail(409, "发布域名不得与工作台或预览站相同。");
  return target + "/";
}
function info(env: Env, p: Project) {
  return {
    id: p.id,
    key: p.source,
    renderMode: p.mode,
    url: url(env, p.id),
    stableUrl: url(env, p.id),
    revision: p.revision,
    version: p.current,
    updatedAt: p.updated,
    requiresPassword: !!p.password_hash,
    expiresAt: p.expires_at,
    status: !p.active ? "revoked" : p.expires_at !== null && p.expires_at <= now() ? "expired" : "active",
  };
}
async function project(env: Env, id: string) {
  return (
    (await env.DB.prepare("SELECT * FROM web_publications WHERE id=?")
      .bind(idSchema.parse(id))
      .first<Project>()) ?? fail(404, "发布项目不存在。")
  );
}
async function access(env: Env, id: string, data: z.infer<typeof controlSchema>, old?: Project) {
  if (data.expiresAt !== undefined && data.expiresInDays) fail(400, "请选择一种有效期");
  const until = data.expiresInDays
    ? now() + 86400 * data.expiresInDays
    : data.expiresAt === undefined
      ? (old?.expires_at ?? null)
      : data.expiresAt;
  const hash =
    data.password === undefined
      ? (old?.password_hash ?? null)
      : data.password
        ? await mac(env, ["web-code", id, data.password])
        : null;
  return { until, hash };
}
const controlSchema = z.object(controls);
async function list(env: Env, id?: string, source?: string) {
  if (!domain(env) && !fixedOrigin(env)) return { enabled: false, items: [] };
  if (!id) {
    const query = env.DB.prepare(
      "SELECT * FROM web_publications" + (source ? " WHERE source=?" : "") + " ORDER BY updated DESC,id",
    );
    const rows = await (source ? query.bind(source) : query).all<Project>();
    return { enabled: true, items: rows.results.map((p) => info(env, p)) };
  }
  const p = await project(env, id);
  const versions = await env.DB.prepare(
    "SELECT version,entry,created,origins,json_array_length(manifest) AS files FROM web_versions WHERE project=? ORDER BY rowid DESC",
  )
    .bind(id)
    .all();
  const current = await env.DB.prepare("SELECT manifest FROM web_versions WHERE project=? AND version=?")
    .bind(id, p.current)
    .first<string>("manifest");
  const entries = JSON.parse(current ?? "[]") as Asset[];
  const latest = await env.DB.prepare(
    "SELECT key,etag,size FROM objects WHERE category='files' AND is_folder=0 AND key IN (SELECT value FROM json_each(?))",
  )
    .bind(JSON.stringify(entries.map((a) => a.source)))
    .all<{ key: string; etag: string; size: number }>();
  return {
    share: info(env, p),
    versions: versions.results,
    files: entries.map((a) => ({ key: a.source, etag: a.original, size: a.size })),
    latest: latest.results,
  };
}
function checkRevision(p: Project, n?: number) {
  if (n !== p.revision) fail(409, "版本已变化，请刷新后核对 expectedRevision。");
}
async function publish(env: Env, input: unknown) {
  const data = publishSchema.parse(input),
    id = data.projectId ?? "web-" + crypto.randomUUID().replaceAll("-", "");
  url(env, id);
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail(503, "实例尚未配置");
  const old = data.projectId ? await project(env, id) : undefined;
  if (
    data.externalOrigins?.some((v) =>
      [env.PUBLIC_BASE_URL, env.PREVIEW_BASE_URL, fixedOrigin(env)].includes(v),
    )
  )
    fail(400, "外部来源不得包含工作台、预览站或发布站。");
  if (data.restore && !old) fail(400, "恢复链接时需要 projectId。");
  if (old) {
    checkRevision(old, data.expectedRevision);
    if (old.mode !== data.renderMode) fail(400, "不同发布模式请新建项目。");
  } else if (data.expectedRevision) fail(400, "更新版本时需要 projectId。");
  const { until, hash } = await access(env, id, data, old);
  const s = new Storage(env),
    root = data.key.slice(0, data.key.lastIndexOf("/") + 1);
  const files = [{ key: data.key, etag: data.entryEtag }, ...(data.assets ?? [])];
  if (data.renderMode === "interactive" && !/\.html?$/i.test(data.key)) fail(400, "请选择 HTML 入口。");
  if (data.renderMode === "download" && (files.length > 1 || data.externalOrigins?.length))
    fail(400, "下载模式仅支持单个文件。");
  if (new Set(files.map((f) => f.key)).size !== files.length) fail(400, "请移除重复资源。");
  for (const f of files) {
    if (s.file(f.key) !== "files" || !f.key.startsWith(root)) fail(400, "资源必须位于入口目录或其子目录。");
    if (
      data.renderMode === "interactive" &&
      /(^|\/)(\.|__space|node_modules\/)|\.(pem|key|pfx)$/i.test(f.key.slice(root.length))
    )
      fail(400, "请排除隐藏文件、保留路径及密钥。");
  }
  const version = crypto.randomUUID(),
    entry = data.key.slice(root.length),
    copied: Asset[] = [];
  const sourceRows = await env.DB.prepare(
    "SELECT key,etag FROM objects WHERE category='files' AND is_folder=0 AND key IN (SELECT value FROM json_each(?))",
  )
    .bind(JSON.stringify(files.map((f) => f.key)))
    .all<{ key: string; etag: string }>();
  const index = new Map(sourceRows.results.map((r) => [r.key, r.etag]));
  for (const f of files)
    if (!index.has(f.key) || (f.etag && f.etag !== index.get(f.key)))
      fail(409, "来源缺失或已变动，请重新选择。");
  let committing = false;
  try {
    for (const f of files) {
      const object = env.SYSTEM_PREFIX + "web/" + id + "/" + version + "/" + copied.length;
      const src = await s.get(f.key);
      if (!src || src.etag !== index.get(f.key)) fail(409, "源文件发生变化，请重新发布。");
      const saved = await s.put(object, src.body, "application/octet-stream");
      copied.push({
        path: f.key.slice(root.length),
        object,
        size: saved.size,
        etag: saved.etag,
        source: f.key,
        original: src.etag,
      });
    }
    const write = old
      ? env.DB.prepare(
          "UPDATE web_publications SET current=?,source=?,password_hash=?,expires_at=?,active=?,revision=revision+1,updated=? WHERE id=? AND revision=?",
        ).bind(version, data.key, hash, until, data.restore ? 1 : old.active, now(), id, old.revision)
      : env.DB.prepare(
          "INSERT INTO web_publications(id,source,mode,current,password_hash,expires_at,updated) VALUES(?,?,?,?,?,?,?)",
        ).bind(id, data.key, data.renderMode, version, hash, until, now());
    const record = env.DB.prepare(
      "INSERT INTO web_versions(project,version,created,entry,manifest,origins) SELECT id,current,?,?,?,? FROM web_publications WHERE id=? AND current=?",
    ).bind(now(), entry, JSON.stringify(copied), JSON.stringify(data.externalOrigins ?? []), id, version);
    committing = true;
    const [out] = await env.DB.batch([write, record]);
    if (!out.meta.changes) {
      committing = false;
      fail(409, "并发发布冲突，请刷新。");
    }
    return { share: info(env, await project(env, id)) };
  } catch (err) {
    // A lost D1 acknowledgement may still mean a committed version.
    if (!committing && copied.length) await s.remove(copied.map((f) => f.object));
    throw err;
  } finally {
    await s.flushUsage();
  }
}
async function change(env: Env, id: string, input: unknown) {
  const p = await project(env, id),
    data = changeSchema.parse(input);
  if (data.status !== "revoked" || Object.keys(data).some((k) => k !== "status"))
    checkRevision(p, data.expectedRevision);
  const { until, hash } = await access(env, id, data, p);
  const v = await env.DB.prepare("SELECT * FROM web_versions WHERE project=? AND version=?")
    .bind(id, data.rollbackTo ?? p.current)
    .first<Version>();
  if (!v) fail(404, "此项目没有该版本。");
  const files = JSON.parse(v.manifest) as Asset[];
  if (data.rollbackTo || data.status === "active")
    for (const a of files) {
      const o = await env.BUCKET.head(a.object);
      if (!o || o.etag !== a.etag) fail(409, "版本文件不完整，保留当前版本。");
    }
  const result = await env.DB.prepare(
    "UPDATE web_publications SET source=?,current=?,password_hash=?,expires_at=?,active=?,updated=?,revision=revision+1 WHERE id=? AND revision=?",
  )
    .bind(
      files[0].source,
      v.version,
      hash,
      until,
      data.status ? Number(data.status === "active") : p.active,
      now(),
      id,
      p.revision,
    )
    .run();
  if (!result.meta.changes) fail(409, "设置已被更新，请刷新。");
  return { share: info(env, await project(env, id)) };
}
export const publications = new Hono<{ Bindings: Env }>();
publications.onError((err, c) => {
  if (err instanceof StorageError)
    return c.json({ ok: false, code: err.code, hint: err.message }, err.status as 400);
  if (err instanceof z.ZodError || err instanceof SyntaxError)
    return c.json(
      {
        ok: false,
        code: "invalid_request",
        hint: err instanceof z.ZodError ? err.issues[0]?.message : "Invalid JSON",
      },
      400,
    );
  return c.json({ ok: false, code: "publish_failed", hint: "发布未确认，请刷新版本记录后重试。" }, 500);
});
const base = "/api/shares/publications";
publications.use(base + "/*", bodyLimit({ maxSize: 400000 }));
publications.get(base, async (c) => c.json(await list(c.env, c.req.query("id"), c.req.query("key"))));
publications.post(base, async (c) => c.json(await publish(c.env, await c.req.json())));
publications.patch(base + "/:id", async (c) =>
  c.json(await change(c.env, c.req.param("id")!, await c.req.json())),
);

const types: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  wasm: "application/wasm",
  json: "application/json",
  webmanifest: "application/manifest+json",
  txt: "text/plain",
  csv: "text/csv",
  xml: "application/xml",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  png: "image/png",
  gif: "image/gif",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  vtt: "text/vtt",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  pdf: "application/pdf",
  zip: "application/zip",
};
const challenge =
  '<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>Space · 解锁</title><style>body{margin:12vh auto;width:min(86%,360px);font:16px system-ui;color-scheme:light dark}button,input{font:inherit;padding:12px;box-sizing:border-box;width:100%;margin:8px 0}</style><form action="/__space" method="post"><h2>Space · 解锁分享</h2><label>提取码 / Access code<input type="password" name="code" maxlength="128" required></label><button>打开 / Open</button></form>';
async function gate(env: Env, p: Project, req: Request, u: URL, headers: Headers) {
  const root = new URL(url(env, p.id)).pathname;
  const prompt = challenge.replace('action="/__space"', 'action="' + root + '__space"');
  const cookie = "__Host-publication-" + p.id,
    [end, sig] = (
      req.headers
        .get("Cookie")
        ?.split(/; */)
        .find((v) => v.startsWith(cookie + "="))
        ?.slice(cookie.length + 1) ?? ""
    ).split(".");
  const grant = (expiry: string) => ["web-grant", p.id, String(p.revision), expiry];
  if (p.password_hash && !(sig && Number(end) > now() && (await mac(env, grant(end), sig)))) {
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
    );
    if (req.method === "POST" && u.pathname === root + "__space") {
      if (
        req.headers.get("origin") !== u.origin ||
        !req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
        !(Number(req.headers.get("content-length") ?? Infinity) <= 2048)
      )
        return new Response(null, { status: 403, headers });
      const limiter = await mac(env, [
        "web-attempt",
        p.id,
        req.headers.get("cf-connecting-ip") ?? "unknown",
        String(Math.floor(now() / 600)),
      ]);
      const attempts = await env.DB.prepare(
        "INSERT INTO login_attempts(source,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(source) DO UPDATE SET attempts=attempts+1 RETURNING attempts",
      )
        .bind(limiter, now() + 600)
        .first<number>("attempts");
      if (!attempts || attempts > 10) return new Response("Too many attempts", { status: 429, headers });
      const code = new URLSearchParams(await req.text()).get("code") ?? "";
      if (!(await mac(env, ["web-code", p.id, code], p.password_hash)))
        return new Response(prompt + "<p>提取码错误 / Incorrect code</p>", { headers, status: 403 });
      await env.DB.prepare("DELETE FROM login_attempts WHERE source=?").bind(limiter).run();
      const expires = String(now() + 3600);
      headers.set(
        "Set-Cookie",
        cookie +
          "=" +
          expires +
          "." +
          (await mac(env, grant(expires))) +
          "; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=3600",
      );
      headers.set("Location", root);
      return new Response(null, { status: 303, headers });
    }
    return new Response(req.method === "HEAD" ? null : prompt, { headers, status: 401 });
  }
}
export async function published(env: Env, req: Request) {
  const u = new URL(req.url),
    id = fixedOrigin(env) ? u.pathname.split("/")[1] : u.hostname.split(".")[0];
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(self)",
  });
  const missing = () => new Response(null, { status: 404, headers });
  if (!(fixedOrigin(env) || domain(env)) || !idSchema.safeParse(id).success) return missing();
  const root = new URL(url(env, id));
  if (root.origin !== u.origin) return missing();
  if (u.pathname === root.pathname.slice(0, -1)) return Response.redirect(root.href, 302);
  if (!u.pathname.startsWith(root.pathname)) return missing();
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return missing();
  const p = await env.DB.prepare(
    "SELECT p.*,v.entry,v.manifest,v.origins FROM web_publications p JOIN web_versions v ON v.project=p.id AND v.version=p.current WHERE p.id=? AND p.active=1 AND (expires_at IS NULL OR expires_at>?)",
  )
    .bind(id, now())
    .first<Project & Version>();
  if (!p) return missing();
  const locked = await gate(env, p, req, u, headers);
  if (locked) return locked;
  if (!["GET", "HEAD"].includes(req.method) || req.headers.get("service-worker")) return missing();
  let path: string;
  try {
    path = u.pathname
      .slice(root.pathname.length)
      .split("/")
      .map((v) => {
        const part = decodeURIComponent(v);
        if (/[\/\\]/.test(part)) throw Error();
        return part;
      })
      .join("/");
  } catch {
    return missing();
  }
  if (!path) path = p.entry;
  else if (path.endsWith("/")) path += "index.html";
  const file = (JSON.parse(p.manifest) as Asset[]).find((f) => f.path === path);
  if (!file) return missing();
  const ext = path.split(".").pop()!.toLowerCase();
  const mime = Object.hasOwn(types, ext) ? types[ext] : "application/octet-stream";
  const hosts = (JSON.parse(p.origins) as string[]).join(" ");
  const local = fixedOrigin(env) ? root.href : "'self'";
  headers.set(
    "Content-Security-Policy",
    `default-src 'none'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; script-src ${local} 'unsafe-inline' 'wasm-unsafe-eval' blob: ${hosts}; style-src ${local} 'unsafe-inline' ${hosts}; img-src ${local} data: blob: ${hosts}; media-src ${local} data: blob: ${hosts}; font-src ${local} data: ${hosts}; connect-src ${local} blob: data: ${hosts}; worker-src blob:; manifest-src 'self'`,
  );
  const download = p.mode === "download";
  headers.set("Content-Type", download ? "application/octet-stream" : mime);
  if (download)
    headers.set(
      "Content-Disposition",
      "attachment; filename*=UTF-8''" +
        encodeURIComponent(path).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16)),
    );
  const tag = '"' + file.etag + '"';
  headers.set("ETag", tag);
  headers.set("Accept-Ranges", "bytes");
  const range = req.headers.get("range"),
    match = req.headers.get("if-range");
  const bytes = range && (!match || match === tag) ? byteRange(range, file.size) : undefined;
  if (bytes === null) {
    headers.set("Content-Range", "bytes */" + file.size);
    return new Response(null, { status: 416, headers });
  }
  const head = req.method === "HEAD";
  const s = new Storage(env);
  try {
    const object = head ? await s.head(file.object) : await s.get(file.object, bytes);
    if (!object || object.etag !== file.etag || object.size !== file.size) return missing();
    if (bytes)
      headers.set("Content-Range", `bytes ${bytes.offset}-${bytes.offset + bytes.length - 1}/${file.size}`);
    headers.set("Content-Length", String(bytes?.length ?? file.size));
    return new Response(head ? null : (object as R2ObjectBody).body, { headers, status: bytes ? 206 : 200 });
  } finally {
    await s.flushUsage();
  }
}

// Only administrators can enumerate source files or inspect an HTML sample.
publications.get(base + "/sources", async (c) => {
  const prefix = c.req.query("folder"),
    query = c.req.query("q")?.trim() ?? "";
  if (prefix && new Storage(c.env).folder(prefix) !== "files") fail(400, "请选择文档区。");
  const rows = await c.env.DB.prepare(
    "SELECT key,etag,size FROM objects WHERE category='files' AND is_folder=0 AND instr(key,?)=1 AND instr(lower(key),lower(?))>0 AND key>? ORDER BY key LIMIT 100",
  )
    .bind(prefix ?? c.env.FILES_PREFIX, query, c.req.query("after") ?? "")
    .all();
  return c.json({ items: rows.results });
});
// Read a bounded sample without parsing or executing the page, including large single-file apps.
export async function inspectHtml(s: Storage, key: string) {
  if (s.file(key) !== "files" || !/\.html?$/i.test(key)) fail(400, "请选择 HTML");
  const obj = await s.get(key, { offset: 0, length: 65536 });
  if (!obj) fail(404, "未找到 HTML。");
  const sample = await obj.text();
  const interactive =
    /<(?:script|canvas|video|audio|form|input|button)\b|\son\w+\s*=|\b(?:WebGL(?:2)?RenderingContext|WebGLRenderer)\b/i.test(
      sample,
    );
  return { interactive, entryEtag: obj.etag, ...(await list(s.env, undefined, key)) };
}
publications.get(base + "/inspect", async (c) => {
  const s = new Storage(c.env);
  try {
    return c.json(await inspectHtml(s, c.req.query("key") ?? ""));
  } finally {
    await s.flushUsage();
  }
});
