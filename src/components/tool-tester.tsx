"use client";

import { useMemo, useRef, useState } from "react";

export interface TesterTool {
  namespacedName: string;
  name: string;
  description?: string;
  serverSlug: string;
}

interface Props {
  tools: TesterTool[];
  authHeaders: () => Record<string, string>;
}

type Status = "idle" | "pending" | "ok" | "error";

export function ToolTester({ tools, authHeaders }: Props) {
  const [selected, setSelected] = useState("");
  const [args, setArgs] = useState("{}");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const lastRequest = useRef<{ tool: string; args: string } | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, TesterTool[]>();
    for (const tool of tools) {
      const list = map.get(tool.serverSlug) ?? [];
      list.push(tool);
      map.set(tool.serverSlug, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [tools]);

  async function run(retry = false) {
    setError(null);
    setResult(null);
    const tool = retry && lastRequest.current ? lastRequest.current.tool : selected;
    const rawArgs = retry && lastRequest.current ? lastRequest.current.args : args;
    if (!tool) {
      setError("Pilih tool dulu.");
      return;
    }
    let parsedArgs: unknown;
    try {
      parsedArgs = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      setError("Arguments harus JSON valid.");
      return;
    }

    lastRequest.current = { tool, args: rawArgs };
    setCanRetry(true);
    setStatus("pending");
    const started = performance.now();
    try {
      const res = await fetch("/api/tools/call", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ namespacedName: tool, arguments: parsedArgs }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: unknown;
        error?: string;
        durationMs?: number;
      };
      setElapsedMs(Math.round(performance.now() - started));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setResult(JSON.stringify({ durationMs: body.durationMs, result: body.result }, null, 2));
      setStatus(body.ok ? "ok" : "error");
      if (body.ok === false) setError("Tool mengembalikan isError (lihat result).");
    } catch (err) {
      setElapsedMs(Math.round(performance.now() - started));
      setError(err instanceof Error ? err.message : "Gagal memanggil tool");
      setStatus("error");
    }
  }

  const pending = status === "pending";

  return (
    <section className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--bg-elev)] p-5 shadow-[var(--shadow)]">
      <h2 className="text-lg font-semibold text-[var(--ink)]">Tool Tester</h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Panggil tool lewat gateway tanpa perlu MCP client. {tools.length} tool tersedia.
      </p>
      <div className="space-y-3">
        <div>
          <label htmlFor="tester-tool" className="mb-1 block text-sm font-medium text-[var(--ink)]">
            Tool
          </label>
          <select
            id="tester-tool"
            className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={pending}
          >
            <option value="">— pilih tool —</option>
            {grouped.map(([slug, list]) => (
              <optgroup key={slug} label={slug}>
                {list.map((tool) => (
                  <option key={tool.namespacedName} value={tool.namespacedName}>
                    {tool.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tester-args" className="mb-1 block text-sm font-medium text-[var(--ink)]">
            Arguments (JSON)
          </label>
          <textarea
            id="tester-args"
            className="h-28 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 font-mono text-sm"
            value={args}
            onChange={(e) => setArgs(e.target.value)}
            spellCheck={false}
            disabled={pending}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => void run()}
            disabled={pending}
            className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Menjalankan…" : "Run tool"}
          </button>
          {status === "error" && canRetry ? (
            <button
              onClick={() => void run(true)}
              disabled={pending}
              className="rounded-lg border border-[var(--line)] px-4 py-2 text-sm hover:bg-[var(--bg)]"
            >
              Coba lagi
            </button>
          ) : null}
          <span className="text-xs text-[var(--ink-muted)]" role="status" aria-live="polite">
            {pending
              ? "menunggu ack… (timeout mengikuti setting server)"
              : elapsedMs !== null
                ? `${status === "ok" ? "ok" : "gagal"} dalam ${elapsedMs} ms`
                : ""}
          </span>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
        </div>
        {result && (
          <pre className="max-h-72 overflow-auto rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 text-xs">
            {result}
          </pre>
        )}
      </div>
    </section>
  );
}
