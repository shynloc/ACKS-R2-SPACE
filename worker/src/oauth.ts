import { preferredLanguage, type SiteBrand } from "../../shared/src/index";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { checkOwner, configured, digest } from "./auth";
import { consent } from "./consent";
import { fingerprint, randomToken } from "./access";
import { now } from "./storage/core";

export const oauth = new Hono<{ Bindings: Env; Variables: { brand: SiteBrand } }>();
const protectedPath = "/.well-known/oauth-protected-resource";
const serverPath = "/.well-known/oauth-authorization-server";
const limit = bodyLimit({ maxSize: 16384 });
const accessTTL = 3600;
const refreshTTL = 30 * 86400;
const safeRedirect = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        !url.username &&
        !url.password &&
        !value.includes("#") &&
        !/[\s\\]/.test(value) &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) &&
        !["code", "state", "error", "iss"].some((k) => url.searchParams.has(k))
      );
    } catch {
      return false;
    }
  });
const registration = z.object({
  client_name: z.string().trim().min(1).max(100).default("MCP Client"),
  redirect_uris: z.array(safeRedirect).min(1).max(10),
  token_endpoint_auth_method: z.literal("none").default("none"),
  grant_types: z.array(z.enum(["authorization_code", "refresh_token"])).optional(),
  response_types: z.array(z.literal("code")).optional(),
});
async function challenge(verifier: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
function duplicate(p: URLSearchParams) {
  const keys = new Set<string>();
  for (const [k] of p) {
    if (keys.has(k)) return true;
    keys.add(k);
  }
  return false;
}

for (const path of [
  serverPath,
  protectedPath,
  protectedPath + "/mcp",
  "/register",
  "/token",
  "/revoke",
  "/authorize",
  "/mcp",
]) {
  oauth.use(path, async (c, next) => {
    if (!configured(c.env) || !c.env.DB || c.env.PUBLIC_BASE_URL !== new URL(c.req.url).origin)
      return c.json({ error: "temporarily_unavailable" }, 503);
    if (path !== "/authorize" && path !== "/mcp") {
      c.header("Access-Control-Allow-Origin", "*");
      c.header("Access-Control-Allow-Headers", "Content-Type");
      c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      if (c.req.method === "OPTIONS") return c.body(null, 204);
    }
    await next();
  });
}
oauth.get(serverPath, (c) => {
  const issuer = c.env.PUBLIC_BASE_URL;
  return c.json({
    issuer,
    authorization_endpoint: issuer + "/authorize",
    token_endpoint: issuer + "/token",
    registration_endpoint: issuer + "/register",
    revocation_endpoint: issuer + "/revoke",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    scopes_supported: ["mcp"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
  });
});
for (const path of [protectedPath, protectedPath + "/mcp"])
  oauth.get(path, (c) =>
    c.json({
      resource: c.env.PUBLIC_BASE_URL + "/mcp",
      authorization_servers: [c.env.PUBLIC_BASE_URL],
      scopes_supported: ["mcp"],
      bearer_methods_supported: ["header"],
    }),
  );

oauth.post("/register", limit, async (c) => {
  if (!c.req.header("content-type")?.startsWith("application/json"))
    return c.json({ error: "invalid_client_metadata" }, 400);
  const db = c.env.DB,
    t = now();
  const ip = await digest(c.env, "registration", c.req.header("cf-connecting-ip") || "local");
  const rate = await db
    .prepare(
      `INSERT INTO login_attempts(source,attempts,expires_at) VALUES (?,1,?)
 ON CONFLICT(source) DO UPDATE SET attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,
 expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END RETURNING attempts`,
    )
    .bind(ip, t + 600, t, t)
    .first<{ attempts: number }>();
  if (!rate || rate.attempts > 12) return c.json({ error: "rate_limited" }, 429);
  const parsed = registration.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_client_metadata" }, 400);
  const meta = parsed.data,
    id = crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM login_attempts WHERE expires_at<=?").bind(t),
    db.prepare("DELETE FROM oauth_codes WHERE expires_at<=?").bind(t),
    db.prepare("DELETE FROM oauth_tokens WHERE refresh_expires_at<=?").bind(t),
    db
      .prepare(
        "DELETE FROM oauth_clients WHERE created_at<? AND NOT EXISTS(SELECT 1 FROM oauth_tokens t WHERE t.client_id=oauth_clients.client_id) AND NOT EXISTS(SELECT 1 FROM oauth_codes g WHERE g.client_id=oauth_clients.client_id)",
      )
      .bind(t - 30 * 86400),
    db
      .prepare("INSERT INTO oauth_clients(client_id,client_name,redirect_uris,created_at) VALUES(?,?,?,?)")
      .bind(id, meta.client_name, JSON.stringify(meta.redirect_uris), t),
  ]);
  return c.json(
    {
      ...meta,
      client_id: id,
      client_id_issued_at: t,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    201,
  );
});

oauth.on(["GET", "POST"], "/authorize", limit, async (c) => {
  const env = c.env,
    issuer = env.PUBLIC_BASE_URL;
  c.header(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  const url = new URL(c.req.url),
    params = url.searchParams;
  const id = params.get("client_id"),
    uri = params.get("redirect_uri"),
    proof = params.get("code_challenge");
  if (
    !id ||
    !uri ||
    duplicate(params) ||
    !safeRedirect.safeParse(uri).success ||
    params.get("response_type") !== "code" ||
    params.get("code_challenge_method") !== "S256" ||
    !proof ||
    !/^[-_a-z0-9A-Z]{43}$/.test(proof) ||
    (params.has("resource") && params.get("resource") !== issuer + "/mcp") ||
    (params.has("scope") && params.get("scope") !== "mcp")
  )
    return c.json({ error: "invalid_request" }, 400);
  const client = await env.DB.prepare("SELECT client_name,redirect_uris FROM oauth_clients WHERE client_id=?")
    .bind(id)
    .first<{ client_name: string; redirect_uris: string }>();
  if (!client || !JSON.parse(client.redirect_uris).includes(uri))
    return c.json({ error: "invalid_client" }, 400);
  // Browsers send Origin: null for a form posted under no-referrer.
  // Limit the form referrer to this origin. Redirect responses keep no-referrer.
  const render = (error = "") => {
    c.header("Referrer-Policy", "same-origin");
    return consent(
      client.client_name,
      uri,
      issuer,
      error,
      preferredLanguage(c.req.header("cookie"), c.req.header("accept-language")) === "en",
      c.var.brand?.siteName,
    );
  };
  if (c.req.method === "GET" || c.req.method === "HEAD") return c.html(render());
  if (
    c.req.header("origin") !== issuer ||
    c.req.header("sec-fetch-site") === "cross-site" ||
    !c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded")
  )
    return c.json({ error: "access_denied" }, 403);
  const form = new URLSearchParams(await c.req.text());
  const callback = new URL(uri);
  if (params.has("state")) callback.searchParams.set("state", params.get("state")!);
  callback.searchParams.set("iss", issuer);
  if (form.get("decision") !== "allow") {
    callback.searchParams.set("error", "access_denied");
    return c.redirect(callback.href, 303);
  }
  const status = await checkOwner(env, c.req.header("cf-connecting-ip") || "local", form);
  if (status !== 200)
    return c.html(render(status === 429 ? "尝试过于频繁，请稍后再试。" : "账号或密码不正确。"), status);
  const code = randomToken("code_");
  await env.DB.prepare(
    "INSERT INTO oauth_codes(code_hash,client_id,redirect_uri,code_challenge,scope,expires_at,created_at) VALUES(?,?,?,?,'mcp',?,?)",
  )
    .bind(await fingerprint(env, code), id, uri, proof, now() + 120, now())
    .run();
  callback.searchParams.set("code", code);
  return c.redirect(callback.href, 303);
});

oauth.post("/token", limit, async (c) => {
  const env = c.env,
    db = env.DB,
    t = now();
  if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded"))
    return c.json({ error: "invalid_request" }, 400);
  const form = new URLSearchParams(await c.req.text()),
    client = form.get("client_id");
  if (
    duplicate(form) ||
    !client ||
    form.has("client_secret") ||
    (form.has("scope") && form.get("scope") !== "mcp")
  )
    return c.json({ error: "invalid_request" }, 400);
  if (form.has("resource") && form.get("resource") !== env.PUBLIC_BASE_URL + "/mcp")
    return c.json({ error: "invalid_target" }, 400);
  const kind = form.get("grant_type"),
    access = randomToken("at_"),
    refresh = randomToken("rt_");
  const insert = `INSERT INTO oauth_tokens(id,access_token_hash,refresh_token_hash,client_id,scope,access_expires_at,refresh_expires_at,created_at)
 SELECT ?,?,?,client_id,'mcp',?, ?,? FROM `;
  const values = [
    crypto.randomUUID(),
    await fingerprint(env, access),
    await fingerprint(env, refresh),
    t + accessTTL,
    t + refreshTTL,
    t,
  ];
  let issue: D1PreparedStatement, consume: D1PreparedStatement;
  if (kind === "authorization_code") {
    const verifier = form.get("code_verifier") || "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return c.json({ error: "invalid_grant" }, 400);
    const hash = await fingerprint(env, form.get("code") || "");
    const where =
      " WHERE code_hash=? AND client_id=? AND redirect_uri=? AND code_challenge=? AND expires_at>? AND used=0";
    const args = [hash, client, form.get("redirect_uri") || "", await challenge(verifier), t];
    issue = db.prepare(insert + "oauth_codes" + where).bind(...values, ...args);
    consume = db.prepare("UPDATE oauth_codes SET used=1" + where).bind(...args);
  } else if (kind === "refresh_token") {
    const hash = await fingerprint(env, form.get("refresh_token") || "");
    const where = " WHERE refresh_token_hash=? AND client_id=? AND refresh_expires_at>? AND revoked=0";
    const args = [hash, client, t];
    issue = db.prepare(insert + "oauth_tokens" + where).bind(...values, ...args);
    consume = db.prepare("UPDATE oauth_tokens SET revoked=1" + where).bind(...args);
  } else return c.json({ error: "unsupported_grant_type" }, 400);
  // INSERT ... SELECT and consumption share a D1 transaction. Only one concurrent
  // exchange can observe the original grant in the unused state.
  const [result] = await db.batch([issue, consume]);
  if (!result.meta.changes) {
    if (kind === "refresh_token") {
      const hash = await fingerprint(env, form.get("refresh_token") || "");
      await db
        .prepare(
          "UPDATE oauth_tokens SET revoked=1 WHERE client_id=? AND EXISTS(SELECT 1 FROM oauth_tokens WHERE refresh_token_hash=? AND client_id=? AND revoked=1 AND refresh_expires_at>?)",
        )
        .bind(client, hash, client, t)
        .run();
    }
    return c.json({ error: "invalid_grant" }, 400);
  }
  return c.json({
    access_token: access,
    refresh_token: refresh,
    expires_in: accessTTL,
    token_type: "Bearer",
    scope: "mcp",
  });
});
oauth.post("/revoke", limit, async (c) => {
  const form = new URLSearchParams(await c.req.text());
  if (!form.get("token") || duplicate(form)) return c.json({ error: "invalid_request" }, 400);
  const hash = await fingerprint(c.env, form.get("token")!);
  await c.env.DB.prepare(
    "UPDATE oauth_tokens SET revoked=1 WHERE (access_token_hash=? OR refresh_token_hash=?) AND (? IS NULL OR client_id=?)",
  )
    .bind(hash, hash, form.get("client_id"), form.get("client_id"))
    .run();
  return c.body(null, 200);
});
