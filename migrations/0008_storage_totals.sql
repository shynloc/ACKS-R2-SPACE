-- Two live counters for D1-indexed files only. Replay to reconcile an import.
CREATE TABLE IF NOT EXISTS storage_totals (
  category TEXT PRIMARY KEY CHECK(category IN ('files','media')),
  count INTEGER NOT NULL CHECK(count >= 0),
  bytes INTEGER NOT NULL CHECK(bytes >= 0)
);
-- statement-boundary
INSERT OR REPLACE INTO storage_totals(category,count,bytes)
SELECT 'files',count(*),coalesce(sum(size),0) FROM objects WHERE category='files' AND is_folder=0
UNION ALL
SELECT 'media',count(*),coalesce(sum(size),0) FROM objects WHERE category='media' AND is_folder=0;
-- statement-boundary
CREATE TRIGGER IF NOT EXISTS storage_totals_insert AFTER INSERT ON objects
WHEN NEW.is_folder=0 AND NEW.category IN ('files','media')
BEGIN
  UPDATE storage_totals SET count=count+1, bytes=bytes+NEW.size WHERE category=NEW.category;
END;
-- statement-boundary
CREATE TRIGGER IF NOT EXISTS storage_totals_delete AFTER DELETE ON objects
WHEN OLD.is_folder=0 AND OLD.category IN ('files','media')
BEGIN
  UPDATE storage_totals SET count=count-1, bytes=bytes-OLD.size WHERE category=OLD.category;
END;
-- statement-boundary
CREATE TRIGGER IF NOT EXISTS storage_totals_update AFTER UPDATE OF category,is_folder,size ON objects
WHEN OLD.category<>NEW.category OR OLD.is_folder<>NEW.is_folder OR OLD.size<>NEW.size
BEGIN
  UPDATE storage_totals SET count=count-1, bytes=bytes-OLD.size WHERE category=OLD.category AND OLD.is_folder=0;
  UPDATE storage_totals SET count=count+1, bytes=bytes+NEW.size WHERE category=NEW.category AND NEW.is_folder=0;
END;
