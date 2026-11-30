import { beforeEach, describe, expect, it } from "vitest";
import {
  createServer,
  deleteServer,
  getServer,
  getServerBySlug,
  listServers,
  setServerStatus,
  toPublicServer,
  updateServer,
} from "@/server/registry";
import { listCachedTools, upsertTools } from "@/server/tool-cache";
import { getDb } from "@/server/db";

async function clearAll() {
  const db = await getDb();
  await db.run("DELETE FROM tool_cache");
  await db.run("DELETE FROM servers");
  await db.run("DELETE FROM audit_log");
  await db.run("DELETE FROM device_events");
}

const base = {
  baseUrl: "https://example.com/mcp",
  transport: "streamable-http" as const,
  authType: "none" as const,
  enabled: true,
};

describe("server registry", () => {
  beforeEach(clearAll);

  it("creates a server with a slug and timestamps", async () => {
    const server = await createServer({ name: "Filesystem Local", ...base });
    expect(server.slug).toBe("filesystem-local");
    expect(server.status).toBe("unknown");
    expect(server.createdAt).toBeTruthy();
    expect(await getServer(server.id)).not.toBeNull();
  });

  it("de-duplicates slugs for equal names", async () => {
    const first = await createServer({ name: "Sensors", ...base });
    const second = await createServer({ name: "Sensors", ...base });
    expect(first.slug).toBe("sensors");
    expect(second.slug).toBe("sensors-2");
    expect((await getServerBySlug("sensors-2"))?.id).toBe(second.id);
  });

  it("never hands the reserved gateway prefix to an upstream", async () => {
    const server = await createServer({ name: "headmcp", ...base });
    expect(server.slug).toBe("headmcp-server");
  });

  it("lists newest first", async () => {
    const a = await createServer({ name: "A", ...base });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const b = await createServer({ name: "B", ...base });
    const list = await listServers();
    expect(list.map((s) => s.id)).toEqual([b.id, a.id]);
  });

  it("updates fields and keeps the existing secret when omitted", async () => {
    const server = await createServer({ name: "Auth", ...base, authType: "bearer", authSecret: "secret-1" });
    const updated = await updateServer(server.id, { name: "Auth v2", authSecret: undefined });
    expect(updated?.name).toBe("Auth v2");
    expect(updated?.authSecret).toBe("secret-1");

    const rotated = await updateServer(server.id, { authSecret: "secret-2" });
    expect(rotated?.authSecret).toBe("secret-2");
  });

  it("records status + last seen", async () => {
    const server = await createServer({ name: "Status", ...base });
    await setServerStatus(server.id, "online", "2026-01-01T00:00:00.000Z");
    const refreshed = await getServer(server.id);
    expect(refreshed?.status).toBe("online");
    expect(refreshed?.lastSeenAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("deletes servers and cascades the tool cache", async () => {
    const server = await createServer({ name: "Cascade", ...base });
    await upsertTools(server.id, server.slug, [
      { name: "ping", inputSchema: { type: "object", properties: {} } },
    ]);
    expect(await listCachedTools(server.id)).toHaveLength(1);

    expect(await deleteServer(server.id)).toBe(true);
    expect(await getServer(server.id)).toBeNull();
    expect(await listCachedTools(server.id)).toHaveLength(0);
    expect(await deleteServer(server.id)).toBe(false);
  });

  it("strips the secret when serialising for the client", async () => {
    const server = await createServer({ name: "Public", ...base, authType: "bearer", authSecret: "top-secret" });
    const publicView = toPublicServer(server);
    expect(publicView).not.toHaveProperty("authSecret");
    expect(publicView.hasSecret).toBe(true);
  });
});
