import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startMockUpstream, type MockUpstream } from "../helpers/mock-upstream";
import { createServer, deleteServer, updateServer } from "@/server/registry";
import { discoverAndCache, dispatch } from "@/server/gateway";
import { listCachedTools } from "@/server/tool-cache";
import { listAuditLogs } from "@/server/audit";
import { getDb } from "@/server/db";
import { resetRateLimits } from "@/server/rate-limit";

let upstream: MockUpstream;

beforeAll(async () => {
  upstream = await startMockUpstream([
    { name: "echo", description: "Echo the payload", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
    { name: "add", description: "Add two numbers", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } } } },
    { name: "slow", description: "Slow tool", delayMs: 400 },
  ]);
});

afterAll(async () => {
  await upstream.close();
});

async function clearAll() {
  const db = await getDb();
  await db.run("DELETE FROM tool_cache");
  await db.run("DELETE FROM servers");
  await db.run("DELETE FROM audit_log");
  await resetRateLimits();
}

function textOf(result: { content?: Array<{ type: string; text?: string }> }): string {
  return (result.content ?? []).map((item) => item.text ?? "").join("\n");
}

describe("gateway", () => {
  beforeEach(clearAll);

  it("discovers and caches upstream tools under a namespace", async () => {
    const server = await createServer({
      name: "Mock A",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 5000,
    });

    const discovered = await discoverAndCache(server);
    expect(discovered.map((tool) => tool.namespacedName).sort()).toEqual([
      "mock-a__add",
      "mock-a__echo",
      "mock-a__slow",
    ]);

    const cached = await listCachedTools(server.id);
    expect(cached).toHaveLength(3);

    const logs = await listAuditLogs({ limit: 10 });
    expect(logs.some((entry) => entry.kind === "server.refresh" && entry.status === "ok")).toBe(true);
  });

  it("proxies a namespaced tool call end to end", async () => {
    const server = await createServer({
      name: "Mock B",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 5000,
    });
    await discoverAndCache(server);

    const result = await dispatch("mock-b__echo", { text: "halo" });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('"tool":"echo"');
    expect(textOf(result)).toContain('"text":"halo"');

    const logs = await listAuditLogs({ limit: 10 });
    const call = logs.find((entry) => entry.kind === "tool.call" && entry.toolName === "echo");
    expect(call?.status).toBe("ok");
    expect(call?.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("exposes gateway meta tools for server switching", async () => {
    const server = await createServer({
      name: "Mock C",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 5000,
    });
    await discoverAndCache(server);

    const servers = await dispatch("headmcp__list_servers", {});
    const payload = JSON.parse(textOf(servers));
    expect(payload.count).toBe(1);
    expect(payload.servers[0].slug).toBe("mock-c");
    expect(payload.servers[0].toolCount).toBe(3);

    const tools = await dispatch("headmcp__list_tools", { server: "mock-c" });
    expect(JSON.parse(textOf(tools)).count).toBe(3);

    const direct = await dispatch("headmcp__call_tool", {
      server: "mock-c",
      tool: "add",
      arguments: { a: 2, b: 3 },
    });
    expect(textOf(direct)).toContain('"args":{"a":2,"b":3}');

    const status = await dispatch("headmcp__server_status", { server: "mock-c" });
    expect(JSON.parse(textOf(status)).status).toBe("online");
  });

  it("returns an MCP error for unknown tools, servers and malformed names", async () => {
    const malformed = await dispatch("no-namespace", {});
    expect(malformed.isError).toBe(true);
    expect(textOf(malformed)).toContain("Expected format");

    const unknownServer = await dispatch("ghost__echo", {});
    expect(unknownServer.isError).toBe(true);

    const server = await createServer({
      name: "Mock D",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 5000,
    });
    await discoverAndCache(server);
    const unknownTool = await dispatch("mock-d__nope", {});
    expect(unknownTool.isError).toBe(true);
  });

  it("enforces per-server timeout and logs a timeout status", async () => {
    const server = await createServer({
      name: "Mock E",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 1000,
    });
    await discoverAndCache(server);
    await updateServer(server.id, { timeoutMs: 1000 });

    const fast = await createServer({
      name: "Mock F",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 150,
    });
    await discoverAndCache(fast).catch(() => {});

    const result = await dispatch("mock-f__slow", {});
    expect(result.isError).toBe(true);
    expect(textOf(result).toLowerCase()).toContain("timeout");

    const logs = await listAuditLogs({ limit: 20 });
    expect(logs.some((entry) => entry.toolName === "slow" && entry.status === "timeout")).toBe(true);
  });

  it("enforces the per-server rate limit", async () => {
    const server = await createServer({
      name: "Mock G",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 5000,
      rateLimitPerMin: 2,
    });
    await discoverAndCache(server);

    const first = await dispatch("mock-g__echo", { n: 1 });
    const second = await dispatch("mock-g__echo", { n: 2 });
    const third = await dispatch("mock-g__echo", { n: 3 });

    expect(first.isError).toBeFalsy();
    expect(second.isError).toBeFalsy();
    expect(third.isError).toBe(true);
    expect(textOf(third)).toContain("Rate limit exceeded");
  });

  it("skips disabled servers when listing tools", async () => {
    const server = await createServer({
      name: "Mock H",
      baseUrl: upstream.url,
      transport: "streamable-http",
      authType: "none",
      enabled: true,
      timeoutMs: 5000,
    });
    await discoverAndCache(server);
    const toolsBefore = await listCachedTools();
    expect(toolsBefore.length).toBeGreaterThan(0);

    await updateServer(server.id, { enabled: false });
    expect(await listCachedTools()).toHaveLength(0);
    await deleteServer(server.id);
  });
});
