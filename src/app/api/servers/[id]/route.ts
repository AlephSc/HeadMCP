import { NextRequest, NextResponse } from "next/server";
import { serverUpdateSchema } from "@/lib/validation";
import { requireAdmin } from "@/server/auth";
import { deleteServer, getServer, toPublicServer, updateServer } from "@/server/registry";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const server = getServer(id);
  if (!server) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ server: toPublicServer(server) });
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const authErr = requireAdmin(request);
  if (authErr) return authErr;
  const { id } = await params;

  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = serverUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const updated = updateServer(id, parsed.data);
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ server: toPublicServer(updated) });
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const authErr = requireAdmin(request);
  if (authErr) return authErr;
  const { id } = await params;
  const ok = deleteServer(id);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
