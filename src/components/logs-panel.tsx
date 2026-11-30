"use client";

import type { AuditEvent } from "@/types";
import { formatIsoShort } from "@/lib/utils";

function statusClass(status?: string): string {
  switch (status) {
    case "ok":
      return "text-[var(--ok)]";
    case "error":
      return "text-[var(--danger)]";
    case "timeout":
      return "text-[var(--warn)]";
    default:
      return "text-[var(--ink-muted)]";
  }
}

export function LogsPanel({ events, connected }: { events: AuditEvent[]; connected: boolean }) {
  return (
    <section className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--bg-elev)] p-5 shadow-[var(--shadow)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-[var(--ink)]">Logs</h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Audit command + status change, terbaru dulu.
          </p>
        </div>
        <span
          className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] px-3 py-1 text-xs"
          role="status"
          aria-live="polite"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-[var(--ok)]" : "bg-[var(--warn)]"}`}
            aria-hidden="true"
          />
          {connected ? "live" : "offline"}
        </span>
      </div>

      <div className="min-h-[160px]">
      {events.length === 0 ? (
        <p className="text-sm text-[var(--ink-muted)]">Belum ada event.</p>
      ) : (
        <div className="max-h-96 overflow-auto rounded-lg border border-[var(--line)]">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">Audit log HeadMCP</caption>
            <thead className="sticky top-0 bg-[var(--bg)]">
              <tr className="text-[var(--ink-muted)]">
                <th scope="col" className="px-3 py-2 font-medium">Waktu</th>
                <th scope="col" className="px-3 py-2 font-medium">Kind</th>
                <th scope="col" className="px-3 py-2 font-medium">Server</th>
                <th scope="col" className="px-3 py-2 font-medium">Tool</th>
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
                <th scope="col" className="px-3 py-2 font-medium">ms</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id} className="border-t border-[var(--line)] align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px]">
                    {formatIsoShort(event.createdAt).slice(11)}
                  </td>
                  <td className="px-3 py-2">{event.kind}</td>
                  <td className="px-3 py-2">{event.serverName ?? event.serverId ?? "—"}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{event.toolName ?? "—"}</td>
                  <td className={`px-3 py-2 font-medium ${statusClass(event.status)}`}>
                    {event.status ?? "—"}
                    {event.errorMessage ? (
                      <span className="block font-normal text-[var(--ink-muted)]">{event.errorMessage}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-[var(--ink-muted)]">{event.durationMs ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </section>
  );
}
