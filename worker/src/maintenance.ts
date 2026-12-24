import { instanceSchema } from "../../shared/src/setup";
import { configuredEnv, saved } from "./settings";
import { Storage, now } from "./storage/core";
import { cleanExpired } from "./storage/uploads";

export async function maintain(env: Env) {
  const row = await saved(env);
  if (!row) return;
  const s = new Storage(configuredEnv(env, instanceSchema.parse(JSON.parse(row.config))));
  const t = now();
  await cleanExpired(s);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_media_uploads WHERE expires_at<=?").bind(t),
    env.DB.prepare("DELETE FROM login_attempts WHERE expires_at<=?").bind(t),
    env.DB.prepare("DELETE FROM sessions WHERE revoked=1 OR expires_at<=?").bind(t),
    env.DB.prepare("DELETE FROM oauth_codes WHERE used=1 OR expires_at<=?").bind(t),
    env.DB.prepare("DELETE FROM oauth_tokens WHERE refresh_expires_at<=?").bind(t),
    env.DB.prepare("DELETE FROM reader_cache WHERE expires_at<=?").bind(t),
    env.DB.prepare("DELETE FROM preview_grants WHERE expires_at<=?").bind(t),
  ]);
}
