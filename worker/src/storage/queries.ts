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
  deep?: "1";
  count?: "1";
  pin?: "0" | "1";
  starred?: "1";
  state?: keyof typeof states;
  since?: number;
  minBytes?: number;
  maxBytes?: number;
  ext?: string;
  filter?: keyof typeof filters;
  sort?: keyof typeof orders;
  tag?: string;
};

const orders = {
  recent: "updated_at DESC",
  oldest: "updated_at",
  created: "created_at DESC",
  first: "created_at",
  published: "published DESC",
  visits: "views DESC",
  fewest: "views",
  type: "content_type",
  typeDesc: "content_type DESC",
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
  zip: "is_folder=0 AND (name LIKE '%.zip' OR name LIKE '%.rar' OR name LIKE '%.7z' OR name LIKE '%.tar' OR name LIKE '%.gz')",
  book: "is_folder=0 AND (name LIKE '%.epub' OR name LIKE '%.mobi' OR name LIKE '%.azw3')",
  text: "is_folder=0 AND (name LIKE '%.md' OR name LIKE '%.txt' OR name LIKE '%.markdown')",
  office:
    "is_folder=0 AND (name LIKE '%.pdf' OR name LIKE '%.doc%' OR name LIKE '%.xls%' OR name LIKE '%.ppt%' OR name LIKE '%.md' OR name LIKE '%.txt' OR name LIKE '%.csv')",
  document: "(is_folder=1 OR (name NOT LIKE '%.html' AND name NOT LIKE '%.htm'))",
  files: "category='files'",
  media: "category='media'",
};
// Consult the same newest controlled link as the visitor API, including expired rows.
const live = "share_status='active' AND (expires IS NULL OR expires>unixepoch())";
const states = {
  active: live,
  private: "category='files' AND sid IS NULL",
  protected: live + " AND protected=1",
  expired: "share_status='active' AND expires<=unixepoch()",
  soon: live + " AND expires<=unixepoch()+259200",
  revoked: "share_status='revoked'",
  public: "category='media' AND is_folder=0",
  agent:
    live +
    " AND protected=0 AND downloadable=1 AND is_folder=0 AND size<=20971520 AND (name LIKE '%.html' OR name LIKE '%.htm' OR name LIKE '%.md' OR name LIKE '%.txt' OR name LIKE '%.json' OR name LIKE '%.xml' OR name LIKE '%.yaml' OR name LIKE '%.yml' OR name LIKE '%.log' OR name LIKE '%.markdown' OR name LIKE '%.csv' OR (size<=6291456 AND (name LIKE '%.pdf' OR name LIKE '%.docx')))",
};
const withShares = `(SELECT o.*,s.id AS sid, s.status AS share_status,s.expires_at AS expires,
 s.password_hash IS NOT NULL AS protected,s.created_at AS published, coalesce(s.access_count,0) AS views,x.allow_download AS downloadable
 FROM objects o LEFT JOIN shares s ON s.rowid=(SELECT a.rowid FROM shares a JOIN share_options b ON b.share_id=a.id
 WHERE a.object_key=o.key AND a.kind=CASE WHEN o.is_folder THEN 'folder' ELSE 'file' END
 ORDER BY a.created_at DESC,a.rowid DESC LIMIT 1) LEFT JOIN share_options x ON x.share_id=s.id) AS objects`;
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
  if (query.sort && !query.deep && !query.home && !prefix && !keyword && !query.tag) {
    where.push("parent_prefix IN (?,?)");
    args.push(s.zones.files, s.zones.media);
  }
  if (query.filter) where.push(filters[query.filter]);
  if (query.state) where.push(states[query.state]);
  if (query.starred) where.push("key IN (SELECT object_key FROM favorites)");
  if (query.ext) {
    where.push("is_folder=0 AND lower(substr(name,-length(?)))=?");
    args.push("." + query.ext, "." + query.ext);
  }
  for (const [v, condition] of [
    [query.since, "updated_at>=?"],
    [query.minBytes, "is_folder=0 AND size>=?"],
    [query.maxBytes, "is_folder=0 AND size<=?"],
  ] as const) {
    if (v !== undefined) {
      where.push(condition);
      args.push(v);
    }
  }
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

  const join = query.state || ["published", "visits", "fewest"].includes(query.sort || "");
  const source = (join ? withShares : "objects") + " WHERE " + where.join(" AND ");
  const total = query.count
    ? await s.db
        .prepare("SELECT count(*) AS n FROM " + source)
        .bind(...args)
        .first<number>("n")
    : undefined;
  const { results } = await s.db
    .prepare(
      `SELECT key,category,name,parent_prefix,content_type,
    size,etag,is_folder,created_at,updated_at,tags,
    ${query.count ? "EXISTS(SELECT 1 FROM favorites f WHERE f.object_key=objects.key) AS starred," : ""}
    CASE WHEN is_folder=1 THEN (SELECT count(*) FROM objects child WHERE child.parent_prefix=objects.key) END AS count
    FROM ${source}
    ORDER BY ${query.home || query.pin === "0" ? "" : "is_folder DESC,"}${query.sort ? orders[query.sort] + "," : ""}key LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit + 1, query.offset ?? 0)
    .all<StorageItem & { tags: string; count: number | null }>();
  const items = results.slice(0, limit);
  return {
    total: total ?? undefined,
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
