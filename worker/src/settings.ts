import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  type SiteBrand,
  instanceSchema,
  type InstanceConfig,
  type SettingsState,
} from "../../shared/src/setup";
import { Storage, StorageError, now } from "./storage/core";

type Saved = { config: string; source: "manual" | "cli"; verified_at: number };
export function saved(env: Env) {
  return env.DB.prepare("SELECT config,source,verified_at FROM instance_settings WHERE id=1").first<Saved>();
}
function hasObjects(env: Env) {
  return env.DB.prepare(
    "SELECT 1 FROM objects UNION ALL SELECT 1 FROM upload_sessions WHERE status IN ('pending','uploading') LIMIT 1",
  ).first();
}
function initial(env: Env, origin: string): InstanceConfig {
  return {
    publicBaseUrl: origin,
    previewBaseUrl: env.PREVIEW_BASE_URL?.endsWith(".example.com") ? "" : (env.PREVIEW_BASE_URL ?? ""),
    filesPrefix: env.FILES_PREFIX,
    mediaPrefix: env.MEDIA_PREFIX,
    systemPrefix: env.SYSTEM_PREFIX,
  };
}
export function configuredEnv(env: Env, config: InstanceConfig): Env {
  // Never mutate a bindings object shared by concurrent requests.
  return {
    ...env,
    MEDIA_POLICY: config.mediaPolicy,
    MAX_FILE_MIB: config.maxFileMiB,
    MCP_IMPORT_HOSTS: env.MCP_IMPORT_HOSTS ?? config.importHosts,
    HTML_PREVIEW_ENABLED:
      env.HTML_PREVIEW_ENABLED === "true" &&
      env.PREVIEW_BASE_URL === config.previewBaseUrl &&
      config.previewBaseUrl
        ? "true"
        : "false",
    PUBLIC_BASE_URL: config.publicBaseUrl,
    PREVIEW_BASE_URL: config.previewBaseUrl,
    FILES_PREFIX: config.filesPrefix,
    MEDIA_PREFIX: config.mediaPrefix,
    SYSTEM_PREFIX: config.systemPrefix,
  };
}
async function describe(env: Env, origin: string): Promise<SettingsState> {
  const row = await saved(env);
  return {
    config: row ? instanceSchema.parse(JSON.parse(row.config)) : initial(env, origin),
    source: row?.source ?? null,
    verifiedAt: row?.verified_at ?? null,
    r2Bound: !!env.BUCKET,
    deploymentImports: env.MCP_IMPORT_HOSTS,
    previewEnabled:
      !!row &&
      configuredEnv(env, instanceSchema.parse(JSON.parse(row.config))).HTML_PREVIEW_ENABLED === "true",
    locked: !!row || !!(await hasObjects(env)),
  };
}

export async function validateInstance(
  env: Env,
  origin: string,
  input: unknown,
  mode: "manual" | "cli" | "check",
) {
  const data = instanceSchema.parse(input);
  if (data.importHosts?.split(",").includes(new URL(origin).hostname))
    throw new StorageError(400, "self_import", "可信来源不能包含工作台自身。");
  if (data.publicBaseUrl !== origin)
    throw new StorageError(400, "invalid_origin", "工作台地址必须与当前访问地址一致。");
  if (!env.BUCKET) throw new StorageError(503, "unbound", "请在部署配置中绑定 BUCKET。");
  const s = new Storage(configuredEnv(env, data));
  try {
    await s.lock("objects", async () => {
      const current = await describe(env, origin);
      if (mode === "cli" && current.source) return;
      if (
        current.locked &&
        (["filesPrefix", "mediaPrefix", "systemPrefix"] as const).some((k) => current.config[k] !== data[k])
      )
        throw new StorageError(409, "prefix_locked", "实例已初始化或存在对象，请保留原前缀。");
      const sample = await s.db
        .prepare("SELECT key,etag FROM objects WHERE is_folder=0 LIMIT 1")
        .first<{ key: string; etag: string }>();
      const key = data.systemPrefix + "checks/" + crypto.randomUUID();
      const value = crypto.randomUUID();
      if (sample && (await s.head(sample.key))?.etag !== sample.etag)
        throw new StorageError(409, "binding_mismatch", "现有 D1 记录与 R2 不匹配，请核对绑定。");
      await s.put(key, new TextEncoder().encode(value), "text/plain");
      try {
        if ((await (await s.get(key))?.text()) !== value)
          throw new StorageError(503, "read_failed", "R2 回读失败。");
      } finally {
        await s.remove([key]);
      }
      if (mode !== "check") {
        await s.db
          .prepare(
            `INSERT INTO instance_settings(id,config,source,verified_at) VALUES(1,?,?,?)
       ON CONFLICT(id) DO UPDATE SET config=excluded.config,source=excluded.source,verified_at=excluded.verified_at`,
          )
          .bind(JSON.stringify(data), mode, now())
          .run();
      }
    });
  } catch (e) {
    if (e instanceof StorageError) throw e;
    throw new StorageError(503, "check_failed", "无法完成自检，请核对 D1 迁移和 R2 读写权限。");
  } finally {
    await s.flushUsage();
  }
}
export const settings = new Hono<{ Bindings: Env; Variables: { brand: SiteBrand } }>();
settings.get("/api/settings", async (c) => c.json(await describe(c.env, new URL(c.req.url).origin)));
for (const mode of ["manual", "check"] as const) {
  settings.post(
    mode === "manual" ? "/api/settings" : "/api/settings/check",
    bodyLimit({ maxSize: 40 * 1024 }),
    async (c) => {
      const origin = new URL(c.req.url).origin;
      await validateInstance(c.env, origin, await c.req.json(), mode);
      return c.json(await describe(c.env, origin));
    },
  );
}
settings.use("*", async (c, next) => {
  if (
    /^\/(api\/(agent\/uploads|ticket-header|objects|browse|trash|uploads|stats|meta|shares|preview|access|public\/shares)|files|media|s|p|mcp|authorize|token|register|revoke|\.well-known)(\/|$)/.test(
      c.req.path,
    )
  ) {
    const guest =
      c.req.path === "/api/ticket-header" || /^\/(p|s|media|api\/public\/shares)\//.test(c.req.path);
    const row =
      c.env.DB &&
      (await saved(c.env).catch((error) => {
        if (guest) throw new StorageError(503, "unavailable", "服务暂不可用。");
        throw error;
      }));
    if (
      guest &&
      (!row || !c.env.BUCKET || (c.req.path.startsWith("/api/") && (c.env.SESSION_SECRET?.length ?? 0) < 32))
    )
      throw new StorageError(503, "unavailable", "服务暂不可用。");
    if (!row) throw new StorageError(409, "setup_required", "请先完成实例设置。");
    const config = instanceSchema.parse(JSON.parse(row.config));
    if (config.publicBaseUrl !== new URL(c.req.url).origin && guest)
      throw new StorageError(404, "not_found", "资源不存在。");
    if (config.publicBaseUrl !== new URL(c.req.url).origin)
      throw new StorageError(409, "origin_changed", "请在设置页验证当前地址。");
    c.set("brand", { siteName: config.siteName, siteLogo: config.siteLogo });
    c.env = configuredEnv(c.env, config);
  }
  return next();
});
