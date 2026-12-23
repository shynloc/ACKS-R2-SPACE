import { parse, serialize } from "hono/utils/cookie";
import { encodeSharePath, parentPrefix } from "../../shared/src/index";
import { type Row, htmlTarget, resolvePath, status, mac } from "./shareAccess";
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

function sharePath(env: Env, row: Row) {
  const key = row.member_id ? parentPrefix(row.object_key) : row.object_key;
  return (
    "/s/" +
    encodeSharePath(key.slice(env.FILES_PREFIX.length)) +
    (row.member_id ? "?entry=" + encodeURIComponent(row.member_id) : "")
  );
}
export async function sharePreview(env: Env, row: Row) {
  if (!htmlEnabled(env, row.object_key) || !configured(env)) throw unavailable();
  const url = new URL(sharePath(env, row), env.PREVIEW_BASE_URL);
  if (row.password_hash) url.searchParams.set("grant", await issuePreview(env, row.object_key, row));
  return url.href;
}

async function issuePreview(env: Env, key: string, subject: { session: string } | Row) {
  if (!htmlEnabled(env, key) || !configured(env)) throw unavailable();
  const db = env.DB;
  const object = await db
    .prepare("SELECT etag FROM objects WHERE key=? AND is_folder=0 AND category='files'")
    .bind(key)
    .first<{ etag: string }>();
  if (!object || ("etag" in subject && subject.etag !== object.etag)) throw unavailable();
  const shared = "id" in subject;
  const token = shared ? crypto.randomUUID().replaceAll("-", "") : crypto.randomUUID() + crypto.randomUUID();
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
  return shared ? token : env.PREVIEW_BASE_URL + "/view?ticket=" + token;
}

export const preview = new Hono<{ Bindings: Env; Variables: { session: string } }>();
preview.get("/api/preview", async (c) => {
  const key = c.req.query("key") ?? "";
  c.header("Referrer-Policy", "no-referrer");
  return c.redirect(await issuePreview(c.env, key, { session: c.var.session }), 303);
});

// Consume once, even if a concurrent change has invalidated the grant.
async function consume(env: Env, token: string) {
  const hash = await digest(env, "preview", token);
  return env.DB.prepare("DELETE FROM preview_grants WHERE token_hash=? AND expires_at>? RETURNING *")
    .bind(hash, now())
    .first<Grant>();
}

async function previewGrant(env: Env, request: Request, url: URL, headers: Headers, row: Row) {
  const name = "__Host-preview_" + row.id;
  const signature = (end: string, sig?: string) =>
    mac(env, ["preview-cookie", row.id, row.unlock_version, end], sig);
  const grant = url.searchParams.get("grant");
  if (grant !== null) {
    if (!/^[a-f0-9]{32}$/.test(grant)) return false;
    const claim = await consume(env, grant);
    if (
      !claim ||
      claim.share_id !== row.id ||
      claim.unlock_version !== row.unlock_version ||
      claim.object_key !== row.object_key ||
      claim.etag !== row.etag ||
      claim.member_id !== (row.member_id ?? null)
    )
      return false;
    const end = Math.min(now() + 3600, row.expires_at ?? Infinity);
    headers.set(
      "Set-Cookie",
      serialize(name, end + "." + (await signature(String(end))), {
        httpOnly: true,
        secure: true,
        path: "/",
        sameSite: "Lax",
        maxAge: end - now(),
      }),
    );
    headers.set("Location", env.PREVIEW_BASE_URL + sharePath(env, row));
    return new Response(null, { status: 303, headers });
  }
  const cookie = parse(request.headers.get("cookie") || "", name)[name];
  const match = cookie?.match(/^(\d+)\.([a-f0-9]{64})$/);
  if (match && Number(match[1]) > now() && (await signature(match[1], match[2])) === true) return true;
  // A copied clean URL carries no authority. Prompt on the workspace host.
  headers.set("Location", env.PUBLIC_BASE_URL + sharePath(env, row));
  return new Response(null, { status: 303, headers });
}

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

  const admin = url.pathname === "/view";
  if (
    request.method !== "GET" ||
    (!admin && !url.pathname.startsWith("/s/")) ||
    env.HTML_PREVIEW_ENABLED !== "true" ||
    !configured(env)
  )
    return denied();
  const settings = await saved(env);
  if (!settings) return denied();
  const config = instanceSchema.parse(JSON.parse(settings.config));
  if (config.previewBaseUrl !== url.origin) return denied();
  const live = configuredEnv(env, config);
  const db = env.DB;
  let target: { object_key: string; etag: string; id?: string };
  if (admin) {
    const token = url.searchParams.get("ticket") ?? "";
    if (!/^[0-9a-f-]{72}$/.test(token)) return denied();
    const grant = await consume(env, token);
    if (
      !grant?.session_hash ||
      !htmlEnabled(live, grant.object_key) ||
      !(await db
        .prepare(
          `SELECT 1 FROM sessions,objects WHERE id_hash=? AND revoked=0 AND expires_at>?
          AND key=? AND etag=? AND is_folder=0 AND category='files'`,
        )
        .bind(grant.session_hash, now(), grant.object_key, grant.etag)
        .first())
    )
      return denied();
    target = grant;
  } else {
    const share = await resolvePath(live, url.pathname.slice(3));
    if (!share || status(share) !== "active") return denied();
    const file = await htmlTarget(live, share, url.searchParams.get("entry"));
    if (!file || !htmlEnabled(live, file.object_key)) return denied();
    if (file.password_hash) {
      const access = await previewGrant(live, request, url, headers, file);
      if (!access) return denied();
      if (access !== true) return access;
    } else if (url.searchParams.has("grant")) return denied();
    target = file;
  }
  const storage = new Storage(live);
  try {
    const obj = await storage.get(target.object_key);
    if (!obj || obj.etag !== target.etag) return denied();
    if (target.id)
      await db.prepare("UPDATE shares SET access_count=access_count+1 WHERE id=?").bind(target.id).run();
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new Response(obj.body, { headers });
  } finally {
    await storage.flushUsage();
  }
}
