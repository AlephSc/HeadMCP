import { getDb } from "./db";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Epoch seconds when the current window resets. */
  resetAt: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window rate limiter backed by the database so it works across
 * stateless Worker isolates (an in-memory counter would reset per request).
 *
 * A `limit` of 0 disables limiting for that key.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds = 60,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  if (!limit || limit <= 0) {
    return {
      allowed: true,
      limit: 0,
      remaining: Number.POSITIVE_INFINITY,
      resetAt: Math.ceil((now + windowMs) / 1000),
      retryAfterSeconds: 0,
    };
  }

  const windowStart = Math.floor(now / windowMs) * windowMs;
  const db = await getDb();

  // Upsert + RETURNING keeps the increment atomic inside one statement.
  const rows = await db.all<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start
                    THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
    [key, windowStart],
  );

  const count = Number(rows[0]?.count ?? 1);
  const resetAt = Math.ceil((windowStart + windowMs) / 1000);
  const allowed = count <= limit;
  return {
    allowed,
    limit,
    remaining: Math.max(limit - count, 0),
    resetAt,
    retryAfterSeconds: allowed ? 0 : Math.max(resetAt - Math.ceil(now / 1000), 1),
  };
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": Number.isFinite(result.remaining) ? String(result.remaining) : "unlimited",
    "X-RateLimit-Reset": String(result.resetAt),
  };
  if (!result.allowed) headers["Retry-After"] = String(result.retryAfterSeconds);
  return headers;
}

/** Test helper: clear limiter state. */
export async function resetRateLimits(): Promise<void> {
  const db = await getDb();
  await db.run("DELETE FROM rate_limits");
}
