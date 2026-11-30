-- HeadMCP schema (SQLite / D1 compatible)
-- Applied automatically at runtime by src/server/db.ts (idempotent).
-- Kept here so `wrangler d1 execute headmcp --remote --file=db/schema.sql`
-- can pre-create it before the first request.

CREATE TABLE IF NOT EXISTS servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  base_url TEXT NOT NULL,
  transport TEXT NOT NULL CHECK (transport IN ('streamable-http','sse')),
  auth_type TEXT NOT NULL CHECK (auth_type IN ('bearer','none','header')),
  auth_header_name TEXT,
  auth_secret TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('online','offline','error','unknown')),
  last_seen_at TEXT,
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_cache (
  server_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  namespaced_name TEXT NOT NULL,
  description TEXT,
  input_schema_json TEXT NOT NULL,
  last_synced_at TEXT NOT NULL,
  PRIMARY KEY (server_id, tool_name),
  FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tool_cache_namespaced ON tool_cache(namespaced_name);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT,
  server_id TEXT,
  server_name TEXT,
  tool_name TEXT,
  status TEXT,
  duration_ms INTEGER,
  request_json TEXT,
  response_json TEXT,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_server ON audit_log(server_id, created_at);

CREATE TABLE IF NOT EXISTS device_events (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  server_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_device_events_created ON device_events(created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
