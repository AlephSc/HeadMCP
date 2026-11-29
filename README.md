# HeadMCP

HeadMCP adalah MCP gateway terpusat untuk menggabungkan banyak MCP server (cabang) menjadi satu endpoint MCP, dengan UI web untuk konfigurasi device/server, monitoring status, dan kontrol dua arah (AI ↔ device ↔ UI).

## Status

🚧 **In progress (MVP foundation)** — scaffold Next.js + kontrak PRD + kerangka gateway.

## Target MVP

- **P0**: Satu endpoint MCP gateway, UI konfigurasi server/device MCP, tool discovery.
- **P1**: Bidirectional command + ack, status monitoring real-time.
- **P2+**: Namespace tool per server, server switching, audit log, rate limiting.

Detail lengkap ada di [`docs/PRD.md`](./docs/PRD.md) dan keputusan arsitektur di [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

## Stack (MVP default)

- **Web/UI**: Next.js App Router, TypeScript strict, Tailwind CSS
- **MCP gateway**: Node.js runtime, `@modelcontextprotocol/sdk` (client + server adapters)
- **Storage (dev/MVP)**: SQLite (file lokal) untuk config server, tool cache, audit log
- **Validation**: Zod di setiap boundary
- **Auth (MVP)**: token per-upstream MCP + `HEADMCP_ADMIN_TOKEN` untuk UI/API mutasi

> Keputusan stack ini adalah *default MVP* agar bisa jalan lokal dan universal. Adapter transport/storage dirancang agar bisa dipindah ke Cloudflare Workers/DO atau deployment lain.

## Struktur

```text
.
├── docs/
│   ├── PRD.md
│   └── ARCHITECTURE.md
├── src/
│   ├── app/            # Next.js App Router (UI + route handlers)
│   ├── components/     # UI components
│   ├── lib/            # shared utils, validation, config
│   ├── server/         # MCP gateway, registry, adapters, storage
│   └── types/          # shared types
└── README.md
```

## Quick start (setelah dependency terpasang)

```bash
npm install
cp .env.example .env.local
npm run dev
```

## Environment variables

Lihat `.env.example`. Secret tidak boleh masuk `NEXT_PUBLIC_*`.

## Lisensi

MIT — lihat [LICENSE](./LICENSE).