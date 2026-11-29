import { NextResponse } from "next/server";
import { listCachedTools } from "@/server/tool-cache";
import { listServers } from "@/server/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const tools = listCachedTools();
  const servers = listServers();
  const byServer: Record<string, typeof tools> = {};
  for (const t of tools) {
    (byServer[t.serverId] ??= []).push(t);
  }
  return NextResponse.json({
    tools,
    count: tools.length,
    servers: servers.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      status: s.status,
      enabled: s.enabled,
      toolCount: (byServer[s.id] ?? []).length,
    })),
  });
}
