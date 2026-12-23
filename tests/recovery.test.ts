import { afterAll, beforeAll, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { migrateLocal } from "../scripts/local-migrations.mjs";
import { backup, verify, restore, sha, compareBackup, reconcile } from "../scripts/maintenance/archive.mjs";

const temp = mkdtempSync(join(tmpdir(), "acks-restore-"));
const secrets = {
  ADMIN_USERNAME: crypto.randomUUID(),
  ADMIN_PASSWORD: crypto.randomUUID(),
  SESSION_SECRET: crypto.randomUUID(),
};
const old = "https://old.example.net",
  target = "https://new.example.net";
const instances: Miniflare[] = [];
let script: string;
async function fresh() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script,
      compatibilityDate: "2026-12-22",
      bindings: { ...JSON.parse(readFileSync("wrangler.jsonc", "utf8")).vars, ...secrets },
      d1Databases: ["DB"],
      r2Buckets: ["BUCKET"],
      outboundService: () => new Response(null, { status: 403 }),
    }),
  );
  instances.push(mf);
  const DB = await mf.getD1Database("DB"),
    BUCKET = await mf.getR2Bucket("BUCKET");
  await migrateLocal(DB);
  return { mf, DB, BUCKET };
}
type Instance = Awaited<ReturnType<typeof fresh>>;
const dir = join(temp, "copy"),
  sourceId = sha("isolation-test");
const key = "files/目录/图, 1.txt",
  folder = "files/目录/",
  encoded = encodeURIComponent("目录") + "/";
const settings = {
  publicBaseUrl: old,
  previewBaseUrl: "",
  siteName: "Test space",
  filesPrefix: "files/",
  mediaPrefix: "media/",
  systemPrefix: "_system/",
  maxFileMiB: 512,
  importHosts: "assets.example.net",
};
const bytes = Buffer.alloc(9 * 1048576 + 15, 93);
const passcode = crypto.randomUUID();
let source: Instance, access: string, pat: string, guestCookie: string;
const request = (inst: Instance, origin: string, path: string, opts: RequestInit = {}) =>
  inst.mf.dispatchFetch(origin + path, { ...opts, headers: { origin, ...opts.headers }, redirect: "manual" });
async function owner(inst: Instance, origin: string) {
  const r = await request(inst, origin, "/api/login", {
    method: "POST",
    body: new URLSearchParams({
      username: secrets.ADMIN_USERNAME,
      password: secrets.ADMIN_PASSWORD,
    }).toString(),
  });
  expect(r.status).toBe(303);
  return r.headers.get("set-cookie")!.split(";")[0];
}
async function unlock(inst: Instance, origin: string) {
  const r = await request(inst, origin, "/api/public/shares/" + encoded + "verify?folder=1", {
    method: "POST",
    body: JSON.stringify({ password: passcode }),
  });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0];
}
beforeAll(async () => {
  script = (
    await build({
      entryPoints: ["worker/src/index.ts"],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
    })
  ).outputFiles[0].text;
  source = await fresh();
  await source.DB.prepare("INSERT INTO instance_settings VALUES(1,?,'manual',unixepoch())")
    .bind(JSON.stringify(settings))
    .run();
  access = await owner(source, old);
  async function admin(path: string, data: unknown, method = "POST") {
    const r = await request(source, old, "/api/" + path, {
      method,
      headers: {
        cookie: access,
        "content-type": method === "PUT" ? "application/octet-stream" : "application/json",
      },
      body: method === "PUT" ? (data as string) : JSON.stringify(data),
    });
    expect(r.status).toBeLessThan(300);
    return r.json() as Promise<any>;
  }
  await admin("objects/folder", { key: folder });
  const { item } = await admin("objects?key=" + encodeURIComponent(key), "hello", "PUT");
  await admin("objects?key=files%2Fempty", "", "PUT");
  await admin("objects?key=media%2Ftest.bin", bytes, "PUT");
  await admin("browse/star", { key, starred: true });
  await admin("objects/tags", { keys: [key], tags: ["archive"] });
  await admin("shares", {
    key: folder,
    password: passcode,
    allowDownload: false,
    note: "owner note",
    members: [{ key, etag: item.etag }],
  });
  await admin("shares", { key, expiresInDays: 1, slug: "demo-notes", guidance: "Review first" });
  pat = (await admin("access/pats", { name: "excluded" })).token;
  guestCookie = await unlock(source, old);
  await source.BUCKET.put("_system/temp", "not exported");
  await backup(source, dir, sourceId);
}, 60000);
afterAll(async () => {
  await Promise.all(instances.map((i) => i.dispose()));
  rmSync(temp, { force: true, recursive: true });
});
it("checks the source, omits credentials and unfinished operations, and refuses overwriting archives", async () => {
  const state = await compareBackup(source, dir, sourceId);
  expect(state).toMatchObject({
    files: 3,
    folders: 1,
    shares: 2,
    protected: 1,
    media: 1,
    bytes: bytes.length + 5,
  });
  const text = readFileSync(join(dir, "manifest.json"), "utf8");
  for (const item of [
    passcode,
    pat,
    access,
    guestCookie,
    secrets.ADMIN_USERNAME,
    secrets.ADMIN_PASSWORD,
    secrets.SESSION_SECRET,
    "_system/temp",
    "oauth_tokens",
    "pats",
  ])
    expect(text).not.toContain(item);
  await expect(backup(source, dir, sourceId)).rejects.toThrow();
  await expect(compareBackup(source, dir, sha("different"))).rejects.toThrow();
  expect(await reconcile(source)).toMatchObject({
    checked: 3,
    missing: 0,
    changed: 0,
    extra: 0,
    system: 1,
    totalsMismatch: false,
  });
}, 30000);
it("previews changes, rejects populated targets, and restores into an isolated workspace", async () => {
  const dest = await fresh();
  const opts = { origin: target, activateShares: true };
  expect((await restore(dest, dir, opts)).mode).toBe("dry-run");
  expect((await dest.BUCKET.list()).objects).toHaveLength(0);
  await dest.BUCKET.put("unmanaged", "keep");
  await expect(restore(dest, dir, { ...opts, apply: true, publishMedia: true })).rejects.toThrow(/bucket/);
  expect(await (await dest.BUCKET.get("unmanaged"))?.text()).toBe("keep");
  await dest.BUCKET.delete("unmanaged");
  await expect(restore(dest, dir, { ...opts, apply: true })).rejects.toThrow(/public/);
  await expect(restore(source, dir, opts)).rejects.toThrow(/empty/);
  const result = await restore(dest, dir, { ...opts, apply: true, publishMedia: true });
  expect(result.mode).toBe("restored");
  expect(await reconcile(dest)).toMatchObject({
    checked: 3,
    missing: 0,
    changed: 0,
    extra: 0,
    system: 0,
    totalsMismatch: false,
  });
  expect((await request(dest, target, "/api/session", { headers: { cookie: access } })).status).toBe(401);
  expect((await request(dest, target, "/mcp", { headers: { Authorization: "Bearer " + pat } })).status).toBe(
    401,
  );
  expect((await request(dest, target, "/files/" + encoded + "%E5%9B%BE,%201.txt")).status).toBe(401);
  const shares = "/api/public/shares/" + encoded;
  expect(
    await (await request(dest, target, shares, { headers: { cookie: guestCookie } })).json(),
  ).toMatchObject({ unlocked: false });
  const cookie = await unlock(dest, target);
  const listing = (await (await request(dest, target, shares, { headers: { cookie } })).json()) as any;
  expect(listing.members).toHaveLength(1);
  expect(listing.allowDownload).toBe(false);
  expect(
    (
      await request(dest, target, shares + "?entry=" + listing.members[0].entry + "&download=1", {
        headers: { cookie },
      })
    ).status,
  ).toBe(403);
  const admin = await owner(dest, target);
  expect(
    await (
      await request(dest, target, "/files/" + encoded + "%E5%9B%BE,%201.txt", { headers: { cookie: admin } })
    ).text(),
  ).toBe("hello");
  const media = await request(dest, target, "/media/test.bin");
  expect(Buffer.from(await media.arrayBuffer()).equals(bytes)).toBe(true);
  const links = (await (
    await request(dest, target, "/api/shares", { headers: { cookie: admin } })
  ).json()) as any;
  expect(links.items.every((s: any) => s.url.startsWith(target + "/s/"))).toBe(true);
  const config = JSON.parse(
    (await dest.DB.prepare("SELECT config FROM instance_settings").first<string>("config"))!,
  );
  expect(config.siteName).toBe("Test space");
  expect(await dest.DB.prepare("SELECT object_key FROM favorites").first("object_key")).toBe(key);
  expect(await dest.DB.prepare("SELECT slug,guidance FROM share_pages").first()).toEqual({
    slug: "demo-notes",
    guidance: "Review first",
  });
  expect(config.importHosts).toBeUndefined();
  expect(await dest.DB.prepare("SELECT tags FROM objects WHERE key=?").bind(key).first("tags")).toBe(
    '["archive"]',
  );
  expect(await dest.DB.prepare("SELECT sum(bytes) AS total FROM storage_totals").first("total")).toBe(
    bytes.length + 5,
  );
  expect(await dest.DB.prepare("SELECT class_a_ops FROM usage_monthly").first("class_a_ops")).toBe(3);
  await expect(restore(dest, dir, { ...opts, apply: true, publishMedia: true })).rejects.toThrow(/empty/);
}, 45000);
it("keeps the index offline on a failed commit, verifies every staged byte on resume and defaults to revoked shares", async () => {
  const dest = await fresh();
  const opts = { origin: target, apply: true, publishMedia: true };
  await dest.DB.prepare(
    "CREATE TRIGGER fail BEFORE INSERT ON instance_settings BEGIN SELECT RAISE(ABORT, 'interrupted'); END",
  ).run();
  await expect(restore(dest, dir, opts)).rejects.toThrow();
  expect(await dest.DB.prepare("SELECT count(*) AS n FROM objects").first("n")).toBe(0);
  expect(await dest.DB.prepare("SELECT count(*) AS n FROM shares").first("n")).toBe(0);
  expect((await dest.BUCKET.list()).objects.length).toBe(3);
  await dest.DB.prepare("DROP TRIGGER fail").run();
  await expect(restore(dest, dir, { ...opts, resume: true, activateShares: true })).rejects.toThrow(
    /matching/,
  );
  await dest.BUCKET.put(key, "bad");
  await expect(restore(dest, dir, { ...opts, resume: true })).rejects.toThrow();
  await dest.BUCKET.put(key, "hello");
  const result = await restore(dest, dir, { ...opts, resume: true });
  expect(result.reuse).toBe(3);
  expect((await request(dest, target, "/api/public/shares/" + encoded)).status).toBe(410);
  await dest.BUCKET.delete(key);
  await dest.BUCKET.put("media/test.bin", "bad");
  await dest.BUCKET.put("files/unindexed", "extra");
  expect(await reconcile(dest)).toMatchObject({ missing: 1, changed: 1, extra: 1 });
}, 60000);
it("refuses altered content and symlink payloads before writing anything", async () => {
  const path = join(dir, "objects", sha(key));
  try {
    writeFileSync(path, "other");
    await expect(verify(dir)).rejects.toThrow(/Object checksum/);
    if (process.platform !== "win32") {
      unlinkSync(path);
      symlinkSync(join(dir, "manifest.json"), path);
      await expect(verify(dir)).rejects.toThrow(/regular file/);
    }
  } finally {
    unlinkSync(path);
    writeFileSync(path, "hello", { mode: 0o600 });
  }
  await expect(verify(dir, "0".repeat(64))).rejects.toThrow(/Manifest checksum/);
});

it("detects a stale backup and reports drift without modifying the workspace", async () => {
  const dest = await fresh();
  await restore(dest, dir, { origin: target, apply: true, publishMedia: true });
  const copy = join(temp, "drift");
  await backup(dest, copy, sourceId);
  await dest.BUCKET.put(key, "other");
  await expect(compareBackup(dest, copy, sourceId)).rejects.toThrow(/matches R2/);
  expect(await reconcile(dest)).toMatchObject({ changed: 1 });
  expect(await (await dest.BUCKET.get(key))?.text()).toBe("other");
  await dest.DB.prepare("UPDATE objects SET notes='changed' WHERE key=?").bind(key).run();
  await expect(compareBackup(dest, copy, sourceId)).rejects.toThrow(/out of date/);
}, 30000);
