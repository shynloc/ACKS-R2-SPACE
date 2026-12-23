-- The stable public ID is derived from the original random share ID, including existing shares.
CREATE UNIQUE INDEX IF NOT EXISTS idx_page_id ON shares(substr(id,1,20)) WHERE kind='file';
CREATE TABLE IF NOT EXISTS share_pages (
  share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,
  slug TEXT UNIQUE COLLATE NOCASE,
  guidance TEXT NOT NULL DEFAULT ''
);

-- Optional short-lived, derived text only. Never an authorization source.
CREATE TABLE IF NOT EXISTS reader_cache (
  share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL,
  etag TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reader_expiry ON reader_cache(expires_at);
