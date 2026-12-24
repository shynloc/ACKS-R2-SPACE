import { defaultMediaPolicy, importDomains, type MediaPolicy } from "../../shared/src/setup";
import { digest } from "./auth";
import { now, type Storage } from "./storage/core";

export const policy = (env: Env) => env.MEDIA_POLICY ?? defaultMediaPolicy;

export function cacheControl(p: MediaPolicy) {
  return p.mode === "public" && p.cacheSeconds
    ? `public, max-age=${p.cacheSeconds}, must-revalidate`
    : "private, no-store";
}

function signature(env: Env, key: string, etag: string, exp: number) {
  return digest(
    env,
    "media-link",
    JSON.stringify([env.PUBLIC_BASE_URL, key, etag, exp, policy(env).linkSeconds]),
  );
}

export async function mediaAllowed(env: Env, key: string, etag: string, req: Request) {
  const p = policy(env);
  if (p.mode === "public") return true;
  if (p.mode === "hosts") {
    const ref = req.headers.get("referer");
    if (!ref) return p.allowEmptyReferer;
    try {
      const u = new URL(ref);
      return (
        u.origin === env.PUBLIC_BASE_URL ||
        (["https:", "http:"].includes(u.protocol) && importDomains(p.hosts).includes(u.hostname))
      );
    } catch {
      return false;
    }
  }
  const q = new URL(req.url).searchParams;
  const exp = Number(q.get("exp"));
  if (!Number.isSafeInteger(exp) || exp <= now() || exp > now() + p.linkSeconds) return false;
  const encode = (s: string) => new TextEncoder().encode(s);
  const actual = encode(q.get("sig") ?? "");
  const expected = encode(await signature(env, key, etag, exp));
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

type Metadata = { name: string; size: number; content_type: string | null; etag: string | null };
export async function objectLinks(s: Storage, k: string, row: Metadata) {
  const zone = s.file(k);
  const p = policy(s.env);
  const media = zone === "media";
  const unrestricted = media && p.mode === "public";
  const expires = media && p.mode === "signed" ? now() + p.linkSeconds : null;
  const path = k
    .slice(s.zones[zone].length)
    .split("/")
    .map((v) => encodeURIComponent(v).replace(/[()']/g, (c) => "%" + c.charCodeAt(0).toString(16)))
    .join("/");
  let url = s.env.PUBLIC_BASE_URL + "/" + zone + "/" + path;
  if (expires)
    url +=
      "?" +
      new URLSearchParams({
        exp: String(expires),
        sig: await signature(s.env, k, row.etag ?? "", expires),
      });
  const title = row.name
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const image = row.content_type?.startsWith("image/");
  const md = row.name.replace(/[\\[\]]/g, "\\$&");
  const escaped = url.replaceAll("&", "&amp;");
  return {
    url,
    direct_url: media ? url : null,
    public: unrestricted,
    visibility: media ? p.mode : "private",
    requires_auth: !media || !!expires,
    hotlink_allowed: unrestricted,
    anonymous_fetch: media && (p.mode !== "hosts" || p.allowEmptyReferer),
    expires_at: expires,
    content_type: row.content_type,
    size_bytes: row.size,
    cache_control: media ? cacheControl(p) : "private, no-store",
    markdown: (image ? "!" : "") + "[" + md + "](<" + url + ">)",
    html: image
      ? '<img src="' + escaped + '" alt="' + title + '">'
      : '<a href="' + escaped + '">' + title + "</a>",
  };
}
