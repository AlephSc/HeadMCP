import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { McpServerConfig } from "@/types";

export interface UpstreamTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export class UpstreamTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Upstream timeout after ${timeoutMs}ms`);
    this.name = "UpstreamTimeoutError";
  }
}

function buildHeaders(server: McpServerConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  if (server.authType === "bearer" && server.authSecret) {
    headers["Authorization"] = `Bearer ${server.authSecret}`;
  } else if (server.authType === "header" && server.authHeaderName && server.authSecret) {
    headers[server.authHeaderName] = server.authSecret;
  }
  return headers;
}

async function withClient<T>(
  server: McpServerConfig,
  fn: (client: Client) => Promise<T>,
  timeoutMs = 15000,
): Promise<T> {
  const url = new URL(server.baseUrl);
  const headers = buildHeaders(server);
  const transport =
    server.transport === "sse"
      ? new SSEClientTransport(url, { requestInit: { headers } })
      : new StreamableHTTPClientTransport(url, { requestInit: { headers } });

  const client = new Client({ name: "headmcp-gateway", version: "0.2.0" }, { capabilities: {} });

  let timedOut = false;
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => {
      timedOut = true;
      reject(new UpstreamTimeoutError(timeoutMs));
    }, timeoutMs);
  });

  try {
    await Promise.race([client.connect(transport), timeout]);
    return await Promise.race([fn(client), timeout]);
  } catch (err) {
    if (timedOut && !(err instanceof UpstreamTimeoutError)) {
      throw new UpstreamTimeoutError(timeoutMs);
    }
    throw err;
  } finally {
    await client.close().catch(() => {});
  }
}

export async function discoverTools(
  server: McpServerConfig,
  timeoutMs = 15000,
): Promise<UpstreamTool[]> {
  return withClient(
    server,
    async (client) => {
      const result = await client.listTools();
      return (result.tools ?? []).map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema:
          (tool.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
      }));
    },
    timeoutMs,
  );
}

export interface CallToolOutcome {
  result: unknown;
  durationMs: number;
}

export async function callUpstreamTool(
  server: McpServerConfig,
  toolName: string,
  args: Record<string, unknown>,
  timeoutMs = 30000,
): Promise<CallToolOutcome> {
  const started = Date.now();
  const result = await withClient(
    server,
    async (client) => client.callTool({ name: toolName, arguments: args }),
    timeoutMs,
  );
  return { result, durationMs: Date.now() - started };
}
