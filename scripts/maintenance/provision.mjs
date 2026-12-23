import { createHash } from "node:crypto";
import { inventory } from "./cloud.mjs";

export const targetId = (config, account) =>
  createHash("sha256")
    .update(JSON.stringify([account, config]))
    .digest("hex");

export function assertInventory(state, existing) {
  if (state.worker || state.domains.length) throw Error("Worker already exists. Use the upgrade path.");
  if (existing?.bucket) {
    if (!state.bucket || state.bucket.creation_date !== existing.bucket)
      throw Error("Bucket changed since initialization");
  } else if (state.bucket) throw Error("Bucket already exists. Refusing automatic reuse.");
  if (existing?.database) {
    if (state.database?.uuid !== existing.database) throw Error("D1 database changed since initialization");
  } else if (state.database) throw Error("D1 already exists. Refusing automatic reuse.");
}

export async function provision(config, api, existing, save, inspect = inventory) {
  const id = targetId(config, api.account);
  if (existing && existing.id !== id) throw Error("Initialization target does not match saved receipt");
  let state = await inspect(api, config);
  assertInventory(state, existing);
  const record = { ...existing, id };
  if (!record.bucket) {
    api.invoke(["r2", "bucket", "create", config.bucket, "--update-config=false"]);
    state = await inspect(api, config);
    if (!state.bucket?.creation_date)
      throw Error("Cannot verify the new bucket. Inspect resources manually.");
    record.bucket = state.bucket.creation_date;
    save({ ...record });
    assertInventory(state, record);
  }
  if (!record.database) {
    api.invoke(["d1", "create", config.database, "--update-config=false"]);
    state = await inspect(api, config);
    if (!state.database?.uuid) throw Error("Cannot verify the new D1 database. Inspect resources manually.");
    record.database = state.database.uuid;
    assertInventory(state, record);
    save({ ...record });
  }
  return record.database;
}
