import { expect, it } from "vitest";
import { assertInventory, provision, targetId } from "../scripts/maintenance/provision.mjs";
import { inventory, currentRelease } from "../scripts/maintenance/cloud.mjs";
import { checkTarget, upgrade, rollback } from "../scripts/maintenance/upgrade.mjs";
import { main } from "../scripts/workspace.mjs";

const origin = "https://preview-01.testzone.workers.dev";
const plan = {
  worker: "preview-01",
  database: "db-01",
  bucket: "bucket-01",
  customDomain: false,
  instance: { publicBaseUrl: origin, previewBaseUrl: "" },
};
const uuid = crypto.randomUUID();
const bucket = { name: plan.bucket, creation_date: "2026-01-01" };
const database = { name: plan.database, uuid };
const account = "a".repeat(32);
const target = {
  config: {
    workers_dev: true,
    preview_urls: false,
    name: plan.worker,
    vars: { PUBLIC_BASE_URL: origin },
    r2_buckets: [{}],
    d1_databases: [{}],
    assets: { binding: "ASSETS", run_worker_first: true },
    triggers: { crons: ["17 * * * *"] },
  },
  db: { database_id: uuid, database_name: plan.database },
  bucket: { bucket_name: plan.bucket },
};
const base = {
  workersDev: true,
  previews: false,
  db: uuid,
  bucket: plan.bucket,
  version: crypto.randomUUID(),
  publicBaseUrl: origin,
  crons: ["17 * * * *"],
};

it("resumes provisioning after R2 without creating another bucket or adopting unknown resources", async () => {
  const calls: string[] = [];
  let record: any;
  const api = {
    account,
    invoke: ([op]: string[]) => {
      calls.push(op);
      if (calls.length === 2) throw Error("interrupted");
    },
  };
  const inspect = async () => ({
    domains: [],
    bucket: calls.length ? bucket : undefined,
    database: calls.length === 3 ? database : undefined,
  });
  const save = (r: any) => (record = r);
  await expect(provision(plan, api, null, save, inspect)).rejects.toThrow("interrupted");
  expect(record.bucket).toBe(bucket.creation_date);
  await expect(provision({ ...plan, bucket: "changed" }, api, record, save, inspect)).rejects.toThrow(
    /target/,
  );
  await expect(provision(plan, api, record, save, inspect)).resolves.toBe(uuid);
  await expect(provision(plan, api, record, save, inspect)).resolves.toBe(uuid);
  expect(calls).toEqual(["r2", "d1", "d1"]);
  expect(targetId(plan, "other")).not.toBe(record.id);
  for (const patch of [{ worker: {} }, { bucket }, { database }, { domains: [origin] }])
    expect(() => assertInventory({ domains: [], ...patch }, undefined)).toThrow();
  expect(() =>
    assertInventory({ domains: [], bucket: { creation_date: "changed" }, database }, record),
  ).toThrow();
});
it("checks paginated inventories and rejects unrelated hosts or the wrong subdomain", async () => {
  const get = async (p: string) => {
    if (p.includes("r2/buckets"))
      return p.includes("cursor=")
        ? { result: { buckets: [bucket] } }
        : { result: { buckets: [] }, result_info: { cursor: "next" } };
    if (p.includes("d1/database")) return { result: [database] };
    if (p.includes("workers/scripts")) return { result: [{ id: plan.worker }] };
    if (p.includes("workers/domains")) return { result: [] };
    if (p.includes("workers/subdomain")) return { result: { subdomain: "testzone" } };
    throw Error("Unexpected request");
  };
  const api = { account, get };
  expect(await inventory(api, plan)).toMatchObject({ bucket, database, worker: { id: plan.worker } });
  await expect(inventory(api, { ...plan, worker: "other" })).rejects.toThrow(/subdomain/);
  const occupied = {
    ...api,
    get: (p: string) =>
      p.includes("workers/domains")
        ? Promise.resolve({ result: [{ hostname: new URL(origin).hostname, service: "other" }] })
        : get(p),
  };
  await expect(inventory(occupied, plan)).rejects.toThrow(/domain/);
});
it("rejects secret, binding, route and scheduler mismatches before upgrade", async () => {
  const api = {
    account,
    get: async (p: string) => ({
      result: p.endsWith("/deployments")
        ? { deployments: [{ versions: [{ percentage: 100, version_id: base.version }] }] }
        : p.endsWith("/settings")
          ? { bindings: [] }
          : { schedules: [] },
    }),
  };
  await expect(currentRelease(api, plan.worker)).rejects.toThrow(/secrets/);
  const inventory = async () => ({ domains: [], worker: {}, bucket, database });
  const check = (patch: object) => checkTarget(api, target, inventory, async () => ({ ...base, ...patch }));
  expect(await check({})).toEqual(base);
  for (const patch of [
    { previews: true },
    { workersDev: false },
    { db: "different" },
    { bucket: "other" },
    { publicBaseUrl: "https://unrelated.net" },
    { crons: ["* * * * *"] },
  ])
    await expect(check(patch)).rejects.toThrow();
  await expect(
    checkTarget(
      api,
      target,
      async () => ({ ...(await inventory()), domains: ["another.host"] }),
      async () => base,
    ),
  ).rejects.toThrow(/domain/);
});
it("keeps plan read-only, stops before migration on stale backups and persists recovery evidence before changes", async () => {
  const events: string[] = [];
  const next = { ...base, version: crypto.randomUUID() };
  let active = base;
  let record: any;
  const api = {
    account,
    publish: (a: string[]) => {
      events.push(a.slice(0, 3).join(" "));
      active = next;
      return active.version;
    },
    invoke: (args: string[]) => {
      events.push(args.slice(0, 3).join(" "));
      if (args.includes("time-travel")) return { bookmark: "test" };

      if (args[0] === "rollback") active = base;
    },
  };
  const actions = {
    check: async () => active,
    save: (_path: string, row: any) => {
      events.push(row.phase);
      record = row;
    },
    verify: async () => ({ digest: "snapshot" }),
    doctor: async () => [{ ok: true }],
  };
  const args = { api, config: target, path: "private.jsonc", from: "archive", apply: false };
  expect((await upgrade(args, actions)).mode).toBe("plan");
  expect(events).toEqual(["d1 migrations list", "deploy --dry-run --keep-vars"]);
  await expect(
    upgrade(
      { ...args, apply: true },
      {
        ...actions,
        verify: async () => {
          throw Error("stale");
        },
      },
    ),
  ).rejects.toThrow("stale");
  expect(events).not.toContain("d1 migrations apply");
  const result = await upgrade({ ...args, apply: true }, actions);
  expect(result.version).toBe(next.version);
  expect(events.indexOf("ready")).toBeLessThan(events.indexOf("d1 migrations apply"));
  expect(events.slice(-3)).toEqual(["deploy --keep-vars --config", "published", "verified"]);
  expect(record).toMatchObject({ previous: base.version, bookmark: "test", version: next.version });
  await expect(rollback({ ...args, record: { ...record, source: "other" } }, actions)).rejects.toThrow(
    /Receipt/,
  );
  expect((await rollback({ ...args, record }, actions)).mode).toBe("rollback-plan");
  expect(active).toBe(next);
  expect((await rollback({ ...args, record, apply: true }, actions)).version).toBe(base.version);
  expect(events.filter((v) => v === "d1 migrations apply")).toHaveLength(1);
});
it("preserves a rollback record on a failed health check and never reverts SQL automatically", async () => {
  const events: string[] = [];
  let active = base,
    record: any;
  const api = {
    account,
    publish: () => {
      active = { ...base, version: crypto.randomUUID() };
      return active.version;
    },
    invoke: (a: string[]) => {
      events.push(a[0]);
      if (a.includes("time-travel")) return { bookmark: "before" };
    },
  };
  const actions = {
    check: async () => active,
    save: (_p: string, d: any) => {
      record = d;
    },
    verify: async () => ({ digest: "test" }),
    doctor: async () => [{ ok: false }],
  };
  await expect(upgrade({ api, path: "x", apply: true, config: target }, actions)).rejects.toThrow(
    /Readiness/,
  );
  expect(record.phase).toBe("review");
  expect(events).not.toContain("rollback");
  await expect(
    upgrade(
      { api: { ...api, publish: () => crypto.randomUUID() }, path: "x", apply: true, config: target },
      actions,
    ),
  ).rejects.toThrow(/not confirmed/);
  expect(record.phase).toBe("published");
  await expect(rollback({ api, config: target, record, apply: true }, actions)).rejects.toThrow(/Receipt/);
});
it("requires an explicit environment and refuses mixing a local state path with remote access", async () => {
  await expect(main("verify", ["--from", "copy", "--digest", ""])).rejects.toThrow(/Empty/);
  await expect(main("reconcile", [])).rejects.toThrow(/local/);
  await expect(main("backup", ["--remote", "--state", "./unsafe"])).rejects.toThrow(/remote/);
  await expect(main("restore", ["--local", "--remote", "--from", "unused"])).rejects.toThrow(/local/);
});
