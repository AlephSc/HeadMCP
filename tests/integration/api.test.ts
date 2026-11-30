import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import * as serversRoute from "@/app/api/servers/route";
import * as serverByIdRoute from "@/app/api/servers/[id]/route";
import * as refreshRoute from "@/app/api/servers/refresh/route";
import * as toolsRoute from "@/app/api/tools/route";
import * as toolCallRoute from "@/app/api/tools/call/route";
import * as healthRoute from "@/app/api/health/route";
import * as mcpRoute from "@/app/api/mcp/route";
import * as logsRoute from "@/app/api/logs/route";
import * as ingestRoute from "@/app/api/events/ingest/route";
import { getDb } from "@/server/db";
import { startMockUpstream, type MockUpstream } from "../helpers/mock-upstream";
import { resetRateLimits } from "@/server/rate-limit";

const ADMIN = process.env.HEADMCP_ADMIN_TOKEN!;
const MCP_TOKEN = process.env.HEADMCP_MCP_TOKEN!;
const DEVICE = process.env.HEADMCP_DEVICE_TOKEN!;

function jsonRequest(url: string, body: unknown, token?: string): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function resetData() {
  const db = await getDb();
  await db.run("DELETE FROM tool_cache");
  await db.run("DELETE FROM servers");
  await db.run("DELETE FROM audit_log");
  await db.run("DELETE FROM device_events");
  await resetRateLimits();
}

let upstream: MockUpstream;

beforeAll(async () => {
  upstream = await startMockUpstream([
    { name: "echo", description: "Echo" },
    { name: "ping", description: "Ping" },
  ]);
});

afterAll(async () => {
  await upstream.close();
});

describe("REST API", () => {
  beforeEach(resetData);

  it("requires the admin token for mutations", async () => {
    const res = await serversRoute.POST(
      jsonRequest("http://localhost:3000/api/servers", { name: "X", baseUrl: "https://e.com/mcp" }),
    );
    expect(res.status).toBe(401);
  });

  it("creates, reads, patches and deletes a server", async () => {
    const created = await serversRoute.POST(
      jsonRequest(
        "http://localhost:3000/api/servers",
        {
          name: "Demo Server",
          baseUrl: upstream.url,
          timeoutMs: 5000,
          rateLimitPerMin: 0,
        },
        ADMIN,
      ),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { server: { id: string; slug: string } };
    expect(createdBody.server.slug).toBe("demo-server");

    const list = await serversRoute.GET();
    const listBody = (await list.json()) as { servers: Array<{ id: string }> };
    expect(listBody.servers).toHaveLength(1);

    const patched = await serverByIdRoute.PATCH(
      jsonRequest(
        `http://localhost:3000/api/servers/${createdBody.server.id}`,
        { name: "Demo Server v2" },
        ADMIN,
      ),
      { params: Promise.resolve({ id: createdBody.server.id }) },
    );
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as { server: { name: string } };
    expect(patchedBody.server.name).toBe("Demo Server v2");

    const removed = await serverByIdRoute.DELETE(
      new NextRequest(`http://localhost:3000/api/servers/${createdBody.server.id}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${ADMIN}` },
      }),
      { params: Promise.resolve({ id: createdBody.server.id }) },
    );
    expect(removed.status).toBe(200);

    const missing = await serverByIdRoute.GET(
      new NextRequest("http://localhost:3000/api/servers/missing"),
      { params: Promise.resolve({ id: "missing" }) },
    );
    expect(missing.status).toBe(404);
  });

  it("validates payloads before touching the store", async () => {
    const res = await serversRoute.POST(
      jsonRequest("http://localhost:3000/api/servers", { name: "", baseUrl: "nope" }, ADMIN),
    );
    expect(res.status).toBe(400);

    const badJson = new NextRequest("http://localhost:3000/api/servers", {
      method: "POST",
      headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" },
      body: "{",
    });
    expect((await serversRoute.POST(badJson)).status).toBe(400);
  });

  it("refreshes tools and lists them", async () => {
    const created = await serversRoute.POST(
      jsonRequest("http://localhost:3000/api/servers", { name: "Refresh Me", baseUrl: upstream.url }, ADMIN),
    );
    const { server } = (await created.json()) as { server: { id: string } };

    const refreshed = await refreshRoute.POST(
      jsonRequest("http://localhost:3000/api/servers/refresh", { serverId: server.id }, ADMIN),
    );
    expect(refreshed.status).toBe(200);
    expect(((await refreshed.json()) as { tools: number }).tools).toBe(2);

    const tools = await toolsRoute.GET();
    const body = (await tools.json()) as { tools: Array<{ namespacedName: string }>; count: number };
    expect(body.count).toBe(2);
    expect(body.tools.map((tool) => tool.namespacedName).sort()).toEqual([
      "refresh-me__echo",
      "refresh-me__ping",
    ]);
  });

  it("calls a tool through the HTTP API and logs it", async () => {
    const created = await serversRoute.POST(
      jsonRequest("http://localhost:3000/api/servers", { name: "Caller", baseUrl: upstream.url }, ADMIN),
    );
    const { server } = (await created.json()) as { server: { id: string } };
    await refreshRoute.POST(
      jsonRequest("http://localhost:3000/api/servers/refresh", { serverId: server.id }, ADMIN),
    );

    const called = await toolCallRoute.POST(
      jsonRequest(
        "http://localhost:3000/api/tools/call",
        { namespacedName: "caller__echo", arguments: { text: "hi" } },
        ADMIN,
      ),
    );
    expect(called.status).toBe(200);
    expect(((await called.json()) as { ok: boolean }).ok).toBe(true);

    const unknown = await toolCallRoute.POST(
      jsonRequest("http://localhost:3000/api/tools/call", { namespacedName: "ghost__x" }, ADMIN),
    );
    expect(unknown.status).toBe(404);

    const logs = await logsRoute.GET(
      new NextRequest("http://localhost:3000/api/logs?limit=10", {
        headers: { authorization: `Bearer ${ADMIN}` },
      }),
    );
    const logBody = (await logs.json()) as { logs: Array<{ kind: string }> };
    expect(logBody.logs.some((entry) => entry.kind === "tool.call")).toBe(true);
  });

  it("protects the log stream endpoint", async () => {
    const unauth = await logsRoute.GET(new NextRequest("http://localhost:3000/api/logs"));
    expect(unauth.status).toBe(401);
  });

  it("reports health with the active driver", async () => {
    const res = await healthRoute.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; driver: string };
    expect(body.ok).toBe(true);
    expect(body.driver).toBe("sqlite");
  });

  it("ingests device events and reflects them in the audit log", async () => {
    const created = await serversRoute.POST(
      jsonRequest("http://localhost:3000/api/servers", { name: "Device", baseUrl: upstream.url }, ADMIN),
    );
    const { server } = (await created.json()) as { server: { id: string; slug: string } };

    const res = await ingestRoute.POST(
      new NextRequest("http://localhost:3000/api/events/ingest", {
        method: "POST",
        headers: { "content-type": "application/json", "x-device-token": DEVICE },
        body: JSON.stringify({ serverSlug: server.slug, kind: "telemetry", payload: { temp: 21 } }),
      }),
    );
    expect(res.status).toBe(202);

    const details = await serverByIdRoute.GET(
      new NextRequest(`http://localhost:3000/api/servers/${server.id}`),
      { params: Promise.resolve({ id: server.id }) },
    );
    const body = (await details.json()) as {
      server: { status: string };
      events: Array<{ kind: string }>;
    };
    expect(body.server.status).toBe("online");
    expect(body.events[0]?.kind).toBe("telemetry");

    const unauth = await ingestRoute.POST(
      new NextRequest("http://localhost:3000/api/events/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ serverId: server.id }),
      }),
    );
    expect(unauth.status).toBe(401);
  });
});

describe("MCP transport", () => {
  beforeEach(resetData);

  function mcpRequest(body: unknown, token?: string): NextRequest {
    return new NextRequest("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  it("rejects unauthenticated MCP requests", async () => {
    const res = await mcpRoute.POST(
      mcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    );
    expect(res.status).toBe(401);
  });

  it("answers initialize and lists gateway + upstream tools", async () => {
    const created = await serversRoute.POST(
      jsonRequest("http://localhost:3000/api/servers", { name: "MCP Up", baseUrl: upstream.url }, ADMIN),
    );
    const { server } = (await created.json()) as { server: { id: string } };
    await refreshRoute.POST(
      jsonRequest("http://localhost:3000/api/servers/refresh", { serverId: server.id }, ADMIN),
    );

    const init = await mcpRoute.POST(
      mcpRequest(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "vitest", version: "1.0.0" },
          },
        },
        MCP_TOKEN,
      ),
    );
    expect(init.status).toBe(200);
    const initBody = (await init.json()) as { result?: { serverInfo?: { name?: string } } };
    expect(initBody.result?.serverInfo?.name).toBe("headmcp-gateway");

    const list = await mcpRoute.POST(
      mcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, MCP_TOKEN),
    );
    const listBody = (await list.json()) as { result?: { tools?: Array<{ name: string }> } };
    const names = (listBody.result?.tools ?? []).map((tool) => tool.name);
    expect(names).toContain("headmcp__list_servers");
    expect(names).toContain("mcp-up__echo");
  });
});
