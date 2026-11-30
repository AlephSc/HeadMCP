# Deploy runbook (Cloudflare Workers + D1)

Sekali setup, lalu deploy berulang. Semua perintah dari root repo.

## 1. Prasyarat

- `npx wrangler whoami` menampilkan akun target.
- Node ≥ 22 (dibutuhkan `node:sqlite` untuk dev/test lokal).
- D1 database `headmcp` sudah ada (cek `npx wrangler d1 list`).

Buat D1 baru bila perlu, lalu salin `database_id` ke `wrangler.jsonc`:

```bash
npx wrangler d1 create headmcp
```

## 2. Schema

Migrasi otomatis saat request pertama, tapi lebih baik pre-provision:

```bash
npx wrangler d1 execute headmcp --remote --file=db/schema.sql
```

## 3. Secret (sekali, atau saat rotasi)

```bash
# gunakan token acak ≥ 32 byte; jangan pakai spasi
openssl rand -base64 36   # atau: python -c "import secrets;print(secrets.token_urlsafe(32))"

printf '%s\n' "$ADMIN"  | npx wrangler secret put HEADMCP_ADMIN_TOKEN
printf '%s\n' "$MCP"    | npx wrangler secret put HEADMCP_MCP_TOKEN
printf '%s\n' "$DEVICE" | npx wrangler secret put HEADMCP_DEVICE_TOKEN
```

`printf` **harus** diakhiri newline, kalau tidak secret tersimpan kosong.

## 4. Build & deploy

`NEXT_PUBLIC_APP_URL` di-inline saat build, jadi set ke URL final:

```bash
NEXT_PUBLIC_APP_URL=https://headmcp.alephsc25.workers.dev npm run build:cf
npx wrangler deploy
```

`npm run deploy` melakukan keduanya sekaligus.

## 5. Verifikasi

```bash
BASE=https://headmcp.alephsc25.workers.dev \
ADMIN_TOKEN=... MCP_TOKEN=... DEVICE_TOKEN=... \
bash scripts/smoke.sh
```

Ekspektasi: health `ok:true` dengan `driver:"d1"`, mutasi tanpa token `401`, MCP `initialize` 200, tool call sukses, rate limit 429 + `Retry-After`, event device muncul di stream SSE.

## 6. Demo upstream (opsional, 3 backend / 20 tool)

```bash
for k in a b c; do
  npx wrangler deploy --config "demo/mcp-server/wrangler-$k.jsonc"
done
```

Lalu daftarkan `https://headmcp-demo-<k>.alephsc25.workers.dev/mcp` lewat UI/API dan jalankan refresh.

## 6b. Audit keamanan & regresi

```bash
BASE=... ADMIN_TOKEN=... MCP_TOKEN=... DEVICE_TOKEN=... bash scripts/pentest.sh
```

48 cek (auth matrix, CSRF, header, secret, input, XSS, IDOR, JSON-RPC, rate limit). Ringkasan temuan: [`docs/PENTEST.md`](./PENTEST.md).

## 7. Rollback

```bash
npx wrangler deployments list
npx wrangler rollback <deployment-id>
```

## 8. Catatan operasional

- D1 region APAC; pindah lokasi butuh DB baru + migrasi data.
- Rotasi token: upload secret baru, deploy ulang tidak perlu (secret langsung berlaku), lalu perbarui klien.
- `HEADMCP_DRIVER=d1` di `wrangler.jsonc` memaksa driver D1 walau berjalan di Node.
`HEADMCP_ALLOW_PRIVATE_UPSTREAMS=false` di produksi: upstream LAN harus di-opt-in.
`npm run dev` memakai binding D1 yang sama lewat Miniflare (`initOpenNextCloudflareForDev`), jadi dev dan produksi berbagi satu mesin storage (state di `.wrangler/`).
- Jangan commit `.open-next/`, `.wrangler/`, `data/`.

## Self-host alternatif (Node)

```bash
npm ci && npm run build
HEADMCP_ADMIN_TOKEN=... HEADMCP_MCP_TOKEN=... NEXT_PUBLIC_APP_URL=https://mcp.example.com npm start
```

SQLite lokal dipakai otomatis; taruh `data/` di volume persisten.
