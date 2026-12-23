import { migrateLocal } from "./local-migrations.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

// Only in-memory fixtures and mock outbound requests. There is deliberately
// no flag for aiming this test at a remote Worker.
const origin = "https://workspace.example.net";
const { vars, compatibility_date } = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
const { outputFiles } = await build({
  entryPoints: ["scripts/measure-worker.mjs"],
  write: false,
  bundle: true,
  format: "esm",
  platform: "browser",
});
const username = crypto.randomUUID(),
  password = crypto.randomUUID();
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: outputFiles[0].text,
    compatibilityDate: compatibility_date,
    bindings: {
      ...vars,
      ADMIN_USERNAME: username,
      ADMIN_PASSWORD: password,
      SESSION_SECRET: crypto.randomUUID(),
      MCP_IMPORT_HOSTS: "source.example.net",
    },
    r2Buckets: ["BUCKET"],
    d1Databases: ["DB"],
    outboundService: (request) =>
      new URL(request.url).origin === "https://source.example.net"
        ? new Response("test-fixture")
        : new Response(null, { status: 403 }),
  }),
);
const results = {};
let db, cookie, token, sample;
async function run(path, method = "GET", body, extra = {}) {
  const response = await mf.dispatchFetch(origin + path, {
    method,
    body,
    headers: { origin, ...(cookie && path !== "/mcp" ? { cookie } : {}), ...extra },
    redirect: "manual",
  });
  if (sample) {
    const usage = JSON.parse(response.headers.get("x-test-usage"));
    sample.requests++;
    sample.peakCalls = Math.max(sample.peakCalls, usage.calls);
    for (const k of Object.keys(usage)) sample[k] += usage[k];
    sample.status[response.status] = (sample.status[response.status] ?? 0) + 1;
  }
  return response;
}
async function json(path, body) {
  const res = await run("/api/" + path, body ? "POST" : "GET", body ? JSON.stringify(body) : undefined, {
    "content-type": "application/json",
  });
  assert(res.ok, path + " " + res.status);
  return res.json();
}
async function tool(name, args) {
  const r = await run(
    "/mcp",
    "POST",
    JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/call", params: { name, arguments: args } }),
    {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
  );
  assert.equal(r.status, 200);
  const obj = await r.json();
  assert(obj.result && !obj.result.isError, name + " failed");
  return JSON.parse(obj.result.content[0].text);
}
async function meter() {
  return await db
    .prepare("SELECT coalesce(sum(class_a_ops),0) a,coalesce(sum(class_b_ops),0) b FROM usage_monthly")
    .first();
}
async function measure(name, fn) {
  const before = await meter();
  sample = { requests: 0, calls: 0, peakCalls: 0, statements: 0, read: 0, written: 0, status: {} };
  await fn();
  const after = await meter();
  results[name] = { ...sample, a: after.a - before.a, b: after.b - before.b };
  sample = null;
  console.log(name, JSON.stringify(results[name]));
}
try {
  db = await mf.getD1Database("DB");
  await migrateLocal(db);
  const config = {
    publicBaseUrl: origin,
    previewBaseUrl: "",
    filesPrefix: "files/",
    mediaPrefix: "media/",
    systemPrefix: "_system/",
  };
  await db
    .prepare("INSERT INTO instance_settings(id,config,source,verified_at) VALUES(1,?,'manual',0)")
    .bind(JSON.stringify(config))
    .run();
  const signIn = await run("/api/login", "POST", new URLSearchParams({ username, password }).toString(), {
    "content-type": "application/x-www-form-urlencoded",
  });
  assert.equal(signIn.status, 303);
  cookie = signIn.headers.get("set-cookie").split(";")[0];
  token = (await json("access/pats", { name: "capacity" })).token;
  await db
    .prepare(
      `WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<10000)
   INSERT INTO objects(key,category,name,parent_prefix,size,created_at,updated_at)
   SELECT 'files/archive-'||n,'files','archive-'||n,'files/',4096,0,0 FROM seq`,
    )
    .run();
  const warm = await json("stats");
  assert.equal(warm.total.count, 10000);
  await measure("stats10k", async () => {
    for (let i = 0; i < 5; i++) assert.equal((await json("stats")).total.bytes, 40960000);
  });
  await measure("browse10k", async () => {
    const page = await json("browse?category=files&prefix=files%2F&limit=40");
    assert.equal(page.items.length, 40);
    assert.equal(page.more, true);
  });
  await measure("sameKey16", async () => {
    const writes = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        run("/api/objects?key=files%2Frace.txt", "PUT", "content-" + i, {
          "if-none-match": "*",
          "content-type": "text/plain",
        }),
      ),
    );
    const index = writes.findIndex((r) => r.ok);
    assert.equal(writes.filter((r) => r.ok).length, 1);
    assert(writes.every((r) => [200, 409, 412].includes(r.status)));
    assert.equal(await (await run("/files/race.txt")).text(), "content-" + index);
  });
  await measure("parallel32", async () => {
    let attempts = 0;
    await Promise.all(
      Array.from({ length: 32 }, async (_, i) => {
        for (let j = 0; j < 32; j++) {
          attempts++;
          const r = await run("/api/objects?key=files%2Fparallel-" + i, "PUT", "v" + i, {
            "content-type": "text/plain",
            "if-none-match": "*",
          });
          if (r.ok) return;
          assert.equal(r.status, 409);
          assert.equal((await r.json()).code, "busy");
          await new Promise((resolve) => setTimeout(resolve, Math.min(300, j * 30) + i * 3));
        }
        throw Error("Contention did not resolve");
      }),
    );
    assert.equal((await json("objects?keyword=parallel-")).items.length, 32);
    assert(attempts >= 32);
  });
  await json("objects/folder", { key: "files/target/" });
  const urls = Array.from({ length: 20 }, (_, i) => ({
    key: "files/target/item-" + i,
    url: "https://source.example.net/" + i,
  }));
  for (const name of ["import20", "overwrite20"])
    await measure(name, async () => {
      const r = await tool("upload_batch_urls", { urls });
      assert.equal(r.items.filter((v) => !v.error).length, 20);
    });
  await measure("mcpRead20", async () => {
    for (let i = 0; i < 20; i++)
      assert.equal((await tool("check_exists", { key: urls[i].key })).exists, true);
  });
  await measure("move32", async () => {
    const r = await json("objects/move-many", {
      keys: Array.from({ length: 32 }, (_, i) => "files/parallel-" + i),
      target_folder: "files/target/",
    });
    assert.equal(r.moved.length, 32);
  });
  await measure("browser220", async () => {
    const key = "files/video.bin",
      size = 220 * 1048576,
      bytes = 8 * 1048576;
    const hashes = [];
    const full = Buffer.alloc(bytes, 11);
    const digest = async (data) => Buffer.from(await crypto.subtle.digest("SHA-256", data)).toString("hex");
    const hash = await digest(full);
    for (let offset = 0; offset < size; offset += bytes)
      hashes.push(size - offset >= bytes ? hash : await digest(full.subarray(0, size - offset)));
    const { upload_id, chunk_bytes } = await json("uploads/init", {
      key,
      total_size: size,
      transport: "binary",
      hashes,
    });
    assert.equal(chunk_bytes, bytes);
    for (let index = 0; index < hashes.length; index++) {
      const res = await run(
        "/api/uploads/part?" + new URLSearchParams({ upload_id, index: String(index) }),
        "PUT",
        full.subarray(0, Math.min(bytes, size - index * bytes)),
      );
      assert.equal(res.status, 200);
    }
    assert.equal((await json("uploads/finish", { upload_id })).item.size, size);
  });
  await measure("agent12", async () => {
    const size = 12 * 1048576,
      key = "files/agent.bin";
    const { upload_id, chunk_bytes } = await tool("upload_init", { key, total_size: size });
    const chunk = Buffer.alloc(chunk_bytes, 95);
    for (let i = 0; i * chunk_bytes < size; i++) {
      const part = chunk.subarray(0, Math.min(chunk_bytes, size - i * chunk_bytes));
      const r = await tool("upload_chunk", { upload_id, index: i, base64_data: part.toString("base64") });
      assert.equal(r.next_index, i + 1);
    }
    const obj = await tool("upload_finish", { upload_id });
    assert.equal(obj.size, size);
  });
  if (!process.argv.includes("--baseline")) {
    assert(results.browse10k.read < 150, "First page must use an ordered index");
    assert(results.stats10k.read < 100 && results.stats10k.written === 0, "Stats regressed");
    assert(results.move32.read < 1200, "Move must use indexed lookups");
    assert(results.mcpRead20.written <= 1, "Last-use timestamp write amplification");
    assert(
      results.agent12.calls > 0 &&
        results.agent12.requests === 26 &&
        results.agent12.a === 26 &&
        results.agent12.b === 22,
      "MCP grouping changed",
    );
    assert(
      results.browser220.requests === 30 && results.browser220.a === 30 && results.browser220.b === 0,
      "Browser multipart accounting changed",
    );
    for (const [name, r] of Object.entries(results))
      assert(r.peakCalls <= 50, name + " exceeds the Free D1 invocation budget");
  }
  console.log("Local checks passed");
} finally {
  await mf.dispose();
}
