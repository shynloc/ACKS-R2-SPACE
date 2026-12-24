import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { spec, render, provision } from "../scripts/setup.mjs";
import { adminSecrets } from "../scripts/admin.mjs";
import { instanceSchema } from "../shared/src/setup";
const template = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
const input = JSON.parse(readFileSync("workspace.example.json", "utf8"));
const config = {
  ...input,
  instance: { ...input.instance, publicBaseUrl: "https://my-workspace.tests.workers.dev" },
};

it("validates a deployment and renders only non-secret bindings", async () => {
  expect(spec.safeParse(input).success).toBe(false);
  const parsed = spec.parse(config);
  const calls: string[][] = [];
  const uuid = crypto.randomUUID();
  const api = { account: "test", invoke: (args: string[]) => calls.push(args) };
  const id = await provision(
    parsed,
    api,
    null,
    () => {},
    async () => ({
      domains: [],
      bucket: calls.length ? { creation_date: "now" } : undefined,
      database: calls.length > 1 ? { name: config.database, uuid } : undefined,
    }),
  );
  expect(calls.map((a) => a.slice(0, 2))).toEqual([
    ["r2", "bucket"],
    ["d1", "create"],
  ]);
  const production = render(template, parsed, id);
  expect(production.assets.run_worker_first).toBe(true);
  expect(production.d1_databases[0].database_id).toBe(uuid);
  expect(production.r2_buckets[0].bucket_name).toBe(config.bucket);
  expect(instanceSchema.parse(JSON.parse(production.vars.SETUP_CONFIG))).toEqual(config.instance);
  expect(JSON.stringify(production)).not.toMatch(/ADMIN_|SESSION_SECRET|API_TOKEN/);
  await expect(
    provision(
      parsed,
      api,
      null,
      () => {},
      async () => ({ domains: [], database: { name: config.database, uuid } }),
    ),
  ).rejects.toThrow("D1 already exists");
});
it("keeps personal configuration and credentials out of templates", () => {
  for (const name of ["wrangler.jsonc", "wrangler.jsonc.example", ".env.example", ".dev.vars.example"]) {
    const text = readFileSync(name, "utf8");
    expect(text).not.toMatch(/OWNER_PASSWORD/);
    if (name.endsWith(".example") && name.startsWith(".")) {
      for (const line of text.split(/\r?\n/).filter((l) => l && !l.startsWith("#"))) {
        expect(line).toMatch(
          /^(?:(?:ADMIN_USERNAME|ADMIN_PASSWORD|SESSION_SECRET|CLOUDFLARE_ACCOUNT_ID|CLOUDFLARE_API_TOKEN)=|(?:PUBLIC|PREVIEW)_BASE_URL=https:\/\/(workspace|preview)\.example\.com)$/,
        );
      }
    } else {
      const parsed = JSON.parse(text);
      expect(parsed.vars.PUBLIC_BASE_URL).toBe("https://workspace.example.com");
      expect(parsed.vars.PREVIEW_BASE_URL).toBe("https://preview.example.com");
      expect(parsed.d1_databases[0].database_id).toBe("00000000-0000-4000-8000-000000000000");
      expect(parsed.account_id).toBeUndefined();
      expect(parsed.routes).toBeUndefined();
    }
  }
  expect(template.assets.run_worker_first).toBe(true);
  expect(adminSecrets.safeParse({}).success).toBe(false);
  expect(spec.safeParse({ ...config, token: crypto.randomUUID() }).success).toBe(false);
  for (const change of [
    { publicBaseUrl: "http://example.net" },
    { publicBaseUrl: "https://a.test/foo" },
    { previewBaseUrl: config.instance.publicBaseUrl },
    { previewBaseUrl: config.instance.publicBaseUrl + ":8080" },
    { systemPrefix: "files/" },
    { filesPrefix: "../" },
  ]) {
    expect(instanceSchema.safeParse({ ...config.instance, ...change }).success).toBe(false);
  }
});

it("limits URL imports to exact host names and requires explicit preview binding", () => {
  for (const importHosts of [
    "127.0.0.1",
    "[::1]",
    "*.example.net",
    "https://example.net/f",
    "example.net:443",
    "user@host.net",
    "a.local",
    "localhost",
    "host.invalid",
    "bad..host.net",
  ]) {
    expect(instanceSchema.safeParse({ ...config.instance, importHosts }).success).toBe(false);
  }
  const withPreview = {
    ...config,
    customDomain: true,
    enableHtmlPreview: true,
    instance: {
      ...config.instance,
      publicBaseUrl: "https://work.example.net",
      previewBaseUrl: "https://preview.example.net",
    },
  };
  const result = render(template, spec.parse(withPreview), crypto.randomUUID());
  expect(result.routes).toEqual([
    { pattern: "work.example.net", custom_domain: true },
    { pattern: "preview.example.net", custom_domain: true },
  ]);
  expect(result.vars.HTML_PREVIEW_ENABLED).toBe("true");
  expect(
    spec.safeParse({ ...withPreview, instance: { ...withPreview.instance, previewBaseUrl: "" } }).success,
  ).toBe(false);
});

it("accepts old settings without a limit and validates optional deployment limits", () => {
  expect(instanceSchema.parse(config.instance).maxFileMiB).toBeUndefined();
  for (const maxFileMiB of [-1, 0, 0.5, "512", 4097])
    expect(instanceSchema.safeParse({ ...config.instance, maxFileMiB }).success).toBe(false);
  for (const maxFileMiB of [1, 201, 1024, 4096])
    expect(instanceSchema.parse({ ...config.instance, maxFileMiB }).maxFileMiB).toBe(maxFileMiB);
});
