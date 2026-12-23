ALTER TABLE upload_sessions ADD COLUMN received_bytes INTEGER NOT NULL DEFAULT 0 CHECK (received_bytes >= 0);
CREATE INDEX idx_objects_children ON objects(parent_prefix, is_folder DESC, key);

-- Serialize changes spanning R2 and D1. An interrupted request cannot hold a lock forever.
CREATE TABLE storage_locks (
  resource TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
