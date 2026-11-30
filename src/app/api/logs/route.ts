import { NextRequest, NextResponse } from "next/server";
import { isAuthError, requireAdmin } from "@/server/auth";
import { listAuditLogs } from "@/server/audit";
import { logsQuerySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (isAuthError(auth)) return auth;

  const url = new URL(req.url);
  const parsed = logsQuerySchema.safeParse({
    limit: url.searchParams.get("limit") ?? undefined,
    after: url.searchParams.get("after") ?? undefined,
    serverId: url.searchParams.get("serverId") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query", issues: parsed.error.flatten() }, { status: 400 });
  }

  const logs = await listAuditLogs({
    limit: parsed.data.limit ?? 50,
    after: parsed.data.after,
    serverId: parsed.data.serverId,
  });
  return NextResponse.json({ logs, count: logs.length });
}
