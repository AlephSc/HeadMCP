import { NextResponse } from "next/server";
import { requireAdmin } from "@/server/auth";
import { NextRequest } from "next/server";
import { discoverAndCache, refreshAllEnabledServers } from "@/server/gateway";
import { getServer } from "@/server/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const authError = requireAdmin(req);
  if (authError) return authError;

  const body = (await req.json().catch(() => ({}))) as { serverId?: string };
  try {
    if (body.serverId) {
      const server = getServer(body.serverId);
      if (!server) {
        return NextResponse.json({ error: "Server not found" }, { status: 404 });
      }
      const tools = await discoverAndCache(server);
      return NextResponse.json({ ok: true, refreshed: 1, tools: tools.length });
    }

    const result = await refreshAllEnabledServers();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
