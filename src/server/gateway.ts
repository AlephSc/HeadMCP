import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { listServers, getServer, setServerStatus } from "./registry";
import { listCachedTools, upsertTools } from "./tool-cache";
import { discoverTools, callUpstreamTool, UpstreamTimeoutError } from "./upstream";
import { recordAudit } from "./audit";
import { checkRateLimit } from "./rate-limit";
import { listDeviceEvents } from "./device-events";
import { nowIso, slugify } from "@/lib/utils";
import { effectiveStatus } from "./status";
import { getEnv } from "@/lib/env";
import { GATEWAY_TOOLS, type McpServerConfig, type ServerStatus, type ToolDescriptor } from "@/types";

/* ------------------------------------------------------------ tool catalog */

function toGatewayTool(t: ToolDescriptor): Tool {
  return {
    name: t.namespacedName,
    description: t.description ?? `[${t.serverSlug}] ${t.name}`,
    inputSchema: (t.inputSchema as Tool["inputSchema"]) ?? { type: "object", properties: {} },
  };
}

const META_TOOLS: Tool[] = [
  {
    name: "headmcp__list_servers",
    description: "List every registered upstream MCP server with status and tool counts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "headmcp__list_tools",
    description:
      "List namespaced tools. Optionally filter by upstream server slug to switch servers within one session.",
    inputSchema: {
      type: "object",
      properties: {
        server: { type: "string", description: "Upstream server slug (optional)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "headmcp__call_tool",
    description:
      "Call a tool on a specific upstream server without knowing its namespace prefix. Namespace-safe alternative to calling <slug>__<tool> directly.",
    inputSchema: {
      type: "object",
      properties: {
        server: { type: "string", description: "Upstream server slug" },
        tool: { type: "string", description: "Tool name on that server" },
        arguments: { type: "object", description: "Tool arguments", additionalProperties: true },
      },
      required: ["server", "tool"],
      additionalProperties: false,
    },
  },
  {
    name: "headmcp__server_status",
    description: "Status, last seen time, and recent device events for one upstream server.",
    inputSchema: {
      type: "object",
      properties: { server: { type: "string", description: "Upstream server slug" } },
      required: ["server"],
      additionalProperties: false,
    },
  },
];

function textResult(payload: unknown, isError = false): CallToolResult {
  return {
    content: [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

/* ------------------------------------------------------------------ server */

export function createGatewayServer(): Server {
  const server = new Server(
    { name: "headmcp-gateway", version: "0.2.0" },
    { capabilities: { tools: { listChanged: false } } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await collectTools();
    return { tools: [...META_TOOLS, ...tools.map(toGatewayTool)] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    return dispatch(name, args);
  });

  return server;
}

export async function dispatch(
  name: string,
  args: Record<string, unknown>,
  actor = "mcp",
): Promise<CallToolResult> {
  if ((GATEWAY_TOOLS as readonly string[]).includes(name)) {
    return runMetaTool(name, args);
  }
  return proxyNamespacedTool(name, args, actor);
}

/* -------------------------------------------------------------- meta tools */

async function runMetaTool(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  try {
    if (name === "headmcp__list_servers") {
      const servers = await listServers();
      const tools = await listCachedTools();
      return textResult({
        count: servers.length,
        servers: servers.map((s) => ({
          slug: s.slug,
          name: s.name,
          status: effectiveStatus(s),
          enabled: s.enabled,
          transport: s.transport,
          lastSeenAt: s.lastSeenAt ?? null,
          toolCount: tools.filter((t) => t.serverId === s.id).length,
        })),
      });
    }

    if (name === "headmcp__list_tools") {
      const slug = typeof args.server === "string" ? args.server : undefined;
      const servers = await listServers();
      if (slug && !servers.some((s) => s.slug === slug)) {
        return textResult(`Unknown server slug '${slug}'`, true);
      }
      const tools = await listCachedTools();
      const filtered = slug ? tools.filter((t) => t.serverSlug === slug) : tools;
      return textResult({
        count: filtered.length,
        tools: filtered.map((t) => ({
          name: t.namespacedName,
          server: t.serverSlug,
          originalName: t.name,
          description: t.description ?? null,
        })),
      });
    }

    if (name === "headmcp__call_tool") {
      const slug = typeof args.server === "string" ? args.server : "";
      const tool = typeof args.tool === "string" ? args.tool : "";
      if (!slug || !tool) return textResult("Both 'server' and 'tool' are required", true);
      const servers = await listServers();
      const server = servers.find((s) => s.slug === slug);
      if (!server) return textResult(`Unknown server slug '${slug}'`, true);
      if (!server.enabled) return textResult(`Server '${slug}' is disabled`, true);
      const toolArgs = (args.arguments as Record<string, unknown>) ?? {};
      return invokeUpstream(server, tool, toolArgs, "mcp");
    }

    if (name === "headmcp__server_status") {
      const slug = typeof args.server === "string" ? args.server : "";
      const servers = await listServers();
      const server = servers.find((s) => s.slug === slug);
      if (!server) return textResult(`Unknown server slug '${slug}'`, true);
      const events = await listDeviceEvents(server.id, 10);
      return textResult({
        slug: server.slug,
        name: server.name,
        status: effectiveStatus(server),
        enabled: server.enabled,
        lastSeenAt: server.lastSeenAt ?? null,
        recentEvents: events,
      });
    }

    return textResult(`Unknown gateway tool '${name}'`, true);
  } catch (err) {
    return textResult(`Gateway error: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

/* ------------------------------------------------------------- list / sync */

async function collectTools(): Promise<ToolDescriptor[]> {
  const servers = (await listServers()).filter((s) => s.enabled);
  const out: ToolDescriptor[] = [];
  for (const server of servers) {
    const cached = await listCachedTools(server.id);
    if (cached.length > 0) {
      out.push(...cached);
      continue;
    }
    try {
      out.push(...(await discoverAndCache(server)));
    } catch {
      // Offline upstream: keep serving the rest of the catalog.
    }
  }
  return out;
}

export async function discoverAndCache(
  server: McpServerConfig,
  actor = "system",
): Promise<ToolDescriptor[]> {
  const timeout = server.timeoutMs ?? getEnv().HEADMCP_COMMAND_TIMEOUT_MS;
  try {
    const remote = await discoverTools(server, Math.min(timeout, 20000));
    const slug = server.slug || slugify(server.name);
    await upsertTools(server.id, slug, remote);
    await applyStatus(server, "online", nowIso());
    await recordAudit({
      kind: "server.refresh",
      actor,
      serverId: server.id,
      serverName: server.name,
      status: "ok",
      response: { tools: remote.length },
    });
    return remote.map((tool) => ({
      serverId: server.id,
      serverSlug: slug,
      name: tool.name,
      namespacedName: `${slug}__${tool.name}`,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
  } catch (err) {
    await applyStatus(server, "error");
    await recordAudit({
      kind: "server.refresh",
      actor,
      serverId: server.id,
      serverName: server.name,
      status: "error",
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export async function refreshAllEnabledServers(actor = "system"): Promise<{
  refreshed: number;
  tools: number;
  errors: Array<{ serverId: string; error: string }>;
}> {
  const servers = await listServers();
  let tools = 0;
  const errors: Array<{ serverId: string; error: string }> = [];
  for (const server of servers) {
    try {
      tools += (await discoverAndCache(server, actor)).length;
    } catch (err) {
      errors.push({ serverId: server.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { refreshed: servers.length, tools, errors };
}

async function applyStatus(server: McpServerConfig, status: ServerStatus, lastSeen?: string) {
  if (server.status !== status) {
    await recordAudit({
      kind: "status.change",
      serverId: server.id,
      serverName: server.name,
      status: status === "online" ? "ok" : "error",
      response: { from: server.status, to: status },
    });
  }
  await setServerStatus(server.id, status, status === "online" ? lastSeen : server.lastSeenAt);
}

/* --------------------------------------------------------------- invocation */

function parseNamespacedTool(namespaced: string): { slug: string; tool: string } | null {
  const idx = namespaced.indexOf("__");
  if (idx <= 0 || idx >= namespaced.length - 2) return null;
  return { slug: namespaced.slice(0, idx), tool: namespaced.slice(idx + 2) };
}

async function proxyNamespacedTool(
  namespaced: string,
  args: Record<string, unknown>,
  actor: string,
): Promise<CallToolResult> {
  const parsed = parseNamespacedTool(namespaced);
  if (!parsed) {
    return textResult(
      `Invalid tool name '${namespaced}'. Expected format: <serverSlug>__<toolName>`,
      true,
    );
  }
  const server = (await listServers()).find((s) => s.slug === parsed.slug);
  if (!server) return textResult(`No server found for slug '${parsed.slug}'`, true);
  if (!server.enabled) return textResult(`Server '${parsed.slug}' is disabled`, true);
  return invokeUpstream(server, parsed.tool, args, actor);
}

export interface InvokeOutcome {
  result: unknown;
  durationMs: number;
}

async function invokeUpstream(
  server: McpServerConfig,
  toolName: string,
  args: Record<string, unknown>,
  actor: string,
): Promise<CallToolResult> {
  const limit = server.rateLimitPerMin ?? 0;
  if (limit > 0) {
    const rate = await checkRateLimit(`server:${server.id}`, limit, 60);
    if (!rate.allowed) {
      await recordAudit({
        kind: "tool.call",
        actor,
        serverId: server.id,
        serverName: server.name,
        toolName,
        status: "error",
        request: args,
        errorMessage: `Rate limit exceeded (${limit}/min)`,
      });
      return textResult(
        `Rate limit exceeded for '${server.slug}': retry after ${rate.retryAfterSeconds}s (${limit}/min)`,
        true,
      );
    }
  }

  const timeout = server.timeoutMs ?? getEnv().HEADMCP_COMMAND_TIMEOUT_MS;
  try {
    const { result, durationMs } = await callUpstreamTool(server, toolName, args, timeout);
    await applyStatus(server, "online", nowIso());
    await recordAudit({
      kind: "tool.call",
      actor,
      serverId: server.id,
      serverName: server.name,
      toolName,
      status: "ok",
      durationMs,
      request: args,
      response: result,
    });
    if (result && typeof result === "object" && "content" in (result as Record<string, unknown>)) {
      return result as CallToolResult;
    }
    return textResult(result);
  } catch (err) {
    const timedOut = err instanceof UpstreamTimeoutError;
    await applyStatus(server, "error");
    const message = err instanceof Error ? err.message : String(err);
    await recordAudit({
      kind: "tool.call",
      actor,
      serverId: server.id,
      serverName: server.name,
      toolName,
      status: timedOut ? "timeout" : "error",
      request: args,
      errorMessage: message,
    });
    return textResult(`Upstream error from '${server.name}': ${message}`, true);
  }
}

/** HTTP entry point used by /api/tools/call (UI tool tester). */
export async function callToolByServerId(
  serverId: string,
  toolName: string,
  args: Record<string, unknown>,
  actor = "ui",
): Promise<InvokeOutcome> {
  const server = await getServer(serverId);
  if (!server) throw new Error("Server not found");

  const limit = server.rateLimitPerMin ?? 0;
  if (limit > 0) {
    const rate = await checkRateLimit(`server:${server.id}`, limit, 60);
    if (!rate.allowed) {
      const err = new Error(`Rate limit exceeded: retry after ${rate.retryAfterSeconds}s`) as Error & {
        retryAfterSeconds?: number;
      };
      err.retryAfterSeconds = rate.retryAfterSeconds;
      throw err;
    }
  }

  const timeout = server.timeoutMs ?? getEnv().HEADMCP_COMMAND_TIMEOUT_MS;
  try {
    const outcome = await callUpstreamTool(server, toolName, args, timeout);
    await applyStatus(server, "online", nowIso());
    await recordAudit({
      kind: "tool.call",
      actor,
      serverId: server.id,
      serverName: server.name,
      toolName,
      status: "ok",
      durationMs: outcome.durationMs,
      request: args,
      response: outcome.result,
    });
    return outcome;
  } catch (err) {
    const timedOut = err instanceof UpstreamTimeoutError;
    await applyStatus(server, "error");
    await recordAudit({
      kind: "tool.call",
      actor,
      serverId: server.id,
      serverName: server.name,
      toolName,
      status: timedOut ? "timeout" : "error",
      request: args,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
