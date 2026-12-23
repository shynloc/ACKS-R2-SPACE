-- Only shares issued by M3 have an options row. Do not publish legacy IDs.
-- Keeping new fields here makes this additive migration safe to replay.
CREATE TABLE IF NOT EXISTS share_options (
  share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,
  allow_download INTEGER NOT NULL DEFAULT 1 CHECK (allow_download IN (0, 1)),
  download_count INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  note TEXT NOT NULL DEFAULT '',
  unlock_version TEXT NOT NULL
);
