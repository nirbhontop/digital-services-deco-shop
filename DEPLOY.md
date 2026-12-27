# Decor Vault — Resource-Budgeted Windows RDP Deployment

Production layout for the storefront, payment gateway layer and MEmu/uiautomator2 fulfillment worker, sized for a **single 4 vCore / 12 GB RAM / 100 GB NVMe Windows RDP host** running **1 MEmu VM by default**.

```
Visitor / Discord / SHKeeper callback
        │  HTTPS (custom domain)
        ▼
Cloudflare Tunnel (outbound)  OR  Caddy/Nginx reverse proxy (80/443)
        │  http://127.0.0.1:3000
        ▼
Next.js 15 App Router (127.0.0.1:3000) ──► PostgreSQL 16 (127.0.0.1:5432)
        │  /api/admin/worker/*  +  /api/admin/orders
        ▼
Python uiautomator2 worker ──► MEmu Play VM #0 (ADB 127.0.0.1:21503) ──► Discord Android
        │
        └─ outbound API calls ──► SHKeeper (local profile or VPS) / NOWPayments fallback
```

- App, Postgres and SHKeeper are published on `127.0.0.1` only — never on the public interface. RDP 3389 stays restricted to trusted IPs.
- Ingress is either outbound `cloudflared` (no inbound ports, works behind CGNAT) or a local TLS reverse proxy targeting `127.0.0.1:3000`.
- Existing checkout, `/order/[id]` live polling, `/api/webhooks/ltc` idempotency, MEmu/Google Play worker fulfillment, operator console and embedded watcher (`EMBEDDED_WORKER=true`) are unchanged.

---

## 0. Deployment profiles & resource budget

### A. Single-RDP low-footprint profile (default, 1 MEmu VM)

Target: **4 vCore Xeon, 12 GB RAM, 100 GB NVMe**, one MEmu instance (`MEMU_INSTANCE_INDEX=0`, 2 vCPU, 2–3 GB RAM, 720x1280).

| Component | Where | Hard limit (`mem_limit` / `cpus`) | Notes |
| --- | --- | --- | --- |
| Windows + Docker Desktop / WSL2 | host | 2.5–3.5 GB actual | disable sleep, keep WSL2 memory capped in `%USERPROFILE%\.wslconfig` (`memory=4GB`) |
| MEmu Play VM #0 | host GUI | 2 vCPU / 2–3 GB allocated | `MEMU_INSTANCE_INDEX=0`, `MEMU_ADDR=127.0.0.1:21503`, 720x1280 |
| `postgres` (`postgres:16-alpine`) | Compose | **768m / 0.75 CPU** | `shared_buffers=256MB`, `max_wal_size=512MB`, `max_connections=40` |
| `app` (Next.js + Prisma) | Compose | **1280m / 1.0 CPU** | production `next start` |
| `shkeeper` (optional profile) | Compose | **1024m / 1.0 CPU** | SQLite volume, external RPCs only |
| `worker` (Python uiautomator2) | host native (default) or Compose profile | ~150 MB native / **384m, 0.5 CPU** container | one process per MEmu VM |
| **Worst-case total** | | **≈ 9.6 GB** | ~2.3 GB headroom on 12 GB |

Compose enforces the caps from `docker-compose.yml`; container json logs are capped at 3 × 10 MB per service.

**Hard rule for the 12 GB RDP:** keep **1 MEmu VM** (`MAX_CONCURRENT_MEMU=1`). **Two MEmu VMs on the 12 GB RDP alongside self-hosted payment containers are unsafe** — CPU and RAM contention starves SHKeeper/Postgres, which can stall webhooks and leases. Scale to 2 MEmu only with the split-host profile (and verify RAM headroom; 16 GB+ recommended).

```powershell
cd E:\projects\coding\deco-web
# single-RDP with self-hosted SHKeeper (0% commission):
docker compose --profile shkeeper up -d --build
# or without SHKeeper (mock rail or split-host VPS):
docker compose up -d --build
# optional, instead of native worker:
docker compose --profile shkeeper --profile worker-container up -d
```

- `SHKEEPER_URL` may stay empty in `.env`; Compose injects `http://shkeeper:5000` into the `app` container.
- The native worker (`scripts/bootstrap-rdp.ps1`) is the default because MEmu owns the interactive desktop. The container profile reaches host ADB through `host.docker.internal:21503`; if MEmu's ADB is bound strictly to Windows loopback and Docker Desktop cannot reach it, keep the worker native.
- On the single RDP host do **not** start a second MEmu VM. Watch memory in Task Manager; if commits approach 90%, pause fulfillment before rebuilding.

### B. Split-host profile (SHKeeper on a separate small VPS; scales to 2 MEmu)

Run SHKeeper on a separate small VPS (2 vCPU / 4 GB is enough; SQLite + gunicorn), and pay a subdomain such as `https://pay.example.com` through it. The RDP then runs only Postgres + Next.js + native worker(s) + MEmu VM(s).

```powershell
# On the VPS:
#   copy deploy/shkeeper to the VPS, set deploy/shkeeper/.env (SHKEEPER_SECRET_KEY, SHKEEPER_PORT)
docker compose -f deploy/shkeeper/docker-compose.yml up -d
# Put Caddy/cloudflared/Nginx TLS in front of 127.0.0.1:5000 (never publish 5000 publicly).
```

On the RDP `.env`:

```dotenv
PAYMENT_PROVIDER="shkeeper"
SHKEEPER_URL="https://pay.example.com"
SHKEEPER_API_KEY="<SHKeeper wallet API key>"
SHKEEPER_WEBHOOK_SECRET="<same key; SHKeeper signs callbacks with it>"
```

```powershell
docker compose up -d --build          # RDP: postgres + app only (no shkeeper profile)
```

- Optional 2nd MEmu: VM index 1 with its own ADB port (MEmu default for instance #1 is `127.0.0.1:21513`), a second `worker/.env` (`WORKER_ID=rdp-memu-02`, `MEMU_INSTANCE_INDEX=1`, `MEMU_ADDR=127.0.0.1:21513`), and its own watchdog call (`-MemuIndex 1 -MemuAddr 127.0.0.1:21513`). Leases are exclusive per order, so the two workers never deliver the same order.
- **Warning:** even in split-host mode, 2 MEmu VMs plus Next.js/Postgres on a 12 GB RDP is tight; keep one VM on 12 GB unless you have measured headroom, and never combine 2 MEmu VMs with SHKeeper containers on the 12 GB host.

---

## 1. Environment file & secrets

```powershell
Copy-Item .env.example .env
```

Minimum values to set:

| Variable | Notes |
| --- | --- |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Operator console login (`/admin/login`). Escape literal `$` as `\$` in `.env`. |
| `ADMIN_SESSION_SECRET` | 32+ random chars. |
| `ADMIN_API_KEY` | Long random key for admin/worker Bearer auth. |
| `WORKER_HMAC_SECRET` | Optional long random key for HMAC-signed worker calls. |
| `PAYLOAD_ENCRYPTION_KEY` | 64 hex chars (`openssl rand -hex 32`). |
| `LTC_WEBHOOK_SECRET` | 16+ chars for `/api/webhooks/ltc` (`x-webhook-secret`). |
| `APP_URL` | Public HTTPS origin, e.g. `https://shop.example.com`. Used in order links, emails and SHKeeper callback_url. |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Compose database credentials — change the default password. |
| `DOMAIN` / `ACME_EMAIL` | Caddyfile TLS. |
| `PAYMENT_PROVIDER` | `mock` (sandbox), `shkeeper` (self-hosted 0% gateway), `nowpayments` (hosted fallback) or legacy `live` (direct LTC wallet watcher). |
| `PAYMENT_PROVIDER_FALLBACK` | Optional `shkeeper` or `nowpayments` tried when the primary quote fails. |
| `SHKEEPER_URL` / `SHKEEPER_API_KEY` / `SHKEEPER_WEBHOOK_SECRET` | Self-hosted gateway config (see §2). |
| `NOWPAYMENTS_API_KEY` / `NOWPAYMENTS_IPN_SECRET` | Hosted fallback gateway config. |
| `FULFILLMENT_ADAPTER` | `manual_queue` (default) or `memu_worker` for the Python MEmu/Google Play worker. Legacy `discord_gift` maps to `memu_worker`. |
| `MAX_CONCURRENT_MEMU` / `SCREENSHOT_RETENTION_DAYS` | 1 / 7 on the 12 GB RDP (worker `.env` mirrors these). |

`prisma/schema.prisma` remains SQLite for zero-config local development; `prisma/schema.postgresql.prisma` is the identical PostgreSQL schema used by Docker/RDP. `scripts/seed-if-empty.ts` seeds only when `ShopItem` is empty so restarts never overwrite operator price edits, hidden flags or orders. `POSTGRES_PASSWORD` must be URL-safe or percent-encoded in `DATABASE_URL` for bare-metal runs.

Generate secrets:

```powershell
openssl rand -hex 32
[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
```

Never commit `.env`, `worker/.env`, `deploy/shkeeper/.env`, tunnel JSON or logs — all are gitignored.

---

## 2. Payment providers & fallback switch

`getPaymentProvider()` (`src/lib/payment/`) returns an implementation of the `PaymentProvider` interface based on runtime `paymentMode` and env `PAYMENT_PROVIDER`:

| `PAYMENT_PROVIDER` | Implementation | Mode | Networks |
| --- | --- | --- | --- |
| `mock` | `MockPaymentProvider` | sandbox (LTC testnet-style addresses, fixed `MOCK_LTC_USD_RATE`) | LTC/LTC |
| `live` (legacy) | `LivePaymentProvider` + Esplora watcher | live | LTC/LTC |
| `shkeeper` | `ShkeeperPaymentProvider` → `POST {SHKEEPER_URL}/api/v1/{crypto}/payment_request` | live | all pairs below |
| `nowpayments` | `NowPaymentsProvider` → `POST https://api.nowpayments.io/v1/payment` | live | all pairs below |

Runtime payment mode comes from Admin → Settings (`paymentMode: live|sandbox`) if saved, otherwise from `.env`: `PAYMENT_PROVIDER=mock` → sandbox, anything else → live. Switching providers is an `.env` change + app restart; no schema change.

### Explicit `(asset, network)` validation

Both `POST /api/orders` and provider quote creation validate an explicit pair. Supported pairs:

| Asset | Network | SHKeeper code | NOWPayments code |
| --- | --- | --- | --- |
| BTC | BTC | `BTC` | `btc` |
| ETH | ETH | `ETH` | `eth` |
| LTC | LTC | `LTC` | `ltc` |
| SOL | SOL | `SOL` | `sol` |
| USDT | ERC20 | `ETH-USDT` | `usdterc20` |
| USDT | TRC20 | `USDT` | `usdttrc20` |
| USDT | BEP20 | `BNB-USDT` | `usdtbsc` |
| USDT | SPL | `SOLANA-USDT` | `usdtsol` |

- Omit both fields → legacy `LTC/LTC`. Sending only one, an unknown asset/network, or a mismatched pair returns `400 INVALID_ASSET_NETWORK_PAIR` / `INVALID_ASSET` / `INVALID_NETWORK`; a pair the active provider does not support (e.g. `USDT` on `mock`) returns `409 UNSUPPORTED_ASSET_NETWORK`.
- The checkout dialog loads `GET /api/payment-options` (provider, mode, fallback, supported pairs) and shows a payment picker when multiple pairs are available; single-rail sandbox checkout stays LTC-only. The quote locks the chosen asset/network on the order (`paymentProvider`, `paymentAsset`, `paymentNetwork`, `providerPaymentId`).
- Ledger idempotency is keyed on the composite unique `(provider, network, txid)` in `PaymentTransaction`, so the same txid on another chain never collides and duplicate callbacks never double-credit. Legacy LTC webhooks keep using the `LTC` network ledger.

### Fallback

Set `PAYMENT_PROVIDER_FALLBACK=nowpayments` (with `PAYMENT_PROVIDER=shkeeper`) or the reverse. `FallbackPaymentProvider` tries the primary quote first and only falls back on transport/auth/5xx/gateway errors (timeout, unreachable, bad response). Asset/network validation errors never fall back. The order records the provider that actually quoted it, and that provider's webhook path completes payment.

### Self-hosted SHKeeper (0% commission)

- Compose profile `shkeeper` runs `vsyshost/shkeeper:2.5.15` with SQLite stored in the `decorvault_shkeeper_data` volume and only makes **outbound/remote RPC calls** — no local blockchain full nodes or daemons run in the Compose stack.
- First boot: open `http://127.0.0.1:5000` on the RDP host (or through an SSH/TLS tunnel on the VPS), create the admin account, add a wallet for each asset/network you offer, and point each wallet at a remote RPC/full-node endpoint. Enable the wallets you want on checkout.
- Copy the SHKeeper **wallet API key** into both `SHKEEPER_API_KEY` and `SHKEEPER_WEBHOOK_SECRET`. SHKeeper signs outbound callbacks with `X-Shkeeper-Timestamp` + `X-Shkeeper-Signature` (HMAC-SHA256 of `<timestamp>.<raw body>`, key = wallet API key shared across wallets). `SHKEEPER_WEBHOOK_SECRET` accepts a comma-separated list for key rotation.
- `callback_url` sent on invoice creation is `${APP_URL}/api/webhooks/shkeeper`; set `APP_URL` to the final HTTPS origin first. `POST /api/webhooks/shkeeper` verifies HMAC + ≤300s timestamp skew, records every transaction, credits the trigger transaction once (must be ≥ locked quote) and returns HTTP 202. Bad signatures → 401; unconfigured secret → 503.
- SHKeeper can answer HTTP 200 with `{"status":"error","message":"Bad API key"}`; the provider treats that as a failed quote (triggers fallback if configured).
- Keep the API key/SQLite volume backed up; after changing `SHKEEPER_*` restart `app`.

### NOWPayments fallback

- Set `NOWPAYMENTS_API_KEY`; optionally `NOWPAYMENTS_IPN_SECRET`, `NOWPAYMENTS_API_URL`, `NOWPAYMENTS_IPN_URL` (defaults send `ipn_callback_url` = `${APP_URL}/api/webhooks/nowpayments`).
- IPN signature: `x-nowpayments-sig` = HMAC-SHA512 of alphabetically sorted (recursively key-sorted, compact) JSON body using `NOWPAYMENTS_IPN_SECRET`. `finished`/`confirmed` credit (subject to the locked quote), `confirming` records a pending observation, `waiting` is ignored. Duplicate IPNs are idempotent via the same composite ledger key.
- `SHKEEPER_*` / `NOWPAYMENTS_*` keys stay server-side only; `/api/payment-options` never exposes secrets. Webhook responses are `no-store`.

### Live LTC direct (legacy)

Leave `PAYMENT_PROVIDER=live` (or `mock` for sandbox) and configure `LTC_WALLET_ADDRESS`, rate mode/URLs, `LTC_WEBHOOK_SECRET` and the embedded watcher exactly as before; the Esplora watcher does not run when `PAYMENT_PROVIDER` is `shkeeper` or `nowpayments`.

---

## 3. Docker Compose path (single-RDP default)

Requires Docker Desktop for Windows (Linux containers, WSL2 backend).

```powershell
cd E:\projects\coding\deco-web
docker compose --profile shkeeper up -d --build
docker compose ps
Invoke-RestMethod http://127.0.0.1:3000/api/health
```

- `decorvault-postgres` (`postgres:16-alpine`), volume `decorvault_pgdata`, published `127.0.0.1:5432`.
- `decorvault-app`: builds `Dockerfile` (PostgreSQL Prisma client + Next build), runs `prisma db push`, seeds only if empty, starts `next start` on `0.0.0.0:3000` in-container, published `127.0.0.1:3000`.
- `decorvault-shkeeper` (only with `--profile shkeeper`): published `127.0.0.1:5000` (override `SHKEEPER_PORT`).
- `decorvault-worker` (only with `--profile worker-container`): worker image from `worker/Dockerfile`, logs in `./worker/logs`.

Useful commands:

```powershell
docker compose logs -f app
docker compose restart app
docker compose down                          # keeps volumes
docker compose build app                     # pre-build OFF-PEAK, then recreate quickly
docker compose --profile shkeeper up -d --no-build
docker compose exec app npx tsx scripts/seed-if-empty.ts
docker compose exec postgres psql -U decorvault -d decorvault -c "VACUUM (ANALYZE);"
docker compose exec postgres pg_dump -U decorvault decorvault > backup.sql
```

### Build off-peak (or pre-build)

`next build` is CPU/RAM-heavy and competes with MEmu and fulfillment. Either build during quiet hours or pre-build:

```powershell
# quiet hours only (worker can keep running; expect temporary CPU spikes):
docker compose --profile shkeeper build app
# fast recreate during a lull:
docker compose --profile shkeeper up -d --no-build
```

Bare-metal equivalent: run `npm run build:pg` outside peak, then restart PM2/NSSM. Do not run builds while the worker is mid-purchase; if needed, pause the worker first and restart it after.

### Disk budgeting & scheduled cleanup (100 GB NVMe)

Keep ≥ 20 GB free at all times. Budget: Windows ~25 GB, MEmu VM ~8–12 GB, Docker images/volumes ~15 GB, app + logs + backups ~5 GB.

`worker/main.py` prunes screenshots older than `SCREENSHOT_RETENTION_DAYS` (default 7) on startup. Add the RDP maintenance script for everything else:

```powershell
# preview:
powershell -ExecutionPolicy Bypass -File scripts/prune-artifacts.ps1 -DryRun
# run now:
powershell -ExecutionPolicy Bypass -File scripts/prune-artifacts.ps1
# install daily 04:00 scheduled task:
powershell -ExecutionPolicy Bypass -File scripts/prune-artifacts.ps1 -InstallScheduledTask
```

It deletes worker hold/inspect screenshots + `ui-*.xml` older than the retention window and caps screenshots at 512 MB per folder, rotates/trims `worker/logs` and `logs` over 20 MB (3 archives), prunes Docker build cache older than 7 days and dangling images, and runs Postgres `VACUUM (ANALYZE)` when the Compose Postgres is running. Flags: `-ScreenshotRetentionDays`, `-ScreenshotMaxMB`, `-LogMaxMB`, `-SkipDocker`, `-SkipPostgresVacuum`. Each service's Docker json log is already capped (10 MB × 3) in Compose.

---

## 4. Bare-metal PM2 / NSSM path

Install Node.js 22 LTS, PostgreSQL 16 and optionally PM2 (`npm i -g pm2`); create the DB/user and set `DATABASE_URL=postgresql://decorvault:<password>@127.0.0.1:5432/decorvault?schema=public`.

```powershell
npm ci
npx prisma generate --schema prisma/schema.postgresql.prisma
npx prisma db push --schema prisma/schema.postgresql.prisma
npx tsx scripts/seed-if-empty.ts
npm run build:pg
pm2 start deploy/pm2/ecosystem.config.cjs
pm2 save
pm2 startup
```

NSSM alternative (runs Next on `127.0.0.1:3000`):

```powershell
nssm install DecorVault "C:\Program Files\nodejs\node.exe" "E:\projects\coding\deco-web\node_modules\next\dist\bin\next start -H 127.0.0.1 -p 3000"
nssm set DecorVault AppDirectory E:\projects\coding\deco-web
nssm set DecorVault AppEnvironmentExtra NODE_ENV=production
nssm set DecorVault AppStdout E:\projects\coding\deco-web\logs\app-out.log
nssm set DecorVault AppStderr E:\projects\coding\deco-web\logs\app-err.log
nssm start DecorVault
```

Tune PostgreSQL for the 12 GB host (`shared_buffers=256MB`, `max_wal_size=512MB`). For bare-metal SHKeeper on the same host (not recommended on 12 GB), run SHKeeper separately and set `SHKEEPER_URL=http://127.0.0.1:5000`.

---

## 5. Ingress — custom domain

Both paths target `127.0.0.1:3000` and probe `/api/health`.

### Path A — Cloudflare Tunnel (`cloudflared`, no inbound ports)

Best behind CGNAT / dynamic IP.

```powershell
winget install --id Cloudflare.cloudflared
cloudflared tunnel login
cloudflared tunnel create decor-vault
cloudflared tunnel route dns decor-vault shop.example.com
```

Copy `deploy/cloudflared/config.yml.example` to `C:\Users\Administrator\.cloudflared\config.yml`, replace `REPLACE-WITH-TUNNEL-UUID` and hostname, then:

```powershell
cloudflared tunnel run --config C:\Users\Administrator\.cloudflared\config.yml decor-vault
cloudflared --config C:\Users\Administrator\.cloudflared\config.yml service install
```

No inbound firewall rule for 80/443/3000/5432. Set `APP_URL=https://shop.example.com`, restart app, verify `https://shop.example.com/api/health`.

### Path B — Reverse proxy (Caddy or Nginx)

Use with a static public IP; open only 80/443 (and restrict 3389).

```powershell
# Caddyfile at repo root; set DOMAIN + ACME_EMAIL in the environment:
$env:DOMAIN = "shop.example.com"; $env:ACME_EMAIL = "admin@example.com"
caddy validate --config Caddyfile
caddy run --config Caddyfile
nssm install Caddy "C:\Program Files\Caddy\caddy.exe" "run --config E:\projects\coding\deco-web\Caddyfile"
```

Caddy obtains/renews Let's Encrypt once DNS points to the host and 80/443 are open; it proxies to `127.0.0.1:3000`, probes `/api/health`, adds HSTS/security headers and blocks hidden/source paths. Nginx: adapt `deploy/nginx/decorvault.conf.example` and terminate TLS (win-acme/certbot).

### Ingress caveats

- **Dynamic IP / CGNAT**: home connections cannot reliably accept inbound 443 — use Cloudflare Tunnel (or quick tunnel for local testing).
- **Sleep / power loss / DHCP**: sleeping hosts drop webhooks and worker leases. Disable sleep/display timeout and set high performance; use the always-on RDP host for production.
- **Origin isolation**: point local/dev tests at a separate staging tunnel and a separate DB; never run tests against the production DB/origin.
- **`APP_URL`** must match the public origin (or temporary tunnel) so order links, emails and SHKeeper `callback_url` resolve.
- **Single writer**: run one `app` process/replica so the embedded watcher/timers do not duplicate.

---

## 6. MEmu + Python worker (same RDP host)

### MEmu prep

1. Install MEmu Play, create/open VM #0, install the Discord Android APK and log into the dedicated purchasing account.
2. Confirm `adb connect 127.0.0.1:21503`, `adb devices` shows `127.0.0.1:21503 device`. ADB ports (21503/5555/5037) stay localhost-only — never expose them through firewall/router.
3. Sign in to Google Play Store on the emulator and add the payment method to charge (the worker taps through the Google Play purchase sheet).
4. Disable lock screen, animations and auto-updates; keep the VM rendered in the active desktop session. Pin a stable Discord version; UI updates may need `worker/selectors.json` tuning.

### One-shot host preparation (batch)

Run `scripts\rdp-prepare.bat` after first boot or a reboot to preflight the host and prepare everything except starting the worker. Output is mirrored to `logs\rdp-prepare-<timestamp>.log` (UTF-8); exit codes are `0` ready, `1` critical failure, `2` invalid usage.

```bat
scripts\rdp-prepare.bat                         :: full prep, single-RDP profile
scripts\rdp-prepare.bat --with-shkeeper         :: also start the SHKeeper Compose profile
scripts\rdp-prepare.bat --skip-memu             :: prep stack + worker venv only
scripts\rdp-prepare.bat --check-only            :: read-only readiness report, non-zero until ready
```

- **Preflight**: resolves the repo root from `%~dp0..`; resolves `docker`, `node`, `npm`, `python`, `adb` and `memuc.exe`, printing every missing path it checked. A missing `.env` copies `.env.example` to `.env` only when absent (never overwrites existing secrets), then exits `1` so you fill real values.
- **Guards**: refuses `PAYMENT_PROVIDER=mock` on the production Compose stack (`NODE_ENV=production`) unless `--allow-mock` is passed for a local sandbox. Refuses `MAX_CONCURRENT_MEMU` above `1` unless `--allow-two-memu` is passed (split-host SHKeeper only; the 12 GB single-RDP budget is one VM).
- **Prepare mode**: starts Docker Desktop if the daemon is down, runs a bounded `scripts/prune-artifacts.ps1 -SkipPostgresVacuum`, runs `docker compose --env-file .env -f docker-compose.yml up -d --build` (adds `--profile shkeeper` with `--with-shkeeper`), waits for `GET http://127.0.0.1:3000/api/health` = 200, runs `scripts/verify-stack.ps1`, then creates/updates `worker/.venv` from `worker/requirements.txt` (pip runs only when the requirements hash changes).
- **MEmu/ADB**: lists VMs, starts only instance `0` if stopped, waits up to 180s for `127.0.0.1:21503` `sys.boot_completed=1` (override `RDP_PREPARE_ADB_TIMEOUT` if needed), runs `scripts/memu-watchdog.ps1 -Once`, and rechecks ADB. Skipped by `--skip-memu`.
- **Never auto-starts live fulfillment**: it prints the dry-run command instead: `worker\.venv\Scripts\python.exe worker\main.py --dry-run` (stops before the final Buy tap and records a `/hold` + screenshot). After that hold appears in `/admin/orders`, start the live worker with `scripts/bootstrap-rdp.ps1`.
- **`--check-only`**: makes no changes (prune runs with `-DryRun`, no compose up, no venv install, no MEmu boot/watchdog) and exits non-zero until the .env guards, Docker daemon, `/api/health`, worker venv/stamp/imports, and MEmu/ADB checks all pass.

### Bootstrap

Prerequisites: Python 3.11+, Android platform-tools `adb` (or MEmu's `adb.exe`), MEmu, app healthy on `127.0.0.1:3000`, `.env` populated.

```powershell
powershell -ExecutionPolicy Bypass -File scripts/bootstrap-rdp.ps1
```

The script starts VM index 0 if stopped, waits for ADB boot, creates `worker/.venv`, installs `worker/requirements.txt` (now includes `psutil`), runs `python -m uiautomator2 init --serial 127.0.0.1:21503`, checks `/api/health` + admin auth, writes `worker/.env`, starts `worker/main.py` hidden (`worker/logs/worker.pid`, JSON logs in `worker/logs/worker.log`), and polls `/api/admin/worker/status` for the heartbeat.

Flags: `-Foreground`, `-SkipWorker`, `-SkipPipInstall`, `-MemuAddr`, `-MemuIndex`, `-AdbPath`, `-WorkerId`, `-InstallScheduledTasks`.

### Worker backpressure & guardrails

`worker/hostload.py` + `worker/main.py` + `worker/flow.py` protect the 4 vCore host:

- **Before claiming** each poll: ADB health, `memuc isvmrunning` state (cached 10s; ADB probe cached 3s), CPU% and available RAM (`psutil`). Checks are lightweight and cached.
- If the host is overloaded (`MAX_CPU_PERCENT`, default 85) or low on RAM (`MIN_FREE_RAM_MB`, default 700), if ADB is offline, or if `memuc` reports the VM is `starting`/`stopping`/`stopped`, the worker sends a `paused` heartbeat with `meta.backpressure` and **backs off polling exponentially** (`POLL_INTERVAL_SECONDS` up to `POLL_BACKOFF_MAX_SECONDS`, default 120s) without claiming a lease.
- During an active UI flow, `flow_guard` runs before taps and waits between steps; if pressure appears, clicks **pause** (renewing the active lease in a background thread) until pressure clears. If pressure lasts past `PRESSURE_PAUSE_MAX_SECONDS` (default 90s), the worker calls `/api/admin/worker/hold` with reason + screenshot; the order stays `pending_fulfillment` for operator review and is skipped for `HOLD_COOLDOWN_SECONDS`.
- `MAX_CONCURRENT_MEMU=1` (one worker/one VM on the 12 GB RDP). Lease heartbeat, `deliver` and `hold` contracts are unchanged; `deliver` requires the caller's active lease so transient slowdowns never double-send gifts. `SCREENSHOT_RETENTION_DAYS=7` prunes hold screenshots on startup (and via `prune-artifacts.ps1`).

Tune thresholds in `worker/.env` only after observing real idle usage on the RDP; if Windows already idles near the RAM floor, lower `MIN_FREE_RAM_MB` (e.g. 450) rather than pausing forever.

### MEmu watchdog

```powershell
powershell -ExecutionPolicy Bypass -File scripts/memu-watchdog.ps1            # loop every 60s
powershell -ExecutionPolicy Bypass -File scripts/memu-watchdog.ps1 -Once     # single check (Task Scheduler)
powershell -ExecutionPolicy Bypass -File scripts/memu-watchdog.ps1 -InstallScheduledTask
```

Checks `memuc isvmrunning -i <index>`, starts a stopped VM, and after `-MaxFailures` (3) consecutive ADB/boot failures stops, restarts and reconnects. Structured logs in `logs/memu-watchdog.log`.

### Worker API contract

- `GET /api/admin/orders?status=pending_fulfillment` — Bearer `ADMIN_API_KEY` or admin session.
- `POST /api/admin/worker/heartbeat` — `{ workerId, status, claim, currentOrderId?, memuAddr?, adbConnected?, memuVmState?, meta?, skipOrderIds? }`; `status` may be `idle|busy|held|paused|error|starting`; when `claim: true` and `status: "idle"` and no backpressure, atomically leases the oldest unleased `pending_fulfillment`/`paid` order. Leases expire after `WORKER_LEASE_SECONDS` (90s default) and are renewed during automation. `skipOrderIds` lets a worker avoid immediately re-claiming a held order.
- `POST /api/admin/worker/deliver` — `{ workerId, orderId, deliveryPayload, note? }`; requires active lease owned by caller, encrypts payload, marks `delivered`, releases lease, logs + sends receipt.
- `POST /api/admin/worker/hold` — `{ workerId, orderId, reason, screenshotPath? }`; requires lease, releases it, leaves `pending_fulfillment`, writes operator note + `worker_hold` log.
- `GET /api/admin/worker/status` — heartbeats (with `meta`), active leases, queue depth, `leaseSeconds`, `staleAfterSeconds`.
- Auth: `Authorization: Bearer <ADMIN_API_KEY>` or HMAC headers `x-worker-id`, `x-worker-timestamp` (unix seconds), `x-worker-signature` = hex HMAC-SHA256 of `<timestamp>.<raw_body>` with `WORKER_HMAC_SECRET` (±300s window). Invalid/absent auth → 401; missing secrets → 503.

Automation failures (login screen, changed Discord UI, missing selector, unreadable gift link) capture a screenshot to `worker/logs/screenshots/` and call `/hold`. Tune `worker/selectors.json` with `python worker/inspect_ui.py` (dumps `ui-*.xml` + PNG), then retry from `/admin/orders`. Held orders are skipped by the same worker for `HOLD_COOLDOWN_SECONDS` (default 900s).

### Safe dry-run test (stops before final Buy tap)

Before letting the worker buy anything, create a test order (or use a disposable dev DB) and run:

```powershell
python worker/main.py --dry-run     # or DRY_RUN=true in worker/.env
```

The worker claims one order, drives the real Discord/MEmu UI through search, product and gift steps, verifies the final Buy/confirm button is visible, then **does not tap it**. It captures a screenshot, calls `/api/admin/worker/hold` (order stays `pending_fulfillment` with `worker_hold` log + screenshot path) and exits. `--dry-run` / `DRY_RUN=true` also blocks `/deliver` defensively. `python worker/memu.py health|restart --index 0 --addr 127.0.0.1:21503` wraps `memuc`/ADB checks when the watchdog is not installed. Selector defaults in `worker/selectors.json` are starting points for the installed Discord Android build - always run inspect_ui + dry-run first on a new MEmu image.

### Windows RDP / Session 0 caveat

MEmu renders a GUI and uiautomator2 needs the Android VM drawing frames. Do **not** run MEmu/worker as a Session 0 service. Run in a logged-in interactive session via `-InstallScheduledTasks` + Windows auto-logon. Before disconnecting RDP redirect to console: `tscon.exe %SESSIONNAME% /dest:console` (elevated). Disable sleep/display-off: `powercfg /change standby-timeout-ac 0`, `powercfg /change monitor-timeout-ac 0`. Keep the VM window visible; a hung instance is recovered by the watchdog and its lease expires.

---

## 7. Verify the stack

```powershell
# local (single-RDP / compose):
powershell -ExecutionPolicy Bypass -File scripts/verify-stack.ps1
# public URL + require a real online MEmu worker:
powershell -ExecutionPolicy Bypass -File scripts/verify-stack.ps1 -BaseUrl https://shop.example.com -RequireWorkerOnline
```

Checks: `/api/health` + DB; storefront/help/catalogue; `/api/payment-options` provider + explicit pairs; invalid/unsupported `(asset, network)` order rejection; SHKeeper + NOWPayments webhook bad-signature rejection (401 when secret configured, 503 otherwise); anonymous/wrong-key admin rejection; Bearer admin access to orders/settings; worker heartbeat with backpressure fields (`paused` + `memuVmState` + meta) and status listing; unauthenticated deliver/hold rejection; optionally a live worker heartbeat. Only mutation is one `verify-stack-probe` heartbeat row (and rejected order probes create no orders).

Manual checks:

- Storefront: instant search, 40 cards + manual Load more, asset picker when provider offers multiple pairs.
- Checkout sandbox order → `/order/[id]` live status (asset/network/provider shown) → `/admin/login` → `/admin/orders`.
- SHKeeper: create a small real order, pay the exact amount/address, confirm callback logs and order advances to `pending_fulfillment`; repeat the callback → idempotent response.
- `docker compose ps` shows postgres + app (+ shkeeper) healthy; `GET /api/admin/worker/status` shows worker `online: true`.
- `docker compose --profile shkeeper config` validates resource limits; `docker stats` stays inside the table in §0.

---

## 8. Security & operations checklist

- Bind 3000/5432/5000 to `127.0.0.1`; block 5555/21503/5037 externally; limit RDP 3389 to trusted IPs or use Cloudflare Tunnel + Access.
- Rotate `ADMIN_PASSWORD`, `ADMIN_API_KEY`, `WORKER_HMAC_SECRET`, `LTC_WEBHOOK_SECRET`, `SHKEEPER_API_KEY`/`SHKEEPER_WEBHOOK_SECRET`, `NOWPAYMENTS_*`, `POSTGRES_PASSWORD`, `SHKEEPER_SECRET_KEY`; never commit secrets or logs.
- TLS terminates at Cloudflare/Caddy; keep `APP_URL` HTTPS so links, emails and gateway callbacks are correct.
- Back up PostgreSQL (`pg_dump`) and the SHKeeper SQLite volume; keep `prisma/data/collectibles.json` in version control.
- Logs: `docker compose logs app|shkeeper|postgres`, `worker/logs/worker.log`, `logs/memu-watchdog.log`, `logs/prune-artifacts.log`.

### Troubleshooting

| Symptom | Fix |
| --- | --- |
| `/api/health` 503 / `database: unreachable` | `docker compose ps`, Postgres health, `DATABASE_URL`/`POSTGRES_PASSWORD` (URL-safe). |
| `/api/payment-options` shows provider `shkeeper` but `configured: false` | Set `SHKEEPER_URL` (blank inside single-RDP compose maps to `http://shkeeper:5000`) and `SHKEEPER_API_KEY`; restart app. |
| Order creation 503 `SHKEEPER_NOT_CONFIGURED` / `SHKEEPER_UNREACHABLE` | Is the `shkeeper` profile running or the VPS reachable? Check `docker compose logs shkeeper`; with fallback configured NOWPayments handles quotes. |
| SHKeeper callback 401 | `SHKEEPER_WEBHOOK_SECRET` must equal the wallet API key (comma-separated during rotation); check clock skew ≤300s and that the raw body reaches the route unmodified. |
| SHKeeper 200 `{"status":"error"}` `Bad API key` | Copy the wallet API key from SHKeeper UI into `SHKEEPER_API_KEY` and restart. |
| Worker heartbeat `paused` / `backpressure` | Host CPU/RAM or MEmu VM restarting; check `meta.loadReasons`/`memuVmState`, wait for backoff, close builds, inspect Task Manager. |
| Worker offline | `worker/logs/worker.log`; `python worker/main.py --once`; verify `ADMIN_API_KEY`, `API_BASE_URL` (inside Compose worker that's `http://app:3000`). |
| ADB connect fails / uiautomator2 init fails | Start MEmu VM, enable ADB/USB debugging, verify `memuc isvmrunning -i 0` and port 21503 on localhost; rerun `python -m uiautomator2 init --serial 127.0.0.1:21503`. |
| Orders stuck on hold | Read operator note/log, inspect screenshot + `worker/logs/ui-*.xml`, fix selectors/VM state, retry from `/admin/orders`. |
| Tunnel 502 | App not listening on `127.0.0.1:3000`; check `docker compose ps`, `cloudflared tunnel run`. |
| Caddy cert not issued | DNS A/AAAA must point to host and 80/443 open; `caddy validate --config Caddyfile`. |
| Disk filling | `scripts/prune-artifacts.ps1 -DryRun` then run/install schedule; `docker system df`; prune old backups; check MEmu snapshots. |
| MEmu freezes after RDP disconnect | `tscon.exe %SESSIONNAME% /dest:console`, auto-logon, disable sleep; watchdog restarts hung VM. |
