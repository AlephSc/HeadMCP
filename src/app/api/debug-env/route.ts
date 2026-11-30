import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextRequest } from "next/server";
import { isAuthError, requireAdmin } from "@/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = requireAdmin(request);
  if (isAuthError(auth)) return auth;

  const out: Record<string, unknown> = {};
  try {
    const ctx = getCloudflareContext();
    out.hasCtx = Boolean(ctx);
    out.envKeys = Object.keys((ctx?.env as Record<string, unknown>) ?? {});
    const env = (ctx?.env as Record<string, unknown>) ?? {};
    out.shapes = Object.fromEntries(
      Object.entries(env).map(([k, v]) => [
        k,
        `${typeof v}${typeof v === "string" ? `:${(v as string).length}` : ""}`,
      ]),
    );
  } catch (err) {
    out.ctxError = err instanceof Error ? err.message : String(err);
  }
  out.processKeys = Object.keys(process.env).filter((k) => k.startsWith("HEADMCP"));
  out.processShapes = Object.fromEntries(
    Object.keys(process.env)
      .filter((k) => k.startsWith("HEADMCP"))
      .map((k) => [k, `${typeof process.env[k]}:${process.env[k]?.length ?? 0}`]),
  );
  return Response.json(out);
}
