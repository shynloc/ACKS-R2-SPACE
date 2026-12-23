import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const sql = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");

const requiredTables = [
  "objects",
  "shares",
  "oauth_clients",
  "oauth_codes",
  "oauth_tokens",
  "sessions",
  "pats",
  "upload_sessions",
  "audit_logs",
  "usage_monthly",
];

describe("D1 migration 0001_init.sql", () => {
  it("declares every V1 table", () => {
    for (const table of requiredTables) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE ${table}\\b`));
    }
  });

  it("executes cleanly on SQLite and creates indexes", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(sql);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => String(row.name));
    for (const table of requiredTables) {
      expect(tables).toContain(table);
    }

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
      .all()
      .map((row) => String(row.name));
    expect(indexes.length).toBeGreaterThanOrEqual(16);

    db.prepare(
      `INSERT INTO objects (key, category, name, parent_prefix, size, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run("media/cover.png", "media", "cover.png", "media/", 128, 1, 1);

    const row = db.prepare("SELECT category FROM objects WHERE key = ?").get("media/cover.png") as {
      category: string;
    };
    expect(row.category).toBe("media");

    db.prepare(
      `INSERT INTO usage_monthly (month, class_a_ops, class_b_ops, storage_bytes, files_bytes, media_bytes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run("2026-12", 3, 8, 128, 0, 128, 1);
    const usage = db
      .prepare("SELECT class_a_ops, class_b_ops FROM usage_monthly WHERE month = ?")
      .get("2026-12") as {
      class_a_ops: number;
      class_b_ops: number;
    };
    expect(usage.class_a_ops).toBe(3);
    expect(usage.class_b_ops).toBe(8);
    db.close();
  });
});

it("backfills and reconciles storage counters on an existing instance without touching its usage", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(sql);
    db.exec("INSERT INTO usage_monthly(month,class_a_ops,class_b_ops,updated_at) VALUES('2026-01',32,9,1)");
    db.exec(`INSERT INTO objects(key,category,name,is_folder,size,created_at,updated_at) VALUES
     ('files/a','files','a',0,10,0,0),('media/b','media','b',0,21,0,0),
     ('files/dir/','files','dir',1,0,0,0),('_system/t','system','t',0,88,0,0)`);
    const migration = readFileSync(new URL("../migrations/0008_storage_totals.sql", import.meta.url), "utf8");
    for (let i = 0; i < 2; i++) {
      db.exec(migration);
      expect(db.prepare("SELECT category,count,bytes FROM storage_totals ORDER BY category").all()).toEqual([
        { category: "files", count: 1, bytes: 10 },
        { category: "media", count: 1, bytes: 21 },
      ]);
      expect(db.prepare("SELECT class_a_ops,class_b_ops FROM usage_monthly").get()).toEqual({
        class_a_ops: 32,
        class_b_ops: 9,
      });
      db.exec("UPDATE storage_totals SET bytes=1234");
    }
  } finally {
    db.close();
  }
});
