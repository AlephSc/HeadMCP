# FIX.md — Rencana Perbaikan HeadMCP (lanjutan pentest)

> Basis pemeriksaan: `main` @ `c5a69d9`. Dokumen ini rencana kerja, belum implementasi.
> Temuan lama yang sudah beres (timeout mencakup call, auth terpisah, AES-GCM, audit_log, disabled server, body cap, header allowlist, 69 test `+` docs/PENTEST.md) **tidak** diulang di sini.

## Ringkasan prioritas

| # | Temuan | Dampak | Effort | Prioritas |
|---|---|---|---|---|
| 1 | SSRF masih bisa lewat redirect + DNS rebinding (`src/lib/url-guard.ts`) | Kritis: baca metadata cloud / jaringan internal | M | **P1** |
| 2 | Client upstream dibuat baru tiap call (`src/server/upstream.ts`) | Performa: handshake berulang, gateway lambat | L | **P2** |
| 3 | `tool_cache` tanpa TTL (`src/server/tool-cache.ts`, `src/server/gateway.ts`) | Tool baru hilang sampai refresh manual | S | **P2** |
| 4 | Secret legacy masih plaintext (`src/server/crypto.ts`, `src/server/registry.ts`) | Kredensial upstream bisa dibaca dari DB | S–M | **P2** |
| 5 | N+1 query di `collectTools()` (`src/server/gateway.ts`) | Latensi listTools naik linear per server | S | **P3** |
| 6 | `authSecret` tidak bisa dikosongkan saat update (`src/server/registry.ts`) | Operator tidak bisa mencabut kredensial | S | **P3** |

Urutan pengerjaan yang disarankan: **1 → 4 → 3 → 5 → 6 → 2** (keamanan dulu, yang murah menyusul, pooling terakhir karena paling berisiko regresi).

---

## 1. P1 — SSRF: validasi hanya di hostname string

### Masalah
`validateUpstreamUrl()` hanya memeriksa string hostname saat config disimpan. Dua jalur belum tertutup:

1. **Redirect** — `StreamableHTTPClientTransport` / `SSEClientTransport` memakai `fetch` yang default `redirect: "follow"`. Host publik yang kamu daftarkan bisa menjawab `302 → http://169.254.169.254/latest/meta-data/` dan guard tidak pernah melihat URL akhirnya.
2. **DNS rebinding** — hostname `evil.example.com` lolos validasi, lalu DNS-nya di-resolve ke `10.0.0.5` atau `127.0.0.1` saat request jalan. Guard yang memeriksa string tidak bisa menangkap ini.

### Rencana

**1a. Tolak redirect di transport.** Set `redirect: "manual"` untuk setiap request upstream, lalu tangani 3xx sebagai error (kecuali nanti ada kebutuhan redirect eksplisit).

```ts
// src/server/upstream.ts
const baseInit: RequestInit = {
  headers,
  redirect: "manual",
};
```

Kalau versi `@modelcontextprotocol/sdk` yang terpasang belum menerima opsi `fetch` pada `StreamableHTTPClientTransport`, bungkus dengan `fetch` kustom yang memanggil `globalThis.fetch(input, { ...init, redirect: "manual" })` lalu memvalidasi `response.headers.get("location")` lewat `validateUpstreamUrl()` sebelum diikuti. Jangan biarkan follow-redirect implisit.

**1b. Cek IP hasil resolusi.** Untuk runtime Node (`node:sqlite`, self-host, test), resolve host sebelum connect lalu validasi **semua** IP yang kembali:

```ts
// src/lib/url-guard.ts (tambahan)
import { lookup } from "node:dns/promises";

export async function assertResolvedHostSafe(
  hostname: string,
  options: { allowPrivate?: boolean } = {},
): Promise<string | null> {
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    return `DNS resolution failed for '${hostname}'`;
  }
  if (addresses.length === 0) return `DNS returned no address for '${hostname}'`;
  for (const { address } of addresses) {
    if (!options.allowPrivate && isPrivateHost(address)) {
      return `'${hostname}' resolves to private address '${address}'`;
    }
  }
  return null;
}
```

Catatan penting yang jangan sampai hilang di PR: ada **TOCTOU** antara resolusi dan connect. Mitigasi penuh butuh pin IP (connect ke IP hasil resolve dengan header `Host` tetap), yang rumit di Workers. Untuk MVP, cek resolusi + tolak redirect sudah menutup serangan praktis; sisanya ditutup allowlist.

**1c. Workers tidak punya DNS API.** Di runtime Cloudflare Worker tidak ada `dns.lookup`, jadi 1b hanya jalan di Node. Untuk produksi di Worker, tambahkan kontrol yang tegas:

- Env baru `HEADMCP_UPSTREAM_ALLOWLIST` (comma-separated host atau suffix, mis. `mcp.example.com,.internal.example`).
- Bila diset, hanya host yang cocok boleh didaftarkan/dipanggil. Bila kosong, tetap jalan tapi dicatat di audit sebagai mode longgar.

**1d. Validasi ulang saat invoke, bukan hanya saat simpan.** `proxyNamespacedTool()` dan `callToolByServerId()` saat ini langsung memakai `server.baseUrl` dari DB. Jalankan `validateUpstreamUrl()` lagi di jalur invoke supaya row lama/DB yang diedit manual tetap tersaring.

### Test
- `tests/unit/url-guard.test.ts`: host publik → `null`; resolusi ke `127.0.0.1` / `10.x` / `169.254.169.254` → error; `allowPrivate: true` → lolos.
- `tests/integration/upstream-redirect.test.ts`: mock server mengembalikan 302 ke metadata, ekspektasi `isError` dan tidak ada request keluar kedua.
- Pastikan `HEADMCP_ALLOW_PRIVATE_UPSTREAMS=true` tetap membolehkan LAN bridge (regresi perangkat lokal).

### Acceptance
- [ ] Redirect 3xx tidak pernah diikuti; muncul sebagai error di audit log.
- [ ] Host yang resolve ke IP private ditolak di runtime Node.
- [ ] `HEADMCP_UPSTREAM_ALLOWLIST` didokumentasikan di README + `.env.example` + `docs/PENTEST.md`.

---

## 2. P2 — Secret legacy masih plaintext di DB

### Masalah
`sealSecret()` menyimpan plaintext bila `HEADMCP_SECRET_KEY` tidak ada, dan `openSecret()` sengaja meloloskan nilai non-`enc:v1:` apa adanya (komentar "legacy rows pass through"). Jadi row yang dibuat sebelum key dipasang tetap terbaca sebagai plaintext oleh siapa pun yang bisa query D1/SQLite. Commit `c5a69d9` sendiri mencatat "plaintext rows still readable".

### Rencana
1. **Mode ketat**: env `HEADMCP_REQUIRE_ENCRYPTED_SECRETS=true` → `sealSecret()` melempar error bila key tidak ada (bukan menyimpan plaintext), dan `openSecret()` menolak nilai non-terenkripsi.
2. **Migrasi sekali jalan** `scripts/reencrypt-secrets.mjs`:
   - baca semua row `servers` dengan `auth_secret NOT LIKE 'enc:v1:%'` dan tidak null,
   - `sealSecret()` tiap nilai, `UPDATE servers SET auth_secret=? WHERE id=?`,
   - `--dry-run` default, `--apply` untuk menulis, log jumlah row yang berubah tanpa mencetak nilai secret.
3. **Audit**: catat `secret.migrate` dengan `{ migrated: n, skipped: m }` — tanpa payload secret.
4. Jalankan migrasi di deploy script sebelum `npm run deploy`, sekali saja, lalu set mode ketat.

### Test
- Unit: `sealSecret()` tanpa key + mode ketat → throw.
- Unit: `openSecret()` pada string plaintext + mode ketat → `null`.
- Integration: insert plaintext legacy → jalankan migrasi → nilai jadi `enc:v1:` dan `openSecret()` mengembalikan nilai semula.

### Acceptance
- [ ] `npm run migrate:secrets -- --dry-run` melaporkan 0 row plaintext pada DB produksi.
- [ ] `HEADMCP_REQUIRE_ENCRYPTED_SECRETS=true` terpasang di Worker.

---

## 3. P2 — `tool_cache` tanpa TTL

### Masalah
`collectTools()` (`src/server/gateway.ts`) hanya memanggil `discoverAndCache()` bila `listCachedTools(server.id).length === 0`. `last_synced_at` disimpan di setiap row tapi tidak pernah dibandingkan dengan sekarang. Akibatnya upstream yang menambah/menghapus tool tidak pernah tercermin sampai operator menekan refresh. Ini juga bikin `ListTools` mengembalikan katalog basi ke klien MCP, yang bisa memicu `unknown tool` di sisi upstream.

### Rencana
1. Env `HEADMCP_TOOL_CACHE_TTL_MS` (default `600000` = 10 menit) di `src/lib/env.ts`.
2. Fungsi baru di `tool-cache.ts`:

```ts
export async function isCacheFresh(serverId: string, ttlMs: number): Promise<boolean> {
  const db = await getDb();
  const row = await db.get<{ n: number; newest: string | null }>(
    "SELECT COUNT(*) AS n, MAX(last_synced_at) AS newest FROM tool_cache WHERE server_id = ?",
    [serverId],
  );
  if (!row || Number(row.n) === 0 || !row.newest) return false;
  const age = Date.now() - Date.parse(row.newest);
  return Number.isFinite(age) && age < ttlMs;
}
```

3. Di `collectTools()`: ganti kondisi `cached.length > 0` menjadi `await isCacheFresh(server.id, ttl)`.
4. **Stale-while-revalidate**: bila cache basi tapi upstream gagal, tetap sajikan cache lama dan catat audit `server.refresh` error. Jangan kosongkan katalog hanya karena upstream down.
5. Refresh manual (`POST /api/servers/refresh`) tetap memaksa, tidak terpengaruh TTL.

### Test
- Unit: cache 1 menit lalu dengan TTL 10 menit → fresh; cache 20 menit → stale.
- Integration: upstream mock menambah tool → setelah TTL lewat, `ListTools` memuat tool baru tanpa panggil refresh manual.
- Integration: upstream mati + cache basi → katalog lama tetap keluar, status server jadi `error`.

### Acceptance
- [ ] Tool baru dari upstream muncul paling lambat satu TTL.
- [ ] Upstream down tidak mengosongkan katalog.

---

## 4. P3 — N+1 query di `collectTools()`

### Masalah
`collectTools()` memanggil `listCachedTools(server.id)` sekali per server aktif, dan hasilnya di-join lagi per server. Untuk 20 upstream itu 20 query berurutan ke D1 — mahal, karena tiap query adalah round-trip jaringan.

### Rencana
Ambil semua tool aktif sekali: `listCachedTools()` tanpa argumen (sudah ada dan sudah join `servers.enabled = 1`), kelompokkan di memori per `serverId`, lalu hanya server tanpa entri yang perlu di-discover.

```ts
const servers = (await listServers()).filter((s) => s.enabled);
const all = await listCachedTools();
const byServer = new Map<string, ToolDescriptor[]>();
for (const t of all) {
  const bucket = byServer.get(t.serverId) ?? [];
  bucket.push(t);
  byServer.set(t.serverId, bucket);
}
```

### Acceptance
- [ ] Jumlah query `collectTools` konstan (2), tidak lagi `1 + N`.

---

## 5. P3 — `authSecret` tidak bisa dicabut

### Masalah
`updateServer()` memakai kondisi `patch.authSecret !== undefined && patch.authSecret !== ""`. Artinya mengirim string kosong = "pertahankan secret lama", bukan "hapus". Operator tidak punya jalan untuk mencabut kredensial upstream lewat API/UI selain menghapus server.

### Rencana
1. Tambah field eksplisit `clearAuthSecret?: boolean` di `serverUpdateSchema` (`src/lib/validation.ts`).
2. Di `updateServer()`: `clearAuthSecret === true` → `nextSecret = null`; selain itu perilaku lama.
3. UI: tombol "Hapus secret" terpisah dari field input; field kosong tetap berarti "jangan ubah".
4. Test: update dengan `clearAuthSecret: true` → `toPublicServer().hasSecret === false` dan `openSecret` mengembalikan `null`.

---

## 6. P2 — Pooling client upstream

### Masalah
`withClient()` di `src/server/upstream.ts` membuat `Client` + transport baru setiap `listTools` / `callTool`, lalu `client.close()` di `finally`. Biaya per call: TCP+TLS handshake, `initialize`, capability negotiation. Untuk gateway yang tujuannya menyatukan banyak upstream, ini justru memperlambat setiap tool call dan menaikkan p99 secara linear terhadap jumlah hop.

### Rencana
1. **Cache per (serverId, configVersion)** di module scope:

```ts
interface PooledClient {
  client: Client;
  key: string;        // id + baseUrl + transport + authType + secret-hash
  lastUsedAt: number;
  inflight: number;
}
const pool = new Map<string, PooledClient>();
```

2. `getClient(server)`: pakai ulang bila `key` sama; buat baru bila config berubah (URL/token diganti). Kunci harus menyertakan hash secret, bukan secret mentah, supaya rotasi token otomatis membuang client lama.
3. **Idle eviction**: timer atau cek saat acquire, tutup client dengan `lastUsedAt` > `HEADMCP_UPSTREAM_IDLE_MS` (default 120000). Worker tidak punya timer global yang bisa diandalkan antar-request, jadi eviction berbasis cek-saat-acquire lebih aman daripada `setInterval`.
4. **Batas ukuran pool** `HEADMCP_UPSTREAM_POOL_MAX` (default 32) + LRU.
5. **Backpressure**: `inflight` untuk mencegah satu upstream lambat menahan pool; kalau `inflight >= N`, buka client sementara (bukan antre tanpa batas).
6. **Invalidasi**: `deleteServer` / `updateServer` / `setServerStatus('error')` wajib memanggil `closePooledClient(serverId)`.
7. **Disable saat runtime non-persisten**: di Cloudflare Workers, state antar-request bisa hilang. Pool tetap berguna di dalam satu request/fan-out dan di Node/self-host. Kalau `HEADMCP_DRIVER=d1`, jangan mengandalkan pool lintas request; ukur dulu sebelum berharap banyak.

### Risiko yang harus diakui (jangan disembunyikan di PR)
- Streamable HTTP transport bersifat stateful (session id). Reuse client yang sudah mati di sisi upstream akan membuat call gagal sampai di-evict → wajib retry sekali dengan client baru saat error `session` / `ECONNRESET`.
- `SSEClientTransport` menyimpan koneksi terbuka; pooling mengubah profil resource dan bisa menahan subrequest Worker lebih lama.

### Test
- Integration: 5 call berurutan ke mock upstream → mock mencatat **1** `initialize`, bukan 5.
- Integration: rotasi `authSecret` → client lama ditutup, `initialize` terjadi lagi.
- Integration: upstream restart (koneksi diputus) → satu retry, call tetap sukses.
- Test eviction: idle > TTL → client ditutup, `initialize` ulang pada call berikutnya.

### Acceptance
- [ ] p95 `tool.call` turun terukur (sertakan angka sebelum/sesudah di PR).
- [ ] Tidak ada regresi pada 69 test lama.

---

## 7. Catatan tambahan dari pembacaan kode

Hal-hal kecil yang bukan blocker tapi sebaiknya ikut dibereskan:

- `getEnv()` di-cache proses-level; aman untuk Worker, tapi di dev dengan hot-reload bisa menyimpan nilai lama sampai `resetEnvForTests()`. Sudah ada helper, pastikan dipakai di test.
- `clientKey()` mempercayai `x-forwarded-for` mentah. Kalau Worker tidak di belakang proxy yang menulis header itu, klien bisa memalsukan IP dan mengakali rate limit per-IP. Pertimbangkan `cf-connecting-ip` lebih dulu (sudah dipakai sebagai fallback) dan jangan pakai `x-forwarded-for` bila `cf-connecting-ip` ada.
- `slugs` validasi: `slugify()` pada nama non-latin bisa menghasilkan slug kosong. Tambahkan fallback `server-<short-id>` + test.
- Token device masih satu untuk semua device; dokumentasikan sebagai batasan (README sudah menyebut) dan beri rencana per-device credential di backlog.

---

## 8. Checklist verifikasi sebelum merge

```bash
npm run typecheck && npm run lint && npm test        # 69+ test
npm audit                                            # harus 0
BASE=... ADMIN_TOKEN=... bash scripts/smoke.sh       # 11 cek
BASE=... ADMIN_TOKEN=... MCP_TOKEN=... DEVICE_TOKEN=... bash scripts/pentest.sh   # 48 cek
npm run migrate:secrets -- --dry-run                 # 0 row plaintext
```

Tiap PR wajib menyertakan: file yang disentuh, test baru, dan satu paragraf "risiko yang tersisa".

---

## 9. Pembagian PR yang disarankan

1. `fix(ssrf): reject redirects and validate resolved hosts` (+ allowlist env + docs)
2. `fix(secrets): strict mode + legacy re-encrypt migration`
3. `feat(cache): TTL + stale-while-revalidate`
4. `perf(gateway): single query tool catalog` + `fix(api): clearAuthSecret`
5. `perf(upstream): client pooling with idle eviction` (paling akhir, wajib benchmark)

---

## 10. Arsitektur — Akses upstream home server tanpa IP publik (Cloudflare Tunnel)

### Konteks
Home server kamu nggak punya IP/domain publik, dan kamu nggak mau setup tunnel satu per device karena memakan waktu. Cloudflare Tunnel dipilih karena satu tunnel bisa melayani banyak device di belakang NAT yang sama — setup satu kali, semua device di jaringan lokal terjangkau.

### Rencana implementasi

**10a. Satu tunnel per lokasi, bukan per device.**
Pasang satu `cloudflared` di router/PI sebagai gateway. Semua device di belakangnya dijangkau lewat LAN. Dari 10 device jadi 1 setup tunnel. Hostname upstream di HeadMCP ditetapkan ke `*.cloudflaredomain.com` yang di-routing tunnel ke IP lokal masing-masing device.

**10b. Pakai token, bukan `cert.pem`.**
Remotely-managed tunnel cukup `cloudflared tunnel run --token <token>`. Tanpa file config, tanpa login, tanpa DNS manual.

**10c. Onboarding one-liner idempoten.**
Tambahkan `scripts/setup-tunnel.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

TOKEN="${1:?Usage: setup-tunnel.sh <tunnel-token>}"
IMAGE="cloudflare/cloudflared:latest"
CONTAINER_NAME="headmcp-tunnel"

if docker ps -a --format '{{.Names}}' | grep -q "^${CONTAINER_NAME}$"; then
  docker rm -f "${CONTAINER_NAME}"
fi

docker run -d \
  --name "${CONTAINER_NAME}" \
  --restart unless-stopped \
  "${IMAGE}" tunnel --no-autoupdate run --token "${TOKEN}"

echo "Tunnel running. Verifikasi: docker logs ${CONTAINER_NAME}"
```

Skrip ini aman dijalankan berulang kali (idempoten): container lama dihapus dan dibuat ulang.

**10d. HeadMCP bagikan perintah siap-tempel.**
Tambahkan endpoint `POST /api/servers/{id}/tunnel-setup` yang menghasilkan `docker run ... --token <named-token-per-device>` untuk device yang belum punya tunnel. Setup jadi "klik, copy, paste", bukan mikir.

**10e. Inventaris dan rotasi token.**
Tabel `tunnel_tokens` dengan `{ device_id, token_hash, created_at, last_used_at, revoked_at }`. Token adalah kredensial — kalau bocor, orang bisa pasang tunnel ke hostname kamu. Wajib named token per device (dicabut satu-satu), rotasi berkala, dan catat siapa pemiliknya.

### Trade-off yang harus disadari

| Aspek | Tunnel | Agent pull (alternatif) |
|---|---|---|
| Setup | Simpel, satu kali | Butuh tabel baru + agent di rumah |
| Endpoint rumah | Publik (dilindungi Access/mTLS) | Nol inbound |
| Latensi | Langsung, real-time | Tunggu poll berikutnya |
| Jika tunnel mati | Semua putus | Tinggal ketinggalan, gagal diam-diam |
| Ketergantungan | Cloudflare | Sendiri, tapi lebih kompleks |

### Catatan keamanan
- Jangan pakai satu token untuk semua device. Named token per device wajib.
- Tambahkan Cloudflare Access + mTLS agar hostname tetap "publik di DNS, privat di akses".
- Worker tidak bisa jadi klien WARP/private network, jadi jalur nol-jejak-publik tetap harus lewat agent pull (future work).

### Test
- Unit: `scripts/setup-tunnel.sh` idempoten (jalan dua kali, container tidak duplikat).
- Unit: endpoint `tunnel-setup` menghasilkan perintah dengan token yang valid dan unik per device.

### Acceptance
- [ ] Satu tunnel melayani semua device di jaringan yang sama.
- [ ] Token per device tercatat dalam inventaris, dicabut individu.
- [ ] `scripts/setup-tunnel.sh` tersimpan di repo dan diuji.

