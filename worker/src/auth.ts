import { preferredLanguage, APP_DISPLAY_NAME, brandSchema } from "../../shared/src/index";
import { saved, validateInstance } from "./settings";
import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { now } from "./storage/core";
import { loginPage } from "./login";

type AuthEnv = { Bindings: Env; Variables: { session: string; expires: number; loginNonce: string } };
const lifetime = 8 * 3600;
const encoder = new TextEncoder();

export function configured(env: Env) {
  return Boolean(
    env.ADMIN_USERNAME?.trim() &&
    env.ADMIN_USERNAME.length <= 128 &&
    env.ADMIN_PASSWORD &&
    env.ADMIN_PASSWORD.trim().length >= 12 &&
    env.ADMIN_PASSWORD.length <= 512 &&
    env.SESSION_SECRET &&
    env.SESSION_SECRET.trim().length >= 32,
  );
}
async function key(env: Env) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
function credentials(username?: string, password?: string) {
  return encoder.encode(JSON.stringify([username, password]));
}
export async function digest(env: Env, scope: string, value: string) {
  const data = scope === "session" ? [scope, value, env.ADMIN_USERNAME, env.ADMIN_PASSWORD] : [scope, value];
  const bytes = await crypto.subtle.sign("HMAC", await key(env), encoder.encode(JSON.stringify(data)));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
function local(url: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
function cookie(url: URL) {
  return url.protocol === "https:" ? "__Host-workspace" : "workspace-local";
}
const options = { path: "/", httpOnly: true, sameSite: "Strict" } as const;
export const auth = new Hono<AuthEnv>();
auth.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  c.header("Cache-Control", "private, no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "same-origin");
  c.header("Cross-Origin-Resource-Policy", "same-origin");
  if (url.protocol !== "https:" && !local(url)) return c.text("HTTPS required", 403);
  const read = ["GET", "HEAD"].includes(c.req.method);
  // These routes authenticate independently and never treat a Cookie as a bearer grant.
  if (
    [
      "/mcp",
      "/register",
      "/token",
      "/revoke",
      "/authorize",
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ].includes(url.pathname)
  ) {
    c.header("Referrer-Policy", "no-referrer");
    return next();
  }
  if (
    c.req.method === "PUT" &&
    /^\/api\/agent\/uploads\/[a-f0-9-]{36}(?:\/parts\/\d{1,3})?$/.test(url.pathname)
  ) {
    // Only a one-use bearer is accepted here, never an administrator cookie.
    const origin = c.req.header("origin");
    if (origin && origin !== url.origin) return c.json({ ok: false, code: "bad_origin" }, 403);
    return next();
  }
  if (!read && (c.req.header("origin") !== url.origin || c.req.header("sec-fetch-site") === "cross-site")) {
    return c.json({ ok: false, code: "bad_origin", hint: "Use the same origin." }, 403);
  }
  if ((c.req.path === "/admin/login" && read) || (c.req.path === "/api/login" && c.req.method === "POST")) {
    const nonce = crypto.randomUUID();
    c.set("loginNonce", nonce);
    c.header(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
    );
    return next();
  }
  const path = url.pathname;
  if (read && path.startsWith("/media/")) {
    // Never vary public media by admin cookies. Only successful reads are cacheable.
    await next();
    c.header("Cross-Origin-Resource-Policy", "cross-origin");
    if (![200, 206, 304].includes(c.res.status)) c.header("Cache-Control", "private, no-store");
    return;
  }
  if (read && (/^\/(assets|icons)\//.test(path) || path === "/manifest.webmanifest")) return next();
  if (
    (read &&
      (path === "/api/ticket-header" ||
        path.startsWith("/s/") ||
        path.startsWith("/p/") ||
        path.startsWith("/api/public/shares/"))) ||
    (c.req.method === "POST" && path.startsWith("/api/public/shares/") && path.endsWith("/verify"))
  ) {
    await next();
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    if (!c.res.headers.has("X-Frame-Options")) c.header("X-Frame-Options", "DENY");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    return;
  }
  if (path.startsWith("/_system/")) return c.notFound();
  const session = await adminSession(c);
  if (session) {
    c.set("session", session.id);
    c.set("expires", session.expires);
    await next();
    c.header("Cache-Control", "private, no-store");
    return;
  }
  if (read && !/^\/(media|files|api)(\/|$)/.test(path)) return c.redirect("/admin/login", 303);
  return c.json({ ok: false, code: "unauthorized", hint: "请先登录。" }, 401);
});
function lang(c: Context<AuthEnv>) {
  return preferredLanguage(c.req.header("cookie"), c.req.header("accept-language"));
}
async function identity(env: Env) {
  // A missing migration should not prevent the locked sign-in page from rendering.
  if (!env.DB) return {};
  const row = await saved(env).catch(() => null);
  if (!row) return {};
  const brand = brandSchema.safeParse(JSON.parse(row.config));
  return brand.success ? brand.data : {};
}
auth.get("/admin/login", async (c) => {
  const option = c.req.query("lang");
  const selected = option === "en" || option === "zh" ? option : lang(c);
  if (option === "en" || option === "zh")
    setCookie(c, "acks_lang", option, {
      path: "/",
      sameSite: "Lax",
      secure: new URL(c.req.url).protocol === "https:",
      maxAge: 31536000,
    });
  return c.html(
    loginPage(
      c.var.loginNonce,
      configured(c.env) ? "" : "管理员密钥尚未配置，工作台已锁定。",
      selected === "en",
      await identity(c.env),
    ),
  );
});
auth.get("/manifest.webmanifest", async (c, next) => {
  if (!c.env.DB || !c.env.ASSETS) return next();
  const brand = await identity(c.env);
  const manifest = await c.env.ASSETS.fetch(c.req.raw);
  if (!manifest.ok || !manifest.headers.get("Content-Type")?.includes("json")) return manifest;
  const data = await manifest.json<{ icons: object[] }>();
  const name = brand.siteName || APP_DISPLAY_NAME;
  return new Response(
    JSON.stringify({
      ...data,
      name,
      short_name: name,
      lang: lang(c) === "en" ? "en" : "zh-CN",
      icons: brand.siteLogo
        ? [{ src: brand.siteLogo, sizes: "any", purpose: "any" }, ...data.icons]
        : data.icons,
    }),
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, no-store" } },
  );
});
auth.post("/api/login", bodyLimit({ maxSize: 8192 }), async (c) => {
  const env = c.env;
  if (!configured(env) || !env.DB)
    return c.html(loginPage(c.var.loginNonce, "管理员密钥或数据库尚未配置。", lang(c) === "en"), 503);
  const form = new URLSearchParams(await c.req.text());
  const status = await checkOwner(env, c.req.header("cf-connecting-ip") || "local", form);
  if (status === 429) c.header("Retry-After", "600");
  if (status !== 200)
    return c.html(
      loginPage(
        c.var.loginNonce,
        status === 429 ? "尝试过于频繁，请稍后再试。" : "账号或密码不正确。",
        lang(c) === "en",
        await identity(env),
      ),
      status,
    );
  const time = now();
  const url = new URL(c.req.url);
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const id = await digest(env, "session", token);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions(id_hash,created_at,expires_at) VALUES(?,?,?)").bind(
      id,
      time,
      time + lifetime,
    ),
  ]);
  setCookie(c, cookie(url), token, { ...options, secure: url.protocol === "https:", maxAge: lifetime });
  if (env.SETUP_CONFIG && !(await saved(env))) {
    try {
      await validateInstance(env, url.origin, JSON.parse(env.SETUP_CONFIG), "cli");
    } catch {
      // Never expose bootstrap values or credentials. Allow recovery via the same settings page.
      return c.redirect("/admin/settings?check=failed", 303);
    }
  }
  return c.redirect("/admin", 303);
});
auth.post("/api/logout", async (c) => {
  await c.env.DB.prepare("UPDATE sessions SET revoked=1 WHERE id_hash=?").bind(c.var.session).run();
  const url = new URL(c.req.url);
  setCookie(c, cookie(url), "", { ...options, secure: url.protocol === "https:", maxAge: 0 });
  return c.redirect("/admin/login", 303);
});
auth.get("/api/session", async (c) => {
  const row = await saved(c.env);
  return c.json({
    expires: c.var.expires,
    brand: row ? brandSchema.parse(JSON.parse(row.config)) : {},
    ready: !!row && JSON.parse(row.config).publicBaseUrl === new URL(c.req.url).origin,
  });
});

export async function checkOwner(env: Env, ip: string, form: URLSearchParams) {
  const source = await digest(env, "login", ip);
  const time = now();
  const limit = env.DB.prepare(`INSERT INTO login_attempts(source,attempts,expires_at) VALUES(?,1,?)
 ON CONFLICT(source) DO UPDATE SET attempts=login_attempts.attempts+1 RETURNING attempts`);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM login_attempts WHERE expires_at<=?").bind(time),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at<=? OR revoked=1").bind(time),
  ]);
  const row = await limit.bind(source, time + 600).first<{ attempts: number }>();
  if (!row || row.attempts > 8) {
    return 429;
  }

  const mac = await key(env);
  const expected = await crypto.subtle.sign("HMAC", mac, credentials(env.ADMIN_USERNAME, env.ADMIN_PASSWORD));
  if (
    !(await crypto.subtle.verify(
      "HMAC",
      mac,
      expected,
      credentials(form.get("username") || "", form.get("password") || ""),
    ))
  ) {
    return 401;
  }
  await env.DB.prepare("DELETE FROM login_attempts WHERE source=?").bind(source).run();
  return 200;
}

export async function adminSession<T extends { Bindings: Env }>(c: Context<T>) {
  const url = new URL(c.req.url);
  const token = getCookie(c, cookie(url));
  if (configured(c.env) && token && /^[a-f0-9]{64}$/.test(token)) {
    const id = await digest(c.env, "session", token);
    const session = await c.env.DB.prepare(
      "SELECT expires_at FROM sessions WHERE id_hash=? AND revoked=0 AND expires_at>?",
    )
      .bind(id, now())
      .first<{ expires_at: number }>();
    if (session) {
      return { id, expires: session.expires_at };
    }
  }
  return false;
}
