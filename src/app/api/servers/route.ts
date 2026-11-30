import { NextRequest, NextResponse } from "next/server";
import { serverCreateSchema } from "@/lib/validation";
import { guardClientRate, isAuthError, requireAdmin } from "@/server/auth";
import { createServer, listServers, toPublicServer } from "@/server/registry";
import { listCachedTools } from "@/server/tool-cache";
import { recordAudit } from "@/server/audit";
import { readJson } from "@/server/http";
import { effectiveStatus } from "@/server/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const servers = await listServers();
  const tools = await listCachedTools();
  return NextResponse.json({
    servers: servers.map((server) => ({
      ...toPublicServer(server),
      status: effectiveStatus(server),
      toolCount: tools.filter((tool) => tool.serverId === server.id).length,
    })),
  });
}

export async function POST(request: NextRequest) {
  const auth = requireAdmin(request);
  if (isAuthError(auth)) return auth;

  const rateLimited = await guardClientRate(request, "write", 60);
  if (rateLimited) return rateLimited;

  const read = await readJson(request);
  if (!read.ok) return read.response;

  const parsed = serverCreateSchema.safeParse(read.value);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const server = await createServer(parsed.data);
    await recordAudit({
      kind: "server.create",
      actor: auth.actor,
      serverId: server.id,
      serverName: server.name,
      status: "ok",
      request: { slug: server.slug, baseUrl: server.baseUrl, transport: server.transport },
    });
    return NextResponse.json({ server: toPublicServer(server) }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create server";
    const status = /already exists/i.test(message) ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
