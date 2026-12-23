import { parseArgs } from "node:util";
import { resolve, relative, isAbsolute, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { backup, restore, verify, reconcile, compareBackup } from "./maintenance/archive.mjs";
import { withBindings } from "./maintenance/bindings.mjs";

const flag = { type: "boolean" },
  text = { type: "string" };
const common = { local: flag, remote: flag, config: text, state: text };
const commands = {
  backup: { ...common, out: text },
  verify: { from: text, digest: text },
  reconcile: common,
  restore: {
    ...common,
    from: text,
    origin: text,
    digest: text,
    resume: flag,
    apply: flag,
    "activate-shares": flag,
    "publish-media": flag,
  },
  compare: { ...common, from: text },
};
export async function main(command, args) {
  if (!Object.hasOwn(commands, command))
    throw Error("Expected backup, verify, compare, restore or reconcile");
  const { values: v } = parseArgs({ args, options: commands[command], strict: true });
  if (Object.values(v).some((value) => typeof value === "string" && !value.trim()))
    throw Error("Empty option value");
  if (["verify", "restore", "compare"].includes(command) && !v.from)
    throw Error("Provide --from <backup directory>");
  if (command === "verify") return (await verify(v.from, v.digest)).summary;
  return withBindings(v, async (env, source, config) => {
    if (command === "backup") {
      const dir = resolve(v.out ?? "backups/" + new Date().toISOString().replace(/[:.]/g, "-"));
      const path = relative(process.cwd(), dir);
      if (!path || (!path.startsWith(".." + sep) && !isAbsolute(path) && !path.startsWith("backups" + sep)))
        throw Error("Store archives under backups/ or outside the repository");
      const { mkdir } = await import("node:fs/promises");
      if (!v.out) await mkdir("backups", { recursive: true, mode: 0o700 });
      const { summary } = await backup(env, dir, source);
      return { directory: dir, ...summary };
    }
    if (command === "compare") return compareBackup(env, v.from, source);
    if (command === "restore") {
      if (v.remote && (!v.origin?.startsWith("https://") || v.origin !== config.vars?.PUBLIC_BASE_URL))
        throw Error("Target origin must match the destination configuration");
      if (v.local && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(v.origin ?? ""))
        throw Error("Select a local --origin");
      return restore(env, v.from, {
        origin: v.origin,
        digest: v.digest,
        apply: v.apply,
        resume: v.resume,
        activateShares: v["activate-shares"],
        publishMedia: v["publish-media"],
      });
    }
    const counts = await reconcile(env);
    if (counts.changed || counts.missing || counts.extra || counts.totalsMismatch) process.exitCode = 2;
    return counts;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  try {
    console.log(JSON.stringify(await main(process.argv[2], process.argv.slice(3)), null, 2));
  } catch (error) {
    // Do not print returned data, SQL payloads, parsed credentials or stack traces.
    console.error(
      error.name === "Error" && /^[A-Za-z0-9 :,._</>\-]+$/.test(error.message)
        ? error.message
        : "Operation failed. Verify configuration, permissions, migrations and the archive.",
    );
    process.exitCode = 1;
  }
}
