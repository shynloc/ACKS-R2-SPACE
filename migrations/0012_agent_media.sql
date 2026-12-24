-- Temporary grants only. No raw credentials or image bytes.
CREATE TABLE IF NOT EXISTS agent_media_uploads (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  grant_hash TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 20971520),
  expires_at INTEGER NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_agent_media_expiry ON agent_media_uploads(expires_at);

-- A separate, renewable grant for ordered binary video parts, never for finalization.
CREATE TABLE IF NOT EXISTS agent_media_parts (
  session_id TEXT PRIMARY KEY REFERENCES upload_sessions(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  grant_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
