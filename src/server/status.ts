import type { ServerStatus } from "@/types";

/** A server that has not reported in this long is shown as offline. */
export const OFFLINE_AFTER_MS = 10 * 60 * 1000;

/**
 * Derived, read-time status: keeps `online` honest without a cron job.
 * The stored status is never overwritten here, so a healthy server flips back
 * to online on its next successful call.
 */
export function effectiveStatus(
  server: { status: ServerStatus; lastSeenAt?: string },
  now = Date.now(),
): ServerStatus {
  if (server.status !== "online" || !server.lastSeenAt) return server.status;
  const lastSeen = Date.parse(server.lastSeenAt);
  if (Number.isNaN(lastSeen)) return server.status;
  return now - lastSeen > OFFLINE_AFTER_MS ? "offline" : "online";
}
