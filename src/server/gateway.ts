import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { listServers, getServer, setServerStatus } from "./registry";
import { listCachedTools, upsertTools } from "./tool-cache";
import { discoverTools, callUpstreamTool } from "./upstream";
import { nowIso, slugify } from "@/lib/utils";
import type { McpServerConfig, ToolDescriptor } from "@/types";

const PROXY_TIMEOUT_MS = 30_000;

export function createGatewayServer(): Server {
  const server = new Server(
    { name: "headmcp-gateway", version: "0.1.0" },
    { capabilities: { tools: { listChanged: false } } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await collectTools();
    return { tools: tools.map(toGatewayTool) };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    return proxyNamespacedTool(name, args);
  });

  return server;
}

function toGatewayTool(t: ToolDescriptor): Tool {
  return {
    name: t.namespacedName,
    description: t.description ?? `[${t.serverSlug}] ${t.name}`,
    inputSchema: (t.inputSchema as Tool["inputSchema"]) ?? {
      type: "object",
      properties: {},
    },
  };
}

function parseNamespacedTool(namespaced: string): { slug: string; tool: string } | null {
  const idx = namespaced.indexOf("__");
  if (idx <= 0 || idx === namespaced.length - 2) return null;
  return { slug: namespaced.slice(0, idx), tool: namespaced.slice(idx + 2) };
}

async function collectTools(): Promise<ToolDescriptor[]> {
  const servers = listServers().filter((s) => s.enabled);
  const out: ToolDescriptor[] = [];
  for (const s of servers) {
    const cached = listCachedTools(s.id);
    if (cached.length > 0) {
      out.push(...cached);
      continue;
    }
    try {
      const discovered = await discoverAndCache(s);
      out.push(...discovered);
    } catch {
      // Skip offline/erroring upstreams on list.
    }
  }
  return out;
}

export async function discoverAndCache(server: McpServerConfig): Promise<ToolDescriptor[]> {
  try {
    const remote = await discoverTools(server);
    const now = nowIso();
    setServerStatus(server.id, "online", now);
    const descriptors: ToolDescriptor[] = remote.map((t) => ({
      serverId: server.id,
      serverSlug: server.slug || slugify(server.name),
      name: t.name,
      namespacedName: `${server.slug || slugify(server.name)}__${t.name}`,
      description: t.description,
      inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
    }));
    upsertTools(server.id, server.slug || slugify(server.name), remote.map((t)=>({name:t.name, description:t.description, inputSchema:(t.inputSchema as Record<string,unknown>) ?? {type:"object",properties:{}}})));
    return descriptors;
  } catch (err) {
    setServerStatus(server.id, "error");
    throw err;
  }
}

export async function refreshAllEnabledServers(): Promise<{
  refreshed: number;
  tools: number;
  errors: Array<{ serverId: string; error: string }>;
}> {
  const servers = listServers();
  let tools = 0;
  const errors: Array<{ serverId: string; error: string }> = [];
  for (const s of servers) {
    try {
      const t = await discoverAndCache(s);
      tools += t.length;
    } catch (e) {
      errors.push({ serverId: s.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { refreshed: servers.length, tools, errors };
}

async function proxyNamespacedTool(
  namespaced: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  const parsed = parseNamespacedTool(namespaced);
  if (!parsed) {
    return {
      content: [
        {
          type: "text",
          text: `Invalid tool name '${namespaced}'. Expected format: <serverSlug>__<toolName>`,
        },
      ],
      isError: true,
    };
  }

  const servers = listServers();
  const server = servers.find((s) => s.slug === parsed.slug);
  if (!server) {
    return {
      content: [{ type: "text", text: `No enabled server found for slug '${parsed.slug}'` }],
      isError: true,
    };
  }

  try {
    const result = await callUpstreamTool(server, parsed.tool, args, PROXY_TIMEOUT_MS);
    setServerStatus(server.id, "online", nowIso());
    if (result && typeof result === "object" && "content" in (result as Record<string, unknown>)) {
      return result as CallToolResult;
    }
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  } catch (err) {
    setServerStatus(server.id, "error");
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Upstream error from '${server.name}': ${message}` }],
      isError: true,
    };
  }
}

export async function proxyToolCallByServerId(
  serverId: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const server = getServer(serverId);
  if (!server) throw new Error("Server not found");
  const result = await callUpstreamTool(server, toolName, args, PROXY_TIMEOUT_MS);
  setServerStatus(serverId, "online", nowIso());
  return result;
}
