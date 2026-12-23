// End-to-end setup without a Cloudflare account. Check real Wrangler bundles
// and exercise the generated SETUP_CONFIG at its exact HTTPS origin in Miniflare.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { migrateLocal } from "./local-migrations.mjs";
import { render, preview } from "./setup.mjs";
import { doctor } from "./doctor.mjs";
const { outputFiles } = await build({
  entryPoints: ["worker/src/index.ts"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
});
const template = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));

async function check(args, hosts) {
  const cwd = mkdtempSync(join(tmpdir(), "acks-setup-"));
  let worker;
  try {
    const command = (...params) =>
      JSON.parse(
        execFileSync(process.execPath, [resolve("scripts/setup.mjs"), ...params, "--json"], {
          cwd,
          env: { HOME: cwd, PATH: process.env.PATH },
          encoding: "utf8",
        }),
      );
    writeFileSync(join(cwd, "wrangler.jsonc"), JSON.stringify(template));
    const flags = [
      "configure",
      "--worker",
      "review-space",
      "--site-name",
      "Demo 工作台",
      "--limit-mib",
      "2048",
      ...args,
    ];
    const draft = command(...flags);
    assert.equal(draft.written, false);
    assert.equal(command(...flags, "--write").written, true);
    const { plan } = command("plan");
    assert.deepEqual(plan, draft.plan);
    const bundle = preview(template, plan);
    assert(bundle.workerFirst);
    assert.equal(bundle.workersDev, !hosts.length);
    assert.deepEqual(bundle.customDomains, hosts);
    const deployment = render(template, plan, randomUUID());
    const origin = plan.instance.publicBaseUrl;
    const username = randomUUID(),
      password = randomUUID();
    worker = new Miniflare(
      convertV4MiniflareOptions({
        script: outputFiles[0].text,
        modules: true,
        compatibilityDate: deployment.compatibility_date,
        bindings: {
          ...deployment.vars,
          ADMIN_USERNAME: username,
          ADMIN_PASSWORD: password,
          SESSION_SECRET: randomUUID(),
        },
        outboundService: () => new Response(null, { status: 403 }),
        d1Databases: ["DB"],
        r2Buckets: ["BUCKET"],
        serviceBindings: { ASSETS: () => new Response("test") },
      }),
    );
    await migrateLocal(await worker.getD1Database("DB"));
    const dispatch = (path, init = {}) =>
      worker.dispatchFetch(origin + path, { redirect: "manual", ...init });
    const login = async () => {
      const response = await dispatch("/api/login", {
        method: "POST",
        headers: { origin },
        body: new URLSearchParams({ username, password }).toString(),
      });
      assert.equal(response.status, 303);
      return response.headers.get("set-cookie").split(";")[0];
    };
    assert.equal((await dispatch("/api/objects")).status, 401);
    const cookie = await login();
    const settings = async (token) => {
      const response = await dispatch("/api/settings", { headers: { cookie: token } });
      assert.equal(response.status, 200);
      return response.json();
    };
    const initial = await settings(cookie);
    assert.equal(initial.source, "cli");
    assert.deepEqual(initial.config, plan.instance);
    assert.equal(initial.previewEnabled, !!hosts[1]);
    assert.equal(
      (await (await dispatch("/api/stats", { headers: { cookie } })).json()).max_file_bytes,
      2048 * 1048576,
    );
    if (hosts[1]) {
      const r = await worker.dispatchFetch(plan.instance.previewBaseUrl + "/admin/files", {
        redirect: "manual",
      });
      assert.equal(r.status, 404);
    }
    assert((await doctor(origin, (url, init) => worker.dispatchFetch(url, init))).every((row) => row.ok));
    const changed = { ...initial.config, siteName: "Edited", maxFileMiB: 512 };
    const save = await dispatch("/api/settings", {
      method: "POST",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(changed),
    });
    assert.equal(save.status, 200);
    const after = await settings(await login());
    assert.equal(after.source, "manual");
    assert.deepEqual(after.config, changed);
    console.log(
      "Setup passed:",
      hosts.length ? "custom + preview" : "workers.dev",
      "· dry run, initial settings, doctor, retained edits",
    );
  } finally {
    try {
      await worker?.dispose();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
await check(["--subdomain", "review-account"], []);
await check(
  ["--domain", "space.example.net", "--preview", "preview.example.net"],
  ["space.example.net", "preview.example.net"],
);
