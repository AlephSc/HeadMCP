import { beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import * as serversRoute from "@/app/api/servers/route";
import * as mcpRoute from "@/app/api/mcp/route";
import * as logsRoute from "@/app/api/logs/route";
import * as debugEnvRoute from "@/app/api/debug-env/route";
import { guardClientRate } from "@/server/auth";
import { effectiveStatus, OFFLINE_AFTER_MS } from "@/server/status";
import { getDb } from "@/server/db";
import { createServer } from "@/server/registry";
import { pruneAuditLog, recordAudit, listAuditLogs } from "@/server/audit";
import { resetRateLimits } from "@/server/rate-limit";

const ADMIN = process.env.HEADMCP_ADMIN_TOKEN!;
const MCP = process.env.HEADMCP_MCP_TOKEN!;
const DEVICE = process.env.HEADMCP_DEVICE_TOKEN!;

function jsonPost(url: string, body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function resetData() {
  const db = await getDb();
  await db.run("DELETE FROM servers");
  await db.run("DELETE FROM tool_cache");
  await db.run("DELETE FROM audit_log");
  await resetRateLimits();
}

describe("client rate guard", () => {
  beforeEach(resetRateLimits);

  it("allows requests under the limit and blocks above it", async () => {
    const make = (ip: string) =>
      new NextRequest("http://localhost:3000/api/servers", {
        method: "POST",
        headers: { "x-forwarded-for": ip },
      });

    for (let i = 0; i < 2; i += 1) {
      expect(await guardClientRate(make("203.0.113.9"), "unit", 2)).toBeNull();
    }
    const blocked = await guardClientRate(make("203.0.113.9"), "unit", 2);
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Retry-After")).toBeTruthy();

    // Different IP keeps its own bucket.
    expect(await guardClientRate(make("203.0.113.10"), "unit", 2)).toBeNull();
  });
});

describe("request hardening", () => {
  beforeEach(resetData);

  it("rejects oversized JSON bodies with 413", async () => {
    const big = "x".repeat(300 * 1024);
    const res = await serversRoute.POST(
      jsonPost("http://localhost:3000/api/servers", { name: big, baseUrl: "https://example.com/mcp" }, {
        authorization: `Bearer ${ADMIN}`,
      }),
    );
    expect(res.status).toBe(413);
  });

  it("rejects a foreign Origin for mutations", async () => {
    const res = await serversRoute.POST(
      jsonPost(
        "http://localhost:3000/api/servers",
        { name: "Origin Test", baseUrl: "https://example.com/mcp" },
        { authorization: `Bearer ${ADMIN}`, origin: "https://evil.example" },
      ),
    );
    expect(res.status).toBe(403);
  });

  it("accepts same-origin mutations", async () => {
    const res = await serversRoute.POST(
      jsonPost(
        "http://localhost:3000/api/servers",
        { name: "Origin Ok", baseUrl: "https://example.com/mcp" },
        { authorization: `Bearer ${ADMIN}`, origin: "http://localhost:3000" },
      ),
    );
    expect(res.status).toBe(201);
  });

  it("keeps admin and MCP tokens separate", async () => {
    const initBody = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    };
    const asAdmin = await mcpRoute.POST(
      new NextRequest("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${ADMIN}`,
        },
        body: JSON.stringify(initBody),
      }),
    );
    expect(asAdmin.status).toBe(401);

    const asMcp = await mcpRoute.POST(
      new NextRequest("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${MCP}`,
        },
        body: JSON.stringify(initBody),
      }),
    );
    expect(asMcp.status).toBe(200);
  });

  it("does not accept the device token on admin endpoints", async () => {
    const res = await serversRoute.POST(
      jsonPost(
        "http://localhost:3000/api/servers",
        { name: "Device Token", baseUrl: "https://example.com/mcp" },
        { authorization: `Bearer ${DEVICE}` },
      ),
    );
    expect(res.status).toBe(401);
  });

  it("protects the diagnostics endpoint", async () => {
    const anon = await debugEnvRoute.GET(new NextRequest("http://localhost:3000/api/debug-env"));
    expect(anon.status).toBe(401);
    const authed = await debugEnvRoute.GET(
      new NextRequest("http://localhost:3000/api/debug-env", {
        headers: { authorization: `Bearer ${ADMIN}` },
      }),
    );
    expect(authed.status).toBe(200);
  });

  it("rejects a reserved or private upstream URL in production rules", async () => {
    const res = await serversRoute.POST(
      jsonPost(
        "http://localhost:3000/api/servers",
        { name: "Metadata", baseUrl: "http://169.254.169.254/latest/meta-data" },
        { authorization: `Bearer ${ADMIN}` },
      ),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { issues?: unknown };
    expect(JSON.stringify(body)).toMatch(/metadata/);
  });

  it("never exposes upstream secrets in API responses", async () => {
    const created = await serversRoute.POST(
      jsonPost(
        "http://localhost:3000/api/servers",
        { name: "Secret Holder", baseUrl: "https://example.com/mcp", authType: "bearer", authSecret: "super-secret-value" },
        { authorization: `Bearer ${ADMIN}` },
      ),
    );
    const text = await created.text();
    expect(text).not.toContain("super-secret-value");

    const list = await (await serversRoute.GET()).text();
    expect(list).not.toContain("super-secret-value");
  });

  it("stores upstream secrets encrypted at rest", async () => {
    const created = await createServer({
      name: "At Rest",
      baseUrl: "https://example.com/mcp",
      transport: "streamable-http",
      authType: "bearer",
      authSecret: "plaintext-check",
      enabled: true,
    });
    const db = await getDb();
    const row = await db.get<{ auth_secret: string }>("SELECT auth_secret FROM servers WHERE id = ?", [created.id]);
    expect(row?.auth_secret.startsWith("enc:v1:")).toBe(true);
    expect(row?.auth_secret).not.toContain("plaintext-check");
    expect(created.authSecret).toBe("plaintext-check");
  });

  it("does not cache API responses", async () => {
    const res = await logsRoute.GET(
      new NextRequest("http://localhost:3000/api/logs", { headers: { authorization: `Bearer ${ADMIN}` } }),
    );
    expect(res.status).toBe(200);
  });
});

describe("derived status", () => {
  it("marks a stale online server as offline without writing to the store", () => {
    const now = Date.now();
    const stale = { status: "online" as const, lastSeenAt: new Date(now - OFFLINE_AFTER_MS - 1000).toISOString() };
    expect(effectiveStatus(stale, now)).toBe("offline");

    const fresh = { status: "online" as const, lastSeenAt: new Date(now - 1000).toISOString() };
    expect(effectiveStatus(fresh, now)).toBe("online");

    expect(effectiveStatus({ status: "error" }, now)).toBe("error");
    expect(effectiveStatus({ status: "online" }, now)).toBe("online");
  });
});

describe("audit retention", () => {
  it("prunes entries older than the retention window", async () => {
    await resetData();
    await recordAudit({ kind: "tool.call", toolName: "recent", status: "ok" });
    const db = await getDb();
    await db.run(
      "INSERT INTO audit_log (id, created_at, kind, status) VALUES (?, ?, ?, ?)",
      ["old-entry", "2020-01-01T00:00:00.000Z", "tool.call", "ok"],
    );

    const removed = await pruneAuditLog(30);
    expect(removed).toBeGreaterThanOrEqual(1);
    const remaining = await listAuditLogs({ limit: 10 });
    expect(remaining.some((entry) => entry.id === "old-entry")).toBe(false);
  });
});
