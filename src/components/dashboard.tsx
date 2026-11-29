"use client";

import { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "./status-badge";
import { ServerForm, type ServerFormData } from "./server-form";
import type { McpServerConfig } from "@/types";

type PublicServer = Omit<McpServerConfig, "authSecret"> & { hasSecret?: boolean };

interface ToolInfo {
  namespacedName: string;
  name: string;
  description?: string;
  serverSlug: string;
}

function getAdminToken(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("headmcp_admin_token") ?? "";
}

function authHeaders(): Record<string, string> {
  const token = getAdminToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function Dashboard() {
  const [servers, setServers] = useState<PublicServer[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adminToken, setAdminToken] = useState("");
  const [tokenSaved, setTokenSaved] = useState(false);

  useEffect(() => {
    setAdminToken(getAdminToken());
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [srvRes, toolsRes] = await Promise.all([
        fetch("/api/servers", { cache: "no-store" }),
        fetch("/api/tools", { cache: "no-store" }),
      ]);
      if (!srvRes.ok) throw new Error(`Failed to load servers: ${srvRes.status}`);
      if (!toolsRes.ok) throw new Error(`Failed to load tools: ${toolsRes.status}`);
      const srvJson = (await srvRes.json()) as { servers: PublicServer[] };
      const toolsJson = (await toolsRes.json()) as { tools: ToolInfo[] };
      setServers(srvJson.servers ?? []);
      setTools(toolsJson.tools ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleAdd(data: ServerFormData) {
    setBusy(true);
    try {
      const res = await fetch("/api/servers", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setShowAdd(false);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Hapus server ini?")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/servers/${id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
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
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      await refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Gagal refresh tools");
    } finally {
      setBusy(false);
    }
  }

  function saveToken() {
    localStorage.setItem("headmcp_admin_token", adminToken.trim());
    setTokenSaved(true);
    setTimeout(() => setTokenSaved(false), 1500);
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--bg-elev)] p-4 shadow-[var(--shadow)]">
        <h2 className="text-sm font-semibold text-[var(--ink)] mb-2">Admin Token (untuk mutasi)</h2>
        <div className="flex gap-2">
          <input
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
        <p className="mt-1 text-xs text-[var(--ink-muted)]">Token disimpan di localStorage browser, dikirim sebagai Bearer ke API mutasi.</p>
      </section>

      <section className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--bg-elev)] p-5 shadow-[var(--shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--ink)]">MCP Servers</h2>
            <p className="text-sm text-[var(--ink-muted)]">{servers.length} server terdaftar, {tools.length} tools ter-cache.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => void handleRefreshTools()} disabled={busy} className="rounded-lg border border-[var(--line)] px-3 py-2 text-sm hover:bg-[var(--bg)] disabled:opacity-50">
              Refresh Tools
            </button>
            <button onClick={() => setShowAdd(true)} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-medium text-[var(--accent-ink)] hover:opacity-90">
              + Add Server
            </button>
          </div>
        </div>

        {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        {showAdd && (
          <div className="mb-4 rounded-lg border border-[var(--line)] bg-[var(--bg)] p-4">
            <h3 className="text-sm font-semibold text-[var(--ink)] mb-3">Tambah MCP Server</h3>
            <ServerForm submitLabel="Tambah" busy={busy} onCancel={() => setShowAdd(false)} onSubmit={handleAdd} />
          </div>
        )}

        {loading ? (
          <p className="text-sm text-[var(--ink-muted)]">Memuat...</p>
        ) : servers.length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">Belum ada server. Klik &quot;Add Server&quot; untuk mendaftarkan MCP upstream.</p>
        ) : (
          <div className="space-y-3">
            {servers.map((s) => {
              const serverTools = tools.filter((t) => t.serverSlug === s.slug);
              return (
                <div key={s.id} className="rounded-lg border border-[var(--line)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-medium text-[var(--ink)] truncate">{s.name}</h3>
                        <StatusBadge status={s.status} />
                        {!s.enabled && <span className="text-xs text-[var(--ink-muted)]">(disabled)</span>}
                      </div>
                      <p className="text-xs text-[var(--ink-muted)] mt-1 break-all">{s.baseUrl}</p>
                      <p className="text-xs text-[var(--ink-muted)]">
                        slug: <code>{s.slug}</code> · transport: {s.transport} · auth: {s.authType}
                        {s.lastSeenAt ? ` · last seen: ${new Date(s.lastSeenAt).toLocaleString()}` : ""}
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button onClick={() => void handleRefreshTools(s.id)} disabled={busy} className="rounded border border-[var(--line)] px-2 py-1 text-xs hover:bg-[var(--bg)] disabled:opacity-50">
                        Refresh
                      </button>
                      <button onClick={() => void handleDelete(s.id)} disabled={busy} className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50">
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
                          {serverTools.map((t) => (
                            <li key={t.namespacedName} className="text-xs">
                              <code className="text-[var(--accent)]">{t.namespacedName}</code>
                              {t.description ? <span className="text-[var(--ink-muted)]"> — {t.description}</span> : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </details>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
