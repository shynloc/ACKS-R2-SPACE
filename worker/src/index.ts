import { published, publications } from "./publications";
import { maintain } from "./maintenance";
import { preview, renderPreview } from "./preview";
import { agentMedia } from "./agentMedia";
import { mcp } from "./mcp";
import { access } from "./access";
import { oauth } from "./oauth";
import { shares } from "./shares";
import { settings } from "./settings";
import { auth } from "./auth";
import { ZodError } from "zod";
import { StorageError } from "./storage/core";
import { storageRoutes } from "./storage/routes";
import { Hono } from "hono";
import {
  type SiteBrand,
  APP_DISPLAY_NAME,
  APP_NAME,
  APP_VERSION,
  DEFAULT_FILES_PREFIX,
  DEFAULT_MEDIA_PREFIX,
  DEFAULT_SYSTEM_PREFIX,
  FEATURE_FLAGS,
} from "../../shared/src/index";

const app = new Hono<{ Bindings: Env; Variables: { brand: SiteBrand } }>();

app.use("*", async (c, next) => {
  const origin = new URL(c.req.url).origin;
  const host = new URL(origin).hostname;
  if (c.env.PUBLISH_ORIGIN && "https://" + host === c.env.PUBLISH_ORIGIN) {
    if ([c.env.PUBLIC_BASE_URL, c.env.PREVIEW_BASE_URL].includes(origin)) return c.notFound();
    return published(c.env, c.req.raw);
  }
  if (/^web-[0-9a-f]{32}\./.test(host)) return published(c.env, c.req.raw);
  if (
    c.env.PUBLISH_DOMAIN &&
    host.endsWith("." + c.env.PUBLISH_DOMAIN.toLowerCase()) &&
    ![c.env.PUBLIC_BASE_URL, c.env.PREVIEW_BASE_URL].includes(origin)
  )
    return c.notFound();
  if (origin === c.env.PREVIEW_BASE_URL && origin !== c.env.PUBLIC_BASE_URL)
    return renderPreview(c.env, c.req.raw);
  return next();
});
app.route("/", auth);
app.route("/", settings);
app.route("/", preview);
app.route("/", oauth);
app.route("/", access);
app.route("/", mcp);
app.route("/", agentMedia);
app.route("/", publications);
app.route("/", shares);

function jsonError(status: number, code: string, hint: string) {
  return Response.json({ ok: false, code, hint }, { status });
}

async function probeDb(db: D1Database | undefined): Promise<"ok" | "unavailable" | "unbound"> {
  if (!db) return "unbound";
  try {
    await db.prepare("SELECT 1 AS ok").first();
    return "ok";
  } catch {
    return "unavailable";
  }
}

app.get("/api/health", async (c) => {
  const db = await probeDb(c.env.DB);
  return c.json({
    ok: true as const,
    service: APP_NAME,
    version: c.env.APP_VERSION || APP_VERSION,
    db,
  });
});

app.get("/api/meta", (c) => {
  return c.json({
    name: APP_NAME,
    displayName: c.var.brand?.siteName || APP_DISPLAY_NAME,
    version: c.env.APP_VERSION || APP_VERSION,
    zones: {
      files: c.env.FILES_PREFIX || DEFAULT_FILES_PREFIX,
      media: c.env.MEDIA_PREFIX || DEFAULT_MEDIA_PREFIX,
      system: c.env.SYSTEM_PREFIX || DEFAULT_SYSTEM_PREFIX,
    },
    features: { ...FEATURE_FLAGS },
  });
});

app.route("/", storageRoutes);

const protocolPaths = new Set(["/mcp", "/authorize", "/token", "/register", "/revoke"]);
const reservedPrefixes = ["/files/", "/media/", "/.well-known/"];

app.all("*", async (c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith("/api/")) {
    return jsonError(404, "not_found", "Unknown API route.");
  }
  if (protocolPaths.has(path)) return jsonError(405, "method_not_allowed", "Unsupported method.");
  if (reservedPrefixes.some((prefix) => path.startsWith(prefix))) {
    return jsonError(501, "not_implemented", "This route is reserved for a later milestone.");
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return jsonError(404, "not_found", "Static assets binding is not configured.");
});

app.onError((error, c) => {
  if (error instanceof StorageError) return jsonError(error.status, error.code, error.message);
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    return jsonError(400, "invalid_request", `${issue.path.join(".") || "Request"}: ${issue.message}`);
  }
  if (error instanceof SyntaxError) return jsonError(400, "invalid_json", "Send a valid JSON body.");
  console.error(
    JSON.stringify({
      message: "worker_unhandled_error",
      path: c.req.path.startsWith("/api/public/shares/") ? "/api/public/shares" : c.req.path,
      error: error.name,
    }),
  );
  return jsonError(500, "internal_error", "Unexpected Worker error.");
});

export default {
  fetch: app.fetch,
  scheduled: async (_event, env) => {
    await maintain(env);
  },
} satisfies ExportedHandler<Env>;

export { app };
