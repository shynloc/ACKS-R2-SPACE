import { it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPlan, promptPlan, translator } from "../scripts/maintenance/plan.mjs";
import { render, spec } from "../scripts/setup.mjs";
import { inventory, matchesRoute } from "../scripts/maintenance/cloud.mjs";

const worker = "local-demo",
  subdomain = "owner-team";
const common = { worker, subdomain };
const custom = { worker, domain: "cloud.example.net", preview: "show.example.net" };
const template = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));

it("generates consistent config for either host option and preserves explicit names and upload limits", () => {
  const plan = createPlan({ ...common, "site-name": "我的工作台", "limit-mib": "4096" });
  expect(spec.parse(plan)).toEqual(plan);
  expect(plan).toMatchObject({
    customDomain: false,
    enableHtmlPreview: false,
    instance: {
      publicBaseUrl: "https://local-demo.owner-team.workers.dev",
      previewBaseUrl: "",
      filesPrefix: "files/",
      mediaPrefix: "media/",
      siteName: "我的工作台",
      maxFileMiB: 4096,
    },
  });
  expect(createPlan({ ...custom, bucket: "my-bucket", database: "my-database" })).toMatchObject({
    bucket: "my-bucket",
    database: "my-database",
    enableHtmlPreview: true,
    instance: { maxFileMiB: 1024 },
  });
  const long = createPlan({ worker: "a".repeat(63), subdomain });
  for (const name of [long.bucket, long.database]) expect(name.length).toBe(63);
});
it("rejects ambiguous hosts, invalid subdomains, preview overlap and unusable limits", () => {
  for (const args of [
    { worker },
    { ...custom, subdomain },
    { ...common, preview: custom.preview },
    { ...custom, preview: custom.domain },
    { ...custom, preview: "other.owner.workers.dev" },
    { ...common, subdomain: "team.workers.dev" },
    { ...common, subdomain: "your-subdomain" },
    { ...custom, domain: "http://localhost" },
    { ...custom, domain: "user@host.net" },
    { ...custom, domain: "private.local" },
    { ...custom, domain: "127.0.0.1" },
    { ...custom, domain: "abc:443" },
    { ...custom, domain: "foo.workers.dev" },
    { ...common, worker: "Invalid" },
    { ...common, "site-name": "x".repeat(41) },
    { ...common, bucket: "-bad" },
  ])
    expect(() => createPlan(args)).toThrow();
  for (const x of ["1.2", "1e2", "0", "4097", "-4", "", " 55"])
    expect(() => createPlan({ ...common, "limit-mib": x })).toThrow();
  const legacy = createPlan(common);
  legacy.instance.publicBaseUrl = "https://local-demo.wrong.more.workers.dev";
  expect(spec.safeParse(legacy).success).toBe(false);
});
it("does not inherit stale resources, account, secret vars or route settings from a template", () => {
  const output = render(
    {
      ...template,
      route: "stale",
      routes: [{ pattern: "stale" }],
      account_id: "stale",
      preview_urls: true,
      build: { command: "stale" },
      vars: { ...template.vars, SESSION_SECRET: "stale" },
    },
    createPlan(common),
    crypto.randomUUID(),
  );
  expect(JSON.stringify(output)).not.toContain("stale");
  expect(output.workers_dev).toBe(true);
  expect(output.preview_urls).toBe(false);
  expect(output.assets.run_worker_first).toBe(true);
});
it("confirms interactively in either language and defaults to no write", async () => {
  for (const lang of ["zh", "en"]) {
    const messages: string[] = [];
    const values =
      lang === "en"
        ? ["BAD", worker, "2", custom.domain, custom.domain, custom.preview, "Space", "9000", "2048", "y"]
        : [worker, "", subdomain, "", "", ""];
    const result = await promptPlan(
      translator(lang),
      async (label: string) => {
        messages.push(label);
        expect(values.length).toBeGreaterThan(0);
        return values.shift()!;
      },
      (s: string) => messages.push(s),
    );
    expect(values).toHaveLength(0);
    expect(result.write).toBe(lang === "en");
    expect(result.plan).toEqual(
      lang === "en"
        ? createPlan({ ...custom, "site-name": "Space", "limit-mib": "2048" })
        : createPlan(common),
    );
    expect(messages.join(" ")).toContain(lang === "en" ? "Never enter credentials" : "请勿粘贴");
  }
});
it("runs the offline CLI without an account, preserves existing data and never echoes rejected options", () => {
  const cwd = mkdtempSync(join(tmpdir(), "setup-cli-"));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [resolve("scripts/setup.mjs"), "configure", ...args, "--json"], {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: cwd, CLOUDFLARE_ACCOUNT_ID: "invalid" },
    });
  const params = ["--worker", worker, "--subdomain", subdomain];
  try {
    const draft = run(...params);
    expect(draft.status).toBe(0);
    expect(JSON.parse(draft.stdout)).toMatchObject({
      ok: true,
      offline: true,
      written: false,
      plan: createPlan(common),
    });
    expect(readdirSync(cwd)).toEqual([]);
    for (const flags of [
      ["--admin-password", "private-sample"],
      ["--worker", "private-sample"],
      ["--token", "private-sample"],
    ]) {
      const invalid = run(...params, ...flags, "--write");
      expect(invalid.status).not.toBe(0);
      expect(invalid.stderr + invalid.stdout).not.toContain("private-sample");
      expect(JSON.parse(invalid.stderr).code).toBe("arguments");
    }
    expect(readdirSync(cwd)).toEqual([]);
    const save = run(...params, "--write");
    expect(save.status).toBe(0);
    const path = join(cwd, "workspace.local.json");
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    const conflict = run(...params, "--limit-mib", "500", "--write");
    expect(JSON.parse(conflict.stderr).code).toBe("exists");
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(createPlan(common));
    rmSync(path);
    writeFileSync(join(cwd, "wrangler.production.jsonc"), "existing");
    expect(JSON.parse(run(...params, "--write").stderr).code).toBe("exists");
    expect(readdirSync(cwd)).toEqual(["wrangler.production.jsonc"]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30000);

it("recognizes exact and wildcard route hostnames without confusing neighboring suffixes", () => {
  for (const pattern of ["https://*.example.net/share/*", "*example.net/*", "CLOUD.EXAMPLE.NET/*", "*/*"])
    expect(matchesRoute(pattern, custom.domain)).toBe(true);
  for (const pattern of [
    "*.example.net.invalid/*",
    "cloud.example.net.invalid/*",
    "other.example.net/*",
    "http://cloud.example.net/*",
  ])
    expect(matchesRoute(pattern, custom.domain)).toBe(false);
  expect(matchesRoute("*.example.net/*", "example.net")).toBe(false);
});
it("checks preview routes and all DNS pages, and surfaces gaps when DNS reads are denied", async () => {
  const plan = createPlan(custom);
  const inspect = (mode: string) =>
    inventory(
      {
        account: "test",
        get: async (path: string) => {
          if (path.startsWith("/zones?")) return { result: [{ id: "zone", name: "example.net" }] };
          if (path.includes("workers/routes"))
            return {
              result: [
                { pattern: mode === "route" ? "*show.example.net/*" : "*.elsewhere.net/*", script: "other" },
              ],
            };
          if (path.includes("dns_records")) {
            if (mode === "denied") throw Object.assign(new Error("denied"), { status: 403 });
            if (mode === "occupied" && path.includes("show.example.net"))
              return {
                result: [{ type: path.endsWith("page=1") ? "TXT" : "CNAME" }],
                result_info: { total_pages: 2 },
              };
          }
          if (path.includes("r2/buckets")) return { result: { buckets: [] } };
          return { result: [] };
        },
      },
      plan,
    );
  await expect(inspect("route")).rejects.toThrow(/route conflict/);
  await expect(inspect("occupied")).rejects.toThrow(/DNS/);
  expect((await inspect("free")).uncheckedDns).toEqual([]);
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect((await inspect("denied")).uncheckedDns).toEqual([custom.domain, custom.preview]);
  } finally {
    warning.mockRestore();
  }
});
