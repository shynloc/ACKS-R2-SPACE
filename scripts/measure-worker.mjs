// Test-only entry point, never included in wrangler.jsonc. Collect per-request
// Miniflare counters, without logging SQL, request bodies, tokens or object keys.
import { app } from "../worker/src/index.ts";
function measured(db, metrics) {
  const originals = new WeakMap();
  function record(result) {
    metrics.statements++;
    metrics.read += result.meta.rows_read;
    metrics.written += result.meta.rows_written;
    return result;
  }
  function prepare(stmt) {
    const api = {
      bind(...args) {
        return prepare(stmt.bind(...args));
      },
      async run() {
        metrics.calls++;
        return record(await stmt.run());
      },
      async all() {
        metrics.calls++;
        return record(await stmt.all());
      },
      // first() drops metering metadata. Use all() and project the first
      // returned row so local row measurements are available to the test.
      async first(column) {
        const row = (await api.all()).results[0];
        return row ? (column === undefined ? row : row[column]) : null;
      },
    };
    originals.set(api, stmt);
    return api;
  }
  return {
    prepare(sql) {
      return prepare(db.prepare(sql));
    },
    async batch(statements) {
      metrics.calls++;
      return (await db.batch(statements.map((s) => originals.get(s)))).map(record);
    },
  };
}
export default {
  async fetch(request, env, ctx) {
    const metrics = { calls: 0, statements: 0, read: 0, written: 0 };
    const result = await app.fetch(request, { ...env, DB: measured(env.DB, metrics) }, ctx);
    const response = new Response(result.body, result);
    response.headers.set("X-Test-Usage", JSON.stringify(metrics));
    return response;
  },
};
