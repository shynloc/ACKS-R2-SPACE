// Exercise the actual CLI and Wrangler persistence, never the user's local state.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withBindings } from "./maintenance/bindings.mjs";

const run = (script, ...args) =>
  execFileSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
  });
const cli = (...args) => JSON.parse(run("scripts/workspace.mjs", ...args));
const root = mkdtempSync(join(tmpdir(), "acks-recovery-drill-"));
const src = join(root, "source"),
  dest = join(root, "target"),
  archive = join(root, "snapshot");
const key = "files/演练, Test.pdf";
const bytes = Buffer.alloc(9 * 1024 * 1024 + 53, 33);
bytes.write("last part", bytes.length - 10);
try {
  for (const state of [src, dest]) {
    run(
      "node_modules/wrangler/bin/wrangler.js",
      "d1",
      "migrations",
      "apply",
      "DB",
      "--local",
      "--persist-to",
      state,
    );
  }
  await withBindings({ local: true, state: src }, async ({ DB, BUCKET }) => {
    const config = {
      publicBaseUrl: "http://127.0.0.1:8787",
      previewBaseUrl: "",
      filesPrefix: "files/",
      mediaPrefix: "media/",
      systemPrefix: "_system/",
    };
    await DB.prepare("INSERT INTO instance_settings VALUES(1,?,'manual',unixepoch())")
      .bind(JSON.stringify(config))
      .run();
    const r = await BUCKET.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
    await DB.prepare(
      "INSERT INTO objects(key,category,parent_prefix,name,size,etag,content_type,created_at,updated_at) VALUES(?,'files','files/',?,?,?,'application/pdf',unixepoch(),unixepoch())",
    )
      .bind(key, key.slice(6), r.size, r.etag)
      .run();
  });
  const source = ["--local", "--state", src],
    target = ["--local", "--state", dest];
  const copy = cli("backup", ...source, "--out", archive);
  assert.equal(copy.bytes, bytes.length);
  const from = ["--from", archive];
  const digest = ["--digest", copy.digest];
  assert.equal(cli("verify", ...from, ...digest).files, 1);
  assert.equal(cli("compare", ...source, ...from).digest, copy.digest);
  const restore = ["restore", ...target, ...from, ...digest, "--origin", "http://127.0.0.1:8788"];
  assert.equal(cli(...restore).mode, "dry-run");
  assert.equal(cli(...restore, "--apply").mode, "restored");
  const counts = cli("reconcile", ...target);
  assert.deepEqual(counts, {
    checked: 1,
    missing: 0,
    changed: 0,
    extra: 0,
    unmanaged: 0,
    system: 0,
    totalsMismatch: false,
  });
  await withBindings({ local: true, state: dest }, async ({ BUCKET }) => {
    assert.ok(bytes.equals(Buffer.from(await (await BUCKET.get(key)).arrayBuffer())));
  });
  console.log(JSON.stringify({ mode: "local", bytes: bytes.length, byteMatch: true, ...counts }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
