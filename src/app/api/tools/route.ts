import { NextResponse } from "next/server";
import { listCachedTools } from "@/server/tool-cache";
import { listServers } from "@/server/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const tools = await listCachedTools();
  const servers = await listServers();
  const byServer = new Map<string, number>();
  for (const tool of tools) {
    byServer.set(tool.serverId, (byServer.get(tool.serverId) ?? 0) + 1);
  }
  return NextResponse.json({
    tools,
    count: tools.length,
    servers: servers.map((server) => ({
      id: server.id,
      slug: server.slug,
      name: server.name,
      status: server.status,
      enabled: server.enabled,
      toolCount: byServer.get(server.id) ?? 0,
    })),
  });
}
