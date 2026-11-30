# HeadMCP

HeadMCP adalah **MCP gateway terpusat**: banyak MCP server (cabang) digabung menjadi satu endpoint MCP dengan namespace aman, UI konfigurasi, kontrol dua arah, audit log real-time, dan hardening keamanan.

Live: **https://headmcp.alephsc25.workers.dev**

## Status

MVP selesai & ter-deploy (Cloudflare Workers + D1), sudah melewati siklus test → deploy → pentest → fix.

| Area | Kondisi |
|---|---|
| MCP gateway (`/api/mcp`, streamable HTTP) | ✅ tools diagregasi dari semua upstream aktif, prefix `<slug>__<tool>` |
| UI konfigurasi | ✅ SSR + add / edit / delete / enable, timeout & rate limit per server |
| Tool discovery | ✅ otomatis saat create & refresh |
| Kontrol dua arah | ✅ AI → device lewat tool; device → UI lewat `POST /api/events/ingest` |
| Monitoring real-time | ✅ SSE `/api/events`, status online/offline + `last_seen` (offline terderivasi) |
| Audit log | ✅ tabel `audit_log` + retensi 30 hari, endpoint `/api/logs`, panel Logs |
| Rate limit | ✅ per server **dan** per IP (`429` + `Retry-After`) |
| Auth | ✅ Bearer terpisah: admin / MCP client / device, constant-time, cek origin |
| Rahasia upstream | ✅ AES-GCM at-rest (`HEADMCP_SECRET_KEY`), tidak pernah ke browser |
| Test | ✅ 69 test (unit + integrasi + MCP end-to-end) + smoke 11 + pentest 48 |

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

Detail: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) · hasil audit: [`docs/PENTEST.md`](./docs/PENTEST.md).

## Storage

Satu cerita penyimpanan: **Cloudflare D1** di semua lingkungan.

- Produksi: binding `DB` (D1) di Worker.
- `npm run dev`: `initOpenNextCloudflareForDev()` memakai binding D1 yang sama lewat Miniflare (state di `.wrangler/`).
- Test/self-host Node murni: `node:sqlite` (fallback otomatis, tanpa native module).

Driver dipilih runtime; `HEADMCP_DRIVER=sqlite|d1` hanya untuk memaksa.

## Quick start (lokal)

```bash
npm install
cp .env.example .env.local     # isi token
npm run dev
```

Buka http://localhost:3000, tempel `HEADMCP_ADMIN_TOKEN` di panel token, lalu daftarkan upstream.

## Environment

| Variabel | Wajib | Keterangan |
|---|---|---|
| `HEADMCP_ADMIN_TOKEN` | produksi | Bearer untuk mutasi UI/API + stream event (≥16 char) |
| `HEADMCP_MCP_TOKEN` | produksi | Bearer untuk `/api/mcp` (fallback ke admin token) |
| `HEADMCP_DEVICE_TOKEN` | opsional | Token device untuk `/api/events/ingest` |
| `HEADMCP_SECRET_KEY` | disarankan | Kunci enkripsi AES-GCM untuk secret upstream at-rest |
| `HEADMCP_ALLOW_PRIVATE_UPSTREAMS` | opsional | `true` bila upstream LAN/loopback diizinkan (default: hanya non-produksi) |
| `HEADMCP_DB_PATH` | — | Path SQLite untuk mode Node (default `./data/headmcp.db`) |
| `HEADMCP_COMMAND_TIMEOUT_MS` | — | Timeout default tool call (default 30000) |
| `NEXT_PUBLIC_APP_URL` | — | Base URL publik (metadata, cek origin tambahan) |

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
| GET | `/api/debug-env` | admin | Nama binding + panjang nilai (diagnosa deploy) |

Meta-tool MCP: `headmcp__list_servers`, `headmcp__list_tools`, `headmcp__call_tool`, `headmcp__server_status`.

## Test & audit

```bash
npm run typecheck && npm run lint && npm test     # 69 test
BASE=... ADMIN_TOKEN=... bash scripts/smoke.sh    # 11 cek fungsional
BASE=... ADMIN_TOKEN=... MCP_TOKEN=... DEVICE_TOKEN=... bash scripts/pentest.sh   # 48 cek keamanan
```

## Deploy

Runbook lengkap: [`docs/DEPLOY.md`](./docs/DEPLOY.md).

```bash
npm run build:cf     # bundle Worker (OpenNext)
npm run deploy
```

## Keamanan

- **Auth**: tiga token terpisah, perbandingan constant-time, cek origin (same-host atau `NEXT_PUBLIC_APP_URL`), MCP tidak menerima token admin.
- **Secret upstream**: AES-GCM at-rest bila `HEADMCP_SECRET_KEY` diset; tidak pernah dikembalikan API (`toPublicServer`).
- **SSRF**: hanya http(s), tanpa credential inline, metadata cloud diblokir, host privat/loopback ditolak di produksi kecuali di-opt-in.
- **Header injection**: nama header divalidasi sebagai token RFC, header milik transport (`Host`, `Content-Length`, `Cookie`, …) ditolak.
- **Payload**: body JSON dibatasi 256 KB (device 64 KB) sebelum parsing; semua input lewat Zod.
- **CSP**: nonce + `strict-dynamic` tanpa `unsafe-inline` untuk script; HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`.
- **Cache**: semua `/api/*` `no-store`.
- **Rate limit**: per server (429 + `Retry-After`) dan per IP untuk mutasi/MCP/device.
- **Audit**: retensi 30 hari (prune ter-sampling), payload dipotong.
- **Supply chain**: `npm audit` bersih (0 vulnerabilities).

## Batasan yang diketahui

- Metadata server (nama, URL upstream, status) dapat dibaca tanpa token — UI dashboard sengaja publik, tapi tidak ada secret di dalamnya.
- Satu token device bersama untuk semua device (belum per-device credential).
- SSE menutup koneksi tiap 5 menit; klien menyambung ulang otomatis.
- Satu operator, belum multi-tenant/RBAC.
- Device fisik butuh bridge MCP; belum ada firmware contoh.

## Lisensi

MIT — lihat [LICENSE](./LICENSE).
