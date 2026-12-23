// Offline only. Keep account identifiers, API credentials and owner secrets
// out of the plan and out of the arguments accepted by this command.
import { createInterface } from "node:readline/promises";
import { existsSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { instanceSchema, publicHost, MAX_FILE_MIB } from "../../shared/src/setup.ts";

const name = z.string().regex(/^[a-z][a-z0-9-]{1,61}[a-z0-9]$/);
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function custom(host) {
  return (
    publicHost(host) &&
    host !== "workers.dev" &&
    !host.endsWith(".workers.dev") &&
    !host.endsWith(".example.com")
  );
}
function validOrigin(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.port && url.origin === value && publicHost(url.hostname);
}
export const spec = z
  .strictObject({
    worker: name,
    bucket: name,
    database: name,
    customDomain: z.boolean(),
    enableHtmlPreview: z.boolean().optional(),
    instance: instanceSchema,
  })
  .refine(({ worker, customDomain, instance, enableHtmlPreview }) => {
    const { publicBaseUrl, previewBaseUrl } = instance;
    if (!validOrigin(publicBaseUrl)) return false;
    const host = new URL(publicBaseUrl).hostname;
    if (
      enableHtmlPreview &&
      (!customDomain || !validOrigin(previewBaseUrl) || !custom(new URL(previewBaseUrl).hostname))
    )
      return false;
    if (customDomain) return custom(host);
    const [service, account, ...rest] = host.split(".");
    return (
      service === worker && !!account && account !== "your-subdomain" && rest.join(".") === "workers.dev"
    );
  }, "Check the workspace and preview origins.");

const text = { type: "string" },
  flag = { type: "boolean" };
const options = {
  worker: text,
  domain: text,
  subdomain: text,
  preview: text,
  bucket: text,
  database: text,
  "site-name": text,
  "limit-mib": text,
  lang: text,
  write: flag,
  json: flag,
  help: flag,
};
const file = "workspace.local.json";
const existing = [file, ".acks/setup.json", "wrangler.production.jsonc", "wrangler.production.toml"];
const defaultName = (worker, suffix) => worker.slice(0, 63 - suffix.length).replace(/-+$/, "") + suffix;

export function createPlan(v) {
  const worker = v.worker;
  if (!name.safeParse(worker).success) throw Error("worker");
  if ((v.domain !== undefined) === (v.subdomain !== undefined)) throw Error("address");
  if (v.subdomain !== undefined && (!label.test(v.subdomain) || v.subdomain === "your-subdomain"))
    throw Error("subdomain");
  if (v.domain !== undefined && !custom(v.domain)) throw Error("domain");
  if (v.preview !== undefined && (!v.domain || !custom(v.preview) || v.preview === v.domain))
    throw Error("preview");
  if (v["limit-mib"] !== undefined && !/^[1-9]\d{0,3}$/.test(v["limit-mib"])) throw Error("limit");
  const maxFileMiB = Number(v["limit-mib"] ?? 1024);
  if (maxFileMiB > MAX_FILE_MIB) throw Error("limit");
  const plan = {
    worker,
    bucket: v.bucket ?? defaultName(worker, "-objects"),
    database: v.database ?? defaultName(worker, "-db"),
    customDomain: !!v.domain,
    enableHtmlPreview: !!v.preview,
    instance: {
      publicBaseUrl: "https://" + (v.domain ?? worker + "." + v.subdomain + ".workers.dev"),
      previewBaseUrl: v.preview ? "https://" + v.preview : "",
      filesPrefix: "files/",
      mediaPrefix: "media/",
      systemPrefix: "_system/",
      maxFileMiB,
      ...(v["site-name"] !== undefined ? { siteName: v["site-name"] } : {}),
    },
  };
  const parsed = spec.safeParse(plan);
  if (!parsed.success) throw Error("fields");
  return parsed.data;
}

export function summary(plan, t) {
  const i = plan.instance;
  return [
    t("仅本地配置，未连接 Cloudflare。", "Offline configuration. No Cloudflare connection."),
    "Worker   " + plan.worker,
    "R2       " + plan.bucket,
    "D1       " + plan.database,
    t("工作台   ", "Site     ") + i.publicBaseUrl,
    t("预览     ", "Preview  ") + (plan.enableHtmlPreview ? i.previewBaseUrl : t("关闭", "Off")),
    t("站名     ", "Brand    ") + (i.siteName ?? "ACKS R2 SPACE"),
    t("上传上限 ", "Limit    ") + (i.maxFileMiB ?? 1024) + " MiB",
    t("图床文件通过直链公开。请保持桶私有。", "Media links are public. Keep the bucket private."),
  ].join("\n");
}
export async function promptPlan(t, ask, print) {
  const input = async (label, validate, tip, def = "") => {
    for (;;) {
      const value = (await ask(label + (def ? " [" + def + "]" : "") + " ")).trim() || def;
      if (validate(value)) return value;
      print(tip);
    }
  };
  print(
    t(
      "新建工作台 · 只填写非敏感信息。请勿粘贴密码、令牌或账号 ID。",
      "New workspace · Non-secret settings only. Never enter credentials or an account ID.",
    ),
  );
  const worker = await input(
    t("Worker 名称", "Worker name"),
    (x) => name.safeParse(x).success,
    t(
      "3–63 位，字母开头，使用小写字母、数字和短横线。",
      "Use 3–63 lowercase letters, numbers or hyphens. Start with a letter and end with a letter or digit.",
    ),
  );
  const mode = await input(
    t("1 使用 workers.dev，2 使用自己的域名", "1 Use workers.dev, 2 Use your own domain"),
    (x) => x === "1" || x === "2",
    t("选择 1 或 2。", "Choose 1 or 2."),
    "1",
  );
  const v = { worker };
  if (mode === "1") {
    v.subdomain = await input(
      t("账号子域前缀，不含 .workers.dev", "Account subdomain without .workers.dev"),
      (x) => label.test(x) && x !== "your-subdomain",
      t("只填单段子域名。", "Enter one subdomain label."),
    );
  } else {
    v.domain = await input(
      t("工作台主机名，不含 https://", "Workspace hostname without https://"),
      custom,
      t("请填写完整公网主机名。", "Enter a public hostname."),
    );
    const preview = await input(
      t("独立 HTML 预览主机名，留空关闭", "Separate HTML preview hostname, blank for off"),
      (v2) => !v2 || (custom(v2) && v2 !== v.domain),
      t("预览与工作台需使用不同主机名。", "Use a separate hostname for preview."),
    );
    if (preview) v.preview = preview;
  }
  const brand = await input(
    t("站点名称，留空保留默认值", "Site name, blank for default"),
    (x) => x.length <= 40 && !/[\x00-\x1f\x7f]/.test(x),
    t("最多 40 个字符。", "Use up to 40 characters."),
  );
  if (brand) v["site-name"] = brand;
  v["limit-mib"] = await input(
    t("单文件上限，单位 MiB", "File limit in MiB"),
    (x) => /^[1-9]\d{0,3}$/.test(x) && Number(x) <= MAX_FILE_MIB,
    t("请输入 1–4096 的整数。", "Enter an integer from 1 to 4096."),
    "1024",
  );
  const plan = createPlan(v);
  print(summary(plan, t));
  const yes = (
    await ask(t("保存至 workspace.local.json？[y/N] ", "Save workspace.local.json? [y/N] "))
  ).trim();
  return { plan, write: /^(y|yes|是)$/i.test(yes) };
}

export function translator(lang) {
  const english = lang === "en" || (!lang && /^en/i.test(process.env.LANG ?? ""));
  return (zh, en) => (english ? en : zh);
}
export async function configure(args, terminal) {
  let t = translator();
  const json = args.includes("--json");
  const print = terminal?.print ?? console.log;
  let rl;
  try {
    const { values: v, tokens } = parseArgs({ args, options, strict: true, tokens: true });
    const keys = tokens.map((token) => token.name);
    if (new Set(keys).size !== keys.length) throw Error("arguments");
    if (v.lang !== undefined && !["zh", "en"].includes(v.lang)) throw Error("arguments");
    t = translator(v.lang);
    if (v.help) {
      if (json) throw Error("arguments");
      print(
        t("离线向导", "Offline wizard") +
          "\nnpm run setup -- configure [--lang zh|en]\nnpm run setup -- configure --worker NAME (--subdomain LABEL | --domain HOST [--preview HOST]) [--bucket NAME] [--database NAME] [--site-name NAME] [--limit-mib 1024] [--write] [--json]",
      );
      print(
        t(
          "参数模式默认只预览。--write 仅写入新的 workspace.local.json。",
          "Flags preview the plan by default. --write creates workspace.local.json only.",
        ),
      );
      return;
    }
    const interactive = Object.keys(v).every((k) => k === "lang");
    let plan, write;
    if (interactive) {
      if (existing.some((p) => existsSync(p))) throw Error("exists");
      if (!terminal && (!process.stdin.isTTY || !process.stdout.isTTY)) throw Error("arguments");
      if (!terminal) rl = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 });
      ({ plan, write } = await promptPlan(t, terminal?.ask ?? ((label) => rl.question(label)), print));
    } else {
      plan = createPlan(v);
      write = v.write === true;
    }
    if (write) {
      if (existing.some((p) => existsSync(p))) throw Error("exists");
      writeFileSync(file, JSON.stringify(plan, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    }
    const next = write ? "npm run setup -- plan" : null;
    if (json) print(JSON.stringify({ ok: true, offline: true, written: write, plan, next }));
    else {
      if (!interactive) print(summary(plan, t));
      print(
        write ? t("已保存。下一步 ", "Saved. Next step ") + next : t("未写入文件。", "No files written."),
      );
    }
  } catch (error) {
    const hints = {
      worker: t("Worker 名称无效。", "Invalid Worker name."),
      address: t(
        "请选择 --domain 或 --subdomain 中的一项。",
        "Choose exactly one of --domain and --subdomain.",
      ),
      subdomain: t("请使用单段 workers.dev 账号子域前缀。", "Use the account label without .workers.dev."),
      domain: t("请填写不带协议、端口或路径的主机名。", "Use a hostname without a scheme, port or path."),
      preview: t("预览需要单独的自有主机名。", "Preview requires a separate custom hostname."),
      fields: t("检查存储资源名和站点名称。", "Check resource names and site name."),
      limit: t("上限须为 1–4096 MiB 的整数。", "Use a whole number of MiB from 1 to 4096."),
      exists: t(
        "已有配置或回执，已保留原文件。请使用 plan 核对或按升级说明操作。",
        "Configuration or receipt already exists. Check the plan or follow the upgrade guide.",
      ),
      write: t("无法创建本地配置文件。", "Cannot create the local configuration file."),
      arguments: t(
        "请在终端启动向导或传入非敏感参数。使用 --help 查看用法。",
        "Use a terminal or pass non-secret flags. See --help.",
      ),
    };
    const code = Object.hasOwn(hints, error.message)
      ? error.message
      : error.code === "EEXIST"
        ? "exists"
        : error.syscall
          ? "write"
          : "arguments";
    throw Error(json ? JSON.stringify({ ok: false, offline: true, code, hint: hints[code] }) : hints[code]);
  } finally {
    rl?.close();
  }
}
