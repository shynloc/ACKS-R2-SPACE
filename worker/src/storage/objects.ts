import { objectName, parentPrefix, type StorageItem } from "../../../shared/src/index";
import { Storage, StorageError, invalid, now } from "./core";

// Folders are D1-only is_folder=1 rows with a trailing slash. Zone roots are implicit.
type Row = StorageItem & { tags: string; notes: string | null };
export const MAX_TREE = 40;

function conflict(): never {
  throw new StorageError(409, "already_exists", "Choose another name or move the existing item.");
}

async function lookup(s: Storage, key: string) {
  s.category(key);
  return s.db.prepare("SELECT * FROM objects WHERE key=?").bind(key).first<Row>();
}

export async function requireFolder(s: Storage, prefix: string) {
  const category = s.folder(prefix);
  if (s.zones[category] !== prefix && !(await lookup(s, prefix))?.is_folder) {
    throw new StorageError(404, "missing_parent", "Create the destination folder first.");
  }
}

export async function destination(s: Storage, key: string, overwrite = false) {
  s.category(key);
  await requireFolder(s, parentPrefix(key));
  const base = key.replace(/\/$/, "");
  const existing = await s.db
    .prepare("SELECT * FROM objects WHERE key IN (?,?)")
    .bind(base, base + "/")
    .first<Row>();
  if (existing && (!overwrite || existing.is_folder)) conflict();
  return existing;
}

function save(s: Storage, item: Row) {
  return s.db
    .prepare(
      `INSERT INTO objects
    (key,category,name,parent_prefix,content_type,size,etag,is_folder,tags,notes,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      item.key,
      item.category,
      item.name,
      item.parent_prefix,
      item.content_type,
      item.size,
      item.etag,
      item.is_folder,
      item.tags,
      item.notes,
      item.created_at,
      item.updated_at,
    );
}

function itemAt(s: Storage, key: string, old?: Row | null): Row {
  return {
    size: 0,
    content_type: null,
    etag: null,
    tags: "[]",
    notes: null,
    created_at: now(),
    ...old,
    key,
    category: s.category(key),
    name: objectName(key),
    parent_prefix: parentPrefix(key),
    is_folder: key.endsWith("/") ? 1 : 0,
    updated_at: now(),
  };
}

export function createFolder(s: Storage, key: string) {
  return s.lock("objects", async () => {
    s.folder(key);
    await destination(s, key);
    const folder = itemAt(s, key);
    await save(s, folder).run();
    return folder;
  });
}

// Keep old bytes until the metadata commit succeeds. Multipart completion also
// changes the session status in this same D1 transaction.
export function writeFile(
  s: Storage,
  key: string,
  contentType: string,
  write: () => Promise<R2Object>,
  complete?: D1PreparedStatement,
  createOnly = false,
) {
  const category = s.file(key);
  const parent = parentPrefix(key);
  const lookup = s.db.prepare("SELECT * FROM objects WHERE key IN (?,?,?)").bind(parent, key, key + "/");
  return s.lockedWrite<Row, Row>(lookup, async (rows, commit) => {
    if (parent !== s.zones[category] && !rows.some((r) => r.key === parent && r.is_folder))
      throw new StorageError(404, "missing_parent", "Create the destination folder first.");
    const old = rows.find((r) => r.key !== parent);
    if (old && (old.is_folder || complete)) conflict();
    if (old && createOnly)
      throw new StorageError(412, "file_exists", "同名文件刚刚写入，原文件已保留。请重试以自动改名。");
    const backup = s.zones.system + "backup/" + crypto.randomUUID();
    if (old) await s.copy(key, backup);
    let written = false;
    let restoring = false;
    try {
      const object = await write();
      written = true;
      s.checkSize(object.size);
      const item = {
        ...itemAt(s, key, old),
        content_type: contentType,
        size: object.size,
        etag: object.etag,
      };
      const statements = [save(s, item)];
      if (old)
        statements.unshift(unshare(s, [old]), s.db.prepare("DELETE FROM objects WHERE key=?").bind(key));
      if (complete) statements.push(complete);
      await commit(statements);
      return item;
    } catch (error) {
      if (written) {
        if (old) {
          // Retain the backup if restoration itself fails.
          restoring = true;
          await s.copy(backup, key);
          restoring = false;
        } else await s.remove([key]);
      }
      throw error;
    } finally {
      if (old && !restoring) await s.remove([backup]);
    }
  });
}

async function expand(s: Storage, keys: string[]) {
  keys.forEach((key) => s.category(key));
  // Unique, non-overlapping roots let SQLite use indexed equality and
  // range lookups. "/" is immediately followed by "0" in binary collation.
  const roots = [...new Set(keys)].filter(
    (key) => !keys.some((parent) => parent !== key && parent.endsWith("/") && key.startsWith(parent)),
  );
  const files = roots.filter((k) => !k.endsWith("/"));
  const folders = roots.filter((k) => k.endsWith("/"));
  const { results } = await s.db
    .prepare(
      `SELECT * FROM objects WHERE key IN (SELECT value FROM json_each(?))
      UNION ALL
      SELECT o.* FROM json_each(?) AS root CROSS JOIN objects o
      WHERE o.key>=root.value AND o.key<substr(root.value,1,length(root.value)-1)||'0'
      LIMIT ?`,
    )
    .bind(JSON.stringify(files), JSON.stringify(folders), MAX_TREE + 1)
    .all<Row>();
  if (results.length > MAX_TREE) {
    throw new StorageError(
      413,
      "too_many_objects",
      `Process at most ${MAX_TREE} items including descendants.`,
    );
  }
  if (keys.some((key) => !results.some((item) => item.key === key))) {
    throw new StorageError(404, "not_found", "Check the keys and refresh the list.");
  }
  return results;
}

function erase(s: Storage, items: Row[]) {
  return s.db
    .prepare("DELETE FROM objects WHERE key IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(items.map((item) => item.key)));
}

// Execute inside the same D1 batch as the key change. Recreating a deleted
// path must never grant old visitors access to different bytes.
function unshare(s: Storage, rows: Row[]) {
  return s.db
    .prepare("DELETE FROM shares WHERE object_key IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(rows.map((row) => row.key)));
}

function fileKeys(items: Row[]) {
  return items.filter((item) => !item.is_folder).map((item) => item.key);
}

export async function relocate(s: Storage, from: string, to: string) {
  const items = await relocateMany(s, [{ from, to }]);
  return items.find((item) => item.key === to)!;
}

// Validate the complete plan before copying. A selected folder already includes
// every selected descendant, even in cross-directory search results.
export function relocateMany(s: Storage, plans: { from: string; to: string }[]) {
  return s.lock("objects", async () => {
    const roots = plans.filter(
      ({ from }) => !plans.some((p) => p.from !== from && p.from.endsWith("/") && from.startsWith(p.from)),
    );
    const targets = new Set<string>();
    const parents = new Set<string>();
    for (const { from, to } of roots) {
      s.category(from);
      if (
        from.endsWith("/") !== to.endsWith("/") ||
        roots.some((p) => p.from.endsWith("/") && to.startsWith(p.from))
      )
        invalid("Keep the item type and move folders outside their own subtree.");
      const base = to.replace(/\/$/, "");
      if (targets.has(base)) conflict();
      targets.add(base);
      const category = s.category(to);
      const parent = parentPrefix(to);
      if (parent !== s.zones[category]) parents.add(parent);
    }
    // Check each distinct parent once and test both file and folder spellings
    // against the key index. No per-item D1 queries before the first copy.
    const checks = await s.db
      .prepare(
        `
      WITH targets(name) AS (SELECT value FROM json_each(?))
      SELECT
        (SELECT count(*) FROM objects WHERE is_folder=1 AND key IN
          (SELECT value FROM json_each(?))) AS valid_parents,
        EXISTS(SELECT 1 FROM objects WHERE key IN
          (SELECT name FROM targets UNION ALL SELECT name || '/' FROM targets)) AS occupied`,
      )
      .bind(JSON.stringify([...targets]), JSON.stringify([...parents]))
      .first<{ valid_parents: number; occupied: number }>();
    if (!checks || checks.valid_parents !== parents.size)
      throw new StorageError(404, "missing_parent", "Create the destination folder first.");
    if (checks.occupied) conflict();
    const rows = await expand(
      s,
      plans.map((p) => p.from),
    );
    const moved = rows.map((row) => {
      const { from, to } = roots.find(
        (p) => row.key === p.from || (p.from.endsWith("/") && row.key.startsWith(p.from)),
      )!;
      return itemAt(s, to + row.key.slice(from.length), row);
    });
    // A whole-folder move preserves its explicit members. Individual files
    // moved or replaced independently leave any previous folder grants.
    const folders = rows.filter((row) => row.is_folder).map((row) => row.key);
    const memberships =
      moved[0].category === "files" && folders.length
        ? (
            await s.db
              .prepare(
                `SELECT m.* FROM share_members m JOIN shares s ON m.share_id=s.id
        WHERE s.kind='folder' AND s.object_key IN (SELECT value FROM json_each(?))`,
              )
              .bind(JSON.stringify(folders))
              .all<{ id: string; share_id: string; object_key: string }>()
          ).results
        : [];
    const favorites = await s.db
      .prepare(
        "SELECT object_key,starred_at FROM favorites WHERE object_key IN (SELECT value FROM json_each(?))",
      )
      .bind(JSON.stringify(rows.map((r) => r.key)))
      .all<{ object_key: string; starred_at: number }>();
    const copies: string[] = [];
    try {
      for (const [index, item] of moved.entries()) {
        if (item.is_folder) continue;
        const obj = await s.copy(rows[index].key, item.key);
        copies.push(item.key);
        item.etag = obj.etag;
        item.size = obj.size;
      }
      const links =
        moved[0].category === "files"
          ? moved.map((item, index) =>
              s.db
                .prepare(
                  "UPDATE shares SET object_key=?,prefix=CASE WHEN kind='folder' THEN ? ELSE prefix END,updated_at=? WHERE object_key=?",
                )
                .bind(item.key, item.key, now(), rows[index].key),
            )
          : [unshare(s, rows)];
      if (memberships.length) {
        const mapping = new Map(rows.map((row, i) => [row.key, moved[i].key]));
        const restored = memberships.map((m) => ({ ...m, object_key: mapping.get(m.object_key) }));
        links.push(
          s.db
            .prepare(
              `INSERT INTO share_members(id,share_id,object_key)
          SELECT json_extract(value,'$.id'),json_extract(value,'$.share_id'),json_extract(value,'$.object_key') FROM json_each(?)`,
            )
            .bind(JSON.stringify(restored)),
        );
      }
      if (favorites.results.length) {
        const changed = new Map(rows.map((row, i) => [row.key, moved[i].key]));
        links.push(
          s.db
            .prepare(
              "INSERT INTO favorites(object_key,starred_at) SELECT json_extract(value,'$.key'),json_extract(value,'$.time') FROM json_each(?)",
            )
            .bind(
              JSON.stringify(
                favorites.results.map((f) => ({ key: changed.get(f.object_key), time: f.starred_at })),
              ),
            ),
        );
      }
      await s.db.batch([erase(s, rows), ...moved.map((item) => save(s, item)), ...links]);
    } catch (error) {
      await s.remove(copies);
      throw error;
    }
    await s.remove(fileKeys(rows));
    return moved;
  });
}

export function removeItems(s: Storage, keys: string[]) {
  return s.lock("objects", async () => {
    const rows = await expand(s, keys);
    await s.db.batch([erase(s, rows), unshare(s, rows)]);
    try {
      await s.remove(fileKeys(rows));
    } catch (error) {
      await s.db.batch(rows.map((row) => save(s, row)));
      throw error;
    }
    return rows.map((row) => row.key);
  });
}

// Web trash is opt-in. Existing API and MCP deletion remain permanent.
// The group id prevents two deleted generations of a path from sharing bytes.
type Archived = { row: Row; blob?: string; version?: string };
async function copyVersion(
  s: Storage,
  from: string,
  to: string,
  etag: string | null | undefined,
  size: number,
) {
  const source = await s.get(from);
  if (!source || source.etag !== etag || source.size !== size)
    throw new StorageError(409, "missing_source", "文件版本已变化，未完成操作。");
  return s.put(to, source.body, source.httpMetadata?.contentType ?? "application/octet-stream");
}

export function trashItems(s: Storage, keys: string[]) {
  return s.lock("objects", async () => {
    const rows = await expand(s, keys);
    const roots = rows.filter(
      (row) =>
        keys.includes(row.key) &&
        !keys.some((k) => k !== row.key && k.endsWith("/") && row.key.startsWith(k)),
    );
    const copies: string[] = [];
    const statements: D1PreparedStatement[] = [];
    try {
      for (const root of roots) {
        const id = crypto.randomUUID();
        const entries: Archived[] = [];
        let bytes = 0;
        for (const row of rows) {
          if (row.key !== root.key && !(root.is_folder && row.key.startsWith(root.key))) continue;
          if (row.is_folder) {
            entries.push({ row });
            continue;
          }
          const blob = s.zones.system + "trash/" + id + "/" + entries.length;
          const copy = await copyVersion(s, row.key, blob, row.etag, row.size);
          copies.push(blob);
          entries.push({ row, blob, version: copy.etag });
          bytes += row.size;
        }
        statements.push(
          s.db
            .prepare(
              "INSERT INTO trash(id,root,category,deleted_at,count,bytes,entries) VALUES(?,?,?,?,?,?,?)",
            )
            .bind(id, root.key, root.category, now(), entries.length, bytes, JSON.stringify(entries)),
        );
      }
      await s.db.batch([...statements, unshare(s, rows), erase(s, rows)]);
    } catch (e) {
      await s.remove(copies);
      throw e;
    }
    await s.remove(fileKeys(rows));
    return roots.length;
  });
}

export function resolveTrash(s: Storage, id: string, purge: boolean, publish: boolean) {
  return s.lock("objects", async () => {
    const record = await s.db
      .prepare("SELECT root,entries FROM trash WHERE id=?")
      .bind(id)
      .first<{ root: string; entries: string }>();
    if (!record) throw new StorageError(404, "not_found", "回收站项目不存在，请刷新。");
    const entries: Archived[] = JSON.parse(record.entries);
    const blobs = entries.flatMap((e) => (e.blob ? [e.blob] : []));
    if (blobs.some((k) => !k.startsWith(s.zones.system + "trash/" + id + "/")))
      invalid("Unexpected trash prefix");
    const forget = s.db.prepare("DELETE FROM trash WHERE id=?").bind(id);
    if (purge) {
      await s.remove(blobs);
      await forget.run();
      return;
    }
    if (s.category(record.root) === "media" && !publish)
      throw new StorageError(400, "confirm_publish", "恢复图床文件将重新公开，请先确认。");
    await destination(s, record.root);
    const restored: string[] = [];
    try {
      for (const { row, blob, version } of entries) {
        s.category(row.key);
        if (row.is_folder) continue;
        if (!blob) invalid("Missing trash object");
        const copy = await copyVersion(s, blob, row.key, version, row.size);
        restored.push(row.key);
        row.etag = copy.etag;
      }
      await s.db.batch([...entries.map(({ row }) => save(s, row)), forget]);
    } catch (e) {
      await s.remove(restored);
      throw e;
    }
    await s.remove(blobs);
  });
}

// Studio revisions use the existing private trash namespace, so quota,
// permanent removal and a missing original all have the usual trash semantics.
type ImageRevision = Archived & { studio: true };
const staleImage = () => new StorageError(412, "image_changed", "原图已更改。请重新打开图片，或保存为副本。");
function imageFormat(bytes: Uint8Array) {
  const prefix = (...list: number[]) => list.every((n, i) => n === bytes[i]);
  if (bytes.length < 24) return;
  if (
    prefix(137, 80, 78, 71, 13, 10, 26, 10) &&
    bytes[12] === 73 &&
    bytes[13] === 72 &&
    bytes[14] === 68 &&
    bytes[15] === 82
  )
    return "image/png";
  if (prefix(255, 216, 255) && bytes.at(-2) === 255 && bytes.at(-1) === 217) return "image/jpeg";
  if (prefix(82, 73, 70, 70) && new TextDecoder().decode(bytes.subarray(8, 15)) === "WEBPVP8")
    return "image/webp";
}

export async function replaceImage(
  s: Storage,
  key: string,
  etag: string,
  input: { type: string; bytes: Uint8Array } | { version: string },
) {
  if (s.file(key) !== "media") throw new StorageError(400, "invalid_target", "仅支持图床中的图片。");
  if (!etag) throw staleImage();
  return s.lock("objects", async () => {
    const old = await lookup(s, key);
    if (!old || old.is_folder || old.etag !== etag) throw staleImage();
    const type = old.content_type;
    if (!type || !["image/png", "image/webp", "image/jpeg"].includes(type))
      throw new StorageError(415, "studio_type", "仅支持 PNG、JPEG 或 WebP。");
    let payload: Uint8Array | ReadableStream;
    if ("version" in input) {
      const entries = await s.db
        .prepare("SELECT entries FROM trash WHERE id=? AND root=? AND category='media' AND count=1")
        .bind(input.version, key)
        .first<string>("entries");
      const revision: ImageRevision | undefined = entries ? JSON.parse(entries)[0] : undefined;
      if (
        !revision?.studio ||
        revision.row.key !== key ||
        revision.row.content_type !== type ||
        revision.blob !== s.zones.system + "trash/" + input.version + "/0"
      )
        throw staleImage();
      const source = await s.get(revision.blob);
      if (!source || source.etag !== revision.version || source.size !== revision.row.size)
        throw staleImage();
      s.checkSize(source.size);
      payload = source.body;
    } else {
      s.checkSize(input.bytes.byteLength);
      if (input.type !== type || imageFormat(input.bytes) !== type)
        throw new StorageError(415, "studio_type", "请保持原图片格式。转换格式时请保存为副本。");
      payload = input.bytes;
    }
    const id = crypto.randomUUID(),
      blob = s.zones.system + "trash/" + id + "/0";
    const saved = await copyVersion(s, key, blob, old.etag, old.size);
    let written: R2Object | undefined;
    try {
      written = await s.putMatching(key, payload, type, etag);
      const entry: ImageRevision = { studio: true, row: old, blob, version: saved.etag };
      const updated = now();
      await s.db.batch([
        s.db
          .prepare(
            "INSERT INTO trash(id,root,category,deleted_at,count,bytes,entries) VALUES(?,?,'media',?,1,?,?)",
          )
          .bind(id, key, updated, old.size, JSON.stringify([entry])),
        s.db
          .prepare("UPDATE objects SET etag=?,size=?,updated_at=? WHERE key=?")
          .bind(written.etag, written.size, updated, key),
      ]);
      return { etag: written.etag, size: written.size, updated_at: updated };
    } catch (error) {
      // Never overwrite a newer R2 writer during compensation. Retain the
      // backup if even the conditional rollback fails.
      if (written) {
        const backup = await s.get(blob);
        if (!backup || backup.etag !== saved.etag) throw staleImage();
        const reverted = await s.putMatching(key, backup.body, type, written.etag);
        // Restoring a multipart original through put gives it a single-part ETag.
        if (reverted.etag !== old.etag) {
          const result = await s.db
            .prepare("UPDATE objects SET etag=? WHERE key=? AND etag=?")
            .bind(reverted.etag, key, old.etag)
            .run();
          if (!result.meta.changes) throw staleImage();
        }
      }
      await s.remove([blob]);
      throw error;
    }
  });
}
