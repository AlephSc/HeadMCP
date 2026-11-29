import { Dashboard } from "@/components/dashboard";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm font-medium text-[var(--ink-muted)]">MCP Control Plane</p>
          <h1 className="text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-4xl">
            HeadMCP
          </h1>
          <p className="max-w-2xl text-sm text-[var(--ink-muted)]">
            Gateway terpusat untuk menggabungkan banyak MCP server menjadi satu endpoint.
            Daftarkan upstream, refresh tools, dan panggil tool lewat gateway.
          </p>
        </div>
        <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-elev)] px-3 py-2 text-xs text-[var(--ink-muted)]">
          <div>MCP endpoint: <code>/api/mcp</code></div>
          <div>Health: <code>/api/health</code></div>
        </div>
      </header>
      <Dashboard />
    </main>
  );
}
