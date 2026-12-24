import { DEFAULT_FILE_MIB, MIB, objectName, type Category } from "../../../shared/src/index";

export class StorageError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    hint: string,
  ) {
    super(hint);
  }
}

export function invalid(hint: string): never {
  throw new StorageError(400, "invalid_key", hint);
}

export function checkName(name: string) {
  if (!name.trim() || name === "." || name === ".." || /[\\/\x00-\x1f\x7f]|\p{Cs}/u.test(name)) {
    invalid("Use a non-empty path segment without slashes, dot segments or control characters.");
  }
}

export function now() {
  return Math.floor(Date.now() / 1000);
}

export function month() {
  return new Date().toISOString().slice(0, 7);
}

export class Storage {
  readonly db: D1Database;
  readonly zones;
  private a = 0;
  private b = 0;

  constructor(readonly env: Env) {
    this.db = env.DB;
    this.zones = { files: env.FILES_PREFIX, media: env.MEDIA_PREFIX, system: env.SYSTEM_PREFIX };
    const roots = Object.values(this.zones);
    if (roots.some((p, i) => !p.endsWith("/") || roots.some((q, j) => i !== j && p.startsWith(q)))) {
      throw new Error("Invalid or overlapping storage prefixes");
    }
  }

  category(key: string, allowRoot = false): Category {
    const zone = (["files", "media"] as const).find((z) => key.startsWith(this.zones[z]));
    if (!zone || new TextEncoder().encode(key).length > 1024) {
      invalid("Use a files/ or media/ key of at most 1024 bytes.");
    }
    if (allowRoot && key === this.zones[zone]) return zone;
    const tail = key.slice(this.zones[zone].length).replace(/\/$/, "");
    tail.split("/").forEach(checkName);
    return zone;
  }

  folder(prefix: string) {
    if (!prefix.endsWith("/")) invalid("Folder prefixes must end in /.");
    return this.category(prefix, true);
  }

  file(key: string) {
    if (key.endsWith("/")) invalid("Provide a file name.");
    return this.category(key);
  }

  private lease(resource: string) {
    const owner = crypto.randomUUID();
    const claim = this.db
      .prepare(
        `INSERT INTO storage_locks VALUES (?, ?, ?)
      ON CONFLICT(resource) DO UPDATE SET owner=excluded.owner, expires_at=excluded.expires_at
      WHERE storage_locks.expires_at <= ?`,
      )
      .bind(resource, owner, now() + 600, now());
    const release = this.db
      .prepare("DELETE FROM storage_locks WHERE resource=? AND owner=?")
      .bind(resource, owner);
    return { claim, release };
  }
  private checkClaim(result: D1Result) {
    if (!result.meta.changes)
      throw new StorageError(409, "busy", "Another write is in progress. Retry shortly.");
  }
  async lock<T>(resource: string, fn: () => Promise<T>): Promise<T> {
    const { claim, release } = this.lease(resource);
    this.checkClaim(await claim.run());
    try {
      return await fn();
    } finally {
      await release.run();
    }
  }

  // Fetch imports before taking the lock. Claim + lookup and commit + release
  // are two atomic D1 calls per file, including non-root overwrites.
  async lockedWrite<T, R>(
    lookup: D1PreparedStatement,
    fn: (rows: R[], commit: (statements: D1PreparedStatement[]) => Promise<void>) => Promise<T>,
  ) {
    const { claim, release } = this.lease("objects");
    const [lock, rows] = await this.db.batch([claim, lookup]);
    this.checkClaim(lock);
    let committed = false;
    try {
      return await fn(rows.results as R[], async (statements) => {
        await this.db.batch([...statements, release]);
        committed = true;
      });
    } finally {
      // Validation failures, failed writes and rolled-back commits still own the lease.
      if (!committed) await release.run();
    }
  }

  // One D1 upsert per request, including successful R2 calls on a later failure.
  async flushUsage() {
    if (!this.a && !this.b) return;
    await this.db
      .prepare(
        `INSERT INTO usage_monthly (month,class_a_ops,class_b_ops,updated_at)
      VALUES (?,?,?,?) ON CONFLICT(month) DO UPDATE SET
      class_a_ops=class_a_ops+excluded.class_a_ops, class_b_ops=class_b_ops+excluded.class_b_ops,
      updated_at=excluded.updated_at`,
      )
      .bind(month(), this.a, this.b, now())
      .run();
  }

  get fileLimit() {
    return (this.env.MAX_FILE_MIB ?? DEFAULT_FILE_MIB) * MIB;
  }
  checkSize(bytes: number) {
    if (bytes > this.fileLimit)
      throw new StorageError(
        413,
        "upload_too_large",
        "文件超过工作台单文件上限 " + this.fileLimit / MIB + " MiB",
      );
  }
  async beginMultipart(key: string, type: string) {
    const upload = await this.env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: type } });
    this.a++;
    return upload;
  }
  async writePart(upload: R2MultipartUpload, partNumber: number, bytes: Uint8Array) {
    const part = await upload.uploadPart(partNumber, bytes);
    this.a++;
    return part;
  }
  async completeMultipart(upload: R2MultipartUpload, parts: R2UploadedPart[]) {
    const object = await upload.complete(parts);
    this.a++;
    return object;
  }
  async get(key: string, range?: R2Range) {
    const obj = await this.env.BUCKET.get(key, range ? { range } : undefined);
    this.b++;
    return obj;
  }

  async head(key: string) {
    const obj = await this.env.BUCKET.head(key);
    this.b++;
    return obj;
  }

  async put(
    key: string,
    body: ReadableStream | Uint8Array | null,
    contentType: string,
    customMetadata?: Record<string, string>,
  ) {
    const obj = await this.env.BUCKET.put(key, body, { httpMetadata: { contentType }, customMetadata });
    this.a++;
    return obj;
  }

  async putNew(key: string, body: Uint8Array, type: string) {
    const obj = await this.env.BUCKET.put(key, body, {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: type },
    });
    if (!obj) throw new StorageError(412, "file_exists", "Object already exists. Prepare a fresh upload.");
    this.a++;
    return obj;
  }

  async putMatching(key: string, body: ReadableStream | Uint8Array, type: string, etag: string) {
    const obj = await this.env.BUCKET.put(key, body, {
      onlyIf: { etagMatches: etag },
      httpMetadata: { contentType: type },
    });
    if (!obj) throw new StorageError(412, "image_changed", "原图已更改，请重新打开。");
    this.a++;
    return obj;
  }

  async copy(from: string, to: string) {
    const source = await this.get(from);
    if (!source) throw new StorageError(409, "missing_source", `Missing R2 data for ${objectName(from)}.`);
    return this.put(to, source.body, source.httpMetadata?.contentType ?? "application/octet-stream");
  }

  async remove(keys: string[]) {
    if (keys.length) await this.env.BUCKET.delete(keys);
  }
}
