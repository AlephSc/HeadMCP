# PRD: MCP Server dengan UI Konfigurasi & Kontrol 2 Arah

## 1. Overview

**Project name:** MCP Universal Gateway & Config UI  
**Purpose:** Mengoperasikan MCP server yang bisa terkoneksi ke MCP lainnya, dengan tools yang universal (bisa buat server, IoT, dan sistem lainnya). Dilengkapi UI website untuk konfigurasi device, monitoring status, dan pengiriman command 2 arah (AI ↔ Device ↔ UI).

**Masalah yang disolve:** AI agent butuh satu endpoint MCP yang bisa mengakses tools dari banyak server/device berbeda, dengan konfigurasi yang tercentralisasi dan bisa dieksekusi lewat UI web.

**Solusi:** MCP Gateway/Aggregator yang:
- Menampung banyak MCP server underlying
- Menyediakan unified tool namespace (tools namespace per server bihind bentrok)
- UI konfig untuk menambah/edit device/server MCP
- Bidirectional flow: AI command → device, Device event → UI monitoring

---

## 2. Background and Problem

LLM agents butuh akses ke banyak tools dari berbagai sistem (database, IoT, API, layanan dalam). Masalahnya:
- Setiap MCP server butuh koneksi tersendiri di client config
- Tools dari server berbeda bisa bentrok nama
- Tidak ada antarmuka unified untuk mengelola banyak device/server
- Kontrol 2 arah (AI ↔ Device) butuh infrastruktur tambahan

Kebutuhan: Satu endpoint MCP yang nampil tools tergabung dari banyak backend, dengan UI untuk mengelola koneksi dan melihat status device.

---

## 3. Goals and Measurable Success Criteria

| Goal | Metric |
|------|--------|
| **Unified tool catalog** | Minimal 20 tools terdaftar dari 3+ backend MCP berbeda tanpa bentrok nama |
| **Bidirectional control** | Command dari AI dieksekusi ke device dengan ack response dalam < 3 detik |
| **UI konfigurasi** | UI bisa menambah/edit/menghapus device MCP dalam < 2 menit |
| **Bidirectional event** | Device status change terkirim ke UI dalam < 5 detik |
| **Authentication** | Setiap request MCP terotentikasi, tidak ada anon access |
| **Production readiness** | `tsc --noEmit` green, production build lulus, zero console error |

---

## 4. Target Users and Platforms

| User | Platform | Minimal Constraint |
|------|----------|-------------------|
| AI Developer / Agent | Browser/CLI, connect ke MCP gateway endpoint | Stack TypeScript, bisa pakai npm packages |
| Device Operator | Website (responsive) | Browser modern, mobile-friendly |
| End User (opsional) | — | — |

**Platforms:** Web (Next.js App Router), MCP client (Desktop/CLI agent), Device firmware (bisa berupa ESP32, Arduino, atau sistem lain).

---

## 5. Features / User Stories (Prioritized)

| ID | Fitur | Deskripsi | Prioritas |
|----|-------|-----------|-----------|
| P0 | **MCP Gateway Endpoint** | Single `/mcp` endpoint yang nampilin unified tools dari semua server terdaftar | P0 |
| P0 | **UI Konfigurasi Device** | Form menambah device: name, MCP URL, transport type (SSE/streamable-http), token/auth | P0 |
| P0 | **Tool Discovery** | UI menampilkannya tools yang tersedia dari device terhubung | P0 |
| P1 | **Bidirectional Command** | AI bisa kirim command lewat MCP → device, device return status/ack | P1 |
| P1 | **Status Monitoring** | UI real-time menampilkan status device (online/offline, last_seen) | P1 |
| P2 | **Tool Namespace per Server** | Tools namespace: `servername_toolname` hindari bentrok | P2 |
| P2 | **MCP Server Switching** | Bisa switch antar server MCP yang terdaftar di dalam satu session | P2 |
| P3 | **Audit Log** | Log tiap command dan status change untuk debugging | P3 |
| P3 | **Rate Limiting** | Per-device rate limit agar tidak overloading | P3 |

---

## 6. Non-Functional Requirements

| Category | Requirements |
|----------|------------|
| **Performance** | Lighthouse Performance > 90; tool list load < 2 detik |
| **Security** | CSP no unsafe-inline; Zod validation tiap boundary; mutations hanya server-side; secrets di env; OAuth atau token per-device |
| **Accessibility** | WCAG AA contrast 4.5:1; fokus visible; screen reader support |
| **Reliability** | Hibernation-safe: state penting simpan di DO storage (KV/D1); retry otomatis koneksi |
| **Scalability** | Bisa menampung 50+ device terhubung bersamaan |
| **SEO** | OpenGraph + JSON-LD untuk landing page; semantic HTML |

---

## 7. Platform and Technology

| Area | Decision | Reason |
|------|----------|--------|
| **Frontend framework** | Next.js 16 App Router + TypeScript strict | Stack modern, RSC compliant, generateMetadata bawaan |
| **Styling** | Tailwind CSS + design tokens at `:root` | Konistensi, responsive, warna hierarchy 60-30-10 |
| **Backend** | Cloudflare Workers + Durable Object | MCP native support, built-in KV/D1 storage, WebSocket, hibernation-safe |
| **Database** | D1 (Cloudflare) atau SQLite lokal | Simpan config device, mapping tool, status |
| **UI Library** | Radix UI components + custom tokens | Accessible dari dasar |
| **Auth** | OAuth per-device atau mTLS token dari Worker | Least-privilege per device |
| **Deployment** | Vercel atau Cloudflare Pages | Matching ecosystem, upload cap tolerable |

**Stack recommendation:** Kalau butuh integrasi MCP native → Cloudflare Workers + Durable Object. Kalau butuh ecosystem Next.js ecosystem → Next.js App Router + MCP client library (`@modelcontextprotocol/client`).

---

## 8. Concise UI/UX

**Alur utama:**
1. User buka UI → lihat daftar device MCP yang terdaftar
2. Klik "Add Device" → masukin MCP URL, token, transport type
3. UI connect ke MCP server, daftar tools yang tersedia
4. AI agent (atau user) bisa panggil tool lewat MCP endpoint
5. Device mengeksekusi command, kirim status balik ke UI via WebSocket
6. UI menampilkan status real-time

**Screen list:**
- Dashboard: daftar device + status (online/offline)
- Add/Edit Device: form konfigurasi MCP connection
- Tool Tester: coba tools dari device terhubung (manual trigger)
- Logs: history command + status change

**Main flow (desktop):**
```
Dashboard
  └─ Device card → status + quick actions (restart, trigger tool)
Add Device form
  └─ Input: name, MCP URL, token, transport
  └─ Button: Connect → daftar tools muncul
Tool Test
  └─ Pilih tool → kirim payload → lihat result
Logs
  └─ List event terurut terbaru
```

---

## 9. Edge Cases and Error Handling

| Scenario | Handling |
|----------|----------|
| Device terputus tengah command | UI menampilkan "pending", timeout setelah 5 detik → mark "failed", tunjukkan retry button |
| MCP server error (401/403) | UI nampilin error message dari server, ga keboot device connection |
| Tool name bentrok antar server | Namespace tiap tool: `serverId_toolName`, default prefix server name |
| User buka UI di mobile | Layout responsive, tombol besar, input sederhana |
| Hibernation DO | State config + daftar device simpan di KV, setelah wake connect otomatis ulang |
| Rate limit terlampaui | UI nampilin pesan "rate limit, coba lagi setelah X detik" (dari Retry-After header) |

---

## 10. Out of Scope (diluar iterasi ini)

- Multi-tenant per-organisasi (hanya single-user/single-project untuk iterasi awal)
- GraphQL MCP variant (Hanya REST/JSON-RPC MCP standard)
- Real-time WebSocket ke device luar jaringan (hanya dalam LAN/ke server Cloudflare)
- AI model training atau fine-tuning
- Integrasi dengan third-party LLM selain MCP standard

---

## 11. Release Roadmap and Dependency Order

| Fasa | Milestone | Dependencies |
|------|-----------|-------------|
| **Fase 1 (P0)** | MCP Gateway endpoint dasar + 1 device terhubung + tools list | Next.js + Cloudflare Workers setup |
| **Fase 2 (P0)** | UI konfigurasi device + connect/disconnect | Phase 1 selesai |
| **Fase 3 (P1)** | Bidirectional command + ack response | Phase 2 + WebSocket infrastructure |
| **Fase 4 (P1)** | Status monitoring real-time di UI | Phase 3 + event routing |
| **Fase 5 (P2)** | Tool namespace per server + switch antar server | Phase 3 selesai |
| **Fase 6 (P2)** | Rate limiting + audit log | Phase 5 selesai |
| **Fase 7 (P3)** | Penyesuaian CSP, optimization, final security audit | Semua fasa sebelumnya |

---

## 12. Assumptions and Unresolved Questions

| Asumsi | Catatan |
|--------|---------|
| User pakai Cloudflare Workers ecosystem | Kalau butuh Next.js serverless adapter, perlu modifikasi transport |
| Device support standar MCP (bukan protokol khusus) | Device firmware harus support MCP client atau ada bridge layer |
| Hanya 1 user yang mengelola device | Kalau butuh multi-user, butuh RBAC dan per-role config |
| Token auth cukup untuk device authentication | Kalau butuh OAuth flow lengkap, butuh callback URL dan user consent |

**Blokir belum diselesaikan:**
- Keputusan stack final: Cloudflare Workers vs Next.js + MCP client?
- Jenis auth: OAuth per-server atau mTLS token tetap?
- Apakah butuh RAG chatbot untuk pertanyaan tentang device config (lihat references/rag-chatbot.md)?

---

## 13. Quality Gate (F4 — sebelum ship)

- `tsc --noEmit` + lint + production build green
- Lighthouse: Perf > 90, A11y > 95, SEO > 90
- Security: `web-security-review` (OWASP A01–A10) + `api-security-review` (API1–API10) — tidak ada High/Critical
- CSP no unsafe-inline, mutations tanpa Origin/CSRF rejected
- OG/meta/JSON-LD present and correct
- Render verification di ukuran shipping (hero fold 1280×800 + mobile)
- Click-through setiap control tercatat sebagai evidence
- Verified bots tidak blokir di edge (datacenter policy B: observe-first 1 minggu sebelum enforce)
- Rate-limit return 429+Retry-After, tidak memblokir SEO crawler

---
*Generated via professional-web-craft playbook. Stack decision pending user preference — two paths offered: Cloudflare Workers native (MCP built-in) or Next.js + MCP client library. See section 7.*
---

## 14. Keputusan yang sudah diselesaikan (implementasi)

Blocker di §12 sudah diputuskan dan dikerjakan:

| Blocker | Keputusan | Implementasi |
|---|---|---|
| Stack Cloudflare Workers vs Next.js | **Keduanya**: Next.js App Router dibundel ke Worker via OpenNext; storage D1 | `wrangler.jsonc`, `@opennextjs/cloudflare`, driver D1 di `src/server/db.ts` |
| Auth OAuth per-server vs token | Token Bearer terpisah (admin, MCP client, device), cek origin, perbandingan constant-time | `src/server/auth.ts` |
| RAG chatbot (§12, pertanyaan terbuka) | **Tidak dibutuhkan** — bukan requirement user, tidak masuk PRD fitur (§5); tidak diimplementasi | — |

Fase 7 (§13 quality gate) juga sudah dijalankan: CSP nonce, `npm audit` 0 vulnerability, Lighthouse Perf 97–98 / A11y 100 / BP 100 / SEO 100, dan audit keamanan 48 cek ([`docs/PENTEST.md`](./PENTEST.md)).

Terpenuhi terhadap §3: 20 tool / 3 backend dengan prefix namespace, ack tool < 3 dtk, event device → UI < 5 dtk, semua endpoint MCP terotentikasi, `tsc` + build + 42 test hijau, deploy produksi hidup.
