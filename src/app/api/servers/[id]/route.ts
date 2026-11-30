import { NextRequest, NextResponse } from "next/server";
import { serverUpdateSchema } from "@/lib/validation";
import { isAuthError, requireAdmin } from "@/server/auth";
import {
  deleteServer,
  getServer,
  toPublicServer,
  updateServer,
  RESERVED_SLUGS,
} from "@/server/registry";
import { recordAudit } from "@/server/audit";
import { listDeviceEvents } from "@/server/device-events";

type Ctx = { params: Promise<{ id: string }> };

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const server = await getServer(id);
  if (!server) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const events = await listDeviceEvents(server.id, 10);
  return NextResponse.json({ server: toPublicServer(server), events });
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = requireAdmin(request);
  if (isAuthError(auth)) return auth;
  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = serverUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }

  const existing = await getServer(id);
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (RESERVED_SLUGS.has(existing.slug) && parsed.data.name) {
    return NextResponse.json({ error: `Slug '${existing.slug}' is reserved` }, { status: 400 });
  }

  const updated = await updateServer(id, parsed.data);
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await recordAudit({
    kind: "server.update",
    actor: auth.actor,
    serverId: updated.id,
    serverName: updated.name,
    status: "ok",
    request: { fields: Object.keys(parsed.data) },
  });
  return NextResponse.json({ server: toPublicServer(updated) });
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const auth = requireAdmin(request);
  if (isAuthError(auth)) return auth;
  const { id } = await params;

  const existing = await getServer(id);
  const ok = await deleteServer(id);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await recordAudit({
    kind: "server.delete",
    actor: auth.actor,
    serverId: id,
    serverName: existing?.name,
    status: "ok",
  });
  return NextResponse.json({ ok: true });
}
