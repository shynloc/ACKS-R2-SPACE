import { migrateLocal } from "../scripts/local-migrations.mjs";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { type ObjectPage, type StorageItem } from "../shared/src/index";

// Synthetic inputs scoped to this isolated Miniflare process. Never written to dev or deployment config.
const secrets = {
  ADMIN_USERNAME: crypto.randomUUID(),
  ADMIN_PASSWORD: crypto.randomUUID(),
  SESSION_SECRET: crypto.randomUUID(),
};
const origin = "https://workspace.example.net";
let cookie: string;
const config = {
  publicBaseUrl: origin,
  previewBaseUrl: "",
  filesPrefix: "files/",
  mediaPrefix: "media/",
  systemPrefix: "_system/",
};
function login(password = secrets.ADMIN_PASSWORD) {
  return mf.dispatchFetch(origin + "/api/login", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ username: secrets.ADMIN_USERNAME, password }).toString(),
    redirect: "manual",
  });
}
let mf: Miniflare;
let db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
let bucket: Awaited<ReturnType<Miniflare["getR2Bucket"]>>;

beforeAll(async () => {
  const bundle = await build({
    entryPoints: ["worker/src/index.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-12-22",
      bindings: {
        ...JSON.parse(readFileSync("wrangler.jsonc", "utf8")).vars,
        ...secrets,
        PREVIEW_BASE_URL: "https://preview.example.net",
        HTML_PREVIEW_ENABLED: "true",
        ...(process.env.TEST_WILDCARD
          ? { PUBLISH_DOMAIN: "sites.example.org" }
          : { PUBLISH_ORIGIN: "https://pages.example.org" }),
        SETUP_CONFIG: JSON.stringify(config),
      },
      outboundService: (request: Request) => {
        const u = new URL(request.url);
        if (
          u.origin !== "https://assets.example.net" ||
          request.headers.has("cookie") ||
          request.headers.has("authorization")
        )
          return new Response(null, { status: 403 });
        if (u.pathname === "/redirect") return Response.redirect("https://untrusted.example/");
        return new Response("sample", { headers: { "content-type": "image/png" } });
      },
      serviceBindings: { ASSETS: (req: Request) => new Response(new URL(req.url).pathname) },
      r2Buckets: ["BUCKET"],
      d1Databases: ["DB"],
    }),
  );
  db = await mf.getD1Database("DB");
  bucket = await mf.getR2Bucket("BUCKET");
  await migrateLocal(db);
}, 15000);

afterAll(async () => {
  await mf?.dispose();
});

beforeEach(async () => {
  await db.batch(
    [
      "web_versions",
      "web_publications",
      "trash",
      "shares",
      "objects",
      "usage_monthly",
      "upload_sessions",
      "storage_locks",
    ].map((table) => db.prepare("DELETE FROM " + table)),
  );
  const response = await login();
  expect(response.status).toBe(303);
  cookie = response.headers.get("set-cookie")!.split(";")[0];
  const keys = (await bucket.list()).objects.map((obj) => obj.key);
  if (keys.length) await bucket.delete(keys);
  await db.prepare("DELETE FROM usage_monthly").run();
});

function request(path: string, init?: RequestInit) {
  return mf.dispatchFetch(origin + path, {
    ...init,
    headers: { cookie, origin, ...init?.headers },
    redirect: "manual",
  });
}

async function api(path: string, body?: unknown, status = 200) {
  const response = await request(
    "/api/" + path,
    body === undefined
      ? {}
      : {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        },
  );
  const data = (await response.json()) as ObjectPage & {
    code: string;
    upload_id: string;
    total: unknown;
    usage: unknown;
  };
  expect(response.status, JSON.stringify(data)).toBe(status);
  if (status >= 400)
    expect(data).toMatchObject({ ok: false, hint: expect.any(String), code: expect.any(String) });
  return data;
}

async function put(key: string, content = "hello", type = "text/plain", status = 200) {
  const response = await request("/api/objects?key=" + encodeURIComponent(key), {
    method: "PUT",
    body: content,
    headers: { "Content-Type": type },
  });
  const data = (await response.json()) as { item: StorageItem };
  expect(response.status, JSON.stringify(data)).toBe(status);
  return data.item;
}

const endpoint = "shares/publications";
async function edit(id: string, body: object, status = 200) {
  const r = await request("/api/" + endpoint + "/" + id, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await r.json()) as any;
  expect(r.status, JSON.stringify(data)).toBe(status);
  return data.share;
}
it("isolates active HTML, immutable nested resources, stale writers, rollbacks and revocation", async () => {
  await api("objects/folder", { key: "files/site/" }, 201);
  await api("objects/folder", { key: "files/site/lib/" }, 201);
  const key = "files/site/index.html",
    raw = '<svg></svg><script type="module" src="lib/app.js"></script>';
  await put(key, raw, "text/html");
  const js = await put("files/site/lib/app.js", "document.title='first'");
  const css = await put("files/other.css", "bad");
  const options = { renderMode: "interactive", key };
  await api(endpoint, { ...options, assets: [{ key: css.key, etag: css.etag }] }, 400);
  await api(endpoint, { ...options, externalOrigins: ["https://host.example/path"] }, 400);
  await api(endpoint, { ...options, assets: [{ key: js.key, etag: "old" }] }, 409);
  const { share: p } = (await api(endpoint, {
    ...options,
    assets: [{ key: js.key, etag: js.etag }],
    externalOrigins: ["https://assets.example.net"],
  })) as any;
  const view = (path = "", headers = {}) => mf.dispatchFetch(p.url + path, { headers });
  if (!process.env.TEST_WILDCARD)
    expect((await mf.dispatchFetch("https://pages.example.org/api/session")).status).toBe(404);
  const home = await view();
  expect(await home.text()).toBe(raw);
  expect(home.headers.get("content-security-policy")).toContain("https://assets.example.net");
  expect((await view("lib/app.js")).headers.get("content-type")).toContain("javascript");
  expect((await view("api/session")).status).toBe(404);
  expect((await view("lib/app.js", { "service-worker": "script" })).status).toBe(404);
  expect((await view("lib/app.js", { range: "bytes=0-2" })).status).toBe(206);
  expect((await view("lib/app.js", { range: "bytes=999-" })).status).toBe(416);
  await put(key, "second", "text/html");
  expect(await (await view()).text()).toBe(raw);
  const updated = { ...options, projectId: p.id, expectedRevision: p.revision };
  const { share: q } = (await api(endpoint, updated)) as any;
  expect(q.url).toBe(p.url);
  await api(endpoint, updated, 409);
  expect(await (await view()).text()).toBe("second");
  expect((await view("lib/app.js")).status).toBe(404);
  const v = (await api(endpoint + "?id=" + p.id)) as any;
  expect(v.versions).toHaveLength(2);
  await edit(p.id, { rollbackTo: p.version, expectedRevision: q.revision });
  expect(await (await view("lib/app.js")).text()).toContain("first");
  await edit(p.id, { status: "revoked" });
  expect((await view()).status).toBe(404);
  expect((await view("lib/app.js")).status).toBe(404);
});
it("gates downloads and expires signed grants on settings changes", async () => {
  const key = "files/archive.zip";
  await put(key, "binary");
  const { share: p } = (await api(endpoint, { key, password: "secret", renderMode: "download" })) as any;
  expect((await mf.dispatchFetch(p.url)).status).toBe(401);
  const unlock = (code: string) =>
    mf.dispatchFetch(p.url + "__space", {
      method: "POST",
      headers: { origin: new URL(p.url).origin, "content-type": "application/x-www-form-urlencoded" },
      body: "code=" + code,
      redirect: "manual",
    });
  expect((await unlock("bad")).status).toBe(403);
  const approved = await unlock("secret");
  expect(approved.status).toBe(303);
  const headers = { cookie: approved.headers.get("set-cookie")!.split(";")[0] };
  const file = await mf.dispatchFetch(p.url, { headers });
  expect(file.headers.get("content-disposition")).toContain("attachment");
  expect(await file.text()).toBe("binary");
  await edit(p.id, { expectedRevision: 1, password: "changed" });
  expect((await mf.dispatchFetch(p.url, { headers })).status).toBe(401);
  await edit(p.id, { expectedRevision: 2, expiresAt: 0 });
  expect((await mf.dispatchFetch(p.url)).status).toBe(404);
});
const mcpCall = (
  token: string,
  method = "tools/list",
  params: object = {},
  extra: Record<string, string> = {},
) =>
  mf.dispatchFetch(origin + "/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...extra,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
it("recommends a mode per HTML file, preserves URL and access, and rejects stale entry bytes", async () => {
  const key = "files/场景 #1.HTML";
  const inspect = () => api(endpoint + "/inspect?key=" + encodeURIComponent(key));
  const item = await put(key, "<canvas></canvas><script>draw()</script>", "text/html");
  expect(await inspect()).toMatchObject({
    interactive: true,
    enabled: true,
    entryEtag: item.etag,
    items: [],
  });
  const { share } = (await api(endpoint, {
    key,
    renderMode: "interactive",
    password: "test-code",
    expiresInDays: 7,
  })) as any;
  const other = "files/slide.html";
  await put(other, "<article><svg></svg>Text</article>", "text/html");
  await api(endpoint, { key: other, renderMode: "download" });
  expect(await api(endpoint + "/inspect?key=" + encodeURIComponent(other))).toMatchObject({
    interactive: false,
  });
  expect(await inspect()).toMatchObject({ items: [{ id: share.id, requiresPassword: true }] });
  await edit(share.id, { status: "revoked" });
  const newer = await put(key, "<script>draw2()</script>", "text/html");
  const update = { key, renderMode: "interactive", projectId: share.id, expectedRevision: 2, restore: true };
  await api(endpoint, { ...update, entryEtag: item.etag }, 409);
  expect((await mf.dispatchFetch(share.url)).status).toBe(404);
  expect(await api(endpoint, { ...update, entryEtag: newer.etag })).toMatchObject({
    share: {
      status: "active",
      requiresPassword: true,
      url: share.url,
      expiresAt: share.expiresAt,
      revision: 3,
    },
  });
});

it("uses the same MCP catalog to publish, list, roll back and revoke", async () => {
  const { token } = (await api("access/pats", { name: "release" }, 201)) as any;
  const call = async (name: string, args: object) => {
    const { result } = (await (await mcpCall(token, "tools/call", { name, arguments: args })).json()) as any;
    expect(result.isError, JSON.stringify(result)).toBeFalsy();
    return JSON.parse(result.content[0].text);
  };
  const app = "files/app.html";
  const html = "<canvas></canvas><script>document.title='Ready'</script>";
  const file = await put(app, html, "text/html");
  const draft = await call("publish_page", { key: app });
  expect(draft).toMatchObject({
    published: false,
    preflight: {
      recommendedMode: "interactive",
      items: [],
      entryEtag: file.etag,
    },
  });
  const args = { key: app, renderMode: "interactive", entryEtag: file.etag };
  expect((await call("publish_page", args)).published).toBe(false);
  expect((await call("list_shares", { publications: true })).items).toHaveLength(0);
  const site = await call("publish_page", { ...args, confirm: true });
  expect(site.published).toBe(true);
  expect(await (await mf.dispatchFetch(site.url)).text()).toBe(html);
  expect((await call("list_shares", { publications: true, key: app })).items).toHaveLength(1);
  const key = "files/post.html";
  await put(key, "v1");
  const { share: p } = await call("create_share", { renderMode: "interactive", key });
  expect((await call("list_shares", { publications: true })).items.some((v: any) => v.id === p.id)).toBe(
    true,
  );
  await put(key, "v2");
  await call("create_share", { renderMode: "interactive", key, projectId: p.id, expectedRevision: 1 });
  const versions = await call("list_shares", { projectId: p.id });
  expect(versions.versions.length).toBe(2);
  await call("update_share", { id: p.id, expectedRevision: 2, rollbackTo: p.version });
  expect(await (await mf.dispatchFetch(p.url)).text()).toBe("v1");
  await call("revoke_share", { id: p.id });
  expect((await mf.dispatchFetch(p.url)).status).toBe(404);
});

it("backs up historical assets and restores them disabled on a clean workspace", async () => {
  const { backup, restore, sha, reconcile } = await import("../scripts/maintenance/archive.mjs");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(tmpdir() + "/space-release-");
  const key = "files/demo.html";
  await put(key, "first");
  const { share } = (await api(endpoint, { renderMode: "interactive", key })) as any;
  await put(key, "next");
  await api(endpoint, { renderMode: "interactive", key, projectId: share.id, expectedRevision: 1 });
  const target = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {fetch(){return new Response()}}",
      compatibilityDate: "2026-12-22",
      r2Buckets: ["BUCKET"],
      d1Databases: ["DB"],
    }),
  );
  try {
    const DB = await target.getD1Database("DB"),
      BUCKET = await target.getR2Bucket("BUCKET");
    await migrateLocal(DB);
    const copy = await backup({ DB: db, BUCKET: bucket }, dir + "/copy", sha("isolated"));
    expect(copy.summary.versions).toBe(2);
    await restore({ DB, BUCKET }, dir + "/copy", {
      apply: true,
      origin: "https://recovery.example.net",
      digest: copy.summary.digest,
    });
    expect(
      await DB.prepare("SELECT active FROM web_publications WHERE id=?").bind(share.id).first("active"),
    ).toBe(0);
    expect(await reconcile({ DB, BUCKET })).toMatchObject({ changed: 0, missing: 0, checked: 3 });
  } finally {
    await target.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);
