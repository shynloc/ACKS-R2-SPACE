-- Web trash is separate from the active object namespace. A record owns one
-- selected root (including its descendants) and private R2 copies.
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('files','media')),
  deleted_at INTEGER NOT NULL,
  count INTEGER NOT NULL CHECK(count BETWEEN 1 AND 40),
  bytes INTEGER NOT NULL CHECK(bytes >= 0),
  entries TEXT NOT NULL CHECK(json_valid(entries))
);
CREATE INDEX IF NOT EXISTS idx_trash_recent ON trash(deleted_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_objects_recent ON objects(parent_prefix, is_folder DESC, updated_at DESC, key);
CREATE INDEX IF NOT EXISTS idx_objects_name ON objects(parent_prefix, is_folder DESC, name COLLATE NOCASE, key);
CREATE INDEX IF NOT EXISTS idx_objects_size ON objects(parent_prefix, is_folder DESC, size DESC, key);
