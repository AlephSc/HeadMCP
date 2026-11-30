import { NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { checkRateLimit, rateLimitHeaders } from "./rate-limit";

/** Constant-time-ish comparison to avoid leaking token length/content via timing. */
function safeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0);
  }
  return diff === 0;
}

function bearerToken(request: NextRequest): string {
  const header = request.headers.get("authorization") ?? "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
}

function originAllowed(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const env = getEnv();
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  // Same-origin is always fine: this also covers preview deployments,
  // workers.dev hostnames, and self-hosted reverse proxies.
  const requestHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (requestHost && originHost === requestHost) return true;
  try {
    return originHost === new URL(env.NEXT_PUBLIC_APP_URL).host;
  } catch {
    return false;
  }
}

function unauthorized(message = "Unauthorized"): NextResponse {
  return NextResponse.json({ error: message }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
}

export interface AuthContext {
  actor: string;
}

/**
 * Admin auth for mutating UI/API endpoints.
 * Returns a Response on failure, or null + actor on success.
 */
export function requireAdmin(request: NextRequest): NextResponse | { actor: string } {
  const env = getEnv();
  const expected = env.HEADMCP_ADMIN_TOKEN;

  if (!expected) {
    if (env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Server admin token not configured" }, { status: 503 });
    }
    return { actor: "dev-anon" };
  }

  const token = bearerToken(request);
  if (!token || !safeEqual(token, expected)) return unauthorized();
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }
  return { actor: "admin" };
}

/**
 * MCP transport auth. A dedicated MCP token is preferred, admin token accepted
 * so a single config value can drive both during MVP.
 */
export function requireMcpAuth(request: NextRequest): NextResponse | null {
  const env = getEnv();
  const expected = env.HEADMCP_MCP_TOKEN ?? env.HEADMCP_ADMIN_TOKEN;

  if (!expected) {
    if (env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Server MCP token not configured" }, { status: 503 });
    }
    return null;
  }

  const token = bearerToken(request);
  if (!token || !safeEqual(token, expected)) return unauthorized("Unauthorized MCP client");
  return null;
}

/** Device -> gateway event ingestion auth (per-device token preferred, then shared). */
export function requireDeviceAuth(request: NextRequest): NextResponse | null {
  const env = getEnv();
  const expected = env.HEADMCP_DEVICE_TOKEN ?? env.HEADMCP_MCP_TOKEN ?? env.HEADMCP_ADMIN_TOKEN;
  if (!expected) {
    if (env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Device token not configured" }, { status: 503 });
    }
    return null;
  }
  const token =
    request.headers.get("x-device-token")?.trim() ||
    bearerToken(request);
  if (!token || !safeEqual(token, expected)) return unauthorized("Unauthorized device");
  return null;
}

export function isAuthError(value: NextResponse | { actor: string }): value is NextResponse {
  return value instanceof NextResponse;
}

/**
 * Coarse per-IP guard for mutating endpoints and the MCP transport.
 * Complements the per-server limiter so one client cannot exhaust a Worker.
 */
export async function guardClientRate(
  request: NextRequest,
  bucket: string,
  limit = 120,
  windowSeconds = 60,
): Promise<NextResponse | null> {
  const result = await checkRateLimit(`ip:${bucket}:${clientKey(request)}`, limit, windowSeconds);
  if (result.allowed) return null;
  return NextResponse.json(
    { error: "Too many requests", retryAfterSeconds: result.retryAfterSeconds },
    { status: 429, headers: rateLimitHeaders(result) },
  );
}

export function clientKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return request.headers.get("cf-connecting-ip") ?? "local";
}
