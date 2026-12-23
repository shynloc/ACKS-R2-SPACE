-- A folder grants only the files chosen at creation. Deleting an object
-- removes its membership even if the same path is reused later.
CREATE TABLE IF NOT EXISTS share_members (
  id TEXT PRIMARY KEY,
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL REFERENCES objects(key) ON DELETE CASCADE,
  UNIQUE(share_id,object_key)
);
CREATE INDEX IF NOT EXISTS idx_share_members_object ON share_members(object_key);

-- Only used by opt-in, separate-origin HTML preview. No existing data changes.
CREATE TABLE IF NOT EXISTS preview_grants (
  token_hash TEXT PRIMARY KEY,
  object_key TEXT NOT NULL,
  etag TEXT NOT NULL,
  session_hash TEXT REFERENCES sessions(id_hash) ON DELETE CASCADE,
  share_id TEXT REFERENCES shares(id) ON DELETE CASCADE,
  unlock_version TEXT,
  member_id TEXT REFERENCES share_members(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  CHECK ((session_hash IS NULL) <> (share_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_preview_grants_expires ON preview_grants(expires_at);
