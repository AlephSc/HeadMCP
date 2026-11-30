import { beforeEach, describe, expect, it } from "vitest";
import { checkRateLimit, resetRateLimits } from "@/server/rate-limit";

describe("rate limiter", () => {
  beforeEach(resetRateLimits);

  it("allows requests up to the limit, then blocks", async () => {
    const first = await checkRateLimit("server:test", 2);
    const second = await checkRateLimit("server:test", 2);
    const third = await checkRateLimit("server:test", 2);

    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(1);
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("treats a zero limit as unlimited", async () => {
    for (let i = 0; i < 5; i += 1) {
      const result = await checkRateLimit("server:off", 0);
      expect(result.allowed).toBe(true);
    }
  });

  it("keeps separate buckets per key", async () => {
    await checkRateLimit("a", 1);
    const other = await checkRateLimit("b", 1);
    expect(other.allowed).toBe(true);
    const blocked = await checkRateLimit("a", 1);
    expect(blocked.allowed).toBe(false);
  });
});
