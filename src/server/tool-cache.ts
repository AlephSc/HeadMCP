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
}

export function upsertTools(serverId: string, serverSlug: string, tools: Array<{ name: string; description?: string; inputSchema: Record<string, unknown> }>): void {
  const db = getDb();
  const now = nowIso();
  const del = db.prepare("DELETE FROM tool_cache WHERE server_id = ?");
  const ins = db.prepare(`
    INSERT INTO tool_cache (server_id, tool_name, namespaced_name, description, input_schema_json, last_synced_at)
    VALUES (@serverId, @toolName, @namespacedName, @description, @inputSchemaJson, @now)
  `);
  const tx = db.transaction(() => {
    del.run(serverId);
    for (const tool of tools) {
      ins.run({
        serverId,
        toolName: tool.name,
        namespacedName: `${serverSlug}__${tool.name}`,
        description: tool.description ?? null,
        inputSchemaJson: safeJson(tool.inputSchema, 20000),
        now,
      });
    }
  });
  tx();
}

export function listCachedTools(serverId?: string): ToolDescriptor[] {
  const db = getDb();
  const stmt = serverId
    ? db.prepare(`
        SELECT tc.*, s.slug as server_slug FROM tool_cache tc
        JOIN servers s ON s.id = tc.server_id
        WHERE tc.server_id = ?
        ORDER BY tc.namespaced_name ASC
      `)
    : db.prepare(`
        SELECT tc.*, s.slug as server_slug FROM tool_cache tc
        JOIN servers s ON s.id = tc.server_id
        WHERE s.enabled = 1
        ORDER BY tc.namespaced_name ASC
      `);
  const rows = (serverId ? stmt.all(serverId) : stmt.all()) as Array<ToolCacheRow & { server_slug: string }>;
  return rows.map((r) => {
    let inputSchema: Record<string, unknown> = {};
    try { inputSchema = JSON.parse(r.input_schema_json) as Record<string, unknown>; } catch { /* ignore */ }
    return {
      serverId: r.server_id,
      serverSlug: r.server_slug,
      name: r.tool_name,
      namespacedName: r.namespaced_name,
      description: r.description ?? undefined,
      inputSchema,
    };
  });
}

export function findToolByNamespacedName(namespacedName: string): ToolDescriptor | null {
  const db = getDb();
  const row = db.prepare(`
    SELECT tc.*, s.slug as server_slug FROM tool_cache tc
    JOIN servers s ON s.id = tc.server_id
    WHERE tc.namespaced_name = ?
  `).get(namespacedName) as (ToolCacheRow & { server_slug: string }) | undefined;
  if (!row) return null;
  let inputSchema: Record<string, unknown> = {};
  try { inputSchema = JSON.parse(row.input_schema_json) as Record<string, unknown>; } catch { /* ignore */ }
  return {
    serverId: row.server_id,
    serverSlug: row.server_slug,
    name: row.tool_name,
    namespacedName: row.namespaced_name,
    description: row.description ?? undefined,
    inputSchema,
  };
}
