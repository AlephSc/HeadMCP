import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { getEnv } from "@/lib/env";

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;
  const env = getEnv();
  const dbPath = path.isAbsolute(env.HEADMCP_DB_PATH)
    ? env.HEADMCP_DB_PATH
    : path.join(process.cwd(), env.HEADMCP_DB_PATH);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(database: Database.Database): void {
  database.exec(`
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

    CREATE TABLE IF NOT EXISTS command_logs (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','ok','error','timeout')),
      duration_ms INTEGER,
      request_json TEXT,
      response_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_command_logs_created ON command_logs(created_at DESC);
  `);
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
