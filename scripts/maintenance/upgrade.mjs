import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { accountFor, readDeployment, withBindings, identity } from "./bindings.mjs";
import { cloud, inventory, currentRelease, receipt } from "./cloud.mjs";
import { backup, compareBackup } from "./archive.mjs";
import { doctor } from "../doctor.mjs";

export async function checkTarget(api, spec, inspect = inventory, live = currentRelease) {
  const { config, db, bucket } = spec;
  if (
    config.assets?.run_worker_first !== true ||
    config.preview_urls !== false ||
    typeof config.workers_dev !== "boolean" ||
    config.build?.command ||
    config.assets.binding !== "ASSETS" ||
    config.d1_databases.length !== 1 ||
    config.r2_buckets.length !== 1
  )
    throw Error("Review the Worker-first assets and exactly one D1 and R2 binding");
  const origin = config.vars?.PUBLIC_BASE_URL;
  if (!origin || !origin.startsWith("https://") || new URL(origin).origin !== origin)
    throw Error("Set the canonical PUBLIC_BASE_URL");
  const plan = {
    worker: config.name,
    bucket: bucket.bucket_name,
    database: db.database_name,
    customDomain: config.workers_dev === false,
    enableHtmlPreview: config.vars.HTML_PREVIEW_ENABLED === "true",
    instance: { publicBaseUrl: origin, previewBaseUrl: config.vars.PREVIEW_BASE_URL },
  };
  const state = await inspect(api, plan);
  if (!state.worker || state.database?.uuid !== db.database_id || state.bucket?.name !== bucket.bucket_name)
    throw Error("Resource inventory mismatch");
  const release = await live(api, config.name);
  if (release.workersDev !== config.workers_dev || release.previews)
    throw Error("Review changes to Worker exposure separately");
  if (
    release.db !== db.database_id ||
    release.bucket !== bucket.bucket_name ||
    release.publicBaseUrl !== origin
  )
    throw Error("Active binding or origin mismatch");
  if (release.crons.some((cron) => !config.triggers?.crons?.includes(cron)))
    throw Error("Refusing to drop existing Cron triggers");
  const routes = config.routes ?? [];
  const hosts = routes.map((r) => r.pattern);
  if (
    config.route ||
    routes.some((r) => !r.custom_domain) ||
    hosts.length !== state.domains.length ||
    state.domains.some((host) => !hosts.includes(host)) ||
    (plan.customDomain && !hosts.includes(new URL(origin).hostname)) ||
    (plan.enableHtmlPreview && !hosts.includes(new URL(plan.instance.previewBaseUrl).hostname))
  )
    throw Error("Review domain or route changes separately");
  return release;
}

export async function upgrade({ api, path, from, config, apply }, actions = {}) {
  const check = actions.check ?? checkTarget;
  const previous = await check(api, config);
  api.invoke(["d1", "migrations", "list", "DB", "--remote", "--config", path]);
  api.invoke(["deploy", "--dry-run", "--keep-vars", "--config", path]);
  if (!apply) return { mode: "plan", version: previous.version };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const directory = from ?? "backups/pre-upgrade-" + stamp;
  const verify =
    actions.verify ??
    (() =>
      withBindings({ remote: true, config: path }, async (env, source) => {
        if (!from) {
          mkdirSync("backups", { recursive: true, mode: 0o700 });
          await backup(env, directory, source);
        }
        return compareBackup(env, directory, source);
      }));
  const summary = await verify();
  const bookmark = api.invoke(["d1", "time-travel", "info", "DB", "--config", path, "--json"], true).bookmark;
  if (!bookmark) throw Error("D1 restore bookmark unavailable");
  const file = ".acks/upgrade-" + stamp + ".json";
  const log = {
    previous: previous.version,
    bookmark,
    digest: summary.digest,
    archive: directory,
    worker: config.config.name,
    source: identity(config.config, config.db, config.bucket, api.account),
  };
  const save = actions.save ?? receipt;
  if ((await check(api, config)).version !== previous.version)
    throw Error("Deployment changed during preflight");
  save(file, { ...log, phase: "ready" });
  api.invoke(["d1", "migrations", "apply", "DB", "--remote", "--config", path]);
  save(file, { ...log, phase: "migrated" });
  if ((await check(api, config)).version !== previous.version)
    throw Error("Deployment changed during migration");
  const published = api.publish(
    ["deploy", "--keep-vars", "--config", path, "--message", "ACKS upgrade " + stamp],
    config.config.name,
  );
  save(file, { ...log, phase: "published", version: published });
  const current = await check(api, config);
  if (current.version !== published || current.version === previous.version)
    throw Error("New version not confirmed. Check release receipt " + file);
  const health = actions.doctor ?? doctor;
  const checks = await health(current.publicBaseUrl);
  const ok = checks.length > 0 && checks.every((r) => r.ok);
  save(file, { ...log, phase: ok ? "verified" : "review", version: current.version });
  if (!ok) throw Error("Readiness check failed. Review " + file + " before any rollback.");
  return { mode: "verified", version: current.version, previous: previous.version, receipt: file };
}
// A Worker rollback never reverses SQL or deletes objects. The operator
// must check schema compatibility before applying it.
export async function rollback({ api, path, config, apply, record }, actions = {}) {
  const check = actions.check ?? checkTarget;
  const before = await check(api, config);
  if (
    record.source !== identity(config.config, config.db, config.bucket, api.account) ||
    record.worker !== config.config.name ||
    record.version !== before.version ||
    !["review", "verified"].includes(record.phase) ||
    !/^[a-f0-9-]{36}$/i.test(record.previous) ||
    record.previous === before.version
  )
    throw Error("Receipt does not match active release and bindings");
  if (!apply) return { mode: "rollback-plan", active: before.version, previous: record.previous };
  api.invoke(["rollback", record.previous, "--config", path, "--yes", "--message", "ACKS Worker rollback"]);
  const after = await check(api, config);
  if (after.version !== record.previous) throw Error("Rollback not confirmed. Review Worker deployments.");
  const checks = await (actions.doctor ?? doctor)(after.publicBaseUrl);
  if (!checks.length || checks.some((r) => !r.ok))
    throw Error("Check the restored Worker version and data compatibility.");
  return { mode: "rolled-back", version: after.version };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.umask(0o077);
    const { values: v } = parseArgs({
      options: {
        config: { type: "string" },
        rollback: { type: "string" },
        from: { type: "string" },
        apply: { type: "boolean" },
      },
    });
    if (v.rollback?.trim() === "" || v.from?.trim() === "") throw Error("Empty receipt or archive path");
    if (!v.config || (!v.rollback && !existsSync("web/dist/index.html")))
      throw Error("Build first and select --config <private.jsonc>");
    const path = resolve(v.config);
    const config = await readDeployment(path);
    const api = cloud(accountFor(config.config));
    if (v.rollback && v.from) throw Error("Choose upgrade or rollback.");
    if (v.rollback)
      console.log(
        await rollback({
          api,
          path,
          apply: v.apply,
          config,
          record: JSON.parse(readFileSync(v.rollback, "utf8")),
        }),
      );
    else console.log(await upgrade({ api, path, from: v.from, apply: v.apply, config }));
  } catch (e) {
    console.error(
      e.name === "Error" ? e.message : "Upgrade stopped. Check the private receipt and deployment settings.",
    );
    process.exitCode = 1;
  }
}
