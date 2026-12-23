import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { cloud, inventory, receipt } from "./maintenance/cloud.mjs";
import { provision, assertInventory, targetId } from "./maintenance/provision.mjs";
export { provision };
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { spec, configure, summary, translator } from "./maintenance/plan.mjs";
export { spec };
import { adminSecrets } from "./admin.mjs";

const output = "wrangler.production.jsonc";
const secretsPath = "admin.secrets.json";
function read(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw Error("无法读取有效 JSON 文件 " + path);
  }
}
export function render(template, config, databaseId) {
  const id = z.uuid().parse(databaseId);
  if (id.startsWith("00000000-0000-0000-0000-000000000000")) throw Error("请使用真实 D1 ID。");
  // Only carry over application fields. Never inherit a personal route,
  // account, remote binding or build hook when initializing a new instance.
  const result = {
    name: config.worker,
    main: template.main,
    compatibility_date: template.compatibility_date,
    compatibility_flags: template.compatibility_flags,
    preview_urls: false,
    triggers: template.triggers,
    observability: template.observability,
    assets: {
      binding: "ASSETS",
      directory: template.assets.directory,
      not_found_handling: "single-page-application",
      run_worker_first: true,
    },
    ...(template.$schema ? { $schema: template.$schema } : {}),
  };
  const instance = config.instance;
  result.r2_buckets = [{ binding: "BUCKET", bucket_name: config.bucket }];
  result.d1_databases = [
    { binding: "DB", database_id: id, database_name: config.database, migrations_dir: "migrations" },
  ];
  result.workers_dev = !config.customDomain;
  if (config.customDomain)
    result.routes = [{ pattern: new URL(instance.publicBaseUrl).hostname, custom_domain: true }];
  if (config.enableHtmlPreview)
    result.routes.push({ pattern: new URL(instance.previewBaseUrl).hostname, custom_domain: true });
  result.vars = {
    ...(config.enableHtmlPreview ? { HTML_PREVIEW_ENABLED: "true" } : {}),
    APP_VERSION: template.vars.APP_VERSION,
    PUBLIC_BASE_URL: instance.publicBaseUrl,
    PREVIEW_BASE_URL: instance.previewBaseUrl,
    FILES_PREFIX: instance.filesPrefix,
    MEDIA_PREFIX: instance.mediaPrefix,
    SYSTEM_PREFIX: instance.systemPrefix,
    SETUP_CONFIG: JSON.stringify(instance),
  };
  return result;
}
function deploySecrets() {
  if (
    !existsSync(secretsPath) ||
    !lstatSync(secretsPath).isFile() ||
    (process.platform !== "win32" && lstatSync(secretsPath).mode & 0o077) ||
    !adminSecrets.safeParse(read(secretsPath)).success
  )
    throw Error("必须先由管理员本人设置有效的私有密钥文件。");
}
const recordFile = ".acks/setup.json";
// Run the installed Wrangler with temporary paths and no account or secrets.
// No generated config or bundle is left in the checkout.
export function preview(template, config, base = process.cwd()) {
  const root = mkdtempSync(join(tmpdir(), "acks-plan-"));
  try {
    const data = render(template, config, randomUUID());
    data.main = resolve(base, data.main);
    data.assets.directory = resolve(base, data.assets.directory);
    data.d1_databases[0].migrations_dir = join(base, "migrations");
    if (!existsSync(join(data.assets.directory, "index.html"))) throw Error("Run npm run build first.");
    const path = join(root, "wrangler.jsonc");
    writeFileSync(path, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    try {
      execFileSync(
        process.execPath,
        [
          resolve(base, "node_modules/wrangler/bin/wrangler.js"),
          "deploy",
          "--config",
          path,
          "--dry-run",
          "--outdir",
          join(root, "bundle"),
        ],
        {
          cwd: root,
          timeout: 120000,
          stdio: "ignore",
          env: {
            HOME: root,
            TMPDIR: root,
            PATH: process.env.PATH,
            WRANGLER_SEND_METRICS: "false",
            WRANGLER_HIDE_BANNER: "true",
          },
        },
      );
    } catch {
      throw Error("Wrangler dry run failed. Check the build, bindings and locked dependencies.");
    }
    return {
      worker: data.name,
      workersDev: data.workers_dev,
      customDomains: (data.routes ?? []).map((r) => r.pattern),
      workerFirst: data.assets.run_worker_first,
      scheduled: data.triggers?.crons ?? [],
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function main(mode) {
  const args = process.argv.slice(3);
  if (mode === "configure") return configure(args);
  if (!["plan", "preview", "preflight", "init", "resume", "launch", "deploy"].includes(mode))
    throw Error("Choose configure, plan, preview, preflight, init, resume, launch or deploy.");
  const inspection = ["plan", "preview", "preflight"].includes(mode);
  if (args.length && !inspection) throw Error("Unexpected arguments. No changes made.");
  const {
    values: { json, lang },
  } = parseArgs({ args, options: { json: { type: "boolean" }, lang: { type: "string" } } });
  if (lang !== undefined && !["zh", "en"].includes(lang)) throw Error("Use --lang zh or --lang en.");
  const t = translator(lang);
  const config = spec.parse(read("workspace.local.json"));
  const template = read("wrangler.jsonc");
  if (mode === "plan" || mode === "preview") {
    const bundle = mode === "preview" ? preview(template, config) : undefined;
    if (json) console.log(JSON.stringify({ ok: true, mode, offline: true, plan: config, bundle }));
    else {
      console.log(summary(config, t));
      if (bundle)
        console.log(
          t(
            "Wrangler 试打包通过。未创建资源或发布。",
            "Wrangler dry run passed. No resources created or published.",
          ),
        );
    }
    return;
  }
  const deploying = mode === "deploy" || mode === "launch";
  if (deploying) {
    deploySecrets();
    if (!existsSync("web/dist/index.html")) throw Error("请先运行 npm run build。");
  }
  const api = cloud();
  const initial = existsSync(recordFile) ? read(recordFile) : undefined;
  if (initial && initial.id !== targetId(config, api.account))
    throw Error("本地创建记录与账号或计划不一致。");
  if (mode === "preflight") {
    const state = await inventory(api, config);
    assertInventory(state, initial);
    const pending = ["writePermissions", "billing", "certificates"];
    if (state.uncheckedDns.length) pending.push("dns");
    if (json)
      console.log(
        JSON.stringify({
          ok: true,
          mode,
          offline: false,
          readOnly: true,
          resuming: !!initial,
          unverified: pending,
        }),
      );
    else
      console.log(
        t(
          "资源清单读取完成。仍需单独核对写权限、账单、证书和 DNS。",
          "Inventory read. Verify write access, billing, certificates and DNS separately.",
        ),
      );
    return;
  }
  if (mode === "resume" && !initial) throw Error("没有可匹配的创建记录，请人工核对资源。");
  if ((mode === "init" || mode === "launch") && (initial || existsSync(output)))
    throw Error("存在创建记录或私有配置。请核对目标后使用 resume。");
  if (mode !== "deploy") {
    const id = await provision(config, api, initial, (data) => receipt(recordFile, data));
    const expected = { ...render(template, config, id), account_id: api.account };
    if (existsSync(output)) {
      if (!isDeepStrictEqual(read(output), expected)) throw Error("拒绝覆盖不同配置。");
    } else writeFileSync(output, JSON.stringify(expected, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  }
  const current = read(output);
  const state = await inventory(api, config);
  const record = existsSync(recordFile) ? read(recordFile) : undefined;
  if (!record || !record.database || !record.bucket)
    throw Error("缺少新资源创建记录。已有实例请走手动部署或升级路径。");
  assertInventory(state, record);
  if (!isDeepStrictEqual(current, { ...render(template, config, record.database), account_id: api.account }))
    throw Error("本地配置与部署文件不一致。");
  if (deploying) api.invoke(["deploy", "--dry-run", "--config", output]);
  api.invoke(["d1", "migrations", "apply", "DB", "--remote", "--config", output]);
  receipt(recordFile, { ...record, migrated: true });
  if (!deploying) {
    console.log("已完成资源校验和迁移。未发布。");
    return;
  }
  // Migrations can take time. Recheck ownership and the Worker name just
  // before publishing, in case a different deployment appeared meanwhile.
  assertInventory(await inventory(api, config), record);
  if (!isDeepStrictEqual(current, read(output)))
    throw Error("Deployment configuration changed. Check it before publishing.");
  deploySecrets();
  api.invoke(["deploy", "--config", output, "--secrets-file", secretsPath]);
  receipt(recordFile, { ...record, migrated: true, deployed: true });
  console.log("已提交发布。请管理员首次登录后运行 npm run doctor -- " + config.instance.publicBaseUrl);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv[2] || "plan");
  } catch (error) {
    const mode = process.argv[2];
    if (process.argv.includes("--json") && mode !== "configure") {
      const code =
        error instanceof z.ZodError
          ? "invalid_plan"
          : mode === "preflight"
            ? "preflight_failed"
            : mode === "preview"
              ? "preview_failed"
              : "invalid_input";
      console.error(JSON.stringify({ ok: false, code }));
    } else if (error.code?.startsWith("ERR_PARSE_ARGS"))
      console.error("Invalid arguments. Use setup -- configure --help.");
    else
      console.error(
        error instanceof z.ZodError ? "配置验证失败。Check your deployment settings." : error.message,
      );
    process.exitCode = 1;
  }
}
