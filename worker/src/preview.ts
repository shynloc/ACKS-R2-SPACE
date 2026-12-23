import { preferredLanguage } from "../../shared/src/locale";
import { Hono } from "hono";
import { digest, configured } from "./auth";
import { saved, configuredEnv } from "./settings";
import { instanceSchema } from "../../shared/src/setup";
import { Storage, StorageError, now } from "./storage/core";

type Grant = {
  member_id: string | null;
  object_key: string;
  etag: string;
  session_hash: string | null;
  share_id: string | null;
  unlock_version: string | null;
};
type Subject =
  | { session: string }
  | { id: string; member_id?: string; unlock_version: string; expires_at: number | null; etag: string };
export function htmlEnabled(env: Env, key: string) {
  return (
    env.HTML_PREVIEW_ENABLED === "true" &&
    !!env.PREVIEW_BASE_URL &&
    env.PREVIEW_BASE_URL !== env.PUBLIC_BASE_URL &&
    key.startsWith(env.FILES_PREFIX) &&
    /\.html?$/i.test(key)
  );
}
const unavailable = () => new StorageError(404, "preview_unavailable", "未启用独立 HTML 预览或文件不存在。");

export async function issuePreview(env: Env, key: string, subject: Subject) {
  if (!htmlEnabled(env, key) || !configured(env)) throw unavailable();
  const db = env.DB;
  const object = await db
    .prepare("SELECT etag FROM objects WHERE key=? AND is_folder=0 AND category='files'")
    .bind(key)
    .first<{ etag: string }>();
  if (!object || ("etag" in subject && subject.etag !== object.etag)) throw unavailable();
  const token = crypto.randomUUID() + crypto.randomUUID();
  const shared = "id" in subject;
  const expiry = Math.min(now() + 60, shared ? (subject.expires_at ?? Infinity) : Infinity);
  await db.batch([
    db.prepare("DELETE FROM preview_grants WHERE expires_at<=?").bind(now()),
    db
      .prepare(
        "INSERT INTO preview_grants(token_hash,object_key,etag,session_hash,share_id,unlock_version,member_id,expires_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .bind(
        await digest(env, "preview", token),
        key,
        object.etag,
        shared ? null : subject.session,
        shared ? subject.id : null,
        shared ? subject.unlock_version : null,
        shared ? (subject.member_id ?? null) : null,
        expiry,
      ),
  ]);
  return env.PREVIEW_BASE_URL + "/view?ticket=" + token;
}

export const preview = new Hono<{ Bindings: Env; Variables: { session: string } }>();
preview.get("/api/preview", async (c) => {
  const key = c.req.query("key") ?? "";
  c.header("Referrer-Policy", "no-referrer");
  return c.redirect(await issuePreview(c.env, key, { session: c.var.session }), 303);
});

// The preview origin never runs the login, OAuth, asset or SPA handlers.
// Consume a single-use grant and recheck the live session/share before reading R2.
export async function renderPreview(env: Env, request: Request) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy":
      "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
  });
  const denied = () =>
    new Response(
      preferredLanguage("", request.headers.get("accept-language") || "") === "en"
        ? "Preview unavailable or expired. Open it again from the workspace or share page."
        : "预览不可用或已过期，请回到工作台或分享页重新打开。",
      { headers, status: 404 },
    );
  const url = new URL(request.url);
  const token = url.searchParams.get("ticket") || "";
  if (
    request.method !== "GET" ||
    url.pathname !== "/view" ||
    !/^[0-9a-f-]{72}$/.test(token) ||
    env.HTML_PREVIEW_ENABLED !== "true" ||
    !configured(env)
  )
    return denied();
  const row = await saved(env);
  if (!row) return denied();
  const config = instanceSchema.parse(JSON.parse(row.config));
  if (config.previewBaseUrl !== url.origin) return denied();
  const db = env.DB,
    t = now();
  const grant = await db
    .prepare("DELETE FROM preview_grants WHERE token_hash=? AND expires_at>? RETURNING *")
    .bind(await digest(env, "preview", token), t)
    .first<Grant>();
  const live = configuredEnv(env, config);
  if (!grant || !htmlEnabled(live, grant.object_key)) return denied();
  if (grant.share_id) {
    const valid = await db
      .prepare(
        `SELECT 1 FROM shares s JOIN share_options x ON x.share_id=s.id
   WHERE s.id=? AND ((s.kind='file' AND s.object_key=?) OR (s.kind='folder' AND EXISTS
    (SELECT 1 FROM share_members m WHERE m.share_id=s.id AND m.id=? AND m.object_key=?))) AND s.status='active' AND x.unlock_version=? AND (s.expires_at IS NULL OR s.expires_at>?)`,
      )
      .bind(grant.share_id, grant.object_key, grant.member_id, grant.object_key, grant.unlock_version, t)
      .first();
    if (!valid) return denied();
  } else if (
    !(await db
      .prepare("SELECT 1 FROM sessions WHERE id_hash=? AND revoked=0 AND expires_at>?")
      .bind(grant.session_hash, t)
      .first())
  )
    return denied();
  const storage = new Storage(live);
  if (
    !(await db
      .prepare("SELECT 1 FROM objects WHERE key=? AND etag=? AND category='files' AND is_folder=0")
      .bind(grant.object_key, grant.etag)
      .first())
  )
    return denied();
  try {
    const obj = await storage.get(grant.object_key);
    if (!obj || obj.etag !== grant.etag) return denied();
    if (grant.share_id)
      await db.prepare("UPDATE shares SET access_count=access_count+1 WHERE id=?").bind(grant.share_id).run();
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new Response(obj.body, { headers });
  } finally {
    await storage.flushUsage();
  }
}
