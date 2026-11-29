import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { McpServerConfig } from "@/types";

export interface UpstreamTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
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

  const client = new Client(
    { name: "headmcp-gateway", version: "0.1.0" },
    { capabilities: {} },
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const connectPromise = client.connect(transport);
    await Promise.race([
      connectPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Connect timeout after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return await fn(client);
  } finally {
    if (timer) clearTimeout(timer);
    await client.close().catch(() => {});
  }
}

export async function discoverTools(server: McpServerConfig): Promise<UpstreamTool[]> {
  return withClient(server, async (client) => {
    const result = await client.listTools();
    return (result.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
    }));
  });
}

export async function callUpstreamTool(
  server: McpServerConfig,
  toolName: string,
  args: Record<string, unknown>,
  timeoutMs = 30000,
): Promise<unknown> {
  return withClient(server, async (client) => {
    const result = await client.callTool({ name: toolName, arguments: args });
    return result;
  }, timeoutMs);
}
