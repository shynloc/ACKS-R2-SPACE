import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, renameSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

export function wrangler(args, json = false, account, outputPath) {
  const cmd = spawnSync(process.execPath, [resolve("node_modules/wrangler/bin/wrangler.js"), ...args], {
    stdio: ["ignore", json ? "pipe" : "inherit", json ? "pipe" : "inherit"],
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      ...(outputPath ? { WRANGLER_OUTPUT_FILE_PATH: outputPath } : {}),
      ...(account ? { CLOUDFLARE_ACCOUNT_ID: account } : {}),
      WRANGLER_SEND_METRICS: "false",
      WRANGLER_HIDE_BANNER: "true",
    },
  });
  if (cmd.status !== 0) throw Error("Wrangler failed. Check account, permissions and command output.");
  if (json) {
    try {
      return JSON.parse(cmd.stdout);
    } catch {
      throw Error("Wrangler did not return valid JSON.");
    }
  }
}

export function receipt(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  renameSync(temp, file);
}
export function cloud(requested = process.env.CLOUDFLARE_ACCOUNT_ID) {
  let account = requested;
  if (!account) {
    const info = wrangler(["whoami", "--json"], true);
    if (info.accounts?.length !== 1) throw Error("Select the target with CLOUDFLARE_ACCOUNT_ID");
    account = info.accounts[0].id;
  }
  if (!/^[a-f0-9]{32}$/i.test(account)) throw Error("Invalid Cloudflare account ID");
  const token =
    process.env.CLOUDFLARE_API_TOKEN || wrangler(["auth", "token", "--json"], true, account).token;
  if (!token) throw Error("Sign in with Wrangler or supply a scoped Cloudflare token");
  async function get(path) {
    const response = await fetch("https://api.cloudflare.com/client/v4" + path, {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      const error = Error(
        "Cloudflare read failed for " +
          path.split("?")[0].replace(account, "[account]") +
          " (HTTP " +
          response.status +
          "). Check permissions and resource names.",
      );
      error.status = response.status;
      throw error;
    }
    return body;
  }
  // The pinned Wrangler writes a JSONL deployment event. Only trust this
  // invocation's version, never a concurrent release found by polling.
  function publish(args, worker) {
    const dir = mkdtempSync(resolve(tmpdir(), "acks-deploy-"));
    try {
      const log = resolve(dir, "events.jsonl");
      wrangler(args, false, account, log);
      const events = readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const releases = events.filter((e) => e.type === "deploy" && e.worker_name === worker);
      if (releases.length !== 1 || !releases[0].version_id)
        throw Error("Check the published Worker version manually");
      return releases[0].version_id;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return { account, get, publish, invoke: (args, json = false) => wrangler(args, json, account) };
}

async function pages(get, path) {
  const items = [];
  for (let page = 1; page <= 1000; page++) {
    const body = await get(path + (path.includes("?") ? "&" : "?") + "page=" + page);
    if (!Array.isArray(body.result)) throw Error("Unexpected Cloudflare list response");
    items.push(...body.result);
    const info = body.result_info;
    if (
      !body.result.length ||
      !info ||
      page >= info.total_pages ||
      items.length >= info.total_count ||
      (!info.total_count && !info.total_pages && body.result.length < info.per_page)
    )
      return items;
  }
  throw Error("Inventory pagination incomplete");
}
async function bucketInfo(get, base, name) {
  let cursor;
  for (let i = 0; i < 1000; i++) {
    const page = await get(
      base + "/r2/buckets?" + new URLSearchParams({ prefix: name, ...(cursor ? { cursor } : {}) }),
    );
    const match = page.result.buckets.find((row) => row.name === name);
    if (match) return match;
    cursor = page.result_info?.cursor;
    if (!cursor) return;
  }
  throw Error("Bucket pagination incomplete");
}

// Conservative preflight for custom domains. A foreign route covering any
// path on our HTTPS host requires manual review, even if it is less specific.
export function matchesRoute(pattern, host) {
  const value = pattern.toLowerCase();
  if (value.startsWith("http://")) return false;
  const domain = value.replace(/^https:\/\//, "").split("/")[0];
  const target = host.toLowerCase();
  return domain.startsWith("*") ? target.endsWith(domain.slice(1)) : domain === target;
}
export async function inventory(api, config) {
  const uncheckedDns = [];
  const { get, account } = api;
  const base = "/accounts/" + account;
  const [databases, bucket, workers, domains] = await Promise.all([
    pages(get, base + "/d1/database?name=" + encodeURIComponent(config.database)),
    bucketInfo(get, base, config.bucket),
    pages(get, base + "/workers/scripts"),
    pages(get, base + "/workers/domains"),
  ]);
  const worker = workers.find((w) => w.id === config.worker);
  const hosts = [
    config.instance.publicBaseUrl,
    ...(config.enableHtmlPreview ? [config.instance.previewBaseUrl] : []),
  ].map((url) => new URL(url).hostname);
  const conflicts = domains.filter((d) => hosts.includes(d.hostname) && d.service !== config.worker);
  if (conflicts.length) throw Error("Requested domain is already bound to another Worker");
  if (config.customDomain) {
    const zones = await pages(get, "/zones?account.id=" + account + "&status=active");
    for (const host of hosts) {
      const zone = zones
        .filter((z) => host === z.name || host.endsWith("." + z.name))
        .sort((a, b) => b.name.length - a.name.length)[0];
      if (!zone) throw Error("No matching active zone for " + host);
      const routes = (await get("/zones/" + zone.id + "/workers/routes")).result;
      if (routes.some((r) => r.script && r.script !== config.worker && matchesRoute(r.pattern, host)))
        throw Error("Worker route conflict for " + host);
      if (domains.some((d) => d.hostname === host && d.service === config.worker)) continue;
      // DNS read is not included in every Wrangler OAuth grant.
      const dns = await pages(
        get,
        "/zones/" + zone.id + "/dns_records?name=" + encodeURIComponent(host),
      ).catch((e) => {
        if (e.status !== 403) throw e;
        uncheckedDns.push(host);
        console.warn(
          "DNS visibility unavailable for " + host + ". Check it in the dashboard before deploying.",
        );
      });
      if (dns?.some((d) => ["A", "AAAA", "CNAME"].includes(d.type)))
        throw Error("DNS already points elsewhere for " + host);
    }
  } else {
    const sub = (await get(base + "/workers/subdomain")).result?.subdomain;
    if (!sub || hosts[0] !== config.worker + "." + sub + ".workers.dev")
      throw Error("Check the account workers.dev subdomain");
  }
  return {
    uncheckedDns,
    database: databases.find((d) => d.name === config.database),
    bucket,
    worker,
    domains: domains.filter((d) => d.service === config.worker).map((d) => d.hostname),
  };
}

export async function currentRelease(api, name) {
  const base = "/accounts/" + api.account + "/workers/scripts/" + encodeURIComponent(name);
  const [deployments, settings, schedules, subdomain] = await Promise.all(
    ["deployments", "settings", "schedules", "subdomain"].map((p) => api.get(base + "/" + p)),
  );
  const versions = deployments.result.deployments?.[0]?.versions;
  if (versions?.length !== 1 || versions[0].percentage !== 100 || !versions[0].version_id)
    throw Error("Expected one Worker version at 100% traffic");
  const bindings = settings.result.bindings;
  if (
    !["ADMIN_USERNAME", "ADMIN_PASSWORD", "SESSION_SECRET"].every((k) =>
      bindings.some((b) => b.name === k && b.type === "secret_text"),
    )
  )
    throw Error("Administrator secrets are not ready");
  const extra = bindings.filter(
    (b) => !["DB", "BUCKET", "ASSETS"].includes(b.name) && !["secret_text", "plain_text"].includes(b.type),
  );
  if (extra.length) throw Error("Review additional bindings before upgrading");
  return {
    workersDev: subdomain.result.enabled,
    previews: subdomain.result.previews_enabled,
    version: versions[0].version_id,
    db: bindings.find((b) => b.name === "DB" && b.type === "d1")?.id,
    bucket: bindings.find((b) => b.name === "BUCKET" && b.type === "r2_bucket")?.bucket_name,
    crons: (schedules.result.schedules ?? schedules.result).map((r) => r.cron),
    publicBaseUrl: bindings.find((b) => b.name === "PUBLIC_BASE_URL")?.text,
  };
}
