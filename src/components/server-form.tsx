"use client";

import { useState } from "react";
import type { McpTransport, AuthType } from "@/types";

export interface ServerFormData {
  name: string;
  baseUrl: string;
  transport: McpTransport;
  authType: AuthType;
  authHeaderName?: string;
  authSecret?: string;
  enabled: boolean;
  timeoutMs?: number;
  rateLimitPerMin?: number;
}

interface Props {
  initial?: Partial<ServerFormData>;
  submitLabel: string;
  onSubmit: (data: ServerFormData) => Promise<void>;
  onCancel: () => void;
  busy?: boolean;
}

export function ServerForm({ initial, submitLabel, onSubmit, onCancel, busy }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "");
  const [transport, setTransport] = useState<McpTransport>(initial?.transport ?? "streamable-http");
  const [authType, setAuthType] = useState<AuthType>(initial?.authType ?? "none");
  const [authHeaderName, setAuthHeaderName] = useState(initial?.authHeaderName ?? "");
  const [authSecret, setAuthSecret] = useState("");
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [timeoutMs, setTimeoutMs] = useState(String(initial?.timeoutMs ?? 30000));
  const [rateLimitPerMin, setRateLimitPerMin] = useState(String(initial?.rateLimitPerMin ?? 0));
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !baseUrl.trim()) {
      setError("Name dan Base URL wajib diisi.");
      return;
    }
    try {
      await onSubmit({
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        transport,
        authType,
        authHeaderName: authType === "header" ? authHeaderName.trim() : undefined,
        authSecret: authType !== "none" && authSecret ? authSecret : undefined,
        enabled,
        timeoutMs: Number(timeoutMs) || undefined,
        rateLimitPerMin: Number(rateLimitPerMin) || 0,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan server");
    }
  }

  const inputClass =
    "w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]";
  const labelClass = "block text-sm font-medium text-[var(--ink)] mb-1";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}
      <div>
        <label htmlFor="srv-name" className={labelClass}>Nama Server</label>
        <input id="srv-name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: filesystem-local" required />
      </div>
      <div>
        <label htmlFor="srv-url" className={labelClass}>MCP Base URL</label>
        <input id="srv-url" className={inputClass} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://.../mcp" type="url" required />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="srv-transport" className={labelClass}>Transport</label>
          <select id="srv-transport" className={inputClass} value={transport} onChange={(e) => setTransport(e.target.value as McpTransport)}>
            <option value="streamable-http">Streamable HTTP</option>
            <option value="sse">SSE</option>
          </select>
        </div>
        <div>
          <label htmlFor="srv-auth" className={labelClass}>Auth</label>
          <select id="srv-auth" className={inputClass} value={authType} onChange={(e) => setAuthType(e.target.value as AuthType)}>
            <option value="none">None</option>
            <option value="bearer">Bearer token</option>
            <option value="header">Custom header</option>
          </select>
        </div>
      </div>
      {authType === "header" && (
        <div>
          <label htmlFor="srv-auth-header" className={labelClass}>Header Name</label>
          <input id="srv-auth-header" className={inputClass} value={authHeaderName} onChange={(e) => setAuthHeaderName(e.target.value)} placeholder="X-Api-Key" />
        </div>
      )}
      {authType !== "none" && (
        <div>
          <label htmlFor="srv-secret" className={labelClass}>
            Secret / Token {initial ? <span className="text-xs text-[var(--ink-muted)]">(kosongkan untuk mempertahankan)</span> : null}
          </label>
          <input id="srv-secret" className={inputClass} value={authSecret} onChange={(e) => setAuthSecret(e.target.value)} type="password" placeholder="Disimpan server-side saja" autoComplete="off" />
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="srv-timeout" className={labelClass}>Timeout (ms)</label>
          <input id="srv-timeout" className={inputClass} value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} type="number" min={1000} max={120000} step={500} />
        </div>
        <div>
          <label htmlFor="srv-rate" className={labelClass}>Rate limit / menit (0 = off)</label>
          <input id="srv-rate" className={inputClass} value={rateLimitPerMin} onChange={(e) => setRateLimitPerMin(e.target.value)} type="number" min={0} max={100000} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-[var(--ink)]">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Enabled
      </label>
      <div className="flex gap-2 justify-end pt-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-[var(--line)] px-4 py-2 text-sm text-[var(--ink)] hover:bg-[var(--bg)]">
          Batal
        </button>
        <button type="submit" disabled={busy} className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-50">
          {busy ? "Menyimpan..." : submitLabel}
        </button>
      </div>
    </form>
  );
}
