import { describe, expect, it } from "vitest";
import {
  deviceEventSchema,
  serverCreateSchema,
  serverUpdateSchema,
  toolCallSchema,
} from "@/lib/validation";

describe("serverCreateSchema", () => {
  it("accepts a minimal streamable-http server", () => {
    const parsed = serverCreateSchema.safeParse({
      name: "Demo",
      baseUrl: "https://example.com/mcp",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.transport).toBe("streamable-http");
      expect(parsed.data.authType).toBe("none");
      expect(parsed.data.enabled).toBe(true);
    }
  });

  it("requires a secret for bearer auth", () => {
    const parsed = serverCreateSchema.safeParse({
      name: "Demo",
      baseUrl: "https://example.com/mcp",
      authType: "bearer",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((issue) => issue.path.includes("authSecret"))).toBe(true);
    }
  });

  it("requires header name and secret for header auth", () => {
    const missingHeader = serverCreateSchema.safeParse({
      name: "Demo",
      baseUrl: "https://example.com/mcp",
      authType: "header",
      authSecret: "abc",
    });
    expect(missingHeader.success).toBe(false);

    const full = serverCreateSchema.safeParse({
      name: "Demo",
      baseUrl: "https://example.com/mcp",
      authType: "header",
      authHeaderName: "X-Api-Key",
      authSecret: "abc",
    });
    expect(full.success).toBe(true);
  });

  it("rejects invalid urls and unknown transports", () => {
    expect(serverCreateSchema.safeParse({ name: "X", baseUrl: "not-a-url" }).success).toBe(false);
    expect(
      serverCreateSchema.safeParse({
        name: "X",
        baseUrl: "https://example.com/mcp",
        transport: "stdio",
      }).success,
    ).toBe(false);
  });
});

describe("serverUpdateSchema", () => {
  it("allows partial updates", () => {
    expect(serverUpdateSchema.safeParse({}).success).toBe(true);
    expect(serverUpdateSchema.safeParse({ enabled: false }).success).toBe(true);
  });
});

describe("toolCallSchema", () => {
  it("defaults arguments to an empty object", () => {
    const parsed = toolCallSchema.safeParse({ namespacedName: "demo__echo" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.arguments).toEqual({});
  });
});

describe("deviceEventSchema", () => {
  it("defaults the event kind while requiring a server reference", () => {
    const parsed = deviceEventSchema.safeParse({ serverSlug: "demo", payload: { on: true } });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.kind).toBe("state");
    expect(deviceEventSchema.safeParse({ kind: "state" }).success).toBe(true);
  });
});
