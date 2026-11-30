import { getDb } from "./db";
import { openSecret, sealSecret } from "./crypto";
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

async function rowToConfig(row: ServerRow): Promise<McpServerConfig> {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    baseUrl: row.base_url,
    transport: row.transport,
    authType: row.auth_type,
    authHeaderName: row.auth_header_name ?? undefined,
    authSecret: (await openSecret(row.auth_secret)) ?? undefined,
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
  return Promise.all(rows.map(rowToConfig));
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
  const id = uuid();
  const sealed = await sealSecret(input.authSecret);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    // Concurrent inserts can race on the unique slug; retry with a suffix.
    const slug = await nextAvailableSlug(baseSlug, attempt);
    try {
      await db.run(
        `INSERT INTO servers
          (id, name, slug, base_url, transport, auth_type, auth_header_name, auth_secret,
           enabled, status, timeout_ms, rate_limit_per_min, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?, ?, ?)`,
        [
          attempt === 0 ? id : uuid(),
          input.name.trim(),
          slug,
          input.baseUrl.trim(),
          input.transport,
          input.authType,
          input.authHeaderName ?? null,
          sealed,
          input.enabled ? 1 : 0,
          input.timeoutMs ?? 30000,
          input.rateLimitPerMin ?? 0,
          now,
          now,
        ],
      );
      const created = await getServerBySlug(slug);
      if (created) return created;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isUnique = /unique|constraint/i.test(message);
      if (!isUnique || attempt === 4) {
        // Do not leak storage internals to the client.
        throw new Error(isUnique ? "Server name already exists" : "Failed to store server");
      }
    }
  }
  throw new Error("Failed to store server");
}

async function nextAvailableSlug(baseSlug: string, attempt: number): Promise<string> {
  // `headmcp` is the gateway's own tool prefix, so shift it once.
  const root = RESERVED_SLUGS.has(baseSlug) ? `${baseSlug}-server` : baseSlug;
  if (attempt === 0 && !(await getServerBySlug(root))) return root;
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${root}-${i}`;
    if (!(await getServerBySlug(candidate))) return candidate;
  }
  return `${root}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function updateServer(
  id: string,
  patch: Partial<CreateServerInput>,
): Promise<McpServerConfig | null> {
  const existing = await getServer(id);
  if (!existing) return null;
  const nextSecret =
    patch.authSecret !== undefined && patch.authSecret !== ""
      ? await sealSecret(patch.authSecret)
      : (await getStoredSecret(id));
  const next = {
    name: patch.name?.trim() ?? existing.name,
    baseUrl: patch.baseUrl?.trim() ?? existing.baseUrl,
    transport: patch.transport ?? existing.transport,
    authType: patch.authType ?? existing.authType,
    authHeaderName: patch.authHeaderName !== undefined ? patch.authHeaderName : existing.authHeaderName,
    enabled: patch.enabled ?? existing.enabled,
    timeoutMs: patch.timeoutMs ?? existing.timeoutMs ?? 30000,
    rateLimitPerMin: patch.rateLimitPerMin ?? existing.rateLimitPerMin ?? 0,
  };
  const db = await getDb();
  try {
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
        nextSecret,
        next.enabled ? 1 : 0,
        next.timeoutMs,
        next.rateLimitPerMin,
        nowIso(),
        id,
      ],
    );
  } catch {
    throw new Error("Failed to update server");
  }
  return getServer(id);
}

async function getStoredSecret(id: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.get<{ auth_secret: string | null }>("SELECT auth_secret FROM servers WHERE id = ?", [id]);
  return row?.auth_secret ?? null;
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

/** Slugs are stable identifiers; expose them but keep the raw secret server-side. */
export function toPublicServer(server: McpServerConfig) {
  const { authSecret: _secret, ...rest } = server;
  return { ...rest, hasSecret: Boolean(_secret) };
}
