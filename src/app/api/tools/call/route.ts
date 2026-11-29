import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/server/auth";
import { proxyToolCallByServerId } from "@/server/gateway";
import { findToolByNamespacedName } from "@/server/tool-cache";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  namespacedName: z.string().min(1),
  arguments: z.record(z.unknown()).default({}),
});

export async function POST(req: NextRequest) {
  const authError = requireAdmin(req);
  if (authError) return authError;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const tool = findToolByNamespacedName(parsed.data.namespacedName);
  if (!tool) {
    return NextResponse.json({ error: "Tool not found in cache. Refresh server tools first." }, { status: 404 });
  }

  const started = Date.now();
  try {
    const result = await proxyToolCallByServerId(tool.serverId, tool.name, parsed.data.arguments);
    return NextResponse.json({
      ok: true,
      tool: parsed.data.namespacedName,
      durationMs: Date.now() - started,
      result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { ok: false, tool: parsed.data.namespacedName, durationMs: Date.now() - started, error: message },
      { status: 502 },
    );
  }
}
