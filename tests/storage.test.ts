import { migrateLocal } from "../scripts/local-migrations.mjs";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { toolGroups, CHUNK_BYTES, MAX_CHUNKS, type ObjectPage, type StorageItem } from "../shared/src/index";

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
    ["trash", "shares", "objects", "usage_monthly", "upload_sessions", "storage_locks"].map((table) =>
      db.prepare("DELETE FROM " + table),
    ),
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

it("syncs direct writes, replacement, HEAD, Unicode downloads and monthly usage", async () => {
  const key = "files/文 档#1.html";
  await put(key);
  const item = await put(key, "<h1>ok</h1>", "text/html");
  const path = "/files/" + encodeURIComponent(item.name);
  const head = await request(path, { method: "HEAD" });
  expect(head.headers.get("content-length")).toBe("11");
  expect(head.headers.get("etag")).toBe('"' + item.etag + '"');
  expect(await head.text()).toBe("");
  const file = await request(path);
  expect(file.headers.get("content-disposition")).toContain(
    "attachment; filename*=UTF-8''" + encodeURIComponent(item.name),
  );
  expect(await file.text()).toBe("<h1>ok</h1>");
  expect((await api("objects")).items[0]).toMatchObject({
    key,
    etag: item.etag,
    size: 11,
    content_type: "text/html",
  });
  expect(await api("stats")).toMatchObject({
    files: { count: 1, bytes: 11 },
    media: { count: 0, bytes: 0 },
    usage: { class_a_ops: 3, class_b_ops: 3, storage_bytes: 11 },
  });
  expect((await bucket.list()).objects).toHaveLength(1);
});

it("paginates folder-first, searches literal names, moves a tree and confirms multi-delete", async () => {
  await api("objects/folder", { key: "files/z%/" }, 201);
  await put("files/z%/a%.png", "png", "image/png");
  await put("files/a_.png");
  await put("media/a%.png");
  const page = await api("objects?prefix=files/&limit=1");
  expect(page.items.map((item) => item.key)).toEqual(["files/z%/"]);
  const next = await api("objects?prefix=files/&cursor=" + encodeURIComponent(page.cursor));
  expect(next.items.map((item) => item.key)).toEqual(["files/a_.png"]);
  expect(next.cursor).toBeNull();
  expect((await api("objects?keyword=a%25&category=files")).items).toHaveLength(1);
  expect((await api("objects?keyword=a%25")).items).toHaveLength(2);
  await api("objects/rename", { key: "files/z%/a%.png", name: "b.png" });
  await api("objects/move", { key: "files/z%/", target_folder: "media/", publish: true });
  const key = "media/z%/b.png";
  expect(await bucket.head("files/z%/a%.png")).toBeNull();
  expect(await bucket.head("files/z%/b.png")).toBeNull();
  expect(await bucket.head(key)).toMatchObject({ size: 3 });
  expect((await api("objects?prefix=media/z%25/")).items[0]).toMatchObject({ key, category: "media" });
  const media = await request("/media/z%25/b.png");
  expect(media.headers.get("content-disposition")).toContain("inline");
  expect(await media.text()).toBe("png");
  const keys = ["media/z%/", "files/a_.png"];
  await api("objects/delete", { keys }, 400);
  await api("objects/delete", { keys: keys.concat("files/gone"), confirm: true }, 404);
  expect(await bucket.head(key)).toBeTruthy();
  await api("objects/delete", { keys, confirm: true });
  expect((await bucket.list()).objects.map((o) => o.key)).toEqual(["media/a%.png"]);
  expect((await api("stats")).total).toEqual({ count: 1, bytes: 5 });
  expect((await request("/media/z%25/b.png")).status).toBe(404);
});

it("rejects invalid paths, system data, public admin requests, collisions and cycles", async () => {
  for (const key of ["files/", "files/../x", "files//x", "media/./x", "_system/x", "/files/x", "bad/x"]) {
    await put(key, "invalid", "text/plain", 400);
  }
  await api("objects?prefix=_system/", undefined, 400);
  expect((await mf.dispatchFetch("https://workspace.example.net/api/stats")).status).toBe(401);
  await put("files/x");
  await api("objects/folder", { key: "files/x/" }, 409);
  await api("objects/folder", { key: "files/y/" }, 201);
  await api("objects/move", { key: "files/y/", target_folder: "files/y/" }, 400);
  await api("objects/rename", { key: "files/x", name: "y" }, 409);
  await api("objects/rename", { key: "files/x", name: "../y" }, 400);
  expect(await (await bucket.get("files/x"))?.text()).toBe("hello");
});

it("streams independently encoded binary chunks and cleans up a completed session", async () => {
  const source = Buffer.from([0, 255, 129, 5, 6, 0, 77]);
  const key = "media/test.bin";
  const { upload_id } = await api("uploads/init", { key, total_size: source.length }, 201);
  const first = { upload_id, index: 0, base64_data: source.subarray(0, 2).toString("base64") };
  const second = { upload_id, index: 1, base64_data: source.subarray(2).toString("base64") };
  expect((await api("uploads/chunk", second, 409)).code).toBe("chunk_out_of_order");
  await api("uploads/chunk", first);
  await api("uploads/chunk", first, 409);
  await api("uploads/finish", { upload_id }, 409);
  expect((await api("objects?category=media")).items).toEqual([]);
  expect((await bucket.list({ prefix: "_system/" })).objects).toHaveLength(1);
  await api("uploads/chunk", second);
  await api("uploads/finish", { upload_id });
  expect(Buffer.from(await (await request("/media/test.bin")).arrayBuffer())).toEqual(source);
  expect((await bucket.list()).objects.map((o) => o.key)).toEqual([key]);
  expect((await api("stats")).usage).toMatchObject({ class_a_ops: 3, class_b_ops: 3 });
  await api("uploads/finish", { upload_id }, 409);
  await api("uploads/abort", { upload_id }, 409);
});

it("enforces size bounds, validates base64 and aborts expired uploads", async () => {
  const key = "files/test";
  expect((await api("uploads/init", { key, total_size: 1024 * 1024 * 1024 + 1 }, 413)).code).toBe(
    "upload_too_large",
  );
  const { upload_id } = await api("uploads/init", { key, total_size: CHUNK_BYTES }, 201);
  const send = (base64_data: string, status: number) =>
    api("uploads/chunk", { upload_id, index: 0, base64_data }, status);
  expect((await send("!!!", 400)).code).toBe("invalid_base64");
  expect((await send(Buffer.alloc(CHUNK_BYTES + 1).toString("base64"), 413)).code).toBe("chunk_too_large");
  await send(Buffer.alloc(CHUNK_BYTES).toString("base64"), 200);
  await db.prepare("UPDATE upload_sessions SET expires_at=0").run();
  await api("uploads/finish", { upload_id }, 410);
  await api("uploads/abort", { upload_id });
  await api("uploads/abort", { upload_id });
  expect((await bucket.list()).objects).toHaveLength(0);
  expect(await db.prepare("SELECT status FROM upload_sessions").first("status")).toBe("aborted");
});

it("keeps original bytes and metadata when a D1 commit fails", async () => {
  await put("files/original");
  await db
    .prepare(
      `CREATE TRIGGER fail_insert BEFORE INSERT ON objects
    BEGIN SELECT RAISE(ABORT, 'simulated metadata failure'); END`,
    )
    .run();
  try {
    await put("files/original", "replacement", "text/plain", 500);
    await api("objects/rename", { key: "files/original", name: "new" }, 500);
    expect((await bucket.list()).objects.map((o) => o.key)).toEqual(["files/original"]);
    expect(await (await request("/files/original")).text()).toBe("hello");
    expect((await api("objects")).items[0].size).toBe(5);
  } finally {
    await db.prepare("DROP TRIGGER fail_insert").run();
  }
});

it("accepts only one concurrent chunk and never publishes missing bytes", async () => {
  const key = "files/concurrent";
  const { upload_id } = await api("uploads/init", { key }, 201);
  const send = () =>
    request("/api/uploads/chunk", {
      method: "POST",
      body: JSON.stringify({ upload_id, index: 0, base64_data: "YQ==" }),
    });
  const results = await Promise.all([send(), send()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await db.prepare("SELECT chunk_count FROM upload_sessions").first("chunk_count")).toBe(1);
  await bucket.delete("_system/uploads/" + upload_id + "/0");
  expect((await api("uploads/finish", { upload_id }, 409)).code).toBe("missing_chunk");
  expect(await bucket.head(key)).toBeNull();
  expect((await api("objects")).items).toHaveLength(0);
  await api("uploads/abort", { upload_id });
});

it("handles empty files, disallows active media and blocks cross-origin mutations", async () => {
  const empty = await put("files/empty", "");
  expect(empty.size).toBe(0);
  await put("media/active.html", "<script></script>", "text/html");
  const file = await request("/media/active.html");
  expect(file.headers.get("content-disposition")).toContain("attachment");
  expect(file.headers.get("content-security-policy")).toContain("sandbox");
  const result = await request("/api/objects/delete", {
    method: "POST",
    headers: { origin: "https://example.org" },
    body: JSON.stringify({ keys: ["files/empty"], confirm: true }),
  });
  expect(result.status).toBe(403);
  expect(await bucket.head("files/empty")).toBeTruthy();
});

it("protects private routes and returns health and metadata only with a valid session", async () => {
  const { parseHealthResponse, parseMetaResponse } = await import("../shared/src/index");
  expect(parseHealthResponse(await api("health")).db).toBe("ok");
  expect(parseMetaResponse(await api("meta")).features).toMatchObject({
    adminShell: true,
    storageApi: true,
    multipartUpload: true,
    shares: true,
    mcp: true,
  });
  for (const path of ["/admin/files", "/", "/index.html", "/admin/settings"]) {
    const response = await mf.dispatchFetch(origin + path, { redirect: "manual" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("/admin/login");
  }
  for (const path of [
    "/files/example",
    "/api/shares",
    "/api/meta",
    "/api/health",
    "/api/objects",
    "/api/settings",
  ]) {
    for (const method of ["GET", "HEAD"]) {
      const response = await mf.dispatchFetch(origin + path, { method, redirect: "manual" });
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
  }
  expect((await login(crypto.randomUUID())).status).toBe(401);
  expect(
    (await mf.dispatchFetch(origin + "/api/objects", { method: "PUT", headers: { origin } })).status,
  ).toBe(401);
  const signed = await login();
  const header = signed.headers.get("set-cookie")!;
  for (const flag of ["__Host-", "HttpOnly", "Secure", "SameSite=Strict", "Path=/"])
    expect(header).toContain(flag);
  expect(header).not.toContain("Domain=");
  const id = await db.prepare("SELECT id_hash FROM sessions LIMIT 1").first<string>("id_hash");
  expect(header).not.toContain(id);
  expect((await request("/api/session", { headers: { cookie: cookie + "a" } })).status).toBe(401);
  expect((await request("/api/logout", { method: "POST" })).status).toBe(303);
  expect((await request("/api/session")).status).toBe(401);
  cookie = header.split(";")[0];
  await db.prepare("UPDATE sessions SET expires_at=0").run();
  expect((await request("/api/session")).status).toBe(401);
});

it("rate limits failed logins and rejects foreign form submissions", async () => {
  expect(
    (
      await mf.dispatchFetch(origin + "/api/login", {
        method: "POST",
        headers: { origin: "https://elsewhere.example.net" },
      })
    ).status,
  ).toBe(403);
  for (let i = 0; i < 8; i++) expect((await login(crypto.randomUUID())).status).toBe(401);
  expect((await login()).status).toBe(429);
  await db.prepare("UPDATE login_attempts SET expires_at=0").run();
  expect((await login()).status).toBe(303);
});

it("shares verification and persistence between CLI and manual setup", async () => {
  expect(await api("settings")).toMatchObject({ source: "cli", config, r2Bound: true });
  await db.prepare("DELETE FROM instance_settings").run();
  expect((await api("objects", undefined, 409)).code).toBe("setup_required");
  expect((await request("/media/file")).status).toBe(503);
  expect(await api("settings/check", config)).toMatchObject({ source: null });
  expect((await bucket.list()).objects).toHaveLength(0);
  await api("settings", { ...config, filesPrefix: "media/" }, 400);
  await api("settings", { ...config, publicBaseUrl: "https://elsewhere.example.net" }, 400);
  await api("settings", { ...config, previewBaseUrl: origin }, 400);
  const custom = { ...config, filesPrefix: "documents/" };
  expect(await api("settings", custom)).toMatchObject({ source: "manual", config: custom });
  await put("documents/text");
  expect(await (await request("/files/text")).text()).toBe("hello");
  expect((await api("settings", config, 409)).code).toBe("prefix_locked");
  await bucket.delete("documents/text");
  expect((await api("settings/check", custom, 409)).code).toBe("binding_mismatch");
  expect(await api("settings")).toMatchObject({ source: "manual", config: custom });
  await db.prepare("DELETE FROM instance_settings").run();
});

function guest(path: string, init: RequestInit = {}) {
  return mf.dispatchFetch(origin + path, { redirect: "manual", ...init });
}
async function createLink(key: string, options: Record<string, unknown> = {}) {
  const response = await request("/api/shares", {
    method: "POST",
    body: JSON.stringify({ key, ...options }),
  });
  expect(response.status).toBe(201);
  const { share } = (await response.json()) as { share: import("../shared/src/shares").Share };
  expect(share.url).toBe(
    origin +
      "/s/" +
      key
        .slice(key.indexOf("/") + 1)
        .split("/")
        .map(encodeURIComponent)
        .join("/"),
  );
  expect(share.id).toMatch(/^[0-9a-f]{48}$/);
  return share;
}
function edit(id: string, changes: unknown) {
  return request("/api/shares/" + id, { method: "PATCH", body: JSON.stringify(changes) });
}
function verify(path: string, password: string) {
  return guest(path + "/verify", { method: "POST", headers: { origin }, body: JSON.stringify({ password }) });
}

it("streams cacheable cross-origin media, ranges and conditional reads without exposing files", async () => {
  await put("media/demo.mp4", "0123456789", "video/mp4");
  const path = "/media/demo.mp4";
  const full = await guest(path);
  expect(full.status).toBe(200);
  expect(await full.text()).toBe("0123456789");
  for (const res of [full, await request(path), await guest(path, { method: "HEAD" })]) {
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("public");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  }
  for (const [range, bytes] of [
    ["bytes=1-3", "123"],
    ["bytes=8-", "89"],
    ["bytes=-3", "789"],
  ]) {
    const res = await guest(path, { headers: { range } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toContain("/10");
    expect(await res.text()).toBe(bytes);
  }
  const invalid = await guest(path, { headers: { range: "bytes=10-" } });
  expect(invalid.status).toBe(416);
  expect(invalid.headers.get("content-range")).toBe("bytes */10");
  expect((await guest(path, { headers: { "if-none-match": "W/" + full.headers.get("etag") } })).status).toBe(
    304,
  );
  for (const method of ["PUT", "DELETE", "POST"])
    expect((await guest(path, { method, headers: { origin } })).status).toBe(401);
  expect((await guest("/files/x", { headers: { "sec-fetch-mode": "navigate" } })).status).toBe(401);
  expect((await guest("/_system/uploads/foo")).status).toBe(404);
  await api("shares", { key: "media/demo.mp4" }, 400);
});

it("checks passwords per share, protects private keys, counts reads, rotates credentials and revokes", async () => {
  await api("objects/folder", { key: "files/private/" }, 201);
  const key = "files/private/report.pdf";
  await put(key, "0123456789", "application/pdf");
  const password = crypto.randomUUID();
  const share = await createLink(key, {
    password,
    expiresInDays: 7,
    note: "secret note",
    allowDownload: false,
  });
  const path = "/api/public/shares/private/report.pdf";
  expect(await db.prepare("SELECT password_hash FROM shares").first("password_hash")).not.toBe(password);
  const meta = await (await guest(path)).json();
  expect(meta).toMatchObject({
    requiresPassword: true,
    unlocked: false,
    allowDownload: false,
    name: "report.pdf",
    canPreview: true,
  });
  expect(JSON.stringify(meta)).not.toMatch(/private|note|key|hash|token|unlock_version/i);
  expect((await guest(path + "/content")).status).toBe(403);
  expect((await verify(path, "incorrect")).status).toBe(403);
  const result = await verify(path, password);
  expect(result.status).toBe(200);
  const header = result.headers.get("set-cookie")!;
  for (const field of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(header).toContain(field);
  const headers = { cookie: header.split(";")[0] };
  await put("files/other");
  const other = await createLink("files/other", { password });
  expect((await guest("/api/public/shares/" + other.id + "/content", { headers })).status).toBe(403);
  expect((await guest(path + "/content?download=1", { headers })).status).toBe(403);
  const pdf = await guest(path + "/content", { headers: { ...headers, range: "bytes=0-3" } });
  expect(pdf.status).toBe(206);
  expect(pdf.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  expect(await pdf.text()).toBe("0123");
  expect((await edit(share.id, { allowDownload: true })).status).toBe(200);
  const dl = await guest(path + "/content?download=1", { headers });
  expect(dl.headers.get("content-disposition")).toContain("attachment; filename*=UTF-8''report.pdf");
  expect(await dl.text()).toBe("0123456789");
  const list = await api("shares?status=active&keyword=REPORT");
  expect(list.items).toContainEqual(
    expect.objectContaining({ id: share.id, accessCount: 1, downloadCount: 1 }),
  );
  await edit(share.id, { password: "changed" });
  expect((await guest(path + "/content", { headers })).status).toBe(403);
  const next = { cookie: (await verify(path, "changed")).headers.get("set-cookie")!.split(";")[0] };
  await edit(share.id, { status: "revoked" });
  expect((await guest(path)).status).toBe(410);
  expect((await guest(path + "/content", { headers: next })).status).toBe(410);
  await edit(share.id, { status: "active" });
  expect((await guest(path + "/content", { headers: next })).status).toBe(403);
  await edit(share.id, { password: null });
  expect((await guest(path + "/content")).status).toBe(200);
  await edit(share.id, { expiresAt: 1 });
  expect((await guest(path)).status).toBe(410);
  expect((await guest(path + "/content")).status).toBe(410);
  expect((await api("shares?status=inactive")).items).toHaveLength(1);
  await edit(share.id, { expiresAt: null });
  expect((await request("/api/shares/" + share.id, { method: "DELETE" })).status).toBe(200);
  expect((await guest(path)).status).toBe(404);
  expect(await db.prepare("SELECT 1 FROM share_options WHERE share_id=?").bind(share.id).first()).toBeNull();
});
it("never inlines active content, follows moves and prevents reuse of stale links", async () => {
  for (const [ext, mime] of [
    ["html", "text/html"],
    ["svg", "image/svg+xml"],
  ]) {
    await put("files/a." + ext, "active", mime);
    const { id } = await createLink("files/a." + ext);
    const res = await guest("/api/public/shares/" + id + "/content");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  }
  await put("files/a.txt");
  const url = "/api/public/shares/" + (await createLink("files/a.txt")).id;
  await api("objects/rename", { key: "files/a.txt", name: "b.txt" });
  expect(await (await guest(url)).json()).toMatchObject({ name: "b.txt" });
  await api("objects/folder", { key: "files/dir/" }, 201);
  await api("objects/move", { key: "files/b.txt", target_folder: "files/dir/" });
  expect(await (await guest(url + "/content")).text()).toBe("hello");
  await api("objects/delete", { keys: ["files/dir/"], confirm: true });
  await api("objects/folder", { key: "files/dir/" }, 201);
  await put("files/dir/b.txt", "new");
  expect((await guest(url)).status).toBe(404);
  expect((await guest("/s/dir/b.txt")).status).toBe(404);
  const replaced = await createLink("files/dir/b.txt");
  await put("files/dir/b.txt", "overwrite");
  expect((await guest("/api/public/shares/" + replaced.id)).status).toBe(404);
  expect((await guest("/api/public/shares/dir/b.txt")).status).toBe(404);
});
it("limits password attempts per token and requires same-origin writes", async () => {
  await put("files/a");
  const { id } = await createLink("files/a", { password: "secret" });
  const path = "/api/public/shares/" + id;
  expect(
    (
      await request("/api/shares/" + id, {
        method: "PATCH",
        headers: { origin: "https://external.test" },
        body: "{}",
      })
    ).status,
  ).toBe(403);
  for (let i = 0; i < 8; i++) expect((await verify(path, "wrong")).status).toBe(403);
  expect((await verify("/api/public/shares/a", "secret")).status).toBe(429);
  await put("files/b");
  const second = await createLink("files/b", { password: "secret" });
  expect((await verify("/api/public/shares/" + second.id, "secret")).status).toBe(200);
});

it("removes a share when a file moves to media and denies preview-only active formats", async () => {
  await put("files/active.svg", "<svg/>", "image/svg+xml");
  const share = await createLink("files/active.svg", { allowDownload: false });
  const path = "/api/public/shares/" + share.id;
  expect(await (await guest(path)).json()).toMatchObject({ canPreview: false, allowDownload: false });
  expect((await guest(path + "/content")).status).toBe(403);
  expect((await guest(path + "/content?download=1")).status).toBe(403);
  await api("objects/move", { key: "files/active.svg", target_folder: "media/", publish: true });
  expect((await guest(path)).status).toBe(404);
  expect((await guest("/s/active.svg")).status).toBe(404);
  expect((await guest("/media/active.svg")).headers.get("content-disposition")).toContain("attachment");
});

it("derives readable URLs from key changes and keeps two independently unlocked shares valid", async () => {
  const key = "files/lexusrx450hmanual.pdf";
  const password = crypto.randomUUID();
  await put(key, "private data", "application/pdf");
  const share = await createLink(key, { password, expiresInDays: 7, note: "原始备注" });
  const legacy = "/api/public/shares/" + share.id;
  const path = "/api/public/shares/lexusrx450hmanual.pdf";
  const page = await guest("/s/lexusrx450hmanual.pdf");
  expect(await page.text()).toBe("/");
  expect(page.headers.get("cache-control")).toContain("no-store");
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");
  expect(page.headers.get("x-frame-options")).toBe("DENY");
  expect((await guest("/s/" + share.id)).status).toBe(200);
  const firstCookie = (await verify(path, password)).headers.get("set-cookie")!.split(";")[0];
  await put("files/second");
  await createLink("files/second", { password });
  const secondCookie = (await verify("/api/public/shares/second", password)).headers
    .get("set-cookie")!
    .split(";")[0];
  expect(firstCookie.split("=")[0]).not.toEqual(secondCookie.split("=")[0]);
  const headers = { cookie: firstCookie + "; " + secondCookie };
  expect((await guest(path + "/content", { headers })).status).toBe(200);
  expect((await guest(path + "/content?download=1", { headers })).status).toBe(200);
  await edit(share.id, { allowDownload: false });
  for (const folder of ["说明 文档", "归档"])
    await api("objects/folder", { key: "files/" + folder + "/" }, 201);
  const name = "使用 手册 #1?%.pdf";
  const encoded = encodeURIComponent(name);
  const folder = encodeURIComponent("说明 文档");
  await api("objects/rename", { key, name });
  expect((await guest("/s/lexusrx450hmanual.pdf")).status).toBe(404);
  expect((await guest(path)).status).toBe(404);
  expect((await guest("/s/" + encoded)).status).toBe(200);
  await api("objects/move", { key: "files/" + name, target_folder: "files/说明 文档/" });
  expect((await guest("/s/" + encoded)).status).toBe(404);
  expect((await guest("/s/" + folder + "/" + encoded, { method: "HEAD" })).status).toBe(200);
  await api("objects/rename", { key: "files/说明 文档/", name: "docs" });
  expect((await guest("/s/" + folder + "/" + encoded)).status).toBe(404);
  await api("objects/move", { key: "files/docs/", target_folder: "files/归档/" });
  expect((await guest("/s/docs/" + encoded)).status).toBe(404);
  const relative = encodeURIComponent("归档") + "/docs/" + encoded;
  const updated = (await api("shares")).items.find((s: any) => s.id === share.id);
  expect(updated).toMatchObject({
    key: "files/归档/docs/" + name,
    url: origin + "/s/" + relative,
    requiresPassword: true,
    expiresAt: share.expiresAt,
    allowDownload: false,
    note: "原始备注",
    accessCount: 1,
    downloadCount: 1,
  });
  for (const endpoint of [legacy, "/api/public/shares/" + relative]) {
    expect(await (await guest(endpoint, { headers })).json()).toMatchObject({ unlocked: true, name });
    expect(await (await guest(endpoint + "/content", { headers })).text()).toBe("private data");
    expect((await guest(endpoint + "/content?download=1", { headers })).status).toBe(403);
  }
  expect(
    (await guest("/api/public/shares/" + relative + "/content", { headers: { cookie: secondCookie } }))
      .status,
  ).toBe(403);
});
it("updates the same ID without reactivating a revoked share and never resolves shadowed M3 records", async () => {
  const key = "files/readme.txt";
  await put(key);
  const share = await createLink(key, { password: "private" });
  await edit(share.id, { status: "revoked" });
  const duplicate = await api("shares", { key, note: "changed" });
  expect(duplicate.share).toMatchObject({
    id: share.id,
    status: "revoked",
    requiresPassword: true,
    note: "changed",
  });
  expect(await db.prepare("SELECT COUNT(*) AS n FROM shares").first("n")).toBe(1);
  expect((await guest("/api/public/shares/readme.txt")).status).toBe(410);
  await edit(share.id, { status: "active" });
  const latest = "a".repeat(48);
  await db
    .prepare(
      "INSERT INTO shares (id,object_key,kind,status,created_at,updated_at) VALUES(?,?,'file','revoked',?,?)",
    )
    .bind(latest, key, share.createdAt, share.createdAt)
    .run();
  await db
    .prepare("INSERT INTO share_options(share_id,unlock_version) VALUES(?,?)")
    .bind(latest, crypto.randomUUID())
    .run();
  expect((await api("shares")).items.map((s: any) => s.id)).toEqual([latest]);
  expect((await guest("/api/public/shares/" + share.id)).status).toBe(404);
  expect((await guest("/api/public/shares/readme.txt")).status).toBe(410);
  expect((await request("/api/shares/" + latest, { method: "DELETE" })).status).toBe(200);
  expect((await guest("/api/public/shares/readme.txt")).status).toBe(404);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM shares").first("n")).toBe(0);
});
it("supports files named content and verify and decodes escaped segments once", async () => {
  await api("objects/folder", { key: "files/docs/" }, 201);
  for (const name of ["content", "verify", "%2F", "a+b.txt", "b".repeat(48)]) {
    await put("files/docs/" + name);
    await createLink("files/docs/" + name, { password: "code" });
    const path = "/api/public/shares/docs/" + encodeURIComponent(name);
    expect(await (await guest(path)).json()).toMatchObject({ name, unlocked: false });
    const cookie = (await verify(path, "code")).headers.get("set-cookie")!.split(";")[0];
    expect(await (await guest(path + "/content", { headers: { cookie } })).text()).toBe("hello");
  }
  for (const path of ["docs%2Fcontent", "docs//content", "docs/%ZZ", "docs/%5C", "docs/%00"]) {
    expect((await guest("/api/public/shares/" + path)).status).toBe(404);
  }
});

it("promotes an existing M3 cookie only when the original ID-bound signature is valid", async () => {
  await put("files/old.pdf");
  const share = await createLink("files/old.pdf", { password: "private" });
  const path = "/api/public/shares/" + share.id;
  const signed = (await verify(path, "private")).headers.get("set-cookie")!.split(";")[0].split("=")[1];
  const legacy = await guest(path, { headers: { cookie: "share_access=" + signed } });
  const cookie = legacy.headers.get("set-cookie")!.split(";")[0];
  expect(cookie).toBe("share_access_" + share.id + "=" + signed);
  await api("objects/rename", { key: share.key, name: "new.pdf" });
  expect((await guest("/api/public/shares/new.pdf/content", { headers: { cookie } })).status).toBe(200);
  const invalid = await guest(path, { headers: { cookie: "share_access=" + signed + "a" } });
  expect(invalid.headers.has("set-cookie")).toBe(false);
  expect(await invalid.json()).toMatchObject({ unlocked: false });
});

it("discloses only the chosen site identity on an active visitor link", async () => {
  const siteName = "云上来信",
    siteLogo = "data:image/png;base64," + readFileSync("web/public/icons/icon-192.png").toString("base64");
  try {
    await api("settings", { ...config, siteName, siteLogo });
    await put("files/story.html", "<h1>Test</h1>", "text/html");
    await createLink("files/story.html", { password: "private", note: "admin-only" });
    const response = await guest("/api/public/shares/story.html");
    const info = await response.json();
    expect(info).toMatchObject({ brand: { siteName, siteLogo }, unlocked: false, canPreview: false });
    expect(Object.keys(info.brand).sort()).toEqual(["siteLogo", "siteName"]);
    expect(JSON.stringify(info)).not.toContain("admin-only");
    expect((await guest("/api/public/shares/story.html/content")).status).toBe(403);
  } finally {
    await api("settings", config);
  }
});

it("preflights batch conflicts, protects cross-zone publication and moves a whole subtree with its shares", async () => {
  await api("objects/folder", { key: "files/books/" }, 201);
  await api("objects/folder", { key: "files/dest/" }, 201);
  await put("files/books/page.txt");
  await put("files/movie");
  await put("files/dest/movie");
  await api("shares", { key: "files/books/page.txt" }, 201);
  const keys = ["files/books/", "files/books/page.txt", "files/movie"];
  await api("objects/move-many", { keys, target_folder: "files/dest/" }, 409);
  expect(await bucket.head("files/dest/books/page.txt")).toBeNull();
  expect(await bucket.head("files/books/page.txt")).toBeTruthy();
  await api("objects/move-many", { keys, target_folder: "media/" }, 400);
  await api("objects/move-many", { keys, target_folder: "files/books/" }, 400);
  await api("objects/delete", { keys: ["files/dest/movie"], confirm: true });
  await api("objects/move-many", { keys, target_folder: "files/dest/" });
  expect((await request("/api/public/shares/dest/books/page.txt")).status).toBe(200);
  expect((await request("/api/public/shares/books/page.txt")).status).toBe(404);
  expect(await bucket.head("files/dest/movie")).toBeTruthy();
  await api("objects/move-many", {
    keys: ["files/dest/books/", "files/dest/movie"],
    target_folder: "media/",
    publish: true,
  });
  expect((await request("/api/public/shares/dest/books/page.txt")).status).toBe(404);
  expect(await bucket.head("media/books/page.txt")).toBeTruthy();
});

const consentUri = "http://127.0.0.1:8250/cb";
const publicCall = (path: string, form?: Record<string, string>, headers: Record<string, string> = {}) =>
  mf.dispatchFetch(origin + path, {
    method: form ? "POST" : "GET",
    redirect: "manual",
    headers: { ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...headers },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
async function register(uri = consentUri) {
  return mf.dispatchFetch(origin + "/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "<script>test</script>", redirect_uris: [uri] }),
  });
}
async function oauthRequest() {
  const res = await register();
  expect(res.status).toBe(201);
  const { client_id } = (await res.json()) as { client_id: string };
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const code_challenge = Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  ).toString("base64url");
  const params = {
    client_id,
    resource: origin + "/mcp",
    state: "中文 测试",
    response_type: "code",
    redirect_uri: consentUri,
    code_challenge,
    code_challenge_method: "S256",
  };
  const path = "/authorize?" + new URLSearchParams(params);
  return { path, params, verifier, client_id };
}
const allow = () => ({
  username: secrets.ADMIN_USERNAME,
  password: secrets.ADMIN_PASSWORD,
  decision: "allow",
});
async function grant() {
  const { path, verifier, client_id } = await oauthRequest();
  const response = await publicCall(path, allow(), { origin });
  expect(response.status).toBe(303);
  const callback = new URL(response.headers.get("location")!);
  expect(callback.searchParams.get("state")).toBe("中文 测试");
  return {
    grant_type: "authorization_code",
    code_verifier: verifier,
    client_id,
    code: callback.searchParams.get("code")!,
    redirect_uri: consentUri,
    resource: origin + "/mcp",
  };
}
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
type Tokens = { access_token: string; refresh_token: string };
it("discovers protected MCP without granting access to admin cookies, bad origins or redirect swaps", async () => {
  const denied = await request("/mcp");
  expect(denied.status).toBe(401);
  expect(denied.headers.get("WWW-Authenticate")).toContain(
    origin + "/.well-known/oauth-protected-resource/mcp",
  );
  expect(await (await publicCall("/.well-known/oauth-protected-resource/mcp")).json()).toMatchObject({
    resource: origin + "/mcp",
  });
  expect(await (await publicCall("/.well-known/oauth-authorization-server")).json()).toMatchObject({
    code_challenge_methods_supported: ["S256"],
  });
  expect((await register("http://example.org/cb")).status).toBe(400);
  expect((await register("https://example.org/cb#fragment")).status).toBe(400);
  const { path, params } = await oauthRequest();
  const html = await (await publicCall(path)).text();
  expect(html).toContain("登录并授权");
  expect(html).not.toContain("<script>test");
  for (const patch of [
    { redirect_uri: consentUri + "/bad" },
    { resource: origin + "/api" },
    { code_challenge_method: "plain" },
  ]) {
    const res = await publicCall("/authorize?" + new URLSearchParams({ ...params, ...patch }));
    expect(res.status).toBe(400);
    expect(res.headers.get("Location")).toBeNull();
  }
  expect((await publicCall(path, allow())).status).toBe(403);
  expect((await publicCall(path, { ...allow(), password: "wrong" }, { origin })).status).toBe(401);
  const reject = await publicCall(path, { decision: "deny" }, { origin });
  expect(reject.headers.get("Location")).toContain("error=access_denied");
});
it("redeems PKCE only once, rotates grants and revokes on replay", async () => {
  const form = await grant();
  for (const patch of [
    { code_verifier: "a".repeat(43) },
    { redirect_uri: consentUri + "/bad" },
    { resource: origin + "/api" },
  ])
    expect((await publicCall("/token", { ...form, ...patch })).status).toBe(400);
  const results = await Promise.all([publicCall("/token", form), publicCall("/token", form)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  const first = (await results.find((r) => r.ok)!.json()) as Tokens;
  expect((await mcpCall(first.access_token)).status).toBe(200);
  expect(
    (await publicCall("/api/objects", undefined, { authorization: "Bearer " + first.access_token })).status,
  ).toBe(401);
  const refresh = {
    grant_type: "refresh_token",
    client_id: form.client_id,
    refresh_token: first.refresh_token,
  };
  const rotated = (await (await publicCall("/token", refresh)).json()) as Tokens;
  expect((await mcpCall(first.access_token)).status).toBe(401);
  expect((await mcpCall(rotated.access_token)).status).toBe(200);
  expect((await publicCall("/token", refresh)).status).toBe(400);
  expect((await mcpCall(rotated.access_token)).status).toBe(401);
});
it("supports standard token revocation and owner revocation of the whole client", async () => {
  for (const owner of [false, true]) {
    const form = await grant();
    const token = (await (await publicCall("/token", form)).json()) as Tokens;
    expect((await mcpCall(token.access_token)).status).toBe(200);
    if (owner)
      expect((await request("/api/access/clients/" + form.client_id, { method: "DELETE" })).status).toBe(200);
    else
      expect(
        (await publicCall("/revoke", { token: token.access_token, client_id: form.client_id })).status,
      ).toBe(200);
    expect((await mcpCall(token.access_token)).status).toBe(401);
    expect(
      (
        await publicCall("/token", {
          client_id: form.client_id,
          grant_type: "refresh_token",
          refresh_token: token.refresh_token,
        })
      ).status,
    ).toBe(400);
  }
});
it("runs the 30-tool catalog through Streamable HTTP and enforces PAT boundaries", async () => {
  const issue = await request("/api/access/pats", {
    method: "POST",
    body: JSON.stringify({ name: "test" }),
    headers: { "content-type": "application/json" },
  });
  const { token } = (await issue.json()) as { token: string };
  expect(token).toMatch(/^pat_/);
  const grants = (await (await request("/api/access")).json()) as { pats: { id: string }[] };
  expect(JSON.stringify(grants)).not.toContain(token);
  expect((await publicCall("/api/access", undefined, { authorization: "Bearer " + token })).status).toBe(401);
  expect((await mcpCall(token, "tools/list", {}, { origin: "https://other.example" })).status).toBe(403);
  const init = await mcpCall(token, "initialize", {
    protocolVersion: "2025-11-25",
    clientInfo: { name: "test", version: "1" },
    capabilities: {},
  });
  expect(await init.json()).toMatchObject({ result: { capabilities: { tools: {} } } });
  const { result } = (await (await mcpCall(token)).json()) as { result: { tools: { name: string }[] } };
  expect(result.tools).toHaveLength(30);
  expect(result.tools.map((t) => t.name).sort()).toEqual(Object.values(toolGroups).flat().sort());
  const seen = new Set<string>();
  async function call(name: string, args: object = {}, fail = false) {
    seen.add(name);
    const response = await mcpCall(token, "tools/call", { name, arguments: args });
    const data = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(!!data.result?.isError, JSON.stringify(data)).toBe(fail);
    if (fail) return;
    return JSON.parse(data.result.content[0].text);
  }
  await call(
    "prepare_media_upload",
    { filename: "bad.svg", size_bytes: 5, content_type: "image/svg+xml" },
    true,
  );
  const key = "files/note.txt";
  await call("create_folder", { key: "files/test/" });
  await call("upload_from_base64", { key, base64_data: btoa("abc") });
  expect((await call("check_exists", { key })).exists).toBe(true);
  await call("update_tags", { key, tags: ["a", "a", "b"] });
  expect((await call("get_info", { key })).tags).toEqual(["a", "b"]);
  expect((await call("get_links", { key })).public).toBe(false);
  expect((await call("list_objects")).items).toHaveLength(2);
  expect((await call("list_folders")).items).toHaveLength(1);
  expect((await call("search_objects", { keyword: "note" })).items).toHaveLength(1);
  expect((await call("get_storage_stats")).total.bytes).toBe(3);
  expect(await call("read_file", { key, limit: 2 })).toMatchObject({ content: "ab", next_offset: 2 });
  expect((await call("read_document", { key })).content).toBe("abc");
  const doc = "files/readme.html";
  const html = "<title>Article</title><h1>Intro</h1><p>One</p><h2>More</h2><p>Two</p>";
  await put(doc, html, "text/html");
  expect((await call("get_markdown", { key: doc, section: 1 })).content).toBe("## More\n\nTwo");
  expect((await call("get_document_outline", { key: doc })).sections).toHaveLength(2);
  expect((await call("publish_page", { key: doc })).published).toBe(false);
  expect((await call("list_shares")).items).toHaveLength(0);
  const page = await call("publish_page", { key: doc, slug: "demo", confirm: true });
  expect(page).toMatchObject({
    published: true,
    url: origin + "/p/demo",
    checks: { reader: 200, markdown: 200 },
  });
  expect((await call("read_share", { url: page.url })).content).toContain("## More");
  await call("read_share", { url: "https://elsewhere.example.net/p/demo" }, true);
  await call("publish_page", { key: doc, confirm: true }, true);
  await call("update_share", { id: page.share_id, allowDownload: false });
  await call("read_share", { url: page.url }, true);
  await call("update_share", { id: page.share_id, allowDownload: true, password: "restricted" });
  await call("read_share", { url: page.url }, true);
  await api("objects/delete", { keys: [doc], confirm: true });
  const { share } = await call("create_share", { key });
  await call("update_share", { id: share.id, allowDownload: false });
  await call("rename_object", { key, name: "abc.txt" });
  await call("move_object", { key: "files/abc.txt", target_folder: "files/test/" });
  expect((await call("list_shares")).items[0].url).toBe(origin + "/s/test/abc.txt");
  await call("revoke_share", { id: share.id });
  const part = await call("upload_init", { key: "files/small.txt" });
  await call("upload_chunk", { upload_id: part.upload_id, index: 0, base64_data: btoa("hi") });
  await call("upload_finish", { upload_id: part.upload_id });
  const temp = await call("upload_init", { key: "media/unused.txt" });
  await call("upload_abort", { upload_id: temp.upload_id });
  await api("settings", { ...config, importHosts: "assets.example.net" });
  await call("upload_from_url", { key, url: "https://untrusted.example/a" }, true);
  await call("upload_from_url", { key, url: "https://assets.example.net/redirect" }, true);
  await call("upload_from_url", { key: "media/pass.png", url: "https://assets.example.net/pass" });
  expect(await (await bucket.get("media/pass.png"))!.text()).toBe("sample");
  expect(
    (await call("upload_batch_urls", { urls: [{ key: "media/x.png", url: "https://assets.example.net/x" }] }))
      .items[0].item.size,
  ).toBe(6);
  expect(
    (await call("upload_batch_urls", { urls: [{ key, url: "http://localhost/" }] })).items[0].error.code,
  ).toBe("untrusted_source");
  const keys = ["files/test/", "files/small.txt"];
  await call("delete_objects", { keys }, true);
  expect(await bucket.head("files/small.txt")).toBeTruthy();
  await call("delete_objects", { keys, confirm: true });
  expect(await bucket.head("files/small.txt")).toBeNull();
  expect([...seen].sort()).toEqual(result.tools.map((t) => t.name).sort());
  await request("/api/access/pats/" + grants.pats[0].id, { method: "DELETE" });
  expect((await mcpCall(token)).status).toBe(401);
}, 20000);

it("appends batch tags without clobbering existing values or changing protected shares", async () => {
  const keys = ["files/a.txt", "files/b.txt"];
  for (const key of keys) await put(key);
  await api("objects/tags", { keys: [keys[0]], tags: ["旧"] });
  await api("objects/tags", { keys, tags: ["新增", "新增"] });
  const items = (await api("objects")).items;
  expect((await api("objects?keyword=旧")).items).toHaveLength(1);
  expect(items).toMatchObject([{ tags: ["旧", "新增"] }, { tags: ["新增"] }]);
  await api("objects/tags", { keys: [keys[0], "files/missing.txt"], tags: ["未提交"] }, 404);
  expect((await api("objects")).items).toMatchObject([{ tags: ["旧", "新增"] }, { tags: ["新增"] }]);
  await api("shares", { key: keys[0], password: "example", allowDownload: false }, 201);
  const collision = await request("/api/shares", {
    method: "POST",
    headers: { "content-type": "application/json", "if-none-match": "*" },
    body: JSON.stringify({ key: keys[0], password: null, expiresInDays: 7 }),
  });
  expect(collision.status).toBe(412);
  expect((await request("/api/public/shares/a.txt")).status).toBe(200);
  expect(await (await request("/api/shares")).json()).toMatchObject({
    items: [{ requiresPassword: true, allowDownload: false }],
  });
});
it("rejects expired codes and access tokens, persists only fingerprints and rate-limits registration", async () => {
  const expired = await grant();
  await db.prepare("UPDATE oauth_codes SET expires_at=0 WHERE client_id=?").bind(expired.client_id).run();
  expect((await publicCall("/token", expired)).status).toBe(400);
  const form = await grant();
  const issued = (await (await publicCall("/token", form)).json()) as Tokens;
  const row = await db.prepare("SELECT * FROM oauth_tokens WHERE client_id=?").bind(form.client_id).first();
  expect(JSON.stringify(row)).not.toContain(issued.access_token);
  expect(JSON.stringify(row)).not.toContain(issued.refresh_token);
  await db
    .prepare("UPDATE oauth_tokens SET access_expires_at=0 WHERE client_id=?")
    .bind(form.client_id)
    .run();
  expect((await mcpCall(issued.access_token)).status).toBe(401);
  await db.prepare("DELETE FROM login_attempts").run();
  for (let n = 0; n < 12; n++) expect((await register()).status).toBe(201);
  expect((await register()).status).toBe(429);
  await db.prepare("DELETE FROM login_attempts").run();
});

it("counts immediate children in the list and blocks unintended publishes and overwrites", async () => {
  await api("objects/folder", { key: "files/parent/" }, 201);
  await api("objects/folder", { key: "files/parent/sub/" }, 201);
  const key = "files/parent/a.txt";
  await put(key, "original");
  await put("files/parent/sub/b.txt");
  expect((await api("objects")).items[0]).toMatchObject({ count: 2 });
  const share = await createLink(key);
  const write = await request("/api/objects?key=" + encodeURIComponent(key), {
    method: "PUT",
    body: "replacement",
    headers: { "if-none-match": "*" },
  });
  expect(write.status).toBe(412);
  expect((await api("objects/move", { key, target_folder: "media/" }, 400)).code).toBe("confirm_publish");
  expect(await (await bucket.get(key))!.text()).toBe("original");
  expect((await guest(new URL(share.url).pathname)).status).toBe(200);
  await api("objects/move", { key, target_folder: "media/", publish: true });
  expect((await guest(new URL(share.url).pathname)).status).toBe(404);
});
it("persists trusted import domains from settings, honors removal and keeps existing files", async () => {
  const p = { key: "files/import.png", url: "https://assets.example.net/logo.png" };
  await api("settings", { ...config, importHosts: " ASSETS.example.net,assets.example.net " });
  expect(await api("settings")).toMatchObject({ config: { importHosts: "assets.example.net" } });
  await api("objects/import", p, 201);
  await api("objects/import", p, 412);
  expect(await (await bucket.get(p.key))!.text()).toBe("sample");
  await api("settings", { ...config, importHosts: "" });
  expect((await api("objects/import", p, 400)).code).toBe("untrusted_source");
  await api("settings", { ...config, importHosts: "workspace.example.net" }, 400);
});
it("removes only expired multipart sessions and skips an active session lock", async () => {
  await db.prepare("DELETE FROM upload_sessions").run();
  const { upload_id } = await api("uploads/init", { key: "files/stale" }, 201);
  const live = await api("uploads/init", { key: "files/live" }, 201);
  for (const id of [upload_id, live.upload_id])
    await api("uploads/chunk", { upload_id: id, index: 0, base64_data: btoa("test") });
  await db.prepare("UPDATE upload_sessions SET expires_at=0 WHERE id=?").bind(upload_id).run();
  await db
    .prepare("INSERT INTO storage_locks VALUES(?,?,?)")
    .bind(upload_id, "test", Math.floor(Date.now() / 1000) + 100)
    .run();
  expect(await api("uploads/cleanup", {})).toMatchObject({ cleaned: 0, remaining: 1 });
  await db.prepare("DELETE FROM storage_locks").run();
  expect(await api("uploads/cleanup", {})).toMatchObject({ cleaned: 1, remaining: 0 });
  expect((await bucket.list()).objects.map((x) => x.key)).toEqual([
    "_system/uploads/" + live.upload_id + "/0",
  ]);
  await api("uploads/finish", { upload_id: live.upload_id });
  expect(await (await bucket.get("files/live"))!.text()).toBe("test");
});

const previewBaseUrl = "https://preview.example.net";
it("keeps HTML on a separate host and consumes an administrator preview only once", async () => {
  await api("settings", { ...config, previewBaseUrl });
  const key = "files/test.html",
    html = "<h1>hello</h1><script>alert(1)</script>";
  await put(key, html, "text/html");
  const path = "/api/preview?key=" + encodeURIComponent(key);
  expect((await guest(path)).status).toBe(401);
  for (const route of ["/", "/admin/login", "/mcp", "/api/session", "/files/test.html"]) {
    const r = await mf.dispatchFetch(previewBaseUrl + route, { headers: { cookie }, redirect: "manual" });
    expect(r.status).toBe(404);
    expect(r.headers.get("set-cookie")).toBeNull();
  }
  expect((await request("/files/test.html")).headers.get("content-disposition")).toContain("attachment");
  const ticket = async () => {
    const r = await request(path);
    expect(r.status).toBe(303);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    return r.headers.get("location")!;
  };
  const link = await ticket();
  expect(new URL(link).origin).toBe(previewBaseUrl);
  expect(link).not.toContain("test.html");
  const r = await mf.dispatchFetch(link);
  expect(r.status).toBe(200);
  expect(await r.text()).toBe(html);
  expect(r.headers.get("content-security-policy")).toContain("sandbox;");
  expect(r.headers.get("cache-control")).toContain("no-store");
  expect(r.headers.get("set-cookie")).toBeNull();
  expect((await mf.dispatchFetch(link)).status).toBe(404);
  const changed = await ticket();
  await put(key, "new", "text/html");
  expect((await mf.dispatchFetch(changed)).status).toBe(404);
  const expired = await ticket();
  await db.prepare("UPDATE preview_grants SET expires_at=0").run();
  expect((await mf.dispatchFetch(expired)).status).toBe(404);
  const logout = await ticket();
  await request("/api/logout", { method: "POST" });
  expect((await mf.dispatchFetch(logout)).status).toBe(404);
});
it("renders only live shared HTML on a clean isolated path and retains info and legacy links", async () => {
  await api("settings", { ...config, previewBaseUrl });
  await api("objects/folder", { key: "files/课程 /" }, 201);
  const key = "files/课程 /样例 100% #+?.HTM",
    body = "<style>body{color:black}</style><p>课程</p>";
  await put(key, body, "text/html");
  const share = await createLink(key, { allowDownload: false });
  const path = new URL(share.url).pathname;
  const url = previewBaseUrl + path;
  const read = (href = url) => mf.dispatchFetch(href, { redirect: "manual" });
  for (const p of [path, "/s/" + share.id]) {
    const r = await guest(p);
    expect(r.status).toBe(200);
    expect(r.headers.get("location")).toBeNull();
    expect(await r.text()).toContain("课程");
    expect((await guest(p + "?format=md")).status).toBe(403);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(await (await guest(p + "?info=1")).text()).toBe("/");
    const html = await read(previewBaseUrl + p);
    expect(html.status).toBe(303);
    expect(html.headers.get("location")).toBe(share.url);
    expect(html.headers.get("set-cookie")).toBeNull();
    const csp = html.headers.get("content-security-policy")!;
    for (const clause of [
      "sandbox;",
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "img-src data:",
      "font-src data:",
      "frame-ancestors 'none'",
    ])
      expect(csp).toContain(clause);
    expect(csp).not.toContain("allow-scripts");
    for (const [header, value] of Object.entries({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
    }))
      expect(html.headers.get(header)).toContain(value);
  }
  expect((await guest("/api/public/shares/" + share.id + "/content?download=1")).status).toBe(403);
  expect((await read()).headers.get("location")).toBe(share.url);
  expect((await read(url + "?entry=bad")).status).toBe(404);
  await edit(share.id, { expiresAt: 1 });
  expect((await read()).status).toBe(404);
  await edit(share.id, { expiresAt: null, status: "revoked" });
  expect((await read()).status).toBe(404);
  await edit(share.id, { status: "active" });
  await api("settings", config);
  expect((await read()).status).toBe(404);
  expect((await guest(path)).status).toBe(200);
  await api("settings", { ...config, previewBaseUrl });
  await put("files/plain.txt");
  await createLink("files/plain.txt");
  expect((await guest("/s/plain.txt")).status).toBe(200);
  for (const route of [
    "/s/plain.txt",
    "/assets/index.js",
    "/api/settings",
    "/api/public/shares/plain.txt",
    "/files/plain.txt",
    "/admin/login",
    "/media/logo.png",
  ])
    expect((await read(previewBaseUrl + route)).status).toBe(404);
  await bucket.put(key, "changed outside app");
  expect((await guest(path)).status).toBe(404);
  await api("objects/delete", { keys: [key], confirm: true });
  expect((await read()).status).toBe(404);
  await api("settings", config);
});
it("keeps passcodes on this host and checks the same live permission on every format", async () => {
  const key = "files/page.html";
  await put(key, "<p>secret content</p>", "text/html");
  const share = await createLink(key, { password: "pass", slug: "locked" });
  const path = "/api/public/shares/page.html";
  const unlock = async (pass: string) => ({
    cookie: (await verify(path, pass)).headers.get("set-cookie")!.split(";")[0],
  });
  const urls = ["/p/locked.md", "/p/locked.json", "/p/locked.txt", "/s/page.html?format=md"];
  for (const u of urls) expect((await guest(u)).status).toBe(403);
  expect(await (await guest("/p/locked")).text()).not.toContain("secret content");
  const headers = await unlock("pass");
  for (const u of urls) expect(await (await guest(u, { headers })).text()).toContain("secret content");
  const frame = (cookie: string) =>
    guest("/p/locked?format=frame", { headers: { cookie, "X-Space-Reader": "1" } });
  expect((await frame("")).status).toBe(403);
  expect((await frame(headers.cookie)).status).toBe(200);
  await edit(share.id, { password: "new" });
  expect((await frame(headers.cookie)).status).toBe(403);
  const next = await unlock("new");
  await edit(share.id, { allowDownload: false });
  for (const u of urls) expect((await guest(u, { headers: next })).status).toBe(403);
  expect((await guest(path + "/content?download=1", { headers: next })).status).toBe(403);
  expect(await (await guest("/p/locked", { headers: next })).text()).toContain("secret content");
  await edit(share.id, { status: "revoked" });
  expect((await frame(next.cookie)).status).toBe(410);
  await edit(share.id, { status: "active" });
  expect((await frame(next.cookie)).status).toBe(403);
});
it("ends browser sessions and all OAuth and PAT access together without touching shared files", async () => {
  const key = "files/keep";
  await put(key);
  await createLink(key);
  const pat = (await (
    await request("/api/access/pats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "test" }),
    })
  ).json()) as { token: string };
  const form = await grant();
  const tokens = (await (await publicCall("/token", form)).json()) as Tokens;
  const other = (await login()).headers.get("set-cookie")!.split(";")[0];
  await api("access/revoke-all", {}, 400);
  expect((await mcpCall(pat.token)).status).toBe(200);
  await api("access/revoke-all", { confirm: true });
  expect((await request("/api/session")).status).toBe(401);
  expect((await guest("/api/session", { headers: { cookie: other } })).status).toBe(401);
  expect((await mcpCall(tokens.access_token)).status).toBe(401);
  expect((await mcpCall(pat.token)).status).toBe(401);
  expect((await guest("/api/public/shares/keep")).status).toBe(200);
});

it("shares only explicitly selected folder members, never replacements or new arrivals", async () => {
  const key = "files/reports/",
    password = crypto.randomUUID();
  await api("objects/folder", { key }, 201);
  const file = await put(key + "report.txt", "report", "text/plain");
  const hidden = await put(key + "private.txt", "skip");
  const outside = await put("files/other.txt");
  const member = ({ key, etag }: StorageItem) => ({ key, etag });
  await api("shares", { key }, 400);
  await api("shares", { key, members: [member(outside)] }, 409);
  await api("shares", { key, members: [{ key: file.key, etag: "old" }] }, 409);
  const shared = await createLink(key, { password, allowDownload: false, members: [member(file)] });
  expect(shared.kind).toBe("folder");
  await put(key + "late.txt");
  const path = "/api/public/shares/reports/";
  const locked = await (await guest(path)).json();
  expect(locked).toMatchObject({ unlocked: false });
  expect(locked).not.toHaveProperty("members");
  const grant = await guest(path + "verify?folder=1", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({ password }),
  });
  expect(grant.status).toBe(200);
  const headers = { cookie: grant.headers.get("set-cookie")!.split(";")[0] };
  const info = (await (await guest(path, { headers })).json()) as {
    members: { name: string; entry: string }[];
  };
  expect(info.members.map((m) => m.name)).toEqual(["report.txt"]);
  expect(JSON.stringify(info)).not.toContain(hidden.name);
  const entry = "?entry=" + info.members[0].entry;
  expect((await guest(path + entry)).status).toBe(403);
  expect((await guest(path + entry + "&download=1", { headers })).status).toBe(403);
  expect(await (await guest(path + entry, { headers })).text()).toBe("report");
  expect((await guest(path + "?entry=private.txt", { headers })).status).toBe(404);
  await api("objects/rename", { key, name: "new" });
  expect((await guest(path, { headers })).status).toBe(404);
  const next = "/api/public/shares/new/";
  expect(await (await guest(next + entry, { headers })).text()).toBe("report");
  await put("files/new/report.txt", "report", "text/plain");
  expect((await guest(next + entry, { headers })).status).toBe(404);
  expect(await (await guest(next, { headers })).json()).toMatchObject({ members: [] });
  await api("objects/delete", { keys: ["files/new/"], confirm: true });
  await api("objects/folder", { key: "files/new/" }, 201);
  expect((await guest(next, { headers })).status).toBe(404);
});
it("revoking a folder also stops clean previews and access to individual documents", async () => {
  await api("settings", { ...config, previewBaseUrl });
  const key = "files/collection/";
  await api("objects/folder", { key }, 201);
  const html = await put(key + "test.html", "<b>Document</b>", "text/html");
  const share = await createLink(key, { members: [{ key: html.key, etag: html.etag }] });
  const path = "/api/public/shares/collection/";
  const info = (await (await guest(path)).json()) as { members: { entry: string }[] };
  const url = path + "?entry=" + info.members[0].entry;
  const preview = await guest(url + "&preview=html");
  expect(preview.status).toBe(303);
  const clean = previewBaseUrl + "/s/collection/?entry=" + info.members[0].entry;
  const local = "/s/collection/?entry=" + info.members[0].entry;
  expect(preview.headers.get("location")).toBe(local);
  expect(await (await guest(local)).text()).toContain("Document");
  expect(await (await guest(local + "&format=md")).text()).toContain("Document");
  expect((await mf.dispatchFetch(clean, { redirect: "manual" })).headers.get("location")).toBe(
    origin + local,
  );
  expect((await mf.dispatchFetch(clean + "0")).status).toBe(404);
  expect((await mf.dispatchFetch(previewBaseUrl + "/s/collection/test.html")).status).toBe(404);
  expect((await guest(url + "&download=1")).status).toBe(200);
  await edit(share.id, { status: "revoked" });
  expect((await guest(url)).status).toBe(410);
  expect((await mf.dispatchFetch(clean)).status).toBe(404);
  expect((await guest(local + "&format=md")).status).toBe(410);
  await api("settings", config);
});

it("replaces a folder selection atomically and retires stale member links", async () => {
  const key = "files/demo/",
    path = "/api/public/shares/demo/";
  await api("objects/folder", { key }, 201);
  const one = await put(key + "1.txt", "one");
  const two = await put(key + "2.txt", "two");
  const member = ({ key, etag }: StorageItem) => ({ key, etag });
  const share = await createLink(key, { members: [member(one)] });
  expect(await (await request("/api/shares/" + share.id + "/members")).json()).toEqual({ keys: [one.key] });
  const initial = (await (await guest(path)).json()) as { members: { entry: string }[] };
  expect((await edit(share.id, { members: [{ key: two.key, etag: "wrong" }] })).status).toBe(409);
  expect(await (await guest(path + "?entry=" + initial.members[0].entry)).text()).toBe("one");
  expect((await edit(share.id, { members: [member(two)] })).status).toBe(200);
  expect((await guest(path + "?entry=" + initial.members[0].entry)).status).toBe(404);
  expect(await (await guest(path)).json()).toMatchObject({ members: [{ name: "2.txt" }] });
  await api("objects/move", { key, target_folder: "media/", publish: true });
  expect((await guest(path)).status).toBe(404);
});

it("runs read-only CLI readiness checks against the app without credentials", async () => {
  const { doctor } = await import("../scripts/doctor.mjs");
  const checks = await doctor(origin, (url: string, init: RequestInit) => {
    expect(init.credentials).toBe("omit");
    expect(init.redirect).toBe("manual");
    return mf.dispatchFetch(url, { redirect: "manual" });
  });
  expect(checks).toHaveLength(7);
  expect(checks.filter((c) => !c.ok)).toEqual([]);
  const mismatch = await doctor(origin, () => Promise.resolve(new Response("unexpected")));
  expect(mismatch.every((c) => !c.ok)).toBe(true);
  await expect(doctor("https://someone:password@example.net")).rejects.toThrow();
});

it("uploads native binary parts, enforces ordering, and counts R2 multipart writes", async () => {
  const key = "files/large.pdf",
    size = 8 * 1024 * 1024 + 11;
  const data = await api(
    "uploads/init",
    { key, total_size: size, transport: "binary", content_type: "application/pdf" },
    201,
  );
  const id = data.upload_id;
  expect(data).toMatchObject({ chunk_bytes: 8388608, max_chunks: 2, transport: "binary" });
  const send = (index: number, body: Buffer) =>
    request("/api/uploads/part?upload_id=" + id + "&index=" + index, { method: "PUT", body });
  expect((await send(1, Buffer.alloc(11))).status).toBe(409);
  expect((await send(0, Buffer.alloc(10))).status).toBe(400);
  await api("uploads/chunk", { upload_id: id, index: 0, base64_data: btoa("test") }, 400);
  const first = Buffer.alloc(8388608, 42);
  const r = await send(0, first);
  expect(r.status, await r.text()).toBe(200);
  expect(await api("uploads/status?upload_id=" + id)).toMatchObject({
    next_index: 1,
    received_bytes: first.length,
  });
  expect((await send(0, first)).status).toBe(409);
  await api("uploads/finish", { upload_id: id }, 409);
  expect(await bucket.head(key)).toBeNull();
  expect((await send(1, Buffer.alloc(11, 17))).status).toBe(200);
  await api("uploads/finish", { upload_id: id });
  expect(await api("uploads/status?upload_id=" + id)).toMatchObject({
    status: "completed",
    received_bytes: size,
  });
  expect(
    await (
      await request("/files/large.pdf", { headers: { range: "bytes=8388607-8388609" } })
    )
      .arrayBuffer()
      .then((b) => [...new Uint8Array(b)]),
  ).toEqual([42, 17, 17]);
  expect((await api("stats")).usage).toMatchObject({ class_a_ops: 4, class_b_ops: 1 });
  expect((await bucket.head(key))!.size).toBe(size);
}, 20000);
it("applies per-instance limits to every upload transport, accepts >200 MiB, and aborts native sessions", async () => {
  const key = "files/big.mp4";
  const plan = await api("uploads/init", { key, total_size: 256 * 1024 * 1024, transport: "binary" }, 201);
  expect(plan).toMatchObject({ max_chunks: 32, chunk_bytes: 8388608 });
  await api("uploads/abort", { upload_id: plan.upload_id });
  await api("uploads/abort", { upload_id: plan.upload_id });
  expect(await bucket.head(key)).toBeNull();
  await api("settings", { ...config, maxFileMiB: 4097 }, 400);
  await api("settings", { ...config, maxFileMiB: 1 });
  expect(await api("stats")).toMatchObject({ max_file_bytes: 1048576 });
  await api("uploads/init", { key, total_size: 1048577, transport: "binary" }, 413);
  await api("uploads/init", { key, total_size: 1048577 }, 413);
  const putRes = await request("/api/objects?key=files/big.mp4", {
    method: "PUT",
    body: Buffer.alloc(1048577),
  });
  expect(putRes.status).toBe(413);
  expect(await bucket.head(key)).toBeNull();
  await api("settings", { ...config, maxFileMiB: 4096 });
  const max = await api("uploads/init", { key, total_size: 4096 * 1048576, transport: "binary" }, 201);
  expect(max).toMatchObject({ max_chunks: 512 });
  await db.prepare("UPDATE upload_sessions SET expires_at=0 WHERE id=?").bind(max.upload_id).run();
  await api("uploads/cleanup", {});
  expect(
    await db.prepare("SELECT 1 FROM r2_multipart WHERE session_id=?").bind(max.upload_id).first(),
  ).toBeNull();
  await api("settings", config);
});
it("coalesces declared large Agent uploads into native parts with bounded scratch space", async () => {
  const key = "files/agent.mp4";
  const plan = await api("uploads/init", { key, total_size: 220 * 1024 * 1024 }, 201);
  expect(plan).toMatchObject({ max_chunks: 440, transport: "base64", chunk_bytes: 524288 });
  const upload_id = plan.upload_id;
  await api("uploads/chunk", { upload_id, index: 0, base64_data: btoa("short") }, 400);
  for (let i = 0; i < 17; i++)
    await api("uploads/chunk", {
      upload_id,
      index: i,
      base64_data: Buffer.alloc(524288, i).toString("base64"),
    });
  const state = await db
    .prepare("SELECT parts FROM r2_multipart WHERE session_id=?")
    .bind(upload_id)
    .first<{ parts: string }>();
  expect(JSON.parse(state!.parts)).toHaveLength(1);
  expect((await bucket.list({ prefix: "_system/" })).objects.length).toBeLessThanOrEqual(15);
  await api("uploads/abort", { upload_id });
  expect((await bucket.list()).objects).toHaveLength(0);
}, 30000);

it("negotiates language and exposes only the public brand across session, login and metadata", async () => {
  const name = "A&B <Studio>";
  const siteLogo = "data:image/png;base64,aW1hZ2U=";
  await api("settings", { ...config, siteName: name, siteLogo, maxFileMiB: 768 });
  try {
    const signIn = await guest("/admin/login", { headers: { "accept-language": "en-US,en;q=0.8" } });
    const html = await signIn.text();
    expect(html).toContain('lang="en"');
    expect(html).toContain("Admin sign-in");
    expect(html).toContain("A&amp;B &lt;Studio&gt;");
    expect(html).toContain(siteLogo);
    expect(html).not.toContain(secrets.ADMIN_PASSWORD);
    const manual = await guest("/admin/login?lang=zh", { headers: { "accept-language": "en-US" } });
    expect(await manual.text()).toContain("管理员登录");
    expect(manual.headers.get("set-cookie")).toContain("acks_lang=zh");
    expect(((await (await request("/api/session")).json()) as { brand: unknown }).brand).toEqual({
      siteName: name,
      siteLogo,
    });
    expect(await api("meta")).toMatchObject({ displayName: name });
    expect(await api("stats")).toMatchObject({ max_file_bytes: 768 * 1048576 });
  } finally {
    await api("settings", config);
  }
});
it("keeps the original file if a conflicting writer arrives during a native upload", async () => {
  const key = "files/race.pdf";
  const { upload_id } = await api("uploads/init", { key, total_size: 4, transport: "binary" }, 201);
  expect(
    (await request("/api/uploads/part?upload_id=" + upload_id + "&index=0", { method: "PUT", body: "test" }))
      .status,
  ).toBe(200);
  await put(key, "original");
  await api("uploads/finish", { upload_id }, 409);
  await api("uploads/abort", { upload_id });
  expect(await (await bucket.get(key))!.text()).toBe("original");
});
it("keeps short uploads working and rejects missing or malformed native size declarations", async () => {
  await api("uploads/init", { key: "files/test.mp4", transport: "binary" }, 400);
  await api("uploads/init", { key: "files/test.mp4", transport: "binary", total_size: 0 }, 400);
  await api("uploads/init", { key: "files/test.mp4", transport: "binary", total_size: 1.5 }, 400);
  const { upload_id } = await api("uploads/init", { key: "files/old.txt" }, 201);
  await api("uploads/chunk", { upload_id, index: 0, base64_data: btoa("legacy") });
  await api("uploads/finish", { upload_id });
  expect(await (await bucket.get("files/old.txt"))!.text()).toBe("legacy");
});

if (process.env.ACKS_TEST_LARGE === "1")
  it("round trips a file larger than 200 MiB in a bounded working set", async () => {
    const key = "files/large-video.bin",
      size = 220 * 1048576 + 117;
    const { upload_id } = await api("uploads/init", { key, total_size: size, transport: "binary" }, 201);
    const chunkBytes = 8 * 1048576;
    for (let i = 0; i * chunkBytes < size; i++) {
      const bytes = Buffer.alloc(Math.min(chunkBytes, size - i * chunkBytes), i + 17);
      const part = await request(
        "/api/uploads/part?" + new URLSearchParams({ upload_id, index: String(i) }),
        { method: "PUT", body: bytes },
      );
      expect(part.status, await part.text()).toBe(200);
    }
    await api("uploads/finish", { upload_id });
    const download = await request("/files/large-video.bin");
    expect(download.status).toBe(200);
    const reader = download.body!.getReader();
    let count = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let offset = 0;
      while (offset < value.length) {
        const n = Math.min(value.length - offset, chunkBytes - (count % chunkBytes));
        const block = Buffer.from(value.subarray(offset, offset + n));
        if (!block.equals(Buffer.alloc(n, Math.floor(count / chunkBytes) + 17)))
          throw Error("Mismatch at byte " + count);
        count += n;
        offset += n;
      }
    }
    expect(count).toBe(size);
  }, 180000);

it("restores only verified browser sessions and rejects changed files and parts before writing", async () => {
  const { partDigest, R2_PART_BYTES } = await import("../shared/src/index");
  const key = "files/恢复 01.pdf";
  const first = Buffer.alloc(R2_PART_BYTES, 55),
    last = Buffer.from("tail");
  const digest = (v: Buffer) => partDigest(new Uint8Array(v).buffer, crypto.subtle);
  const hashes = [await digest(first), await digest(last)];
  const total_size = first.length + last.length;
  const input = { key, total_size, transport: "binary", hashes };
  await api("uploads/init", { ...input, hashes: [hashes[0]] }, 400);
  await api("uploads/init", { ...input, transport: "base64" }, 400);
  const { upload_id } = await api("uploads/init", input, 201);
  const send = (index: number, body: Buffer) =>
    request("/api/uploads/part?upload_id=" + upload_id + "&index=" + index, { method: "PUT", body });
  const resume = { upload_id, key, total_size, hashes };
  expect((await guest("/api/uploads/resumable")).status).toBe(401);
  const plain = await api("uploads/init", { key: "files/other", total_size: 7, transport: "binary" }, 201);
  const queue = await api("uploads/resumable");
  expect(queue.items).toHaveLength(1);
  expect(queue.items[0]).toMatchObject({ upload_id, key, next_index: 0, total_size, category: "files" });
  expect(JSON.stringify(queue)).not.toContain(hashes[0]);
  expect(JSON.stringify(queue)).not.toContain("provider_id");
  const r = await send(0, first);
  expect(r.status, await r.text()).toBe(200);
  expect((await api("uploads/resumable")).items[0]).toMatchObject({
    received_bytes: first.length,
    next_index: 1,
  });
  for (const patch of [
    { key: "files/other" },
    { total_size: total_size - 1 },
    { hashes: [hashes[0], await digest(Buffer.from("fail"))] },
  ]) {
    expect((await api("uploads/resume", { ...resume, ...patch }, 409)).code).toBe("file_mismatch");
  }
  expect((await send(1, Buffer.from("fail"))).status).toBe(409);
  expect(await api("uploads/resume", resume)).toMatchObject({ next_index: 1, received_bytes: first.length });
  expect((await send(1, last)).status).toBe(200);
  expect(await api("uploads/resume", resume)).toMatchObject({ next_index: 2, received_bytes: total_size });
  await api("uploads/finish", { upload_id });
  expect(
    await (
      await request("/files/" + encodeURIComponent("恢复 01.pdf"), { headers: { range: "bytes=-4" } })
    ).text(),
  ).toBe("tail");
  expect((await api("uploads/resumable")).items).toHaveLength(0);
  expect(
    await db.prepare("SELECT 1 FROM upload_manifests WHERE session_id=?").bind(upload_id).first(),
  ).toBeNull();
  await api("uploads/resume", resume, 410);
  await api("uploads/abort", { upload_id: plain.upload_id });
}, 20000);
it("retires cancelled and expired manifests without affecting the original key", async () => {
  const key = "files/expire.pdf",
    hashes = ["a".repeat(64)],
    total_size = 123;
  const data = { key, hashes, transport: "binary", total_size };
  const a = await api("uploads/init", data, 201);
  const b = await api("uploads/init", data, 201);
  await api("uploads/abort", { upload_id: a.upload_id });
  await db.prepare("UPDATE upload_sessions SET expires_at=0 WHERE id=?").bind(b.upload_id).run();
  expect((await api("uploads/resumable")).items).toHaveLength(0);
  for (const upload_id of [a.upload_id, b.upload_id])
    await api("uploads/resume", { key, hashes, total_size, upload_id }, 410);
  await api("uploads/cleanup", {});
  expect(await db.prepare("SELECT count(*) AS n FROM upload_manifests").first("n")).toBe(0);
  expect(await bucket.head(key)).toBeNull();
});

it("preflights a full 40-item move including a last-item file vs folder collision", async () => {
  const target_folder = "files/review/";
  const keys = Array.from({ length: 40 }, (_, n) => "files/book " + n + "/");
  await db.batch(
    keys.map((k) =>
      db
        .prepare(
          "INSERT INTO objects(key,category,name,parent_prefix,is_folder,created_at,updated_at) VALUES(?,'files',?,'files/',1,0,0)",
        )
        .bind(k, k.split("/")[1]),
    ),
  );
  expect((await api("objects/move-many", { keys, target_folder }, 404)).code).toBe("missing_parent");
  await api("objects/folder", { key: target_folder }, 201);
  await put(target_folder + "book 39");
  expect((await api("objects/move-many", { keys, target_folder }, 409)).code).toBe("already_exists");
  expect((await api("objects?prefix=files/")).items).toHaveLength(41);
  expect((await api("objects?prefix=files/review/")).items).toHaveLength(1);
  await api("objects/delete", { keys: [target_folder + "book 39"], confirm: true });
  await api("objects/move-many", { keys, target_folder });
  expect((await api("objects?prefix=files/review/")).items).toHaveLength(40);
  expect((await api("objects?prefix=files/")).items).toHaveLength(1);
});

it("keeps storage totals accurate through replacement, moves, failed commits and cleanup", async () => {
  const check = async (bytes: number, media: number, count: number) => {
    const stats = await api("stats");
    expect(stats).toMatchObject({
      total: { count, bytes: bytes + media },
      files: { bytes },
      media: { bytes: media },
      usage: { storage_bytes: bytes + media, files_bytes: bytes, media_bytes: media },
    });
  };
  await check(0, 0, 0);
  await api("objects/folder", { key: "files/demo/" }, 201);
  await put("files/demo/a", "abc");
  await put("files/demo/b", "");
  await put("media/other", "xyz");
  await check(3, 3, 3);
  await put("files/demo/a", "12345");
  await check(5, 3, 3);
  await api("objects/move", { key: "files/demo/", target_folder: "media/", publish: true });
  await check(0, 8, 3);
  await db
    .prepare(
      "CREATE TRIGGER rollback_totals AFTER INSERT ON objects BEGIN SELECT RAISE(ABORT, 'test rollback'); END",
    )
    .run();
  try {
    await put("media/other", "must-not-count", "text/plain", 500);
    await check(0, 8, 3);
  } finally {
    await db.prepare("DROP TRIGGER rollback_totals").run();
  }
  await api("objects/delete", { keys: ["media/demo/"], confirm: true });
  await check(0, 3, 1);
  await db.prepare("UPDATE objects SET size=8 WHERE key='media/other'").run();
  await check(0, 8, 1);
  await db.prepare("DELETE FROM objects WHERE key='media/other'").run();
  await check(0, 0, 0);
});
it("keeps prefix neighbors out of indexed subtree moves and validates nested selections", async () => {
  const keys = ["files/a%_", "files/a%_0", "files/a%_旧", "files/a%_."];
  for (const name of keys) {
    await api("objects/folder", { key: name + "/" }, 201);
    await put(name + "/文件.txt", "abc");
  }
  const first = keys[0] + "/";
  await api("objects/delete", { keys: [first, first + "missing.txt"], confirm: true }, 404);
  await api("objects/move-many", {
    keys: [first, first + "文件.txt"],
    target_folder: "media/",
    publish: true,
  });
  expect(await bucket.head("media/a%_/文件.txt")).toBeTruthy();
  for (const neighbor of keys.slice(1)) expect(await bucket.head(neighbor + "/文件.txt")).toBeTruthy();
  expect((await api("stats")).total).toEqual({ count: 4, bytes: 12 });
});
it("retains explicit 48 KiB MCP compatibility and uses native uploads for known sizes above 1 MiB", async () => {
  const req = await request("/api/access/pats", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "transport" }),
  });
  const { token } = (await req.json()) as { token: string };
  async function invoke(name: string, args: object) {
    const resp = await mcpCall(token, "tools/call", { name, arguments: args });
    const result = (await resp.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    return { failed: !!result.result.isError, ...JSON.parse(result.result.content[0].text) };
  }
  const params = { key: "files/medium.bin", total_size: 12 * 1048576 };
  const legacy = await invoke("upload_init", { ...params, legacy_chunks: true });
  expect(legacy).toMatchObject({ failed: false, chunk_bytes: 49152 });
  await invoke("upload_abort", { upload_id: legacy.upload_id });
  const native = await invoke("upload_init", params);
  expect(native).toMatchObject({ failed: false, chunk_bytes: 524288, max_chunks: 24 });
  await invoke("upload_abort", { upload_id: native.upload_id });
  expect(
    (await invoke("upload_init", { ...params, total_size: 44 * 1048576, legacy_chunks: true })).failed,
  ).toBe(true);
});

async function bin() {
  return (await api("trash")) as unknown as {
    total: number;
    bytes: number;
    items: { id: string; root: string; count: number }[];
  };
}
it("moves each selected root to private trash, preserves metadata and never restores prior grants", async () => {
  const folder = "files/资料/",
    key = folder + "notes.txt";
  await api("objects/folder", { key: folder }, 201);
  await put(key);
  await api("objects/tags", { keys: [key], tags: ["重要"] });
  await api("shares", { key }, 201);
  await api("trash", { keys: [folder, key, folder], confirm: true });
  const deleted = await bin();
  expect(deleted).toMatchObject({ total: 1, bytes: 5, items: [{ root: folder, count: 2 }] });
  expect((await request("/files/资料/notes.txt")).status).toBe(404);
  expect((await api("objects?keyword=notes")).items).toEqual([]);
  expect((await api("shares")).items).toHaveLength(0);
  expect((await bucket.list()).objects.every((o) => o.key.startsWith("_system/trash/"))).toBe(true);
  const args = { id: deleted.items[0].id, confirm: true };
  await put("files/资料", "collision");
  await api("trash/restore", args, 409);
  expect((await bin()).total).toBe(1);
  await api("objects/delete", { keys: ["files/资料"], confirm: true });
  await api("trash/restore", args);
  expect(await (await request("/files/资料/notes.txt")).text()).toBe("hello");
  expect((await api("objects?keyword=notes")).items[0].tags).toEqual(["重要"]);
  expect((await request("/api/public/shares/资料/notes.txt")).status).toBe(404);
  await api("trash/restore", args, 404);
  expect((await bin()).total).toBe(0);
});
it("guards trash, confirms media republication and purges a single generation", async () => {
  const key = "media/photo.png";
  for (const path of ["/api/trash", "/api/browse"])
    expect((await mf.dispatchFetch(origin + path)).status).toBe(401);
  await put(key, "old");
  await api("trash", { keys: [key], confirm: true });
  expect((await mf.dispatchFetch(origin + "/media/photo.png")).status).toBe(404);
  const old = (await bin()).items[0].id;
  await put(key, "new");
  await api("trash", { keys: [key], confirm: true });
  const other = (await bin()).items.find((i) => i.id !== old)!.id;
  await api("trash/purge", { id: old }, 400);
  await api("trash/purge", { id: old, confirm: true });
  expect((await bin()).total).toBe(1);
  await api("trash/restore", { id: other, confirm: true }, 400);
  await api("trash/restore", { id: other, confirm: true, publish: true });
  expect(await (await mf.dispatchFetch(origin + "/media/photo.png")).text()).toBe("new");
  expect((await bucket.list()).objects.map((o) => o.key)).toEqual([key]);
});
it("keeps the active index intact on missing source and refuses a missing restore parent", async () => {
  const keys = ["files/a.txt", "files/b.txt"];
  for (const key of keys) await put(key);
  await bucket.delete(keys[1]);
  await api("trash", { keys, confirm: true }, 409);
  expect((await bin()).total).toBe(0);
  expect((await api("objects")).items.length).toBe(2);
  expect((await bucket.list()).objects.map((o) => o.key)).toEqual([keys[0]]);
  await api("objects/folder", { key: "files/f/" }, 201);
  await put("files/f/c.txt");
  await api("trash", { keys: ["files/f/c.txt"], confirm: true });
  await api("objects/delete", { keys: ["files/f/"], confirm: true });
  await api("trash/restore", { id: (await bin()).items[0].id, confirm: true }, 404);
  expect((await bin()).total).toBe(1);
});
it("sorts and filters before paging 10,000 siblings and supports exact tag edits", async () => {
  await db
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<10000)
 INSERT INTO objects(key,name,category,parent_prefix,is_folder,size,created_at,updated_at)
 SELECT 'files/'||printf('%05d',i)||'.pdf',printf('%05d',i)||'.pdf','files','files/',0,i,1,1 FROM n`,
    )
    .run();
  const page = "browse?prefix=files%2F&limit=40";
  const first = await api(page);
  expect(first.items).toHaveLength(40);
  expect(first).toMatchObject({ more: true });
  expect((await api(page + "&offset=9960")).items.at(-1)?.size).toBe(10000);
  expect((await api(page + "&sort=large&filter=pdf")).items[0].size).toBe(10000);
  expect((await api(page + "&sort=za&offset=40")).items[0].size).toBe(9960);
  const keys = ["files/09999.pdf"];
  expect(await api("objects/occupied", { keys: [...keys, "files/new.pdf"] })).toMatchObject({
    occupied: keys,
  });
  await api("objects/occupied", { keys: ["_system/hidden"] }, 400);
  await api("objects/tags", { keys, tags: ["A", "AA", "A"] });
  await api("objects/tags", { keys, tags: ["A"], mode: "remove" });
  expect((await api(page + "&tag=A")).items).toHaveLength(0);
  expect((await api(page + "&tag=AA")).items[0].key).toBe(keys[0]);
  await api("objects/tags", { keys, tags: [], mode: "replace" });
  expect((await api(page + "&tag=AA")).items).toHaveLength(0);
  await api(page + "&sort=unsafe", undefined, 400);
}, 30000);

// A solid black 1984 x 842 canvas JPEG. Collapse the repeated zero scan data.
const cropBytes = Buffer.concat([
  Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCANKB8ADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIyA",
    "base64",
  ),
  Buffer.alloc(9857),
  Buffer.from([127, 255, 217]),
]);
const headerPath = "/api/ticket-header";
function headerUpload(body: BodyInit, query = "", mime = "image/jpeg") {
  return request(headerPath + query, { method: "PUT", body, headers: { "Content-Type": mime } });
}
it("stores only the header crop and allows public reads but only same-origin admin changes", async () => {
  expect((await guest(headerPath)).status).toBe(204);
  expect((await guest(headerPath, { method: "PUT", headers: { origin }, body: cropBytes })).status).toBe(401);
  expect((await headerUpload(cropBytes)).status).toBe(200);
  expect((await guest(headerPath, { method: "DELETE", headers: { origin } })).status).toBe(401);
  expect(
    (await request(headerPath, { method: "DELETE", headers: { origin: "https://elsewhere.example.net" } }))
      .status,
  ).toBe(403);
  expect((await request("/_system/brand/ticket.jpg")).status).toBe(404);
  const res = await guest(headerPath);
  expect(res.headers.get("content-type")).toBe("image/jpeg");
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(Buffer.from(await res.arrayBuffer())).toEqual(cropBytes);
  await api("settings", { ...config, siteName: "Field notes" });
  await put("files/header-test.txt");
  await createLink("files/header-test.txt");
  const meta = await (await guest("/api/public/shares/header-test.txt?meta=1")).json();
  expect(meta.brand).toEqual({ siteName: "Field notes" });
  expect(JSON.stringify(meta).length).toBeLessThan(1024);
  expect((await guest(headerPath)).status).toBe(200);
  expect((await request(headerPath, { method: "DELETE" })).status).toBe(200);
  expect((await guest(headerPath)).status).toBe(204);
  expect(await bucket.head("_system/brand/ticket.jpg")).toBeNull();
  await api("settings", config);
});
it("rejects oversized, invalid or incorrectly sized header images without replacing the last crop", async () => {
  expect((await headerUpload(cropBytes)).status).toBe(200);
  const wrong = Buffer.from(cropBytes);
  wrong[wrong.indexOf(Buffer.from([255, 192])) + 8] = 0;
  for (const bytes of ["<svg/>", cropBytes.subarray(0, -10), wrong])
    expect((await headerUpload(bytes)).status).toBe(400);
  expect((await headerUpload(cropBytes, "", "image/png")).status).toBe(400);
  expect((await headerUpload(new Uint8Array(768 * 1024 + 1))).status).toBe(413);
  expect(Buffer.from(await (await guest(headerPath)).arrayBuffer())).toEqual(cropBytes);
});
it("falls back when a library source disappears or changes, including R2-only removal", async () => {
  const item = await put("media/星 海.jpg", "source", "image/jpeg");
  const params = "?" + new URLSearchParams({ source: item.key, etag: item.etag! });
  expect((await headerUpload(cropBytes, params + "bad")).status).toBe(409);
  expect((await headerUpload(cropBytes, params)).status).toBe(200);
  expect((await guest(headerPath)).status).toBe(200);
  await put(item.key, "new", "image/jpeg");
  expect((await guest(headerPath)).status).toBe(204);
  await put(item.key, "source", "image/jpeg");
  await api("objects/delete", { keys: [item.key], confirm: true });
  expect((await guest(headerPath)).status).toBe(204);
  expect((await headerUpload(cropBytes, params)).status).toBe(409);
  await put(item.key, "source", "image/jpeg");
  await bucket.delete(item.key);
  expect((await guest(headerPath)).status).toBe(204);
});

it("binds a protected folder preview to its selected member and rotates it after edits", async () => {
  await api("settings", { ...config, previewBaseUrl });
  const key = "files/class/";
  await api("objects/folder", { key }, 201);
  const a = await put(key + "a.html", "A", "text/html"),
    b = await put(key + "b.html", "B", "text/html");
  const members = [a, b].map(({ key, etag }) => ({ key, etag }));
  const share = await createLink(key, { password: "code", members });
  const path = "/api/public/shares/class/";
  const res = await guest(path + "verify?folder=1", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({ password: "code" }),
  });
  const headers = { cookie: res.headers.get("set-cookie")!.split(";")[0] };
  const { members: files } = (await (await guest(path, { headers })).json()) as {
    members: { entry: string }[];
  };
  const location = async () =>
    (await guest(path + "?entry=" + files[0].entry + "&preview=html", { headers })).headers.get("location")!;
  const clean = await location();
  expect(clean).toBe("/s/class/?entry=" + files[0].entry);
  expect((await guest(clean + "&format=md")).status).toBe(403);
  expect(await (await guest(clean + "&format=md", { headers })).text()).toBe("A");
  await edit(share.id, { members: [members[1]] });
  expect((await guest(clean + "&format=md", { headers })).status).toBe(403);
  await api("settings", config);
});

it("serves an inert first response and isolated layout without a second origin", async () => {
  await api("settings", config);
  const html =
    '<title>Page</title><meta http-equiv="refresh" content="0;url=/"><h1>Course</h1><p onclick="bad()">Lesson</p><img src="https://example.net/a.png"><script>bad()</script><iframe src="/"></iframe><a href="https://example.net/docs">Docs</a>';
  await put("files/课程.html", html, "text/html");
  const share = await createLink("files/课程.html", {
    slug: "course",
    guidance: "Publishers request",
    note: "private note",
  });
  const human = await guest("/p/course");
  expect(human.headers.get("location")).toBeNull();
  expect(human.headers.get("vary")).toContain("Accept");
  expect(human.headers.get("link")).toContain("text/markdown");
  const shell = await human.text();
  expect(shell).toContain("Lesson");
  expect(shell).not.toContain("private note");
  expect(shell).not.toContain("bad()");
  expect(shell).toContain("<iframe hidden sandbox=");
  expect(shell).not.toMatch(/allow-scripts|allow-same-origin/);
  expect((await guest("/p/course?format=frame")).status).toBe(404);
  const frame = await guest("/p/course?format=frame", { headers: { "X-Space-Reader": "1" } });
  expect(frame.headers.get("content-type")).toContain("text/plain");
  const markup = await frame.text();
  expect(markup).not.toMatch(/bad\(|onclick|<script|<iframe|refresh|a\.png/i);
  expect(markup).toContain("https://example.net/docs");
  expect(markup).toContain("default-src 'none'");
  for (const [suffix, accept] of [
    ["md", "text/markdown"],
    ["txt", "text/plain"],
    ["json", "application/json"],
  ]) {
    const r = await guest("/p/course." + suffix);
    expect(r.headers.get("content-type")).toContain(accept);
    const content = await r.text();
    expect(content).toContain("Lesson");
    expect(content).not.toMatch(/private note|Publishers request|bad\(/);
    expect(await (await guest(new URL(share.url).pathname, { headers: { accept } })).text()).toBe(content);
  }
  expect((await guest("/p/course.md?section=999")).status).toBe(400);
  expect((await guest("/api/shares/inspect?key=files%2Ftest.html")).status).toBe(401);
  expect(await api("shares/inspect?key=" + encodeURIComponent(share.key))).toMatchObject({
    warnings: ["external-assets", "scripts"],
  });
});
it("preserves stable aliases across renames and removes every format on deletion or replacement", async () => {
  await put("files/one.html", "<h1>Title</h1><p>First</p>");
  const first = await createLink("files/one.html", { slug: "intro" });
  const fixed = "/p/" + first.id.slice(0, 20);
  await put("files/two.html", "Second");
  await api("shares", { key: "files/two.html", slug: "intro" }, 409);
  await api("shares", { key: "files/two.html", slug: "name.json" }, 400);
  await api("objects/rename", { key: first.key, name: "renamed.html" });
  expect(await (await guest(fixed + ".md")).text()).toContain("First");
  expect(await (await guest("/p/intro.txt")).text()).toContain("First");
  await edit(first.id, { slug: "another" });
  expect((await guest("/p/intro")).status).toBe(404);
  await edit(first.id, { expiresAt: 1 });
  expect((await guest(fixed + ".txt")).status).toBe(410);
  await edit(first.id, { expiresAt: null });
  await put("files/renamed.html", "replacement");
  expect((await guest(fixed)).status).toBe(404);
  expect((await guest("/p/another.md")).status).toBe(404);
  await createLink("files/two.html", { slug: "two" });
  await api("objects/delete", { keys: ["files/two.html"], confirm: true });
  expect((await guest("/p/two.json")).status).toBe(404);
});

it("caches only lightweight public text and verifies the live object before reusing it", async () => {
  const key = "files/large.html";
  await put(
    key,
    '<h1>Sample</h1><img alt="Figure" src="data:image/png;base64,' +
      "A".repeat(355000) +
      '"><p>After image</p>',
    "text/html",
  );
  const share = await createLink(key, { slug: "sample" });
  const result = await guest("/p/sample.md");
  expect(await result.text()).toContain("After image");
  const cached = await db
    .prepare("SELECT payload FROM reader_cache WHERE share_id=?")
    .bind(share.id)
    .first<string>("payload");
  expect(cached).toContain("Figure");
  expect(cached).not.toContain("data:image");
  expect((await guest("/p/sample.json")).status).toBe(200);
  await bucket.put(key, "changed externally");
  expect((await guest("/p/sample.txt")).status).toBe(404);
  await edit(share.id, { status: "revoked" });
  expect((await guest("/p/sample.md")).status).toBe(410);
  expect(await db.prepare("SELECT 1 FROM reader_cache WHERE share_id=?").bind(share.id).first()).toBeNull();
});

it("separates recent cross-folder activity, directory browsing and the flat library", async () => {
  await api("objects/folder", { key: "files/nested/" }, 201);
  const html = await put(
    "files/nested/guide.html",
    "<title>My guide</title><h1>Nested</h1><script>bad()</script>",
    "text/html",
  );
  await put("files/book.epub");
  await db.prepare("UPDATE objects SET updated_at=unixepoch()+100 WHERE key=?").bind(html.key).run();
  const page = "browse?count=1&category=files";
  expect((await api(page + "&home=1")).items[0].key).toBe(html.key);
  expect(await api(page + "&deep=1&filter=html")).toMatchObject({ total: 1, items: [{ key: html.key }] });
  expect((await api(page + "&filter=book")).items[0].name).toBe("book.epub");
  expect(await api(page + "&deep=1&minBytes=6&ext=HTML")).toMatchObject({ total: 1 });
  expect((await api(page + "&deep=1&pin=0")).items[0].key).toBe(html.key);
  expect((await api(page + "&deep=1&pin=1")).items[0].is_folder).toBe(1);
  const url = "browse/cover?" + new URLSearchParams({ key: html.key, etag: html.etag! });
  expect((await guest("/api/" + url)).status).toBe(401);
  const card = await api(url);
  expect(card).toMatchObject({ title: "My guide", hasText: true });
  expect(JSON.stringify(card)).not.toContain("bad()");
  await api("browse/star", { key: html.key, starred: true });
  await api("objects/rename", { key: "files/nested/", name: "renamed" });
  expect(await api(page + "&deep=1&starred=1")).toMatchObject({
    total: 1,
    items: [{ key: "files/renamed/guide.html", starred: 1 }],
  });
  await api("objects/delete", { keys: ["files/renamed/"], confirm: true });
  expect(await api(page + "&deep=1&starred=1")).toMatchObject({ total: 0 });
});
it("filters effective access policies and records real daily views and downloads only", async () => {
  await put("files/guide.html", "<h1>Public</h1>", "text/html");
  const share = await createLink("files/guide.html", { expiresInDays: 1 });
  const page = "browse?count=1&deep=1&filter=html&sort=published&state=";
  expect(await api(page + "soon")).toMatchObject({ total: 1 });
  expect(await api(page + "agent")).toMatchObject({ total: 1 });
  await guest("/s/guide.html");
  await guest("/api/public/shares/guide.html/content?download=1");
  expect(await api("browse/activity")).toMatchObject({
    rows: [{ share_id: share.id, views: 1, downloads: 1 }],
  });
  expect((await guest("/api/browse/activity")).status).toBe(401);
  await edit(share.id, { password: "pass" });
  expect(await api(page + "protected")).toMatchObject({ total: 1 });
  expect(await api(page + "agent")).toMatchObject({ total: 0 });
  await edit(share.id, { expiresAt: 1 });
  expect(await api(page + "expired")).toMatchObject({ total: 1 });
  await edit(share.id, { status: "revoked" });
  expect(await api(page + "revoked")).toMatchObject({ total: 1 });
  expect(await api(page + "private")).toMatchObject({ total: 0 });
});

// The studio never calls delete to replace a public image. Version checks
// and the trash insert run under the same storage lease as normal writes.
const tinyImage = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
async function studioFixture() {
  const key = "media/测试.v2.png";
  const photo = await put(key, "previous", "image/png");
  const url = "/api/objects/studio?key=" + encodeURIComponent(key);
  const headers = {
    "content-type": "image/png",
    "if-match": '"' + photo.etag + '"',
    "x-confirm-replace": "1",
  };
  return { key, url, headers, photo, save: () => request(url, { method: "PUT", body: tinyImage, headers }) };
}
it("rejects unauthenticated, cross-site, stale and format-changing studio requests", async () => {
  const { key, url, headers, save } = await studioFixture();
  expect((await guest(url)).status).toBe(401);
  expect((await guest(url, { method: "PUT", headers: { origin, ...headers }, body: tinyImage })).status).toBe(
    401,
  );
  expect(
    (
      await request(url, {
        method: "PUT",
        headers: { ...headers, origin: "https://external.example.net" },
        body: tinyImage,
      })
    ).status,
  ).toBe(403);
  expect((await request(url, { method: "PUT", body: tinyImage })).status).toBe(428);
  expect((await request(url, { method: "PUT", headers, body: "not an image" })).status).toBe(415);
  expect(
    (
      await request(url, {
        method: "PUT",
        headers: { ...headers, "content-type": "image/jpeg" },
        body: tinyImage,
      })
    ).status,
  ).toBe(415);
  expect(
    (await request(url.replace("media", "files"), { method: "PUT", headers, body: tinyImage })).status,
  ).toBe(400);
  await bucket.put(key, "concurrent change");
  expect((await save()).status).toBe(409);
  expect(await (await bucket.get(key))!.text()).toBe("concurrent change");
  expect(await (await request(url)).json()).toMatchObject({ items: [] });
});
it("preserves the public path, tags and favorite and restores a private studio revision", async () => {
  const { key, url, headers, save } = await studioFixture();
  await api("objects/tags", { keys: [key], tags: ["field"] });
  await api("browse/star", { key, starred: true });
  const res = await save();
  expect(res.status).toBe(200);
  const { item } = (await res.json()) as { item: StorageItem };
  const path = "/media/" + encodeURIComponent("测试.v2.png");
  expect(Buffer.from(await (await guest(path)).arrayBuffer())).toEqual(tinyImage);
  expect((await save()).status).toBe(412);
  expect(await api("browse?category=media&count=1")).toMatchObject({
    items: [{ key, tags: ["field"], starred: 1, size: tinyImage.length }],
  });
  const history = (await (await request(url)).json()) as { items: { id: string }[] };
  expect(history.items).toHaveLength(1);
  const version = history.items[0].id;
  expect((await guest("/_system/trash/" + version + "/0")).status).not.toBe(200);
  const restore = await request(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json", "if-match": '"' + item.etag + '"' },
    body: JSON.stringify({ version }),
  });
  expect(restore.status).toBe(200);
  expect(await (await guest(path)).text()).toBe("previous");
  expect(((await (await request(url)).json()) as { items: unknown[] }).items).toHaveLength(2);
  await api("trash/purge", { id: version, confirm: true });
  expect(await bucket.head("_system/trash/" + version + "/0")).toBeNull();
  expect(await (await guest(path)).text()).toBe("previous");
});
it("rolls back the original if image revision metadata fails to commit", async () => {
  const { key, save } = await studioFixture();
  await db
    .prepare(
      "CREATE TRIGGER studio_failure BEFORE UPDATE OF etag ON objects BEGIN SELECT RAISE(ABORT, 'failure'); END",
    )
    .run();
  try {
    expect((await save()).status).toBe(500);
    expect(await (await bucket.get(key))!.text()).toBe("previous");
    expect((await bucket.list()).objects.map((o) => o.key)).toEqual([key]);
    expect(await db.prepare("SELECT count(*) FROM trash").first("count(*)")).toBe(0);
  } finally {
    await db.prepare("DROP TRIGGER studio_failure").run();
  }
});

const agentInput = { filename: "山 海(1).png", content_type: "image/png", size_bytes: tinyImage.length };
async function agentFixture() {
  await api("settings", config);
  const { token } = (await (
    await request("/api/access/pats", {
      method: "POST",
      body: JSON.stringify({ name: "upload" }),
      headers: { "content-type": "application/json" },
    })
  ).json()) as { token: string };
  async function call(name: string, args: unknown, fail = false) {
    const res = await mcpCall(token, "tools/call", { name, arguments: args });
    const data = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(!!data.result?.isError).toBe(fail);
    if (fail && !data.result.content[0].text.startsWith("{")) return { code: "invalid_request" };
    return JSON.parse(data.result.content[0].text);
  }
  const prepare = (changes: object = {}, fail = false) =>
    call("prepare_media_upload", { ...agentInput, ...changes }, fail);
  return { token, call, prepare };
}
function sendImage(
  g: { upload_url: string; headers: HeadersInit },
  body = tinyImage,
  extra: RequestInit = {},
) {
  return mf.dispatchFetch(g.upload_url, {
    method: "PUT",
    headers: g.headers,
    body,
    redirect: "manual",
    ...extra,
  });
}
it("reserves names, issues batch credentials and accepts exactly one anonymous binary PUT", async () => {
  const { call, token } = await agentFixture();
  const inputs = [agentInput, agentInput, { ...agentInput, conflict: "reject" }].map((x) => ({
    ...x,
    folder: "Stories/图 片",
  }));
  const {
    items: [g, next, denied],
  } = await call("prepare_media_upload", { items: inputs });
  expect(g.key).toBe("media/Stories/图 片/山 海(1).png");
  expect(g.headers.Authorization).toMatch(/^Bearer put_/);
  expect(next.key).not.toBe(g.key);
  expect(denied.error.code).toBe("file_exists");
  expect(JSON.stringify(await db.prepare("SELECT * FROM agent_media_uploads").all())).not.toContain("put_");
  expect(
    (await sendImage(g, tinyImage, { headers: { cookie, authorization: "Bearer " + token } })).status,
  ).toBe(401);
  expect(
    (await sendImage(g, tinyImage, { headers: { ...g.headers, origin: "https://bad.example.net" } })).status,
  ).toBe(403);
  const raced = await Promise.all([sendImage(g), sendImage(g)]);
  expect(raced.map((r) => r.status).sort()).toEqual([201, 401]);
  const out = (await raced.find((r) => r.status === 201)!.json()) as { direct_url: string };
  expect(out).toMatchObject({
    key: g.key,
    public: true,
    anonymous_fetch: true,
    expires_at: null,
    size_bytes: tinyImage.length,
  });
  expect(out.direct_url).toContain("%281%29.png");
  expect(await call("get_links", { key: g.key })).toMatchObject({
    direct_url: out.direct_url,
    content_type: "image/png",
    requires_auth: false,
  });
  expect(await call("get_info", { key: g.key })).toMatchObject({ direct_url: out.direct_url });
  const pic = await mf.dispatchFetch(out.direct_url, { headers: { "User-Agent": "MediaCheck/1.0" } });
  expect(pic.status).toBe(200);
  expect(pic.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await pic.arrayBuffer())).toEqual(tinyImage);
  expect((await sendImage(g)).status).toBe(401);
  expect((await sendImage(next)).status).toBe(201);
  expect((await call("get_storage_stats", {})).media.bytes).toBe(2 * tinyImage.length);
  await put("files/private.png");
  expect(await call("get_links", { key: "files/private.png" })).toMatchObject({
    direct_url: null,
    public: false,
    requires_auth: true,
  });
});
it("binds image grants to the parent authorization and rejects expiry, disabled uploads and unsafe metadata", async () => {
  const { prepare, token } = await agentFixture();
  for (const args of [
    { folder: "../files" },
    { folder: "/root" },
    { filename: "sub/name.png" },
    { filename: "a.html" },
    { content_type: "image/svg+xml" },
    { size_bytes: 21 * 1024 * 1024 },
    { expires_in: 999 },
  ])
    await prepare(args, true);
  const g = await prepare();
  await db.prepare("UPDATE agent_media_uploads SET expires_at=0").run();
  expect((await sendImage(g)).status).toBe(401);
  const other = await prepare();
  await api("settings", { ...config, mediaPolicy: { agentEnabled: false } });
  expect((await sendImage(other)).status).toBe(403);
  expect((await prepare({}, true)).code).toBe("agent_upload_disabled");
  await api("settings", { ...config, mediaPolicy: { uploadMiB: 1, uploadSeconds: 60 } });
  await prepare({ size_bytes: 1048577 }, true);
  const short = await prepare();
  expect(short.expires_in).toBe(60);
  await request("/api/access/revoke-all", {
    method: "POST",
    body: JSON.stringify({ confirm: true }),
    headers: { "content-type": "application/json" },
  });
  expect((await mcpCall(token)).status).toBe(401);
  expect((await sendImage(short)).status).toBe(401);
});
it("rejects malformed image bytes and concurrent replacement, preserving both indexed and orphaned objects", async () => {
  const { prepare } = await agentFixture();
  const g = await prepare();
  expect((await sendImage(g, Buffer.alloc(tinyImage.length))).status).toBe(415);
  expect((await sendImage(g)).status).toBe(401);
  expect((await sendImage(await prepare(), Buffer.alloc(2))).status).toBe(400);
  expect(
    (
      await sendImage(await prepare(), tinyImage, {
        headers: { ...(await prepare({ filename: "other.png" })).headers, "Content-Type": "text/plain" },
      })
    ).status,
  ).toBe(401);
  const mime = await prepare();
  expect(
    (await sendImage(mime, tinyImage, { headers: { ...mime.headers, "Content-Type": "image/jpeg" } })).status,
  ).toBe(415);
  expect(await bucket.head(g.key)).toBeNull();
  const orphan = await prepare();
  await bucket.put(orphan.key, "untouched");
  expect((await sendImage(orphan)).status).toBe(412);
  expect(await (await bucket.get(orphan.key))!.text()).toBe("untouched");
  const again = await prepare();
  await put(again.key, "winner");
  expect((await sendImage(again)).status).toBe(412);
  expect(await (await bucket.get(again.key))!.text()).toBe("winner");
});
it("applies referrer, cache and signed link settings to public reads without breaking admin access", async () => {
  const { call } = await agentFixture();
  const key = "media/test.png",
    path = "/media/test.png";
  await put(key, "abc", "image/png");
  const save = (mediaPolicy: object) => api("settings", { ...config, mediaPolicy });
  await save({ cacheSeconds: 123 });
  expect((await guest(path)).headers.get("cache-control")).toContain("max-age=123");
  await save({ mode: "hosts", hosts: "blog.example.org", allowEmptyReferer: false });
  expect((await guest(path)).status).toBe(403);
  expect((await guest(path, { headers: { referer: "https://other.example.org/" } })).status).toBe(403);
  expect((await guest(path, { headers: { referer: "https://blog.example.org/" } })).status).toBe(200);
  expect((await call("get_links", { key })).anonymous_fetch).toBe(false);
  await save({ mode: "signed", linkSeconds: 60 });
  expect((await guest(path, { method: "HEAD" })).status).toBe(403);
  expect((await request(path)).status).toBe(200);
  const { direct_url } = await call("get_links", { key });
  expect((await guest("/api/objects/link?key=media/test.png")).status).toBe(401);
  const signed = await mf.dispatchFetch(direct_url);
  expect(signed.status).toBe(200);
  expect(signed.headers.get("cache-control")).toContain("no-store");
  expect((await mf.dispatchFetch(direct_url + "x")).status).toBe(403);
  expect((await mf.dispatchFetch(direct_url.replace(/exp=\d+/, "exp=1"))).status).toBe(403);
  await put(key, "changed", "image/png");
  expect((await mf.dispatchFetch(direct_url)).status).toBe(403);
  await api("settings", config);
});

it("rotates scoped binary video grants, rejects part replay and only publishes via authenticated finish", async () => {
  const { call } = await agentFixture();
  const first = Buffer.alloc(8 * 1024 * 1024);
  first.write("ftyp", 4);
  const input = {
    key: "media/video.mp4",
    content_type: "video/mp4",
    transport: "binary",
    total_size: first.length + 3,
  };
  await call("upload_init", { ...input, key: "files/video.mp4" }, true);
  const g = await call("upload_init", input);
  const part = (grant: typeof g, index: number, body: Buffer) =>
    mf.dispatchFetch(grant.part_url_template.replace("{index}", index), {
      method: "PUT",
      body,
      headers: grant.headers,
    });
  expect((await part(g, 1, Buffer.from("end"))).status).toBe(409);
  expect((await part(g, 0, first)).status).toBe(200);
  expect((await part(g, 0, Buffer.alloc(3))).status).toBe(409);
  expect((await guest("/media/video.mp4")).status).toBe(404);
  const next = await call("upload_init", { ...input, resume_id: g.upload_id });
  expect(next.next_index).toBe(1);
  expect((await part(g, 1, Buffer.from("end"))).status).toBe(401);
  expect((await part(next, 1, Buffer.from("end"))).status).toBe(200);
  const finished = await call("upload_finish", { upload_id: g.upload_id });
  expect(finished.direct_url).toBe(origin + "/media/video.mp4");
  expect((await bucket.head(input.key))!.size).toBe(input.total_size);
  expect((await part(next, 1, Buffer.from("end"))).status).toBe(401);
}, 15000);
