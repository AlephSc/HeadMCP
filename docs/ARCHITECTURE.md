# Architecture — HeadMCP MVP

## Keputusan Default (dicatat eksplisit)

Karena PRD awal masih punya blocker, iterasi ini mengunci **default MVP** yang reversible:

| Keputusan | Pilihan MVP | Alasan | Reversible ke |
|---|---|---|---|
| Stack | Next.js App Router + TypeScript + Node MCP SDK | Jalan lokal, UI+API satu repo, universal untuk berbagai MCP transport | Cloudflare Workers/DO adapter |
| Storage | SQLite (file lokal) | Simple, persistence lokal, mudah migrasi | D1/Postgres/KV |
| Auth | Token statis per upstream MCP + `HEADMCP_ADMIN_TOKEN` untuk UI mutasi | MVP cepat, no OAuth dependency | OAuth/OIDC per server, mTLS |
| Realtime UI | Server-Sent Events (SSE) untuk status/log stream; WebSocket opsional fase lanjut | Lebih simple di Next route handler | WebSocket/DO hibernation |
| Scope device | Fokus MCP server software dulu; device fisik lewat MCP bridge | Universal tanpa firmware lock-in | ESP32/Arduino direct bridge |

## Komponen

```mermaid
flowchart LR
  Agent[AI Agent / MCP Client] -->|MCP HTTP/SSE| Gateway[HeadMCP Gateway Endpoint]
  UI[Web UI] -->|REST + SSE| API[Next.js Route Handlers]
  API --> Registry[Server Registry]
  Gateway --> Registry
  Registry --> DB[(SQLite)]
  Registry --> Adapter1[Upstream MCP Adapter]
  Adapter1 --> S1[Upstream MCP Server A]
  Adapter1 --> S2[Upstream MCP Server B]
  Adapter1 --> S3[Device Bridge MCP]
  Gateway --> Audit[Audit Log]
  API --> Audit
```

## Batas Kepercayaan

- **Client/UI input**: tidak dipercaya. Semua payload divalidasi Zod.
- **Upstream MCP response**: diperlakukan sebagai data eksternal; error di-sanitize sebelum ke UI.
- **Secrets**: token upstream hanya di server env/DB terenkripsi-at-rest (MVP: env/file local, jangan log).
- **Mutations**: hanya lewat server route handler dengan auth admin token + CSRF/origin check.

## Model Data Awal

### `servers`
- `id` (uuid)
- `name` (slug, unik)
- `base_url`
- `transport` (`streamable-http` | `sse`)
- `auth_type` (`bearer` | `none` | `header`)
- `auth_secret_ref` (referensi env/key; MVP: encrypted blob/local secret)
- `enabled` (bool)
- `status` (`online` | `offline` | `error` | `unknown`)
- `last_seen_at`
- `created_at`, `updated_at`

### `tool_cache`
- `server_id`
- `tool_name`
- `namespaced_name` (`{serverSlug}_{toolName}`)
- `description`
- `input_schema_json`
- `last_synced_at`

### `command_logs`
- `id`
- `server_id`
- `tool_name`
- `request_json` (redacted)
- `response_json` (redacted/truncated)
- `status` (`pending` | `ok` | `error` | `timeout`)
- `duration_ms`
- `created_at`

## MCP Gateway Behavior

1. **List tools**: agregasi tool dari semua server enabled+online; namespace default `{server}_{tool}`.
2. **Call tool**: route berdasarkan prefix namespace ke upstream adapter.
3. **Timeout**: default 30s command, ack cepat untuk status pending.
4. **Error mapping**: upstream error dinormalisasi ke bentuk MCP error yang aman.
5. **Refresh**: sync tools saat add/update server, dan periodic refresh.

## Security Baseline (F3)

- Zod schema untuk semua API input dan config MCP.
- Admin auth untuk mutasi (`Authorization: Bearer <HEADMCP_ADMIN_TOKEN>`).
- Origin check untuk mutating browser requests.
- Rate limit basic per IP/token (MVP in-memory; produksi: Redis/KV).
- Audit log untuk config changes dan tool calls (redact secrets).
- CSP ketat, tanpa `unsafe-inline`.
- Tidak ada secrets di `NEXT_PUBLIC_*`.

## Observability

- Structured logs (server-side) dengan request id.
- Audit log table untuk command/config events.
- Health endpoint `/api/health`.
- UI status stream via SSE `/api/events`.

## Rencana Migrasi

- **Storage adapter interface**: `ServerRepository` bisa diganti SQLite -> D1/Postgres.
- **Transport adapter interface**: streamable-http/SSE sekarang, stdio bridge/WS nanti.
- **Auth provider interface**: static token sekarang, OAuth/OIDC nanti.
- **Edge deployment**: pisahkan gateway core dari Next route agar bisa dibundle ke Worker/DO.