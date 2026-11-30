import { getDb } from "./db";
import { nowIso, safeJson, uuid } from "@/lib/utils";

export interface DeviceEvent {
  id: string;
  serverId: string;
  kind: string;
  createdAt: string;
  payload?: unknown;
}

interface DeviceEventRow {
  id: string;
  created_at: string;
  server_id: string;
  kind: string;
  payload_json: string | null;
}

export async function recordDeviceEvent(
  serverId: string,
  kind: string,
  payload: unknown,
): Promise<DeviceEvent> {
  const db = await getDb();
  const event: DeviceEvent = {
    id: uuid(),
    serverId,
    kind,
    createdAt: nowIso(),
    payload,
  };
  await db.run(
    "INSERT INTO device_events (id, created_at, server_id, kind, payload_json) VALUES (?, ?, ?, ?, ?)",
    [event.id, event.createdAt, serverId, kind, safeJson(payload, 4000)],
  );
  return event;
}

export async function listDeviceEvents(serverId: string, limit = 20): Promise<DeviceEvent[]> {
  const db = await getDb();
  const rows = await db.all<DeviceEventRow>(
    "SELECT * FROM device_events WHERE server_id = ? ORDER BY created_at DESC LIMIT ?",
    [serverId, Math.min(Math.max(limit, 1), 100)],
  );
  return rows.map((row) => ({
    id: row.id,
    serverId: row.server_id,
    kind: row.kind,
    createdAt: row.created_at,
    payload: row.payload_json ? safeParse(row.payload_json) : undefined,
  }));
}

function safeParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
