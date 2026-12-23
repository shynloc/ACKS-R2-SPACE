import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
import { sha } from "./archive.mjs";

export async function readDeployment(path) {
  const config = JSON.parse(await readFile(path, "utf8"));
  const db = config.d1_databases?.find((d) => d.binding === "DB");
  const bucket = config.r2_buckets?.find((b) => b.binding === "BUCKET");
  if (!config.name || !db?.database_id || !db.database_name || !bucket?.bucket_name)
    throw Error("Expected a Worker name and DB / BUCKET bindings");
  return { config, db, bucket };
}
export function accountFor(config) {
  const selected = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (config.account_id && selected && selected !== config.account_id) throw Error("Account mismatch");
  const id = selected || config.account_id;
  if (!/^[a-f0-9]{32}$/i.test(id || ""))
    throw Error("Select an account using CLOUDFLARE_ACCOUNT_ID or account_id");
  return id;
}
export function identity(config, db, bucket, scope) {
  return sha(
    JSON.stringify([scope, config.name, db.database_id, bucket.bucket_name, bucket.jurisdiction ?? ""]),
  );
}
export async function withBindings(args, run) {
  const remote = !!args.remote;
  if (remote === !!args.local) throw Error("Select exactly one of --local or --remote");
  if (remote && (!args.config || args.state))
    throw Error("Use --remote --config <private.jsonc> without --state");
  const { config, db, bucket } = await readDeployment(args.config ?? "wrangler.jsonc");
  const account = remote ? accountFor(config) : undefined;
  if (remote && (!/^[a-f0-9-]{36}$/i.test(db.database_id) || db.database_id.startsWith("00000000-")))
    throw Error("Refusing placeholder D1 ID");
  const state = resolve(args.state ?? ".wrangler/state", "v3");
  // Generate a minimal temporary config. Never pick up dev secrets, alternate
  // preview resources, extra bindings or a production setting from the repo.
  const temp = await mkdtemp(join(tmpdir(), "acks-r2-maintenance-"));
  let proxy;
  try {
    const configPath = join(temp, "wrangler.jsonc");
    await writeFile(
      configPath,
      JSON.stringify({
        name: config.name,
        compatibility_date: config.compatibility_date,
        account_id: account,
        d1_databases: [
          { binding: "DB", database_id: db.database_id, database_name: db.database_name, remote },
        ],
        r2_buckets: [
          { binding: "BUCKET", bucket_name: bucket.bucket_name, jurisdiction: bucket.jurisdiction, remote },
        ],
      }),
      { mode: 0o600 },
    );
    proxy = await getPlatformProxy({
      configPath,
      envFiles: [],
      remoteBindings: remote,
      persist: remote ? false : { path: state },
    });
    return await run(proxy.env, identity(config, db, bucket, account ?? state), config);
  } finally {
    await proxy?.dispose();
    await rm(temp, { recursive: true });
  }
}
