# HeadMCP

HeadMCP adalah **MCP gateway terpusat**: banyak MCP server (cabang) digabung menjadi satu endpoint MCP dengan namespace aman, UI konfigurasi, kontrol dua arah, dan audit log real-time.

Live: **https://headmcp.alephsc25.workers.dev**

## Status

MVP selesai & ter-deploy (Cloudflare Workers + D1). Semua fase P0–P3 di [`docs/PRD.md`](./docs/PRD.md) terimplementasi.

| Area | Kondisi |
|---|---|
| MCP gateway (`/api/mcp`, streamable HTTP) | ✅ tools diagregasi dari semua upstream aktif, prefix `<slug>__<tool>` |
| UI konfigurasi | ✅ add / edit / delete / enable, timeout & rate limit per server |
| Tool discovery | ✅ otomatis saat create & refresh |
| Kontrol dua arah | ✅ AI → device lewat tool; device → UI lewat `POST /api/events/ingest` |
| Monitoring real-time | ✅ SSE `/api/events`, status online/offline/error + `last_seen` |
| Audit log | ✅ tabel `audit_log`, endpoint `/api/logs`, panel Logs |
| Rate limit | ✅ per server, `429` + `Retry-After` |
| Auth | ✅ Bearer admin untuk UI/mutasi, token MCP terpisah, token device terpisah |
| Test | ✅ 42 test (unit + integrasi + MCP end-to-end) |

## Arsitektur singkat

```text
AI client ──Bearer MCP token──▶ /api/mcp ─┐
                                          ├─▶ gateway (namespace, rate limit, timeout, audit)
Operator ──Bearer admin token──▶ /api/* ──┘        │
                                                   ├─▶ upstream MCP A (streamable-http/SSE)
                                                   ├─▶ upstream MCP B
                                                   └─▶ device bridge
Device ──x-device-token──▶ /api/events/ingest ──▶ SSE /api/events ──▶ UI
```

Detail: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

## Quick start (lokal)

```bash
npm install
cp .env.example .env.local     # isi token
npm run dev
```

Buka http://localhost:3000, tempel `HEADMCP_ADMIN_TOKEN` di panel token, lalu daftarkan upstream.

Storage lokal memakai `node:sqlite` (file `./data/headmcp.db`); produksi memakai Cloudflare D1. Driver dipilih otomatis (`HEADMCP_DRIVER=sqlite|d1` untuk memaksa).

## Environment

| Variabel | Wajib | Keterangan |
|---|---|---|
| `HEADMCP_ADMIN_TOKEN` | produksi | Bearer untuk mutasi UI/API + stream event (≥16 char) |
| `HEADMCP_MCP_TOKEN` | produksi | Bearer untuk `/api/mcp` (fallback ke admin token) |
| `HEADMCP_DEVICE_TOKEN` | opsional | Token device untuk `/api/events/ingest` |
| `HEADMCP_DB_PATH` | — | Path SQLite lokal (default `./data/headmcp.db`) |
| `HEADMCP_COMMAND_TIMEOUT_MS` | — | Timeout default tool call (default 30000) |
| `NEXT_PUBLIC_APP_URL` | — | Base URL publik untuk metadata & cek origin |

## API

| Method | Path | Auth | Fungsi |
|---|---|---|---|
| POST | `/api/mcp` | MCP token | Transport MCP (JSON-RPC, stateless) |
| GET/POST | `/api/servers` | admin (POST) | List / daftar upstream |
| GET/PATCH/DELETE | `/api/servers/:id` | admin (mutasi) | Detail / ubah / hapus |
| POST | `/api/servers/refresh` | admin | Discovery tool (semua atau `{serverId}`) |
| GET | `/api/tools` | — | Katalog tool ter-cache |
| POST | `/api/tools/call` | admin | Panggil tool `{namespacedName, arguments}` |
| GET | `/api/logs` | admin | Audit log (`limit`, `after`, `serverId`) |
| GET | `/api/events` | admin | SSE status + audit |
| POST | `/api/events/ingest` | device token | Event dari device |
| GET | `/api/health` | — | Health + driver DB + jumlah server/tool |
| GET | `/api/debug-env` | — | Nama binding + panjang nilai (diagnosa deploy) |

Meta-tool MCP: `headmcp__list_servers`, `headmcp__list_tools`, `headmcp__call_tool`, `headmcp__server_status` (server switching aman secara namespace).

## Test

```bash
npm run typecheck && npm run lint && npm test
```

Test integrasi menjalankan upstream MCP HTTP sungguhan (bukan stub) untuk menguji discovery, proxy, timeout, rate limit, dan endpoint MCP.

Smoke test produksi:

```bash
BASE=https://headmcp.alephsc25.workers.dev \
ADMIN_TOKEN=... MCP_TOKEN=... DEVICE_TOKEN=... \
bash scripts/smoke.sh
```

## Deploy

Runbook lengkap: [`docs/DEPLOY.md`](./docs/DEPLOY.md).

```bash
npm run build:cf     # bundle Worker (OpenNext)
npm run deploy
```

## Keamanan

- Semua boundary divalidasi Zod; secret upstream tidak pernah dikirim ke browser.
- CSP ketat dengan nonce (`script-src 'self' 'nonce-…' 'strict-dynamic'`), tanpa `unsafe-inline` untuk script.
- Mutasi menolak origin asing; response berisi HSTS di produksi.
- Audit log merahasiakan payload besar (dipotong) dan menyimpan nama server/tool, status, durasi.

## Batasan MVP

- Satu operator (belum multi-tenant/RBAC).
- Stream event menutup koneksi tiap 5 menit lalu klien menyambung ulang (batas Worker).
- Device fisik butuh bridge MCP; belum ada firmware contoh.
- Token device masih satu nilai bersama untuk semua device.

## Lisensi

MIT — lihat [LICENSE](./LICENSE).
