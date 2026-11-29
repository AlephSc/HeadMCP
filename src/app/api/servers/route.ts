import { NextRequest, NextResponse } from "next/server";
import { serverCreateSchema } from "@/lib/validation";
import { requireAdmin } from "@/server/auth";
import { createServer, listServers, toPublicServer } from "@/server/registry";

export async function GET() {
  const servers = listServers().map(toPublicServer);
  return NextResponse.json({ servers });
}

export async function POST(request: NextRequest) {
  const authErr = requireAdmin(request);
  if (authErr) return authErr;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = serverCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const server = createServer(parsed.data);
    return NextResponse.json({ server: toPublicServer(server) }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create server";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
