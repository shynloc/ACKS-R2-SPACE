import { migrateLocal } from "./local-migrations.mjs";
// Reproducible local browser acceptance. No production settings, account or
// persisted Cloudflare state. Uses the same migrations as a new installation.
import { chromium } from "playwright-core";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resolve, extname } from "node:path";
import { tmpdir } from "node:os";

const root = fs.mkdtempSync(resolve(tmpdir(), "acks-resume-"));
const username = crypto.randomUUID(),
  password = crypto.randomUUID();
const config = JSON.parse(fs.readFileSync("wrangler.jsonc", "utf8"));
const bundle = await build({
  entryPoints: ["worker/src/index.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
});
const types = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".webmanifest": "application/manifest+json",
};
const assets = new Map(
  fs
    .readdirSync("web/dist", { recursive: true })
    .filter((f) => Object.hasOwn(types, extname(f)))
    .map((f) => ["/" + f.replaceAll("\\", "/"), f]),
);
const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: 0,
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: config.compatibility_date,
    bindings: {
      ...config.vars,
      ADMIN_USERNAME: username,
      ADMIN_PASSWORD: password,
      SESSION_SECRET: crypto.randomUUID(),
    },
    serviceBindings: {
      ASSETS: (req) => {
        const file = assets.get(new URL(req.url).pathname) ?? "index.html";
        return new Response(fs.readFileSync(resolve("web/dist", file)), {
          headers: { "content-type": types[extname(file)] },
        });
      },
    },
    outboundService: () => new Response(null, { status: 403 }),
    r2Buckets: ["BUCKET"],
    d1Databases: ["DB"],
  }),
);
let browser;
try {
  const base = (await mf.ready).origin;
  const db = await mf.getD1Database("DB");
  await migrateLocal(db);
  const settings = {
    publicBaseUrl: base,
    previewBaseUrl: "",
    filesPrefix: "files/",
    mediaPrefix: "media/",
    systemPrefix: "_system/",
  };
  await db
    .prepare("INSERT INTO instance_settings(id,config,source,verified_at) VALUES(1,?,'manual',unixepoch())")
    .bind(JSON.stringify(settings))
    .run();
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  for (const mobile of [false, true]) await run(browser, base, mobile);
} finally {
  await browser?.close();
  await mf.dispose();
  fs.rmSync(root, { recursive: true, force: true });
}
async function run(browser, base, mobile) {
  const errors = [];
  const tag = mobile ? "mobile" : "desktop";
  const admin = await browser.newContext({
    locale: mobile ? "en-US" : "zh-CN",
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  const p = await admin.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  const click = (p, name) => p.getByRole("button", { name, exact: true }).first().click();
  const api = async (path, data, method = "POST") => {
    const res = await p.request.fetch(base + "/api/" + path, { method, headers: { origin: base }, data });
    assert.equal(res.ok(), true, "API " + path + " returned " + res.status());
    return res.json();
  };
  const wait = (p, s) => p.locator(s).first().waitFor();
  await p.goto(base + "/admin/login");
  await p.locator("[name=username]").fill(username);
  await p.locator("[name=password]").fill(password);
  await p.locator("form button").click();
  await p.waitForURL("**/admin");
  await p.goto(base + "/admin/files");
  await wait(p, ".pick-files");
  const mb = mobile ? 40 : 220;
  const size = mb * 1024 * 1024 + 117,
    name = mobile ? "Archive 40 MiB.bin" : "影像档案 220 MiB.bin";
  const location = resolve(root, name);
  const fd = fs.openSync(location, "w", 0o600);
  for (let i = 0; i < mb + 1; i++) fs.writeSync(fd, Buffer.alloc(i < mb ? 1048576 : 117, (i + 97) % 251));
  fs.closeSync(fd);
  const wrong = resolve(root, "wrong", name);
  fs.mkdirSync(resolve(root, "wrong"), { recursive: true });
  fs.copyFileSync(location, wrong);
  const fd2 = fs.openSync(wrong, "r+");
  fs.writeSync(fd2, Buffer.of(7), 0, 1, size - 2);
  fs.closeSync(fd2);
  const stamp = fs.statSync(location);
  fs.utimesSync(wrong, stamp.atime, stamp.mtime);
  let holds = new Map(),
    sent = [],
    requests = 0,
    ids = new Set();
  const hold = (i) => {
    let unlock, signal;
    const ready = new Promise((resolve) => (signal = resolve));
    const gate = new Promise((resolve) => (unlock = resolve));
    holds.set(i, { signal, gate });
    return { ready, unlock };
  };
  await p.route("**/api/uploads/part?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const i = Number(params.get("index"));
    ids.add(params.get("upload_id"));
    requests++;
    const block = holds.get(i);
    if (block) {
      holds.delete(i);
      block.signal();
      await block.gate;
      await route.abort("failed").catch(() => {});
      return;
    }
    sent.push(i);
    await route.continue();
  });
  const waiting = (phase) =>
    p
      .locator('.queue li[data-phase="' + phase + '"]')
      .first()
      .waitFor({ timeout: 40000 });
  const choose = async (file) => {
    const [picker] = await Promise.all([
      p.waitForEvent("filechooser"),
      click(p, mobile ? "Choose original file" : "选择原文件续传"),
    ]);
    await picker.setFiles(file);
  };
  const checkpoint = async () => {
    const r = await api("uploads/resumable", undefined, "GET");
    assert.equal(r.items.length, 1);
    return r.items[0].next_index;
  };
  const until = async (b) =>
    Promise.race([
      b.ready,
      new Promise((_, reject) => {
        const timer = setTimeout(() => reject(Error("timeout waiting for intercepted part")), 30000);
        timer.unref();
      }),
    ]);

  const fresh = async () =>
    p
      .locator("input[type=file]:not([webkitdirectory]):not([accept]):not(.queue input)")
      .first()
      .setInputFiles(location);
  const stop = hold(1);
  await fresh();
  await until(stop);
  await click(p, mobile ? "Pause" : "暂停");
  await waiting("已暂停");
  stop.unlock();
  assert.equal(await checkpoint(), 1);
  console.log(tag, "paused at 1");
  const network = hold(2);
  await click(p, mobile ? "Resume" : "继续上传");
  await until(network);
  await admin.setOffline(true);
  await waiting("待重连");
  network.unlock();
  const reload = hold(3);
  await admin.setOffline(false);
  await until(reload);
  assert.equal(await checkpoint(), 3);
  console.log(tag, "offline recovered, next part 3");
  await p.reload({ waitUntil: "domcontentloaded" });
  reload.unlock();
  await waiting("待选择");
  const before = requests;
  await choose(wrong);
  await wait(p, ".queue [role=alert]");

  assert.equal(requests, before);
  assert.equal(await checkpoint(), 3);
  console.log(tag, "mismatched bytes rejected without uploading a part");
  await choose(location);
  // Apply the timeout to stalled progress, not to the entire large transfer.
  // Keep the exact part sequence, single session and byte-for-byte assertions.
  let percent = 0;
  const start = Date.now();
  while (percent < 100) {
    const change = await p.waitForFunction(
      (previous) => {
        const row = document.querySelector(".queue li");
        const next = Number(row?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"));
        const phase = row?.getAttribute("data-phase");
        if (phase === "失败" || phase === "已暂停" || phase === "已取消") return { failure: row.innerText };
        if (next > previous) return { next };
        return false;
      },
      percent,
      { timeout: 40000 },
    );
    const progress = await change.jsonValue();
    await change.dispose();
    assert(!progress.failure, progress.failure);
    percent = progress.next;
    if (Date.now() - start > 240000) throw Error("Transfer exceeded four minutes");
  }
  console.log(tag, "resumed transfer duration in ms", Date.now() - start);
  assert.deepEqual(
    sent,
    Array.from({ length: Math.ceil(size / 8388608) }, (_, i) => i),
  );
  assert.equal(ids.size, 1);
  assert.equal((await api("uploads/resumable", undefined, "GET")).items.length, 0);
  const response = await fetch(base + "/files/" + encodeURIComponent(name), {
    headers: { cookie: (await admin.cookies()).map((c) => c.name + "=" + c.value).join(";") },
  });
  assert.equal(response.status, 200);
  let pos = 0;
  const input = fs.openSync(location, "r");
  for await (const data of response.body) {
    const source = Buffer.alloc(data.length);
    assert.equal(fs.readSync(input, source, 0, source.length, pos), source.length);
    assert(Buffer.from(data).equals(source));
    pos += data.length;
  }
  fs.closeSync(input);
  assert.equal(pos, size);
  console.log(
    "Binary round trip:",
    pos,
    "bytes, acknowledged parts",
    sent.length,
    "IDs",
    ids.size,
    "exact byte comparison passed",
  );
  await api("objects/delete", { keys: ["files/" + name], confirm: true });
  const cancel = hold(0);
  await fresh();
  await until(cancel);
  await click(p, (mobile ? "Cancel upload " : "取消上传 ") + name);
  cancel.unlock();
  await waiting("已取消");
  assert.equal((await api("uploads/resumable", undefined, "GET")).items.length, 0);
  await p.reload();
  await wait(p, ".pick-files");
  assert.equal(await p.locator(".queue").count(), 0);
  console.log(tag, "explicit cancellation did not reappear");
  fs.unlinkSync(location);
  fs.unlinkSync(wrong);
  await admin.close();
  assert.deepEqual(errors, []);
}
