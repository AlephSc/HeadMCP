"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StatusBadge } from "./status-badge";
import { ServerForm, type ServerFormData } from "./server-form";
import { ToolTester } from "./tool-tester";
import { LogsPanel } from "./logs-panel";
import type { AuditEvent, McpServerConfig } from "@/types";
import { formatIsoShort } from "@/lib/utils";

export type PublicServer = Omit<McpServerConfig, "authSecret"> & { hasSecret?: boolean; toolCount?: number };

export interface ToolInfo {
  namespacedName: string;
  name: string;
  description?: string;
  serverSlug: string;
}

const TOKEN_KEY = "headmcp_admin_token";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function readStoredToken(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(TOKEN_KEY) ?? "";
}

export function Dashboard({
  initialServers,
  initialTools,
}: {
  initialServers?: PublicServer[];
  initialTools?: ToolInfo[];
} = {}) {
  const [servers, setServers] = useState<PublicServer[]>(initialServers ?? []);
  const [tools, setTools] = useState<ToolInfo[]>(initialTools ?? []);
  const [logs, setLogs] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(!initialServers);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<PublicServer | null>(null);
  const [busy, setBusy] = useState(false);
  const [adminToken, setAdminToken] = useState("");
  const [tokenSaved, setTokenSaved] = useState(false);
  const [live, setLive] = useState(false);
  const cursorRef = useRef<string>("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot localStorage sync after mount
    setAdminToken(readStoredToken());
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const token = readStoredToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const refresh = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!options.silent) setLoading(true);
    setError(null);
    try {
      const hasToken = Boolean(readStoredToken());
      const [srvRes, toolsRes, logsRes] = await Promise.all([
        fetch("/api/servers", { cache: "no-store" }),
        fetch("/api/tools", { cache: "no-store" }),
        hasToken
          ? fetch("/api/logs?limit=50", { cache: "no-store", headers: authHeaders() })
          : Promise.resolve(null),
      ]);
      if (!srvRes.ok) throw new Error(`Failed to load servers: ${srvRes.status}`);
      if (!toolsRes.ok) throw new Error(`Failed to load tools: ${toolsRes.status}`);
      const srvJson = (await srvRes.json()) as { servers: PublicServer[] };
      const toolsJson = (await toolsRes.json()) as { tools: ToolInfo[] };
      setServers(srvJson.servers ?? []);
      setTools(toolsJson.tools ?? []);
      if (logsRes?.ok) {
        const logsJson = (await logsRes.json()) as { logs: AuditEvent[] };
        setLogs(logsJson.logs ?? []);
        const newest = logsJson.logs?.[0];
        if (newest) cursorRef.current = `${newest.createdAt}|${newest.id}`;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat data");
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- background revalidation of the server-rendered data
    void refresh({ silent: true });
  }, [refresh]);

  /* ---------------------------------------------------------- live stream */
  useEffect(() => {
    if (!adminToken) return;
    const controller = new AbortController();
    let cancelled = false;

    function applyEvent(event: AuditEvent) {
      setLogs((prev) => {
        if (prev.some((item) => item.id === event.id)) return prev;
        return [event, ...prev].slice(0, 100);
      });
      setServers((prev) =>
        prev.map((server) => {
          if (server.id !== event.serverId) return server;
          if (event.kind === "status.change") {
            const to = (event.response as { to?: PublicServer["status"] } | undefined)?.to;
            if (to) return { ...server, status: to };
            return server;
          }
          if (event.kind === "tool.call" || event.kind === "server.refresh") {
            if (event.status === "ok") return { ...server, status: "online", lastSeenAt: event.createdAt };
            if (event.status === "error" || event.status === "timeout") return { ...server, status: "error" };
          }
          if (event.kind === "device.event") {
            return { ...server, status: "online", lastSeenAt: event.createdAt };
          }
          return server;
        }),
      );
    }

    function handleBlock(raw: string) {
      let data = "";
      let id: string | null = null;
      for (const line of raw.split("\n")) {
        if (line.startsWith("id:")) id = line.slice(3).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (id) cursorRef.current = id;
      if (!data) return;
      try {
        applyEvent(JSON.parse(data) as AuditEvent);
      } catch {
        // ignore malformed frames
      }
    }

    async function pump() {
      while (!cancelled) {
        try {
          const query = cursorRef.current ? `?since=${encodeURIComponent(cursorRef.current)}` : "";
          const res = await fetch(`/api/events${query}`, {
            headers: { Authorization: `Bearer ${adminToken}` },
            signal: controller.signal,
            cache: "no-store",
          });
          if (!res.ok || !res.body) {
            setLive(false);
            await sleep(3000);
            continue;
          }
          setLive(true);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let boundary = buffer.indexOf("\n\n");
            while (boundary >= 0) {
              handleBlock(buffer.slice(0, boundary));
              buffer = buffer.slice(boundary + 2);
              boundary = buffer.indexOf("\n\n");
            }
          }
          setLive(false);
        } catch {
          if (cancelled) return;
          setLive(false);
        }
        await sleep(1500);
      }
    }

    void pump();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [adminToken]);

  /* ---------------------------------------------------------------- actions */
  async function submitServer(data: ServerFormData, id?: string) {
    setBusy(true);
    try {
      const res = await fetch(id ? `/api/servers/${id}` : "/api/servers", {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      if (!id) {
        const created = (await res.json()) as { server: PublicServer };
        await fetch("/api/servers/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ serverId: created.server.id }),
        }).catch(() => {});
      }
      setShowAdd(false);
      setEditing(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Hapus server ini? Tool cache-nya ikut terhapus.")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/servers/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      await refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Gagal hapus server");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshTools(serverId?: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/servers/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(serverId ? { serverId } : {}),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; tools?: number; errors?: unknown };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      await refresh();
      if (Array.isArray(body.errors) && body.errors.length > 0) {
        alert(`Sebagian server gagal refresh: ${JSON.stringify(body.errors)}`);
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "Gagal refresh tools");
    } finally {
      setBusy(false);
    }
  }

  function saveToken() {
    localStorage.setItem(TOKEN_KEY, adminToken.trim());
    setTokenSaved(true);
    setTimeout(() => setTokenSaved(false), 1500);
    void refresh();
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--bg-elev)] p-4 shadow-[var(--shadow)]">
        <h2 className="mb-2 text-sm font-semibold text-[var(--ink)]">Admin Token (untuk mutasi &amp; live stream)</h2>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="admin-token" className="sr-only">Admin token</label>
          <input
            id="admin-token"
            type="password"
            value={adminToken}
            onChange={(e) => setAdminToken(e.target.value)}
            placeholder="HEADMCP_ADMIN_TOKEN"
            className="flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm"
            autoComplete="off"
          />
          <button onClick={saveToken} className="rounded-lg border border-[var(--line)] px-3 py-2 text-sm hover:bg-[var(--bg)]">
            {tokenSaved ? "Tersimpan" : "Simpan"}
          </button>
        </div>
        <p className="mt-1 text-xs text-[var(--ink-muted)]">
          Token disimpan di localStorage browser, dikirim sebagai Bearer ke API. Event live butuh token yang sama.
        </p>
      </section>

      <section className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--bg-elev)] p-5 shadow-[var(--shadow)]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--ink)]">MCP Servers</h2>
            <p className="text-sm text-[var(--ink-muted)]">
              {servers.length} server terdaftar, {tools.length} tools ter-cache.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => void handleRefreshTools()} disabled={busy} className="rounded-lg border border-[var(--line)] px-3 py-2 text-sm hover:bg-[var(--bg)] disabled:opacity-50">
              Refresh Tools
            </button>
            <button onClick={() => { setEditing(null); setShowAdd(true); }} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-medium text-[var(--accent-ink)] hover:opacity-90">
              + Add Server
            </button>
          </div>
        </div>

        {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        {showAdd && !editing && (
          <div className="mb-4 rounded-lg border border-[var(--line)] bg-[var(--bg)] p-4">
            <h3 className="mb-3 text-sm font-semibold text-[var(--ink)]">Tambah MCP Server</h3>
            <ServerForm submitLabel="Tambah" busy={busy} onCancel={() => setShowAdd(false)} onSubmit={(data) => submitServer(data)} />
          </div>
        )}

        <div className="min-h-[320px]">
        {loading ? (
          <p className="text-sm text-[var(--ink-muted)]">Memuat...</p>
        ) : servers.length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">Belum ada server. Klik &quot;Add Server&quot; untuk mendaftarkan MCP upstream.</p>
        ) : (
          <div className="space-y-3">
            {servers.map((server) => {
              const serverTools = tools.filter((tool) => tool.serverSlug === server.slug);
              const isEditing = editing?.id === server.id;
              return (
                <div key={server.id} className="rounded-lg border border-[var(--line)] p-4">
                  {isEditing ? (
                    <div>
                      <h3 className="mb-3 text-sm font-semibold text-[var(--ink)]">Edit {server.name}</h3>
                      <ServerForm
                        submitLabel="Simpan"
                        busy={busy}
                        initial={{
                          name: server.name,
                          baseUrl: server.baseUrl,
                          transport: server.transport,
                          authType: server.authType,
                          authHeaderName: server.authHeaderName,
                          enabled: server.enabled,
                          timeoutMs: server.timeoutMs,
                          rateLimitPerMin: server.rateLimitPerMin,
                        }}
                        onCancel={() => setEditing(null)}
                        onSubmit={(data) => submitServer(data, server.id)}
                      />
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate font-medium text-[var(--ink)]">{server.name}</h3>
                            <StatusBadge status={server.status} />
                            {!server.enabled && <span className="text-xs text-[var(--ink-muted)]">(disabled)</span>}
                          </div>
                          <p className="mt-1 break-all text-xs text-[var(--ink-muted)]">{server.baseUrl}</p>
                          <p className="text-xs text-[var(--ink-muted)]">
                            slug: <code>{server.slug}</code> · transport: {server.transport} · auth: {server.authType}
                            {server.rateLimitPerMin ? ` · limit: ${server.rateLimitPerMin}/min` : ""}
                            {server.lastSeenAt ? ` · last seen: ${formatIsoShort(server.lastSeenAt)}` : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <button onClick={() => void handleRefreshTools(server.id)} disabled={busy} className="rounded border border-[var(--line)] px-3 py-2 text-xs hover:bg-[var(--bg)] disabled:opacity-50 sm:px-2 sm:py-1">
                            Refresh
                          </button>
                          <button onClick={() => setEditing(server)} className="rounded border border-[var(--line)] px-3 py-2 text-xs hover:bg-[var(--bg)] sm:px-2 sm:py-1">
                            Edit
                          </button>
                          <button onClick={() => void handleDelete(server.id)} disabled={busy} className="rounded border border-red-200 px-3 py-2 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50 sm:px-2 sm:py-1">
                            Hapus
                          </button>
                        </div>
                      </div>
                      <details className="mt-3">
                        <summary className="cursor-pointer text-xs text-[var(--ink-muted)] hover:text-[var(--ink)]">
                          {serverTools.length} tool ter-cache
                        </summary>
                        <div className="mt-2 max-h-48 overflow-auto rounded border border-[var(--line)] bg-[var(--bg)] p-2">
                          {serverTools.length === 0 ? (
                            <p className="text-xs text-[var(--ink-muted)]">Belum ada tool. Klik Refresh.</p>
                          ) : (
                            <ul className="space-y-1">
                              {serverTools.map((tool) => (
                                <li key={tool.namespacedName} className="text-xs">
                                  <code className="text-[var(--accent)]">{tool.namespacedName}</code>
                                  {tool.description ? <span className="text-[var(--ink-muted)]"> — {tool.description}</span> : null}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </details>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        </div>
      </section>

      <ToolTester tools={tools} authHeaders={authHeaders} />
      <LogsPanel events={logs} connected={live} />
    </div>
  );
}
