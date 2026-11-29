import { NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/lib/env";

export function requireAdmin(request: NextRequest): NextResponse | null {
  const env = getEnv();
  const expected = env.HEADMCP_ADMIN_TOKEN;
  if (!expected) {
    if (env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Server admin token not configured" }, { status: 503 });
    }
    return null; // dev convenience when not configured
  }

  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || token !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Basic CSRF/origin guard for browser-initiated mutating requests
  const origin = request.headers.get("origin");
  if (origin) {
    const appOrigin = new URL(env.NEXT_PUBLIC_APP_URL).origin;
    if (origin !== appOrigin && env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
    }
  }
  return null;
}
