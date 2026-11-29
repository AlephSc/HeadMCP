import { getDb } from "./db";
import type { AuthType, McpServerConfig, McpTransport, ServerStatus } from "@/types";
import { nowIso, slugify, uuid } from "@/lib/utils";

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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listServers(): McpServerConfig[] {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM servers ORDER BY created_at DESC").all() as ServerRow[];
  return rows.map(rowToConfig);
}

export function getServer(id: string): McpServerConfig | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM servers WHERE id = ?").get(id) as ServerRow | undefined;
  return row ? rowToConfig(row) : null;
}

export function getServerBySlug(slug: string): McpServerConfig | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM servers WHERE slug = ?").get(slug) as ServerRow | undefined;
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
}

export function createServer(input: CreateServerInput): McpServerConfig {
  const db = getDb();
  const now = nowIso();
  const baseSlug = slugify(input.name);
  let slug = baseSlug;
  for (let i = 2; getServerBySlug(slug); i += 1) slug = `${baseSlug}-${i}`;
  const id = uuid();
  db.prepare(`
    INSERT INTO servers (id, name, slug, base_url, transport, auth_type, auth_header_name, auth_secret, enabled, status, created_at, updated_at)
    VALUES (@id, @name, @slug, @baseUrl, @transport, @authType, @authHeaderName, @authSecret, @enabled, 'unknown', @now, @now)
  `).run({
    id,
    name: input.name.trim(),
    slug,
    baseUrl: input.baseUrl.trim(),
    transport: input.transport,
    authType: input.authType,
    authHeaderName: input.authHeaderName ?? null,
    authSecret: input.authSecret ?? null,
    enabled: input.enabled ? 1 : 0,
    now,
  });
  return getServer(id)!;
}

export function updateServer(id: string, patch: Partial<CreateServerInput>): McpServerConfig | null {
  const existing = getServer(id);
  if (!existing) return null;
  const next = {
    name: patch.name?.trim() ?? existing.name,
    baseUrl: patch.baseUrl?.trim() ?? existing.baseUrl,
    transport: patch.transport ?? existing.transport,
    authType: patch.authType ?? existing.authType,
    authHeaderName: patch.authHeaderName !== undefined ? patch.authHeaderName : existing.authHeaderName,
    authSecret: patch.authSecret !== undefined ? patch.authSecret : existing.authSecret,
    enabled: patch.enabled ?? existing.enabled,
  };
  const db = getDb();
  db.prepare(`
    UPDATE servers SET name=@name, base_url=@baseUrl, transport=@transport, auth_type=@authType,
      auth_header_name=@authHeaderName, auth_secret=@authSecret, enabled=@enabled, updated_at=@updatedAt
    WHERE id=@id
  `).run({
    id,
    name: next.name,
    baseUrl: next.baseUrl,
    transport: next.transport,
    authType: next.authType,
    authHeaderName: next.authHeaderName ?? null,
    authSecret: next.authSecret ?? null,
    enabled: next.enabled ? 1 : 0,
    updatedAt: nowIso(),
  });
  return getServer(id);
}

export function deleteServer(id: string): boolean {
  const db = getDb();
  const info = db.prepare("DELETE FROM servers WHERE id = ?").run(id);
  return info.changes > 0;
}

export function setServerStatus(id: string, status: ServerStatus, lastSeenAt?: string): void {
  const db = getDb();
  db.prepare("UPDATE servers SET status=?, last_seen_at=?, updated_at=? WHERE id=?")
    .run(status, lastSeenAt ?? null, nowIso(), id);
}

export function toPublicServer(server: McpServerConfig) {
  const { authSecret: _secret, ...rest } = server;
  return { ...rest, hasSecret: Boolean(_secret) };
}
