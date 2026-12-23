-- M5 sessions have no matching row and keep using their original chunk format.
CREATE TABLE IF NOT EXISTS r2_multipart (
  session_id TEXT PRIMARY KEY REFERENCES upload_sessions(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  transport TEXT NOT NULL CHECK(transport IN ('binary','base64')),
  part_bytes INTEGER NOT NULL,
  chunk_bytes INTEGER NOT NULL,
  parts TEXT NOT NULL DEFAULT '[]'
);
