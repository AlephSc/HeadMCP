import { getDb } from "./db";
import type { ToolDescriptor } from "@/types";
import { nowIso, safeJson } from "@/lib/utils";

interface ToolCacheRow {
  server_id: string;
  tool_name: string;
  namespaced_name: string;
  description: string | null;
  input_schema_json: string;
  last_synced_at: string;
  server_slug: string;
}

function rowToDescriptor(row: ToolCacheRow): ToolDescriptor {
  let inputSchema: Record<string, unknown> = { type: "object", properties: {} };
  try {
    inputSchema = JSON.parse(row.input_schema_json) as Record<string, unknown>;
  } catch {
    // keep default empty schema
  }
  return {
    serverId: row.server_id,
    serverSlug: row.server_slug,
    name: row.tool_name,
    namespacedName: row.namespaced_name,
    description: row.description ?? undefined,
    inputSchema,
  };
}

export interface UpsertToolInput {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export async function upsertTools(
  serverId: string,
  serverSlug: string,
  tools: UpsertToolInput[],
): Promise<void> {
  const db = await getDb();
  const now = nowIso();
  await db.run("DELETE FROM tool_cache WHERE server_id = ?", [serverId]);
  for (const tool of tools) {
    await db.run(
      `INSERT INTO tool_cache (server_id, tool_name, namespaced_name, description, input_schema_json, last_synced_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        serverId,
        tool.name,
        `${serverSlug}__${tool.name}`,
        tool.description ?? null,
        safeJson(tool.inputSchema, 20000),
        now,
      ],
    );
  }
}

export async function listCachedTools(serverId?: string): Promise<ToolDescriptor[]> {
  const db = await getDb();
  const rows = serverId
    ? await db.all<ToolCacheRow>(
        `SELECT tc.*, s.slug AS server_slug FROM tool_cache tc
         JOIN servers s ON s.id = tc.server_id
         WHERE tc.server_id = ?
         ORDER BY tc.namespaced_name ASC`,
        [serverId],
      )
    : await db.all<ToolCacheRow>(
        `SELECT tc.*, s.slug AS server_slug FROM tool_cache tc
         JOIN servers s ON s.id = tc.server_id
         WHERE s.enabled = 1
         ORDER BY tc.namespaced_name ASC`,
      );
  return rows.map(rowToDescriptor);
}

export async function findToolByNamespacedName(
  namespacedName: string,
): Promise<ToolDescriptor | null> {
  const db = await getDb();
  const row = await db.get<ToolCacheRow>(
    `SELECT tc.*, s.slug AS server_slug FROM tool_cache tc
     JOIN servers s ON s.id = tc.server_id
     WHERE tc.namespaced_name = ?`,
    [namespacedName],
  );
  return row ? rowToDescriptor(row) : null;
}

export async function deleteToolsForServer(serverId: string): Promise<void> {
  const db = await getDb();
  await db.run("DELETE FROM tool_cache WHERE server_id = ?", [serverId]);
}

export async function countCachedTools(): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM tool_cache tc JOIN servers s ON s.id = tc.server_id WHERE s.enabled = 1",
  );
  return Number(row?.n ?? 0);
}
