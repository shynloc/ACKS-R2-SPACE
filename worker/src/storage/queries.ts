import type { Category, ObjectPage, StorageItem } from "../../../shared/src/index";
import { Storage, month, now } from "./core";
import { requireFolder } from "./objects";

type Query = {
  foldersOnly?: boolean;
  category?: Category;
  prefix?: string;
  keyword?: string;
  cursor?: string;
  limit: number;
  offset?: number;
  home?: "1";
  filter?: keyof typeof filters;
  sort?: keyof typeof orders;
  tag?: string;
};

const orders = {
  recent: "updated_at DESC",
  az: "name COLLATE NOCASE",
  za: "name COLLATE NOCASE DESC",
  large: "size DESC",
  small: "size",
};
const filters = {
  all: "1",
  image: "content_type LIKE 'image/%'",
  video: "content_type LIKE 'video/%'",
  gif: "content_type='image/gif'",
  html: "is_folder=0 AND (name LIKE '%.html' OR name LIKE '%.htm')",
  word: "is_folder=0 AND (name LIKE '%.doc' OR name LIKE '%.docx')",
  pdf: "is_folder=0 AND name LIKE '%.pdf'",
  zip: "is_folder=0 AND name LIKE '%.zip'",
  files: "category='files'",
  media: "category='media'",
};
export async function list(s: Storage, query: Query): Promise<ObjectPage> {
  const { category, keyword, cursor, limit } = query;
  const prefix = query.prefix ?? (keyword || query.sort ? undefined : s.zones[category ?? "files"]);
  const where = ["category IN ('files','media')"];
  const args: (string | number)[] = [];
  if (prefix !== undefined) {
    await requireFolder(s, prefix);
    where.push("parent_prefix=?");
    args.push(prefix);
  }
  if (query.sort && !prefix && !keyword && !query.tag) {
    where.push("parent_prefix IN (?,?)");
    args.push(s.zones.files, s.zones.media);
  }
  if (query.filter) where.push(filters[query.filter]);
  if (query.tag) {
    where.push("EXISTS(SELECT 1 FROM json_each(objects.tags) WHERE value=?)");
    args.push(query.tag);
  }
  if (query.foldersOnly) where.push("is_folder=1");
  if (category) {
    where.push("category=?");
    args.push(category);
  }
  if (keyword) {
    where.push(
      "(instr(lower(name),lower(?))>0 OR EXISTS(SELECT 1 FROM json_each(objects.tags) WHERE instr(lower(value),lower(?))>0))",
    );
    args.push(keyword, keyword);
  }
  if (cursor) {
    s.category(cursor);
    const folder = cursor.endsWith("/") ? 1 : 0;
    where.push("(is_folder<? OR (is_folder=? AND key>?))");
    args.push(folder, folder, cursor);
  }

  const { results } = await s.db
    .prepare(
      `SELECT key,category,name,parent_prefix,content_type,
    size,etag,is_folder,created_at,updated_at,tags,
    CASE WHEN is_folder=1 THEN (SELECT count(*) FROM objects child WHERE child.parent_prefix=objects.key) END AS count
    FROM objects WHERE ${where.join(" AND ")}
    ORDER BY ${query.home ? "" : "is_folder DESC,"}${query.sort ? orders[query.sort] + "," : ""}key LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit + 1, query.offset ?? 0)
    .all<StorageItem & { tags: string; count: number | null }>();
  const items = results.slice(0, limit);
  return {
    items: items.map(({ tags, count, ...item }) => ({
      ...item,
      ...(count === null ? {} : { count }),
      tags: JSON.parse(tags),
    })),
    cursor: results.length > limit ? items[limit - 1].key : null,
  };
}

export async function stats(s: Storage) {
  const current = month();
  // Read the counters and monthly usage in one snapshot. Do not write to
  // usage_monthly on each page visit if no storage sizes changed.
  const [counts, monthly, trash] = await s.db.batch([
    s.db.prepare("SELECT category,count,bytes FROM storage_totals"),
    s.db.prepare("SELECT * FROM usage_monthly WHERE month=?").bind(current),
    s.db.prepare("SELECT coalesce(sum(bytes),0) AS bytes FROM trash"),
  ]);
  const zones = { files: { count: 0, bytes: 0 }, media: { count: 0, bytes: 0 } };
  for (const { category, count, bytes } of counts.results as {
    category: Category;
    count: number;
    bytes: number;
  }[])
    zones[category] = { count, bytes };
  const total = {
    count: zones.files.count + zones.media.count,
    bytes: zones.files.bytes + zones.media.bytes,
  };
  type Usage = {
    month: string;
    class_a_ops: number;
    class_b_ops: number;
    files_bytes: number;
    media_bytes: number;
    storage_bytes: number;
    updated_at: number;
  };
  let usage = monthly.results[0] as Usage | undefined;
  if (!usage || usage.files_bytes !== zones.files.bytes || usage.media_bytes !== zones.media.bytes) {
    // Use live totals inside the write itself so an older request never
    // overwrites a newer snapshot after another upload completes.
    const updated = await s.db
      .prepare(
        `
      INSERT INTO usage_monthly(month,storage_bytes,files_bytes,media_bytes,updated_at)
      SELECT ?, f.bytes+m.bytes, f.bytes, m.bytes, ? FROM storage_totals f,storage_totals m
      WHERE f.category='files' AND m.category='media'
      ON CONFLICT(month) DO UPDATE SET storage_bytes=excluded.storage_bytes,
      files_bytes=excluded.files_bytes,media_bytes=excluded.media_bytes,updated_at=excluded.updated_at
      RETURNING *`,
      )
      .bind(current, now())
      .first<Usage>();
    if (!updated) throw new Error("Missing storage counters");
    usage = updated;
  }
  return {
    ...zones,
    total,
    trash_bytes: (trash.results[0] as { bytes: number }).bytes,
    max_file_bytes: s.fileLimit,
    usage,
    public_base_url: s.env.PUBLIC_BASE_URL,
    preview_base_url: s.env.PREVIEW_BASE_URL,
    html_preview_enabled: s.env.HTML_PREVIEW_ENABLED === "true",
  };
}
