// A logical workspace backup, never a raw SQL restore. SQL identifiers below
// are fixed by this program. Object names are not used as filesystem paths.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { instanceSchema } from "../../shared/src/setup.ts";

const block = 8 * 1024 * 1024;
const natural = z.int().nonnegative();
const flag = z.union([z.literal(0), z.literal(1)]);
const str = z.string();
const nullable = str.nullable();
const key = str.min(1).max(1024);
const checksum = str.regex(/^[0-9a-f]{64}$/);
const projectId = str.regex(/^web-[a-f0-9]{32}$/);
const tables = {
  web_publications: z.strictObject({
    id: projectId,
    source: key,
    mode: z.enum(["interactive", "download"]),
    current: z.uuid(),
    password_hash: checksum.nullable(),
    expires_at: natural.nullable(),
    active: flag,
    revision: natural,
    updated: natural,
  }),
  web_versions: z.strictObject({
    project: projectId,
    version: z.uuid(),
    created: natural,
    entry: key,
    manifest: str,
    origins: str,
  }),
  objects: z.strictObject({
    key,
    category: z.enum(["files", "media"]),
    name: str,
    parent_prefix: str,
    content_type: nullable,
    size: natural,
    etag: nullable,
    tags: str,
    notes: nullable,
    is_folder: flag,
    created_at: natural,
    updated_at: natural,
  }),
  shares: z.strictObject({
    id: str,
    object_key: nullable,
    prefix: nullable,
    kind: z.enum(["file", "folder"]),
    password_hash: nullable,
    expires_at: natural.nullable(),
    status: z.enum(["active", "disabled", "revoked"]),
    access_count: natural,
    created_at: natural,
    updated_at: natural,
  }),
  share_options: z.strictObject({
    share_id: str,
    allow_download: flag,
    download_count: natural,
    note: str,
    unlock_version: str,
  }),
  favorites: z.strictObject({ object_key: key, starred_at: natural }),
  share_daily: z.strictObject({
    share_id: str,
    day: str.regex(/^\d{4}-\d{2}-\d{2}$/),
    views: natural,
    downloads: natural,
    last_event: natural,
  }),
  share_pages: z.strictObject({ share_id: str, slug: str.nullable(), guidance: str }),
  share_members: z.strictObject({ id: str, share_id: str, object_key: key }),
  usage_monthly: z.strictObject({
    month: str.regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    class_a_ops: natural,
    class_b_ops: natural,
    storage_bytes: natural,
    files_bytes: natural,
    media_bytes: natural,
    updated_at: natural,
  }),
};
const names = Object.keys(tables);
const archive = z.strictObject({
  format: z.literal("acks-r2-space/1"),
  created: str,
  source: checksum,
  config: instanceSchema,
  rows: z.strictObject(
    Object.fromEntries(
      names.map((n) => [
        n,
        ["share_pages", "share_daily", "favorites", "web_publications", "web_versions"].includes(n)
          ? z.array(tables[n]).default([])
          : z.array(tables[n]),
      ]),
    ),
  ),
  files: z.array(z.strictObject({ key, sha256: checksum })),
});
export const sha = (value) => createHash("sha256").update(value).digest("hex");
const payload = (dir, key) => join(dir, "objects", sha(key));
const fail = (reason) => {
  throw Error(reason);
};
const assets = z
  .array(
    z.strictObject({
      path: key,
      object: key,
      size: natural,
      etag: str.min(1),
      source: key,
      original: str.min(1),
    }),
  )
  .min(1)
  .max(200);
function released(rows) {
  return (rows.web_versions ?? []).flatMap((v) =>
    assets
      .parse(JSON.parse(v.manifest))
      .map((a) => ({ key: a.object, etag: a.etag, size: a.size, category: "system" })),
  );
}
const binaryFiles = (rows) => [...rows.objects.filter((x) => !x.is_folder), ...released(rows)];

function validate(data) {
  const { config, rows, files } = archive.parse(data);
  function unique(items, field) {
    const result = new Map(items.map((x) => [x[field], x]));
    if (result.size !== items.length) fail("Duplicate record in backup");
    return result;
  }
  const objects = unique(rows.objects, "key"),
    links = unique(rows.shares, "id");
  const blobs = unique(files, "key");
  const projects = unique(rows.web_publications, "id");
  for (const p of projects.values())
    if (!rows.web_versions.some((v) => v.project === p.id && v.version === p.current))
      fail("Missing active publication version");
  for (const v of rows.web_versions) {
    if (!projects.has(v.project)) fail("Unknown publication");
    const entries = assets.parse(JSON.parse(v.manifest));
    if (entries[0].path !== v.entry) fail("Invalid publication entry");
    unique(entries, "path");
    z.array(
      str.max(256).refine((o) => o.startsWith("https://") && new URL(o).origin === o && !o.includes("*")),
    )
      .max(16)
      .parse(JSON.parse(v.origins));
    entries.forEach((a, i) => {
      if (
        a.object !== config.systemPrefix + "web/" + v.project + "/" + v.version + "/" + i ||
        !blobs.has(a.object)
      )
        fail("Bad release asset");
    });
  }
  unique(rows.favorites, "object_key");
  for (const f of rows.favorites) if (!objects.has(f.object_key)) fail("Unknown favorite");
  for (const d of rows.share_daily) if (!links.has(d.share_id)) fail("Unknown share statistics");
  unique(rows.share_pages, "share_id");
  for (const p of rows.share_pages) if (!links.has(p.share_id)) fail("Unknown page");
  unique(rows.share_options, "share_id");
  unique(rows.share_members, "id");
  unique(rows.usage_monthly, "month");
  for (const o of rows.objects) {
    const root = o.category === "files" ? config.filesPrefix : config.mediaPrefix;
    const base = o.key.replace(/\/$/, "");
    const parent = base.slice(0, base.lastIndexOf("/") + 1);
    if (
      !o.key.startsWith(root) ||
      o.key === root ||
      Buffer.byteLength(o.key) > 1024 ||
      base.split("/").some((n) => !n.trim() || n === "." || n === ".." || /[\\\x00-\x1f\x7f]/.test(n)) ||
      o.parent_prefix !== parent ||
      (parent !== root && !objects.get(parent)?.is_folder) ||
      o.name !== base.slice(parent.length) ||
      Boolean(o.is_folder) !== o.key.endsWith("/") ||
      (objects.has(base) && objects.has(base + "/")) ||
      (!o.is_folder && (!o.etag || !blobs.has(o.key))) ||
      (o.content_type && !/^[\w.+-]+\/[\w.+-]+$/.test(o.content_type))
    )
      fail("Invalid object metadata");
    z.array(z.string()).parse(JSON.parse(o.tags));
  }
  if (blobs.size !== binaryFiles(rows).length) fail("Backup file count mismatch");
  for (const link of links.values()) {
    const target = objects.get(link.object_key);
    if (
      !target ||
      target.category !== "files" ||
      !!target.is_folder !== (link.kind === "folder") ||
      (target.is_folder && link.prefix !== target.key)
    )
      fail("Invalid share target");
  }
  for (const item of rows.share_options) if (!links.has(item.share_id)) fail("Unknown share");
  for (const member of rows.share_members) {
    const folder = links.get(member.share_id),
      file = objects.get(member.object_key);
    if (
      !folder ||
      folder.kind !== "folder" ||
      !file ||
      file.is_folder ||
      file.category !== "files" ||
      file.parent_prefix !== folder.object_key
    )
      fail("Invalid folder grant");
  }
  return { config, rows, files };
}
async function readRows(db, name) {
  if (
    ["share_pages", "share_daily", "favorites", "web_publications", "web_versions"].includes(name) &&
    !(await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").bind(name).first())
  )
    return [];
  const cols = Object.keys(tables[name].shape).join(",");
  const filter =
    name === "objects"
      ? "category IN ('files','media')"
      : name === "shares"
        ? "id IN (SELECT share_id FROM share_options)"
        : "1";
  const rows = [];
  let cursor = 0;
  for (;;) {
    const page = await db
      .prepare(
        "SELECT rowid AS cursor," +
          cols +
          " FROM " +
          name +
          " WHERE " +
          filter +
          " AND rowid>? ORDER BY rowid LIMIT 200",
      )
      .bind(cursor)
      .all();
    for (const row of page.results) {
      cursor = row.cursor;
      delete row.cursor;
      rows.push(row);
    }
    if (page.results.length < 200) return rows;
  }
}
export async function snapshot(db) {
  const saved = await db.prepare("SELECT config FROM instance_settings WHERE id=1").first();
  if (!saved) fail("Workspace setup required");
  const config = instanceSchema.parse(JSON.parse(saved.config));
  const rows = {};
  for (const name of names) rows[name] = await readRows(db, name);
  return { config, rows };
}

function stable({ config, rows }) {
  // Downloads, previews and the usage meter may change independently of data.
  return sha(
    JSON.stringify({
      config,
      objects: rows.objects,
      links: rows.shares.map(({ access_count, ...r }) => r),
      options: rows.share_options.map(({ download_count, ...r }) => r),
      members: rows.share_members,
      ...(rows.web_publications?.length
        ? { projects: rows.web_publications, versions: rows.web_versions }
        : {}),
      ...(rows.favorites.length ? { favorites: rows.favorites } : {}),
      ...(rows.share_pages.length ? { pages: rows.share_pages } : {}),
    }),
  );
}
async function readObject(bucket, o, file) {
  const hash = createHash("sha256");
  let offset = 0;
  do {
    const length = Math.min(block, o.size - offset);
    const part = await bucket.get(o.key, length ? { range: { offset, length } } : undefined);
    if (!part || part.etag !== o.etag || part.size !== o.size) fail("R2 version differs from metadata");
    const bytes = Buffer.from(await part.arrayBuffer());
    if (bytes.length !== length) fail("Incomplete R2 read");
    if (file) await file.writeFile(bytes);
    hash.update(bytes);
    offset += length;
  } while (offset < o.size);
  return hash.digest("hex");
}

export async function backup({ DB, BUCKET }, dir, source) {
  const out = resolve(dir);
  await mkdir(out, { mode: 0o700 });
  await mkdir(join(out, "objects"), { mode: 0o700 });
  const state = await snapshot(DB);
  const files = [];
  for (const obj of binaryFiles(state.rows)) {
    const file = await open(payload(out, obj.key), "wx", 0o600);
    try {
      files.push({ key: obj.key, sha256: await readObject(BUCKET, obj, file) });
    } finally {
      await file.close();
    }
  }
  if (stable(state) !== stable(await snapshot(DB)))
    fail("Workspace changed during copy. Retry with writes paused");
  const data = { format: "acks-r2-space/1", created: new Date().toISOString(), source, ...state, files };
  validate(data);
  const text = JSON.stringify(data);
  const digest = sha(text);
  await writeFile(join(out, "manifest.partial"), text, { flag: "wx", mode: 0o600 });
  await writeFile(join(out, "manifest.sha256"), digest + "\n", { flag: "wx", mode: 0o600 });
  await rename(join(out, "manifest.partial"), join(out, "manifest.json"));
  return verify(out, digest);
}
async function regular(file) {
  const info = await lstat(file);
  if (!info.isFile()) fail("Expected a regular file");
  return info;
}
export async function verify(dir, expected) {
  const out = resolve(dir);
  if (!(await lstat(out)).isDirectory() || !(await lstat(join(out, "objects"))).isDirectory())
    fail("Invalid archive directory");
  const manifest = join(out, "manifest.json"),
    record = join(out, "manifest.sha256");
  await regular(manifest);
  await regular(record);
  const text = await readFile(manifest, "utf8"),
    digest = sha(text);
  if (digest !== (await readFile(record, "utf8")).trim() || (expected !== undefined && digest !== expected))
    fail("Manifest checksum mismatch");
  const data = JSON.parse(text);
  const { config, rows, files } = validate(data);
  const index = new Map(binaryFiles(rows).map((r) => [r.key, r]));
  let bytes = 0;
  for (const { key, sha256 } of files) {
    const path = payload(out, key);
    const info = await regular(path);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (info.size !== index.get(key).size || hash.digest("hex") !== sha256) fail("Object checksum mismatch");
    bytes += info.size;
  }
  const summary = {
    digest,
    files: files.length,
    bytes,
    folders: rows.objects.filter((o) => o.is_folder).length,
    ...(rows.web_publications.length
      ? { publications: rows.web_publications.length, versions: rows.web_versions.length }
      : {}),
    shares: rows.shares.length,
    protected: rows.shares.filter((s) => s.password_hash).length,
    media: rows.objects.filter((o) => o.category === "media" && !o.is_folder).length,
  };
  return { summary, source: data.source, created: data.created, config, rows, files };
}

export async function compareBackup(env, dir, source) {
  const copy = await verify(dir);
  if (copy.source !== source || stable(copy) !== stable(await snapshot(env.DB)))
    fail("Backup is for another instance or out of date");
  for (const obj of binaryFiles(copy.rows)) {
    const head = await env.BUCKET.head(obj.key);
    if (!head || head.etag !== obj.etag || head.size !== obj.size) fail("Backup no longer matches R2");
  }
  return copy.summary;
}

async function restoreFile(bucket, dir, o, expected) {
  const file = await open(payload(dir, o.key), "r");
  const options = { httpMetadata: { contentType: o.content_type || "application/octet-stream" } };
  let upload;
  try {
    if (await bucket.head(o.key)) fail("Refusing to overwrite an existing R2 key");
    if (o.size <= block) {
      const bytes = await file.readFile();
      if (sha(bytes) !== expected) fail("File changed during restore");
      const result = await bucket.put(o.key, bytes, { ...options, onlyIf: { etagDoesNotMatch: "*" } });
      if (!result) fail("R2 destination changed");
      return result;
    }
    const parts = [],
      hash = createHash("sha256");
    upload = await bucket.createMultipartUpload(o.key, options);
    for (let offset = 0; offset < o.size; offset += block) {
      const bytes = Buffer.alloc(Math.min(block, o.size - offset));
      const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
      if (bytesRead !== bytes.length) fail("Truncated local object");
      hash.update(bytes);
      parts.push(await upload.uploadPart(parts.length + 1, bytes));
    }
    if (hash.digest("hex") !== expected) fail("File changed during restore");
    if (await bucket.head(o.key)) fail("R2 destination changed");
    return await upload.complete(parts);
  } catch (err) {
    if (upload) await upload.abort().catch(() => {});
    throw err;
  } finally {
    await file.close();
  }
}

async function* list(bucket) {
  let cursor;
  do {
    const page = await bucket.list({ cursor, limit: 500 });
    yield* page.objects;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
export async function reconcile({ DB, BUCKET }) {
  const { rows, config } = await snapshot(DB);
  const expected = new Map(binaryFiles(rows).map((o) => [o.key, o]));
  const counts = {
    checked: 0,
    missing: 0,
    changed: 0,
    extra: 0,
    unmanaged: 0,
    system: 0,
    totalsMismatch: false,
  };
  for await (const item of list(BUCKET)) {
    const row = expected.get(item.key);
    if (row) {
      counts.checked++;
      if (item.size !== row.size || item.etag !== row.etag) counts.changed++;
      expected.delete(item.key);
    } else if (item.key.startsWith(config.systemPrefix)) counts.system++;
    else if (item.key.startsWith(config.filesPrefix) || item.key.startsWith(config.mediaPrefix))
      counts.extra++;
    else counts.unmanaged++;
  }
  counts.missing = expected.size;
  if (await DB.prepare("SELECT 1 FROM sqlite_master WHERE name='storage_totals' AND type='table'").first()) {
    const totals = (await DB.prepare("SELECT * FROM storage_totals").all()).results;
    for (const kind of ["files", "media"]) {
      const files = binaryFiles(rows).filter((o) => o.category === kind);
      const total = totals.find((r) => r.category === kind);
      if (!total || total.count !== files.length || total.bytes !== files.reduce((n, r) => n + r.size, 0))
        counts.totalsMismatch = true;
    }
  }
  return counts;
}

// All column names come from the schema. Metadata is bound as data and is
// never interpreted as user-supplied SQL. Preserve insert order for legacy ties.
function inserts(db, name, rows) {
  const cols = Object.keys(tables[name].shape);
  const sql =
    "INSERT INTO " +
    name +
    "(" +
    cols.join(",") +
    ") SELECT " +
    cols.map((k) => "json_extract(value,'$." + k + "')").join(",") +
    " FROM json_each(?) ORDER BY key";
  const result = [];
  let page = [],
    size = 0;
  for (const row of rows) {
    const bytes = Buffer.byteLength(JSON.stringify(row));
    if (page.length && (size + bytes > 64000 || page.length >= 200)) {
      result.push(db.prepare(sql).bind(JSON.stringify(page)));
      page = [];
      size = 0;
    }
    page.push(row);
    size += bytes;
  }
  if (page.length) result.push(db.prepare(sql).bind(JSON.stringify(page)));
  return result;
}

export async function restore({ DB, BUCKET }, dir, options = {}) {
  const { summary, config, rows, files } = await verify(dir, options.digest);
  if (!options.origin) fail("Provide the new workspace origin");
  const target = instanceSchema.parse({
    ...config,
    publicBaseUrl: options.origin,
    previewBaseUrl: "",
    importHosts: undefined,
  });
  const owner = sha(
    JSON.stringify([summary.digest, target.publicBaseUrl, !!options.activateShares, !!options.publishMedia]),
  );
  const marker = "workspace-restore-v1";
  const required = [
    "objects",
    "shares",
    "share_options",
    "share_pages",
    "favorites",
    "share_daily",
    "share_members",
    "usage_monthly",
    "instance_settings",
    "sessions",
    "pats",
    "oauth_clients",
    "oauth_codes",
    "oauth_tokens",
    "upload_sessions",
    "agent_media_uploads",
    "agent_media_parts",
    "preview_grants",
    "login_attempts",
    "audit_logs",
  ];
  const schema = (await DB.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results.map(
    (r) => r.name,
  );
  if (!schema.includes("storage_totals") || !required.every((t) => schema.includes(t)))
    fail("Apply all migrations to a fresh target first");
  for (const name of ["web_publications", "web_versions"]) {
    if (schema.includes(name)) required.push(name);
    else if (rows[name].length) fail("Apply publication migration 0013 first");
  }
  if (schema.includes("trash")) required.push("trash");
  const nonempty = required.map((t) => "EXISTS(SELECT 1 FROM " + t + ")").join(" OR ");
  if ((await DB.prepare("SELECT " + nonempty + " AS occupied").first()).occupied)
    fail("Restore target must be empty and offline");
  const locks = (await DB.prepare("SELECT resource,owner FROM storage_locks").all()).results;
  if (options.resume) {
    if (locks.length !== 1 || locks[0].resource !== marker || locks[0].owner !== owner)
      fail("No matching interrupted restore");
  } else if (locks.length) fail("Restore target is locked or contains an unfinished restore");
  const staged = new Set();
  const hashes = new Map(files.map((f) => [f.key, f.sha256]));
  for await (const item of list(BUCKET)) {
    if (!options.resume || !hashes.has(item.key)) fail("Restore bucket must be empty");
    staged.add(item.key);
  }
  const plan = {
    ...summary,
    reuse: staged.size,
    activeShares: options.activateShares ? rows.shares.filter((r) => r.status === "active").length : 0,
  };
  if (!options.apply) return { ...plan, mode: "dry-run" };
  if (summary.media && !options.publishMedia)
    fail("Media will be public. Review first and explicitly request --publish-media");
  if (!options.resume)
    await DB.prepare("INSERT INTO storage_locks(resource,owner,expires_at) VALUES(?,?,?)")
      .bind(marker, owner, 2147483647)
      .run();
  const restored = binaryFiles(rows);
  for (const row of restored) {
    const expected = hashes.get(row.key);
    const result = staged.has(row.key)
      ? await BUCKET.head(row.key)
      : await restoreFile(BUCKET, dir, row, expected);
    if (!result || result.size !== row.size) fail("Restored size differs");
    row.etag = result.etag;
    if ((await readObject(BUCKET, row)) !== expected) fail("Restored content differs");
  }
  const finalIndex = new Map(restored.map((row) => [row.key, row]));
  for (const v of rows.web_versions) {
    const files = JSON.parse(v.manifest);
    for (const a of files) a.etag = finalIndex.get(a.object).etag;
    v.manifest = JSON.stringify(files);
  }
  // Require explicit reactivation on a new host, even when ordinary shares are restored.
  for (const p of rows.web_publications) {
    p.active = 0;
    p.revision++;
  }
  for await (const item of list(BUCKET)) {
    const row = finalIndex.get(item.key);
    if (!row || item.size !== row.size || item.etag !== row.etag)
      fail("Unexpected data arrived during restore");
    finalIndex.delete(item.key);
  }
  if (finalIndex.size) fail("Objects disappeared during restore");
  if (!options.activateShares) for (const row of rows.shares) row.status = "revoked";
  for (const row of rows.share_options) row.unlock_version = randomUUID();
  // A single metadata transaction with settings last. A failure leaves no
  // published partial index. An exact, verified retry can reuse the R2 data.
  const batch = names.flatMap((name) => inserts(DB, name, rows[name]));
  batch.push(
    DB.prepare(
      "INSERT INTO instance_settings(id,config,source,verified_at) VALUES(1,?,'manual',unixepoch())",
    ).bind(JSON.stringify(target)),
  );
  batch.push(DB.prepare("DELETE FROM storage_locks WHERE resource=? AND owner=?").bind(marker, owner));
  await DB.batch(batch);
  return { ...plan, mode: "restored" };
}
