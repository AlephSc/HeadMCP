import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createGatewayServer } from "@/server/gateway";
import { guardClientRate, requireMcpAuth } from "@/server/auth";
import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const authError = requireMcpAuth(req);
  if (authError) return authError;

  const rateLimited = await guardClientRate(req, "mcp", 240);
  if (rateLimited) return rateLimited;

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createGatewayServer();

  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } finally {
    try {
      await transport.close();
    } catch {
      // ignore transport close errors
    }
    try {
      await server.close();
    } catch {
      // ignore server close errors
    }
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}

export async function DELETE(req: NextRequest) {
  return handle(req);
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      Allow: "GET,POST,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Authorization,Content-Type,Mcp-Session-Id,Mcp-Protocol-Version",
    },
  });
}
