-- Only browser uploads which opt in receive a manifest. No local file paths,
-- cookies, or file contents. Cleared on completion, cancellation or expiry.
CREATE TABLE IF NOT EXISTS upload_manifests (
  session_id TEXT PRIMARY KEY REFERENCES r2_multipart(session_id) ON DELETE CASCADE,
  hashes TEXT NOT NULL CHECK (json_valid(hashes))
);
