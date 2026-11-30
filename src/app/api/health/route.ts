import { NextResponse } from "next/server";
import { getDb, getResolvedDriver } from "@/server/db";
import { countServers } from "@/server/registry";
import { countCachedTools } from "@/server/tool-cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const started = Date.now();
  try {
    const db = await getDb();
    const ping = await db.get<{ ok: number }>("SELECT 1 AS ok");
    const [servers, tools] = await Promise.all([countServers(), countCachedTools()]);
    return NextResponse.json(
      {
        ok: ping?.ok === 1,
        service: "headmcp",
        status: "healthy",
        driver: getResolvedDriver() ?? db.driver,
        servers,
        tools,
        latencyMs: Date.now() - started,
        timestamp: new Date().toISOString(),
      },
      { status: 200 },
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        service: "headmcp",
        status: "unhealthy",
        error: err instanceof Error ? err.message : String(err),
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }
}
