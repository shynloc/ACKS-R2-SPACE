import { readFileSync, readdirSync } from "node:fs";

// Miniflare's prepared statements take one SQL statement at a time.
// Trigger bodies contain internal semicolons, so those files mark boundaries.
export async function migrateLocal(db) {
  for (const file of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sql = readFileSync("migrations/" + file, "utf8");
    const marker = "-- statement-boundary";
    const statements = sql.includes(marker) ? sql.split(marker) : sql.replace(/--.*$/gm, "").split(";");
    const batch = () => db.batch(statements.filter((s) => s.trim()).map((s) => db.prepare(s.trim())));
    await batch();
    if (Number(file.slice(0, 4)) >= 4) await batch();
  }
}
