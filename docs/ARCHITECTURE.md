# Architecture — HeadMCP

## Keputusan final

| Keputusan | Pilihan | Catatan |
|---|---|---|
| Runtime | Cloudflare Workers (OpenNext) | Worker + static assets; tidak ada server Node terus-menerus |
| Storage | Cloudflare D1 (produksi) / `node:sqlite` (lokal, test) | Driver dipilih runtime lewat binding `DB` atau `HEADMCP_DRIVER` |
| Realtime | SSE `/api/events` yang **mem-poll store** | Benar antar-isolate; tidak bergantung pub/sub in-memory |
| Kontrol 2 arah | Tool call AI→device + `POST /api/events/ingest` device→UI | Ack/tool result < 3s terukur; event masuk < 5s |
| Auth | Bearer terpisah: admin, MCP client, device | Perbandingan constant-time, cek origin untuk mutasi |
| Rate limit | Tabel `rate_limits`, fixed window 60s | Atomik (`ON CONFLICT … RETURNING`), jalan antar-isolate; per server + per IP |
| Secret upstream | AES-GCM at-rest (`HEADMCP_SECRET_KEY`) | `src/server/crypto.ts`; row plaintext lama tetap terbaca |
| Render | Dashboard di-render server (RSC) lalu dihidrasi | LCP/CLS baik, nama server ter-escape di HTML |
| Status | Terderivasi saat baca (10 menit tanpa `last_seen` → offline) | Tanpa cron, `src/server/status.ts` |
| Namespace | `<serverSlug>__<toolName>` + prefix `headmcp__` dicadangkan | Slug unik, collision antar-server tidak mungkin |

## Komponen

```mermaid
flowchart LR
  Agent[AI Agent / MCP Client] -->|Bearer MCP| GW[MCP Gateway /api/mcp]
  UI[Web UI] -->|Bearer admin| API[Route Handlers]
  Device[Device / bridge] -->|x-device-token| ING[/api/events/ingest/]
  API --> Reg[Registry + Tool Cache]
  GW --> Reg
  Reg --> DB[(D1 / SQLite)]
  GW --> Up[Upstream adapter streamable-http/SSE]
  Up --> S1[Upstream MCP]
  GW --> Audit[(audit_log)]
  Reg --> Audit
  Audit --> SSE[/api/events SSE/]
  SSE --> UI
```

## Hardening request

- Body JSON dibatasi 256 KB (device 64 KB) sebelum parsing (`src/server/http.ts`).
- URL upstream lewat `src/lib/url-guard.ts`: http(s) saja, tanpa credential inline, metadata cloud diblokir, host privat/loopback ditolak di produksi kecuali `HEADMCP_ALLOW_PRIVATE_UPSTREAMS=true`.
- Nama header auth divalidasi sebagai token RFC dan tidak boleh header milik transport.
- Rate limit per IP untuk mutasi (60/menit), MCP (240/menit), device (240/menit).
- `/api/*` selalu `Cache-Control: no-store`; error store disanitasi di route.

## Batas kepercayaan

- Input UI/API/device: tidak dipercaya, divalidasi Zod (`src/lib/validation.ts`).
- Response upstream: data eksternal; error di-sanitize jadi teks MCP sebelum keluar.
- Secret upstream: hanya kolom DB server-side, tidak pernah dikembalikan (`toPublicServer`).
- Mutasi: token admin + cek origin (same-host atau `NEXT_PUBLIC_APP_URL`).

## Model data

- `servers` — id, name, slug unik, base_url, transport, auth, secret, enabled, status, last_seen_at, timeout_ms, rate_limit_per_min, timestamps.
- `tool_cache` — hasil discovery per server (FK cascade), nama ter-namespace + schema JSON.
- `audit_log` — kind (`server.create|update|delete|refresh`, `tool.call`, `device.event`, `status.change`), actor, status, durasi, payload teredaksi.
- `device_events` — event dari device untuk UI.
- `rate_limits` — key, window_start, count (bucket per server dan per IP).

Migrasi idempotent dijalankan saat koneksi pertama (`src/server/db.ts`), dan tersedia di `db/schema.sql` untuk pre-provision D1.

## Alur gateway

1. `tools/list`: meta-tool + tool ter-cache dari server enabled (discovery on-demand bila cache kosong).
2. `tools/call`: `headmcp__*` → handler meta; selain itu parse prefix → server → rate limit → timeout per server → proxy.
3. Setiap hasil (ok/error/timeout) menulis audit + update `status`/`last_seen_at`.
4. `status.change` hanya dicatat saat status benar-benar berubah.

## Realtime

- `/api/events` mengirim frame `audit` dengan cursor `created_at|id`, heartbeat 15s, tutup di 5 menit; klien menyambung ulang dengan `Last-Event-ID`.
- Poll store tiap 2s membuat isolate mana pun melihat perubahan (termasuk dari device/instance lain).

## Keamanan transport & header

- Middleware menetapkan CSP nonce, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS (produksi).
- `/api/mcp` menerima Bearer MCP; tanpa token → 401/503.

## Observability

- `/api/health` (driver, jumlah server/tool, latency), audit log, `wrangler tail`, Observability Worker aktif.

## Migrasi lanjutan

- `SqlClient` (`src/server/db.ts`) adalah seam tunggal: Postgres/Hyperdrive tinggal menambah driver.
- Transport upstream terisolasi di `src/server/upstream.ts`; stdio/WS bisa ditambah tanpa menyentuh route.
- Auth provider terisolasi di `src/server/auth.ts` (OAuth/OIDC/mTLS menyusul).
