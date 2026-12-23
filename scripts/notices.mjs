// Run after npm ci. Copy the complete license files rather than inferring
// attribution or a project license from the lockfile's SPDX identifiers.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { strict as assert } from "node:assert";
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const lines = [
  "ACKS R2 SPACE · Third-party notices",
  "",
  "This inventory covers the production dependency graph in package-lock.json.",
  "Packages are installed separately. Their licenses do not license this project.",
  "Development dependencies are listed separately in the lockfile.",
  "The generated Worker declaration file includes Cloudflare and Microsoft",
  "notices. See licenses/Apache-2.0.txt for its license.",
  "",
];
let count = 0;
for (const path of Object.keys(lock.packages).sort()) {
  const entry = lock.packages[path];
  if (!path || entry.dev) continue;
  assert(
    /^(node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*\/)*node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(path),
  );
  const pkg = JSON.parse(readFileSync(path + "/package.json", "utf8"));
  assert.equal(pkg.version, entry.version, "Run npm ci before collecting notices");
  assert.equal(basename(pkg.name), basename(path));
  const files = readdirSync(path)
    .filter((name) => /^(license|licence|copying|notice)([.-].*)?$/i.test(name))
    .sort();
  assert(
    files.some((name) => /^(licen[cs]e|copying)/i.test(name)),
    "Missing license for " + path,
  );
  lines.push("=".repeat(72), pkg.name + " " + pkg.version + " (" + entry.license + ")");
  for (const name of files) {
    const text = readFileSync(path + "/" + name, "utf8")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+$/gm, "")
      .trimEnd();
    assert(text.length > 100 && !text.includes("\u0000"), "Review license for " + path);
    lines.push(name, "", text, "");
  }
  count++;
}
const file = "THIRD_PARTY_NOTICES.txt";
const rendered = lines.join("\n");
if (process.argv[2] === "--check") {
  if (readFileSync(file, "utf8") !== rendered)
    throw Error("Notices are stale. Run node scripts/notices.mjs and review the diff.");
} else writeFileSync(file, rendered);
console.log(count, "production dependency entries accounted for");
