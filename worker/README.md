# Decor Vault MEmu / uiautomator2 Worker

Python fleet worker that runs on the same Windows RDP host as MEmu Play, or in the
optional Compose `worker-container` profile (see `DEPLOY.md`). It buys each paid
order's Discord collectible as a gift through the **Google Play** purchase sheet
on the emulator, extracts the `discord.com/gifts/<code>` link, and posts it to
the shop API so the buyer receives it on the order page and by SMTP email.

## Endpoints

- `POST /api/admin/worker/heartbeat` — `{ workerId, status, claim, memuAddr, adbConnected, memuVmState, meta?, skipOrderIds? }`
  Records the heartbeat, claims the oldest unleased `pending_fulfillment` / `paid`
  order when `claim: true` and `status: "idle"`, and returns `{ lease, pendingFulfillment, leaseSeconds }`.
- `GET /api/admin/orders?status=pending_fulfillment` — queue view (Bearer `ADMIN_API_KEY`).
- `POST /api/admin/worker/deliver` — `{ workerId, orderId, deliveryPayload, note? }`
  Encrypts the gift link, marks the order delivered, releases the lease, sends
  the buyer receipt. Requires an active lease owned by the caller.
- `POST /api/admin/worker/hold` — `{ workerId, orderId, reason, screenshotPath? }`
  Releases the lease, leaves the order `pending_fulfillment`, sets an operator
  note and appends a `worker_hold` fulfillment log.
- `GET /api/admin/worker/status` — heartbeats + active leases for the operator.

Auth: `Authorization: Bearer <ADMIN_API_KEY>` or HMAC headers
`x-worker-timestamp` + `x-worker-signature` (hex HMAC-SHA256 of
`<timestamp>.<raw_body>` with `WORKER_HMAC_SECRET`).

## Setup (native, default for MEmu GUI)

```powershell
cd E:\projects\coding\deco-web\worker
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env   # fill API_BASE_URL, ADMIN_API_KEY, MEMU_ADDR, GOOGLE_PLAY_PASSWORD
adb connect 127.0.0.1:21503
python -m uiautomator2 init
python main.py --once         # heartbeat check
python inspect_ui.py          # dump Discord UI to tune selectors.json
python main.py                # run worker loop
```

The root `scripts/bootstrap-rdp.ps1` automates all of the above.

## Dry-run end-to-end test (no purchase)

Use a test order (or a disposable dev database) and run one order up to — but
never through — the final Buy tap:

```powershell
python main.py --dry-run          # or set DRY_RUN=true in worker/.env
```

The worker still polls `/api/admin/worker/heartbeat` with `claim: true`, takes
the lease, drives the real Discord UI via uiautomator2 to the final
Buy/confirm button, takes a screenshot, then calls
`/api/admin/worker/hold` with `reason` + `screenshotPath` and exits after that
single order. The order remains `pending_fulfillment`, the hold is logged as
`worker_hold` with the screenshot path under `worker/logs/screenshots/`, and
the hold cooldown prevents an immediate re-claim. `--once` remains a
diagnostic heartbeat only. `DRY_RUN=true` in `worker/.env` or `--dry-run`
always disables `/deliver` as a defensive guard.

## MEmu health / restart helpers

`worker/memu.py` wraps ADB/`memuc` checks and can be run directly when
debugging a VM outside the watchdog:

```powershell
python memu.py health --addr 127.0.0.1:21503 --index 0
python memu.py restart --addr 127.0.0.1:21503 --index 0 --boot-timeout 180
```

`worker/main.py` uses `u2.connect(MEMU_ADDR)` (`127.0.0.1:21503` by default);
`scripts/memu-watchdog.ps1` handles scheduled stop/start recovery in production.

## Backpressure & resource guardrails

Single-RDP defaults in `.env.example` (`1 MEmu VM`, 4 vCore / 12 GB host):

| Variable | Default | Effect |
| --- | --- | --- |
| `MAX_CONCURRENT_MEMU` | `1` | one worker process drives one MEmu VM on the 12 GB RDP |
| `SCREENSHOT_RETENTION_DAYS` | `7` | hold screenshots older than this are pruned at startup (also handled by `scripts/prune-artifacts.ps1`) |
| `MAX_CPU_PERCENT` | `85` | pause claiming/clicks when host CPU ≥ threshold |
| `MIN_FREE_RAM_MB` | `700` | pause claiming/clicks when available RAM < threshold |
| `POLL_INTERVAL_SECONDS` | `8` | normal poll cadence |
| `POLL_BACKOFF_MAX_SECONDS` | `120` | exponential backoff ceiling while host/VM is unhealthy |
| `PRESSURE_PAUSE_MAX_SECONDS` | `90` | max time an active UI flow waits for pressure to clear before `hold` |

- Before claiming a lease, the worker samples CPU/RAM (`psutil`), ADB health
  (cached 3s) and `memuc isvmrunning` state (cached 10s). If overloaded,
  `adb` offline, or the VM reports `starting`/`stopping`/`stopped`, it sends a
  `paused` heartbeat with `meta.backpressure`, backs off exponentially and
  claims nothing.
- During UI automation, `flow.py` calls a guard before every tap and between
  waits. If pressure appears, clicks pause (and the background `LeaseRenewer`
  keeps renewing the lease) until the condition clears. If it persists past
  `PRESSURE_PAUSE_MAX_SECONDS`, the order is put on `hold` with a screenshot
  instead of being delivered blindly.
- `deliver` and `hold` still require an active lease held by the caller, so
  slow hosts or restarts can never double-deliver a gift.
- Tune `MAX_CPU_PERCENT` / `MIN_FREE_RAM_MB` after checking real idle usage on
  the RDP; lower `MIN_FREE_RAM_MB` if Windows idle already sits near the floor.

## Google Play purchase flow

1. Discord Android opens on the home screen (signed into the buying account).
2. Search for the order's collectible, open the product page, choose **Gift**.
3. Tap **Buy** to open the Google Play purchase sheet.
4. The worker taps the Play **Buy** button. If Play asks for the account
   password/PIN, it fills `GOOGLE_PLAY_PASSWORD` from `worker/.env` (leave empty
   to hold with a screenshot instead). Biometric prompts hold for manual
   approval.
5. On Play success (`Purchase complete` / `Done`), the flow returns to Discord
   and reads the gift link from the screen or taps **Copy Link** and reads the
   clipboard. The link is posted to `/api/admin/worker/deliver`.
6. `--dry-run` / `DRY_RUN=true` stops right before the final payment tap, holds
   with a screenshot, and exits after one order.

`selectors.json` has editable uiautomator2 selector groups for every step of the
Discord + Google Play UI. Each candidate is a comma-separated Google UiAutomator
selector (`textContains=...`, `packageName=com.android.vending`, `resourceId=...`).
Tune it with `inspect_ui.py` against the actual Discord and Google Play builds
installed in MEmu.

## Lease & hold lifecycle

Heartbeat every `POLL_INTERVAL_SECONDS` with `claim: true`; leases last
`WORKER_LEASE_SECONDS` (default 90s) and are renewed by a background thread
while the UI flow runs. Any UI mismatch, login screen, missing selector,
Google Play payment error, password/biometric prompt or missing gift link
triggers `hold` + screenshot to `logs/screenshots/`. A held order is not
immediately re-claimed by the same worker for `HOLD_COOLDOWN_SECONDS` (default
900s) — fix the MEmu state/selectors/payment method, then click **Requeue for
MEmu worker** in `/admin/orders` (or `POST /api/admin/orders/:id/retry`). The
requeue log overrides the worker's local cooldown on the next heartbeat.
