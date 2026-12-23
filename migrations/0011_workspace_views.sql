CREATE TABLE IF NOT EXISTS favorites (
  object_key TEXT PRIMARY KEY REFERENCES objects(key) ON DELETE CASCADE,
  starred_at INTEGER NOT NULL
);
-- statement-boundary
CREATE TABLE IF NOT EXISTS share_daily (
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  downloads INTEGER NOT NULL DEFAULT 0,
  last_event INTEGER NOT NULL,
  PRIMARY KEY(share_id, day)
);
-- statement-boundary
CREATE INDEX IF NOT EXISTS idx_share_daily_day ON share_daily(day);
-- statement-boundary
CREATE TRIGGER IF NOT EXISTS share_view_daily AFTER UPDATE OF access_count ON shares
WHEN NEW.access_count > OLD.access_count BEGIN
  INSERT INTO share_daily(share_id,day,views,last_event)
  VALUES(NEW.id,date('now'),NEW.access_count-OLD.access_count,unixepoch())
  ON CONFLICT(share_id,day) DO UPDATE SET views=views+excluded.views,last_event=excluded.last_event;
END;
-- statement-boundary
CREATE TRIGGER IF NOT EXISTS share_download_daily AFTER UPDATE OF download_count ON share_options
WHEN NEW.download_count > OLD.download_count BEGIN
  INSERT INTO share_daily(share_id,day,downloads,last_event)
  VALUES(NEW.share_id,date('now'),NEW.download_count-OLD.download_count,unixepoch())
  ON CONFLICT(share_id,day) DO UPDATE SET downloads=downloads+excluded.downloads,last_event=excluded.last_event;
END;
