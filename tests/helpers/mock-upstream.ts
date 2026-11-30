import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

export interface MockTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  delayMs?: number;
}

export interface MockUpstream {
  url: string;
  callCount: () => number;
  close: () => Promise<void>;
}

/**
 * Starts a real HTTP MCP upstream (streamable-http) so gateway tests exercise
 * the same transport path used in production, not a stub.
 */
export async function startMockUpstream(tools: MockTool[]): Promise<MockUpstream> {
  let calls = 0;

  const httpServer = createServer(async (req, res) => {
    const mcp = new Server(
      { name: "mock-upstream", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );

    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
      })),
    }));

    mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
      calls += 1;
      const tool = tools.find((item) => item.name === request.params.name);
      if (!tool) {
        return { content: [{ type: "text", text: `Unknown tool ${request.params.name}` }], isError: true };
      }
      if (tool.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, tool.delayMs));
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ tool: tool.name, args: request.params.arguments ?? {} }),
          },
        ],
      };
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close().catch(() => {});
      void mcp.close().catch(() => {});
    });

    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end(String(err));
      }
    }
  });

  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    callCount: () => calls,
    close: () =>
      new Promise<void>((resolve) => {
        httpServer.closeAllConnections?.();
        httpServer.close(() => resolve());
      }),
  };
}
