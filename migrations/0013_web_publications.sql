-- Publications deliberately outlive edits to source files.
CREATE TABLE IF NOT EXISTS web_publications (
 id TEXT PRIMARY KEY,
 source TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('interactive','download')),
 current TEXT NOT NULL,
 password_hash TEXT,
 expires_at INTEGER,
 active INTEGER NOT NULL DEFAULT 1,
 revision INTEGER NOT NULL DEFAULT 1,
 updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS web_versions (
 project TEXT NOT NULL REFERENCES web_publications(id) ON DELETE CASCADE,
 version TEXT NOT NULL,
 created INTEGER NOT NULL,
 entry TEXT NOT NULL,
 manifest TEXT NOT NULL,
 origins TEXT NOT NULL,
 PRIMARY KEY(project,version)
);
CREATE INDEX IF NOT EXISTS web_recent ON web_publications(updated DESC);
