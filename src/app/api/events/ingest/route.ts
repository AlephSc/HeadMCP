import { NextRequest, NextResponse } from "next/server";
import { guardClientRate, requireDeviceAuth } from "@/server/auth";
import { deviceEventSchema } from "@/lib/validation";
import { getServer, getServerBySlug, setServerStatus } from "@/server/registry";
import { recordDeviceEvent } from "@/server/device-events";
import { recordAudit } from "@/server/audit";
import { nowIso } from "@/lib/utils";
import { readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Device -> gateway event ingestion.
 *
 * Lets a device (or its bridge) report state changes that the UI sees in
 * real time, closing the bidirectional loop (AI -> device, device -> UI).
 */
export async function POST(req: NextRequest) {
  const authError = requireDeviceAuth(req);
  if (authError) return authError;

  const rateLimited = await guardClientRate(req, "device", 240);
  if (rateLimited) return rateLimited;

  const read = await readJson(req, 64 * 1024);
  if (!read.ok) return read.response;

  const parsed = deviceEventSchema.safeParse(read.value);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const { serverId, serverSlug, kind, payload } = parsed.data;
  if (!serverId && !serverSlug) {
    return NextResponse.json({ error: "serverId or serverSlug is required" }, { status: 400 });
  }

  const server = serverId ? await getServer(serverId) : await getServerBySlug(serverSlug!);
  if (!server) return NextResponse.json({ error: "Server not found" }, { status: 404 });

  const event = await recordDeviceEvent(server.id, kind, payload);
  await setServerStatus(server.id, "online", nowIso());
  await recordAudit({
    kind: "device.event",
    actor: "device",
    serverId: server.id,
    serverName: server.name,
    status: "ok",
    request: { kind, payload },
  });

  return NextResponse.json({ ok: true, event }, { status: 202 });
}
