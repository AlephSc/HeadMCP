import type { AppEnv } from "@/lib/env";
import { getEnv } from "@/lib/env";

export type SqlParam = string | number | null;
export type SqlRow = Record<string, unknown>;

/**
 * Minimal async SQL surface shared by the two drivers:
 * - `sqlite` (node:sqlite, local dev / self-host / tests)
 * - `d1` (Cloudflare D1, production Worker)
 *
 * Everything is async so both drivers can serve the same repositories.
 */
export interface SqlClient {
  readonly driver: "sqlite" | "d1";
  all<T = SqlRow>(sql: string, params?: SqlParam[]): Promise<T[]>;
  get<T = SqlRow>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
}

/* ------------------------------------------------------------------ schema */

const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS servers (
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
  )`,
  `CREATE TABLE IF NOT EXISTS tool_cache (
    server_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    namespaced_name TEXT NOT NULL,
    description TEXT,
    input_schema_json TEXT NOT NULL,
    last_synced_at TEXT NOT NULL,
    PRIMARY KEY (server_id, tool_name),
    FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tool_cache_namespaced ON tool_cache(namespaced_name)`,
  `CREATE TABLE IF NOT EXISTS audit_log (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_server ON audit_log(server_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS device_events (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    server_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload_json TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_device_events_created ON device_events(created_at)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  )`,
];

/* ------------------------------------------------------------- sqlite driver */

interface NodeStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes: number };
}
interface NodeDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeStatement;
  close(): void;
}

function createSqliteClient(env: AppEnv): SqlClient {
  // `node:sqlite` is a Node builtin, so no native module needs bundling for the
  // Worker build (the D1 path never executes this branch there).
  let dbPromise: Promise<NodeDatabase> | null = null;

  async function open(): Promise<NodeDatabase> {
    if (!dbPromise) {
      dbPromise = (async () => {
        const { DatabaseSync } = (await import("node:sqlite")) as unknown as {
          DatabaseSync: new (path: string) => NodeDatabase;
        };
        const fs = await import("node:fs");
        const path = await import("node:path");
        const dbPath = path.isAbsolute(env.HEADMCP_DB_PATH)
          ? env.HEADMCP_DB_PATH
          : path.join(/*turbopackIgnore: true*/ process.cwd(), env.HEADMCP_DB_PATH);
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        const database = new DatabaseSync(dbPath);
        database.exec("PRAGMA journal_mode = WAL");
        database.exec("PRAGMA foreign_keys = ON");
        return database;
      })();
    }
    return dbPromise;
  }

  return {
    driver: "sqlite",
    async all<T>(sql: string, params: SqlParam[] = []) {
      const db = await open();
      return db.prepare(sql).all(...params) as T[];
    },
    async get<T>(sql: string, params: SqlParam[] = []) {
      const db = await open();
      return db.prepare(sql).get(...params) as T | undefined;
    },
    async run(sql: string, params: SqlParam[] = []) {
      const db = await open();
      const info = db.prepare(sql).run(...params);
      return { changes: Number(info.changes ?? 0) };
    },
    async exec(sql: string) {
      const db = await open();
      db.exec(sql);
    },
  };
}

/* ----------------------------------------------------------------- d1 driver */

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = SqlRow>(): Promise<{ results?: T[]; meta?: { changes?: number } }>;
  first<T = SqlRow>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}
interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatement;
  exec(query: string): Promise<unknown>;
}

function createD1Client(database: D1DatabaseLike): SqlClient {
  return {
    driver: "d1",
    async all<T>(sql: string, params: SqlParam[] = []) {
      const stmt = params.length ? database.prepare(sql).bind(...params) : database.prepare(sql);
      const res = await stmt.all<T>();
      return res.results ?? [];
    },
    async get<T>(sql: string, params: SqlParam[] = []) {
      const stmt = params.length ? database.prepare(sql).bind(...params) : database.prepare(sql);
      const row = await stmt.first<T>();
      return row ?? undefined;
    },
    async run(sql: string, params: SqlParam[] = []) {
      const stmt = params.length ? database.prepare(sql).bind(...params) : database.prepare(sql);
      const res = await stmt.run();
      return { changes: Number(res.meta?.changes ?? 0) };
    },
    async exec(sql: string) {
      await database.exec(sql);
    },
  };
}

/* ---------------------------------------------------------------- resolution */

let cachedClient: Promise<SqlClient> | null = null;
let resolvedDriver: "sqlite" | "d1" | null = null;

async function detectD1(): Promise<SqlClient | null> {
  try {
    const mod = (await import("@opennextjs/cloudflare")) as {
      getCloudflareContext?: (opts?: { async?: boolean }) => { env?: Record<string, unknown> };
    };
    const ctx = mod.getCloudflareContext?.() ?? null;
    const binding = ctx?.env?.DB as D1DatabaseLike | undefined;
    if (binding && typeof binding.prepare === "function") {
      return createD1Client(binding);
    }
  } catch {
    // Not running inside a Cloudflare context (plain Node, tests, next dev).
  }
  return null;
}

export async function getDb(): Promise<SqlClient> {
  if (cachedClient) return cachedClient;
  cachedClient = (async () => {
    const env = getEnv();
    if (env.HEADMCP_DRIVER !== "sqlite") {
      const d1 = await detectD1();
      if (d1) {
        resolvedDriver = "d1";
        await migrate(d1);
        return d1;
      }
    }
    resolvedDriver = "sqlite";
    const sqlite = createSqliteClient(env);
    await migrate(sqlite);
    return sqlite;
  })();
  return cachedClient;
}

export function getResolvedDriver(): "sqlite" | "d1" | null {
  return resolvedDriver;
}

async function migrate(db: SqlClient): Promise<void> {
  const apply = async (statement: string) => {
    // D1 `exec()` splits statements by newline, which breaks multi-line DDL.
    if (db.driver === "d1") await db.run(statement);
    else await db.exec(statement);
  };
  for (const statement of MIGRATIONS) {
    await apply(statement);
  }
  if (db.driver === "sqlite") {
    // Column upgrades for databases created by the earlier MVP schema.
    const columns = await db.all<{ name: string }>("PRAGMA table_info(servers)");
    const names = new Set(columns.map((c) => c.name));
    if (!names.has("timeout_ms")) await db.exec("ALTER TABLE servers ADD COLUMN timeout_ms INTEGER NOT NULL DEFAULT 30000");
    if (!names.has("rate_limit_per_min")) await db.exec("ALTER TABLE servers ADD COLUMN rate_limit_per_min INTEGER NOT NULL DEFAULT 0");
  }
}

/** Test helper: forget the cached connection (used between test suites). */
export async function resetDbForTests(): Promise<void> {
  if (cachedClient) {
    try {
      const client = await cachedClient;
      if (client.driver === "sqlite") {
        await client.exec("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => {});
      }
    } catch {
      // ignore
    }
  }
  cachedClient = null;
  resolvedDriver = null;
}

export function closeDb(): void {
  cachedClient = null;
  resolvedDriver = null;
}
