import { NextRequest, NextResponse } from "next/server";
import { guardClientRate, isAuthError, requireAdmin } from "@/server/auth";
import { discoverAndCache, refreshAllEnabledServers } from "@/server/gateway";
import { getServer } from "@/server/registry";
import { readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (isAuthError(auth)) return auth;

  const rateLimited = await guardClientRate(req, "write", 60);
  if (rateLimited) return rateLimited;

  const read = await readJson(req, undefined, { allowEmpty: true });
  if (!read.ok) return read.response;
  const body = read.value as { serverId?: string };
  try {
    if (body.serverId) {
      const server = await getServer(body.serverId);
      if (!server) return NextResponse.json({ error: "Server not found" }, { status: 404 });
      const tools = await discoverAndCache(server, auth.actor);
      return NextResponse.json({ ok: true, refreshed: 1, tools: tools.length });
    }

    const result = await refreshAllEnabledServers(auth.actor);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
