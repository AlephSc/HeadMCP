import { getDb } from "./db";
import type { AuthType, McpServerConfig, McpTransport, ServerStatus } from "@/types";
import { nowIso, slugify, uuid } from "@/lib/utils";

export const RESERVED_SLUGS = new Set(["headmcp"]);

interface ServerRow {
  id: string;
  name: string;
  slug: string;
  base_url: string;
  transport: McpTransport;
  auth_type: AuthType;
  auth_header_name: string | null;
  auth_secret: string | null;
  enabled: number;
  status: ServerStatus;
  last_seen_at: string | null;
  timeout_ms: number;
  rate_limit_per_min: number;
  created_at: string;
  updated_at: string;
}

function rowToConfig(row: ServerRow): McpServerConfig {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    baseUrl: row.base_url,
    transport: row.transport,
    authType: row.auth_type,
    authHeaderName: row.auth_header_name ?? undefined,
    authSecret: row.auth_secret ?? undefined,
    enabled: row.enabled === 1,
    status: row.status,
    lastSeenAt: row.last_seen_at ?? undefined,
    timeoutMs: Number(row.timeout_ms ?? 30000),
    rateLimitPerMin: Number(row.rate_limit_per_min ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listServers(): Promise<McpServerConfig[]> {
  const db = await getDb();
  const rows = await db.all<ServerRow>("SELECT * FROM servers ORDER BY created_at DESC");
  return rows.map(rowToConfig);
}

export async function getServer(id: string): Promise<McpServerConfig | null> {
  const db = await getDb();
  const row = await db.get<ServerRow>("SELECT * FROM servers WHERE id = ?", [id]);
  return row ? rowToConfig(row) : null;
}

export async function getServerBySlug(slug: string): Promise<McpServerConfig | null> {
  const db = await getDb();
  const row = await db.get<ServerRow>("SELECT * FROM servers WHERE slug = ?", [slug]);
  return row ? rowToConfig(row) : null;
}

export interface CreateServerInput {
  name: string;
  baseUrl: string;
  transport: McpTransport;
  authType: AuthType;
  authHeaderName?: string;
  authSecret?: string;
  enabled: boolean;
  timeoutMs?: number;
  rateLimitPerMin?: number;
}

export async function createServer(input: CreateServerInput): Promise<McpServerConfig> {
  const db = await getDb();
  const now = nowIso();
  const baseSlug = slugify(input.name);
  let slug = baseSlug;
  for (let i = 2; (await getServerBySlug(slug)) !== null; i += 1) {
    slug = `${baseSlug}-${i}`;
  }
  if (RESERVED_SLUGS.has(slug)) slug = `${slug}-server`;

  const id = uuid();
  await db.run(
    `INSERT INTO servers
      (id, name, slug, base_url, transport, auth_type, auth_header_name, auth_secret,
       enabled, status, timeout_ms, rate_limit_per_min, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?, ?, ?)`,
    [
      id,
      input.name.trim(),
      slug,
      input.baseUrl.trim(),
      input.transport,
      input.authType,
      input.authHeaderName ?? null,
      input.authSecret ?? null,
      input.enabled ? 1 : 0,
      input.timeoutMs ?? 30000,
      input.rateLimitPerMin ?? 0,
      now,
      now,
    ],
  );
  return (await getServer(id))!;
}

export async function updateServer(
  id: string,
  patch: Partial<CreateServerInput>,
): Promise<McpServerConfig | null> {
  const existing = await getServer(id);
  if (!existing) return null;
  const next = {
    name: patch.name?.trim() ?? existing.name,
    baseUrl: patch.baseUrl?.trim() ?? existing.baseUrl,
    transport: patch.transport ?? existing.transport,
    authType: patch.authType ?? existing.authType,
    authHeaderName: patch.authHeaderName !== undefined ? patch.authHeaderName : existing.authHeaderName,
    authSecret: patch.authSecret !== undefined && patch.authSecret !== "" ? patch.authSecret : existing.authSecret,
    enabled: patch.enabled ?? existing.enabled,
    timeoutMs: patch.timeoutMs ?? existing.timeoutMs ?? 30000,
    rateLimitPerMin: patch.rateLimitPerMin ?? existing.rateLimitPerMin ?? 0,
  };
  const db = await getDb();
  await db.run(
    `UPDATE servers SET name=?, base_url=?, transport=?, auth_type=?,
       auth_header_name=?, auth_secret=?, enabled=?, timeout_ms=?, rate_limit_per_min=?, updated_at=?
     WHERE id=?`,
    [
      next.name,
      next.baseUrl,
      next.transport,
      next.authType,
      next.authHeaderName ?? null,
      next.authSecret ?? null,
      next.enabled ? 1 : 0,
      next.timeoutMs,
      next.rateLimitPerMin,
      nowIso(),
      id,
    ],
  );
  return getServer(id);
}

export async function deleteServer(id: string): Promise<boolean> {
  const db = await getDb();
  const res = await db.run("DELETE FROM servers WHERE id = ?", [id]);
  return res.changes > 0;
}

export async function setServerStatus(
  id: string,
  status: ServerStatus,
  lastSeenAt?: string,
): Promise<void> {
  const db = await getDb();
  await db.run("UPDATE servers SET status=?, last_seen_at=?, updated_at=? WHERE id=?", [
    status,
    lastSeenAt ?? null,
    nowIso(),
    id,
  ]);
}

export async function countServers(): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM servers");
  return Number(row?.n ?? 0);
}

export function toPublicServer(server: McpServerConfig) {
  const { authSecret: _secret, ...rest } = server;
  return { ...rest, hasSecret: Boolean(_secret) };
}
