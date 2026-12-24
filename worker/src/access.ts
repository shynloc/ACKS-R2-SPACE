import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { configured, digest } from "./auth";
import { now } from "./storage/core";

export function randomToken(prefix: string) {
  return (
    prefix +
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("")
  );
}
// Bind bearer grants to this instance and the current owner. Credential changes
// invalidate outstanding grants as well as browser sessions.
export function fingerprint(env: Env, value: string) {
  return digest(env, "session", JSON.stringify(["delegated", env.PUBLIC_BASE_URL, value]));
}
export async function bearer(env: Env, header?: string) {
  const token = header?.match(/^Bearer ((?:pat|at)_[a-f0-9]{64})$/i)?.[1];
  if (!token || !configured(env)) return false;
  const hash = await fingerprint(env, token);
  const t = now();
  // Always verify the live grant. Coalesce only the display timestamp.
  const pat = token.startsWith("pat_");
  const predicate = pat
    ? "token_hash=? AND revoked=0"
    : "access_token_hash=? AND revoked=0 AND access_expires_at>? AND scope='mcp'";
  const table = pat ? "pats" : "oauth_tokens";
  const args = pat ? [hash] : [hash, t];
  const [, active] = await env.DB.batch([
    env.DB.prepare(
      "UPDATE " +
        table +
        " SET last_used_at=? WHERE " +
        predicate +
        " AND (last_used_at IS NULL OR last_used_at<=?)",
    ).bind(t, ...args, t - 60),
    env.DB.prepare("SELECT id FROM " + table + " WHERE " + predicate).bind(...args),
  ]);
  return active.results.length === 1 ? hash : false;
}

export const access = new Hono<{ Bindings: Env }>();
access.get("/api/access", async (c) => {
  const db = c.env.DB;
  const [pats, clients] = await db.batch([
    db.prepare(
      "SELECT id,name,prefix,created_at,last_used_at FROM pats WHERE revoked=0 ORDER BY created_at DESC",
    ),
    db
      .prepare(
        `SELECT c.client_id AS id,c.client_name AS name,c.redirect_uris,min(t.created_at) AS created_at,max(t.last_used_at) AS last_used_at
   FROM oauth_clients c JOIN oauth_tokens t ON t.client_id=c.client_id WHERE t.revoked=0 AND t.refresh_expires_at>? GROUP BY c.client_id ORDER BY created_at DESC`,
      )
      .bind(now()),
  ]);
  return c.json({ pats: pats.results, clients: clients.results });
});
access.post("/api/access/pats", bodyLimit({ maxSize: 2048 }), async (c) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(64) }).parse(await c.req.json());
  const token = randomToken("pat_");
  await c.env.DB.prepare("INSERT INTO pats(id,name,prefix,token_hash,created_at) VALUES (?,?,?,?,?)")
    .bind(crypto.randomUUID(), name, token.slice(0, 12), await fingerprint(c.env, token), now())
    .run();
  return c.json({ token }, 201);
});
access.delete("/api/access/:kind/:id", async (c) => {
  const kind = z.enum(["pats", "clients"]).parse(c.req.param("kind"));
  const id = z.uuid().parse(c.req.param("id"));
  const db = c.env.DB;
  if (kind === "pats") await db.prepare("UPDATE pats SET revoked=1 WHERE id=?").bind(id).run();
  else
    await db.batch(
      [
        "DELETE FROM oauth_tokens WHERE client_id=?",
        "DELETE FROM oauth_codes WHERE client_id=?",
        "DELETE FROM oauth_clients WHERE client_id=?",
      ].map((q) => db.prepare(q).bind(id)),
    );
  return c.json({ ok: true });
});

access.post("/api/access/revoke-all", bodyLimit({ maxSize: 2048 }), async (c) => {
  z.strictObject({ confirm: z.literal(true) }).parse(await c.req.json());
  const db = c.env.DB;
  // End all browser sessions, including the caller. Never touch visitor grants,
  // file shares, owner secrets or object storage.
  await db.batch([
    db.prepare("DELETE FROM oauth_codes"),
    db.prepare("DELETE FROM oauth_tokens"),
    db.prepare("DELETE FROM oauth_clients"),
    db.prepare("UPDATE pats SET revoked=1 WHERE revoked=0"),
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM preview_grants WHERE session_hash IS NOT NULL"),
  ]);
  return c.json({ ok: true });
});
