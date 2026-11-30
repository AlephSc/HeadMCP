import { NextRequest, NextResponse } from "next/server";
import { isAuthError, requireAdmin } from "@/server/auth";
import { callToolByServerId } from "@/server/gateway";
import { findToolByNamespacedName } from "@/server/tool-cache";
import { toolCallSchema } from "@/lib/validation";
import { readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (isAuthError(auth)) return auth;

  const read = await readJson(req, undefined, { allowEmpty: true });
  if (!read.ok) return read.response;
  const parsed = toolCallSchema.safeParse(read.value);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const tool = await findToolByNamespacedName(parsed.data.namespacedName);
  if (!tool) {
    return NextResponse.json(
      { ok: false, error: "Tool not found in cache. Refresh server tools first." },
      { status: 404 },
    );
  }

  try {
    const outcome = await callToolByServerId(tool.serverId, tool.name, parsed.data.arguments, auth.actor);
    const toolFailed = Boolean((outcome.result as { isError?: boolean } | null)?.isError);
    return NextResponse.json({
      ok: !toolFailed,
      tool: parsed.data.namespacedName,
      durationMs: outcome.durationMs,
      result: outcome.result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const retryAfter = (err as { retryAfterSeconds?: number }).retryAfterSeconds;
    if (retryAfter) {
      return NextResponse.json(
        { ok: false, tool: parsed.data.namespacedName, error: message },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      );
    }
    return NextResponse.json(
      { ok: false, tool: parsed.data.namespacedName, error: message },
      { status: 502 },
    );
  }
}
