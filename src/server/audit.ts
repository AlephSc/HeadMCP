import { getDb } from "./db";
import { nowIso, safeJson, uuid } from "@/lib/utils";

export type AuditKind =
  | "server.create"
  | "server.update"
  | "server.delete"
  | "server.refresh"
  | "tool.call"
  | "device.event"
  | "status.change";

export type AuditStatus = "ok" | "error" | "pending" | "timeout";

export interface AuditEntry {
  id: string;
  createdAt: string;
  kind: AuditKind;
  actor?: string;
  serverId?: string;
  serverName?: string;
  toolName?: string;
  status?: AuditStatus;
  durationMs?: number;
  request?: unknown;
  response?: unknown;
  errorMessage?: string;
}

interface AuditRow {
  id: string;
  created_at: string;
  kind: AuditKind;
  actor: string | null;
  server_id: string | null;
  server_name: string | null;
  tool_name: string | null;
  status: AuditStatus | null;
  duration_ms: number | null;
  request_json: string | null;
  response_json: string | null;
  error_message: string | null;
}

export interface RecordAuditInput {
  kind: AuditKind;
  actor?: string;
  serverId?: string;
  serverName?: string;
  toolName?: string;
  status?: AuditStatus;
  durationMs?: number;
  request?: unknown;
  response?: unknown;
  errorMessage?: string;
}

/** Keeps the audit table bounded without needing a cron trigger. */
export async function pruneAuditLog(retentionDays = 30): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const res = await db.run("DELETE FROM audit_log WHERE created_at < ?", [cutoff]);
  return res.changes;
}

export async function recordAudit(input: RecordAuditInput): Promise<AuditEntry> {
  // Opportunistic retention (sampled) so the table cannot grow unbounded.
  if (Math.random() < 0.02) {
    await pruneAuditLog().catch(() => 0);
  }
  const db = await getDb();
  const entry: AuditEntry = {
    id: uuid(),
    createdAt: nowIso(),
    kind: input.kind,
    actor: input.actor,
    serverId: input.serverId,
    serverName: input.serverName,
    toolName: input.toolName,
    status: input.status,
    durationMs: input.durationMs,
    request: input.request,
    response: input.response,
    errorMessage: input.errorMessage,
  };
  await db.run(
    `INSERT INTO audit_log
      (id, created_at, kind, actor, server_id, server_name, tool_name, status, duration_ms,
       request_json, response_json, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.createdAt,
      entry.kind,
      input.actor ?? null,
      input.serverId ?? null,
      input.serverName ?? null,
      input.toolName ?? null,
      input.status ?? null,
      input.durationMs ?? null,
      input.request === undefined ? null : safeJson(input.request, 4000),
      input.response === undefined ? null : safeJson(input.response, 4000),
      input.errorMessage ?? null,
    ],
  );
  return entry;
}

function rowToEntry(row: AuditRow): AuditEntry {
  return {
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    actor: row.actor ?? undefined,
    serverId: row.server_id ?? undefined,
    serverName: row.server_name ?? undefined,
    toolName: row.tool_name ?? undefined,
    status: row.status ?? undefined,
    durationMs: row.duration_ms ?? undefined,
    request: row.request_json ? safeParse(row.request_json) : undefined,
    response: row.response_json ? safeParse(row.response_json) : undefined,
    errorMessage: row.error_message ?? undefined,
  };
}

function safeParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export interface ListAuditOptions {
  limit?: number;
  /** ISO timestamp cursor: only entries strictly newer than this. */
  after?: string;
  serverId?: string;
}

export async function listAuditLogs(options: ListAuditOptions = {}): Promise<AuditEntry[]> {
  const db = await getDb();
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const after = options.after ?? null;
  const serverId = options.serverId ?? null;

  const rows = await db.all<AuditRow>(
    `SELECT * FROM audit_log
     WHERE (? IS NULL OR created_at > ?)
       AND (? IS NULL OR server_id = ?)
     ORDER BY created_at DESC, id DESC
     LIMIT ?`,
    [after, after, serverId, serverId, limit],
  );
  return rows.map(rowToEntry);
}

export interface AuditCursor {
  createdAt: string;
  id: string;
}

export async function listRecentEvents(
  cursor: AuditCursor | null,
  limit = 60,
): Promise<AuditEntry[]> {
  const db = await getDb();
  const rows = cursor
    ? await db.all<AuditRow>(
        `SELECT * FROM audit_log
         WHERE created_at > ? OR (created_at = ? AND id > ?)
         ORDER BY created_at ASC, id ASC LIMIT ?`,
        [cursor.createdAt, cursor.createdAt, cursor.id, limit],
      )
    : await db.all<AuditRow>(
        `SELECT * FROM audit_log ORDER BY created_at DESC, id DESC LIMIT ?`,
        [limit],
      );
  return rows.map(rowToEntry);
}

export async function countAuditLogs(): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log");
  return Number(row?.n ?? 0);
}
