-- R2 Share Workspace · V1 D1 schema
-- Tables cover PRD §6.4 plus M1 audit trail.
-- PRD names map as: objects_meta → objects, personal_tokens → pats.
-- sessions is required by admin cookie login (PRD §6.3 / §6.4).
-- usage_monthly stores Worker-estimated Class A / Class B operation counts
-- plus storage snapshots for the V1 usage dashboard (LOCKED 2026-12-22).

PRAGMA foreign_keys = ON;

CREATE TABLE objects (
  key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('files', 'media', 'system')),
  name TEXT NOT NULL,
  parent_prefix TEXT NOT NULL DEFAULT '',
  content_type TEXT,
  size INTEGER NOT NULL DEFAULT 0 CHECK (size >= 0),
  etag TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  is_folder INTEGER NOT NULL DEFAULT 0 CHECK (is_folder IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_objects_category_parent ON objects (category, parent_prefix);
CREATE INDEX idx_objects_name ON objects (name);
CREATE INDEX idx_objects_updated_at ON objects (updated_at DESC);
CREATE INDEX idx_objects_parent_prefix ON objects (parent_prefix);

CREATE TABLE shares (
  id TEXT PRIMARY KEY,
  object_key TEXT,
  prefix TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('file', 'folder')),
  password_hash TEXT,
  expires_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled', 'revoked')),
  access_count INTEGER NOT NULL DEFAULT 0 CHECK (access_count >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (
    (kind = 'file' AND object_key IS NOT NULL) OR
    (kind = 'folder' AND prefix IS NOT NULL)
  )
);

CREATE INDEX idx_shares_object_key ON shares (object_key);
CREATE INDEX idx_shares_prefix ON shares (prefix);
CREATE INDEX idx_shares_status_expires ON shares (status, expires_at);
CREATE INDEX idx_shares_created_at ON shares (created_at DESC);

CREATE TABLE oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT,
  client_name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_oauth_clients_created_at ON oauth_clients (created_at DESC);

CREATE TABLE oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL DEFAULT 'S256' CHECK (code_challenge_method = 'S256'),
  scope TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1)),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (client_id) REFERENCES oauth_clients (client_id) ON DELETE CASCADE
);

CREATE INDEX idx_oauth_codes_client_id ON oauth_codes (client_id);
CREATE INDEX idx_oauth_codes_expires_at ON oauth_codes (expires_at);

CREATE TABLE oauth_tokens (
  id TEXT PRIMARY KEY,
  access_token_hash TEXT NOT NULL UNIQUE,
  refresh_token_hash TEXT UNIQUE,
  client_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  access_expires_at INTEGER NOT NULL,
  refresh_expires_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  FOREIGN KEY (client_id) REFERENCES oauth_clients (client_id) ON DELETE CASCADE
);

CREATE INDEX idx_oauth_tokens_client_id ON oauth_tokens (client_id);
CREATE INDEX idx_oauth_tokens_access_expires ON oauth_tokens (access_expires_at);
CREATE INDEX idx_oauth_tokens_revoked ON oauth_tokens (revoked);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))
);

CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

CREATE TABLE pats (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))
);

CREATE INDEX idx_pats_revoked ON pats (revoked);
CREATE INDEX idx_pats_created_at ON pats (created_at DESC);

CREATE TABLE upload_sessions (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('files', 'media')),
  object_key TEXT NOT NULL,
  content_type TEXT,
  total_size INTEGER CHECK (total_size IS NULL OR total_size >= 0),
  chunk_count INTEGER NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'uploading', 'completed', 'aborted')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX idx_upload_sessions_status ON upload_sessions (status);
CREATE INDEX idx_upload_sessions_expires_at ON upload_sessions (expires_at);
CREATE INDEX idx_upload_sessions_object_key ON upload_sessions (object_key);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('owner', 'oauth', 'pat', 'system', 'anonymous')),
  actor_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_audit_logs_created_at ON audit_logs (created_at DESC);
CREATE INDEX idx_audit_logs_action ON audit_logs (action);
CREATE INDEX idx_audit_logs_actor ON audit_logs (actor_type, actor_id);

-- month is UTC calendar month: YYYY-MM
CREATE TABLE usage_monthly (
  month TEXT PRIMARY KEY CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  class_a_ops INTEGER NOT NULL DEFAULT 0 CHECK (class_a_ops >= 0),
  class_b_ops INTEGER NOT NULL DEFAULT 0 CHECK (class_b_ops >= 0),
  storage_bytes INTEGER NOT NULL DEFAULT 0 CHECK (storage_bytes >= 0),
  files_bytes INTEGER NOT NULL DEFAULT 0 CHECK (files_bytes >= 0),
  media_bytes INTEGER NOT NULL DEFAULT 0 CHECK (media_bytes >= 0),
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_usage_monthly_updated_at ON usage_monthly (updated_at DESC);
