CREATE TABLE login_attempts (
  source TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_login_expiry ON login_attempts(expires_at);

CREATE TABLE instance_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('manual','cli')),
  verified_at INTEGER NOT NULL
);
