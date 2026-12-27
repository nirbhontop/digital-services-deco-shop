# Decor Vault — Discord Collectibles Storefront

![Decor Vault](public/decor-vault-logo.svg)

A full-stack Discord Collectibles showcase with a New Year midnight-gala
storefront, custom mapped pricing, Litecoin-only checkout with live order
tracking, an operator console, and optional automatic Discord gift fulfillment.

The frontend is the Decor Vault storefront built in Sora / Plus Jakarta Sans /
Instrument Serif: inky navy surfaces, champagne-gold accents, glass panels,
full-viewport particle field and collectible previews that auto-play while in
view — with the checkout, Help Center and back-office backend integrated
underneath it.

---

## Feature overview

### Storefront (New Year midnight-gala theme)

- Full seeded Discord collectibles catalogue: **2,027 items** (2,026 visible +
  1 hidden Chococat) across 112 collections, 6 categories:
  Avatar Decorations (777), Profile Effects (403), Nameplates (336), Profile
  Frames (91), Frames (110) and Bundles (310).
- **Decor Vault identity**: a custom champagne-gold vault-dial emblem with a
  faceted gemstone core (`BrandGlyph` in `src/components/BrandMark.tsx`,
  standalone marks in `public/decor-vault-mark.svg` and
  `public/decor-vault-logo.svg`, favicon in `src/app/icon.svg`) and the
  "Decor Vault / Collectibles" wordmark across the header, footer, Help Center,
  emails and admin consoles.
- **New Year redesign**: midnight-navy + champagne-gold palette, Sora display
  typography, Instrument Serif italic accents, glass header/toolbar, sunburst
  hero with a floating fan of featured collectibles, trust strip and a
  fixed full-viewport particle canvas (champagne dust, twinkling stars,
  confetti) running behind the whole page.
- **Smooth loading**: route-level skeleton (`src/app/(storefront)/loading.tsx`),
  shimmer placeholders when loading another batch, and client-side live
  auto-refresh that polls `GET /api/items` every 60 s (plus on tab focus),
  highlights fresh SKUs and shows a toast when new drops land.
- **Auto-playing previews**: collectible animations play by themselves while
  their card is in view (`useInView` + `IntersectionObserver`, 160 px
  root margin) — no hover required. Static renders appear immediately; the
  animated layer fades over once ready. `prefers-reduced-motion` pauses
  autoplay.
- Previews for every category:
  - Avatar Decorations: circular avatar with oversized decoration, Dark / Ash /
    Light / Custom Avatar modes.
  - Profile Effects: tall Discord profile card with the effect playing across
    the card.
  - Nameplates: member-list / chat row preview.
  - Frames & Bundles: Discord profile popout with bundled piece pills.
- **Manual load-more pagination**: the first batch shows **40 cards** (10 rows
  at the 4-column desktop layout) with a **Load more collectibles** button at
  the bottom; scrolling never auto-loads another batch. The footer stays
  reachable and remaining count updates after each click.
- **Instant search and filters**: category chips, live search by name/SKU,
  price-tier filter, sort, "Compare official" toggle, Reset, and the Inspector
  drawer. Filtering runs synchronously on the current input with no deferred
  transition, entrance stagger or opacity dip; searching deep in the catalogue
  snaps the results back to the top of the catalogue instantly.
- Inspector / preview: each collectible previews solo on a live profile (a
  bundle previews only its own included pieces), copy a formatted
  order line (`Name | SKU | Price`), and **Buy with LTC** at the mapped price in
  the champagne-gold primary style shared with checkout and Help Center.
- Help Center (`/help`) uses the same midnight-gold hero, glass **Vault
  support** card, four-step guide and FAQ accordion. External Discord support
  invite links and owner IDs are removed for now; the page is self-service with
  "contact links coming soon" messaging.
- Responsive layout from 390 px mobile (single column, compact header) through
  tablet and desktop 4-column masonry.

### Automatic catalogue fetch

- The embedded background worker (and `npm run worker`) checks the public
  Discord collectibles feed — `https://api.discordquest.com/api/collectibles`
  by default — every **15 minutes** (`CATALOG_SYNC_INTERVAL_MS`, clamped
  60 s – 24 h; set `CATALOG_AUTO_SYNC=false` to disable).
- **Additive sync**: upstream SKUs that are not in the shop yet are inserted
  with `firstSeenAt = lastSyncedAt = now`, so brand-new drops sort first and
  carry the **NEW** badge for 7 days. Existing rows (curated previews, official
  prices, operator overrides, hidden flags, drop ages) are never rewritten.
- Run history (`lastAttemptAt`, `lastSuccessAt`, last result, last error) is
  stored in `AppSetting` (`catalog.sync_state_v1`) and shown on
  `/admin/settings` → **Catalogue auto-fetch**, with a **Check for new decos
  now** button (`POST /api/admin/sync`).
- Manual triggers (`/api/sync`, `/api/admin/sync`) run the same additive sync
  and record the same status.

### Pricing

- Precedence: **per-item override (`customPriceOverrideCents`) → tier price
  rule (`PriceRule` for the item's official USD price) → official Discord price**.
- 22 seeded tier rules (`scripts/build-collectibles-data.mjs` + `prisma/data/collectibles.json` + `PriceRule` table) and seeded overrides are intact (e.g. Doctor Doom override `$4.25`, Aurora Winter Fox `$0.00`, hidden Chococat). Current tier grid: `$3.99→$1.05`, `$4.99→$1.35`, `$5.99→$1.30`, `$6.99→$1.90`, `$7.99→$1.65`, `$8.99→$1.85`, `$9.99→$2.20`, `$10.99→$2.65`, `$11.99→$3.50`, `$12.99→$3.60`, `$14.99→$3.95`, `$15.99→$3.60`, `$16.99→$4.70`, `$17.99→$5.20`, `$19.99→$4.10`, `$20.99→$6.75`, `$23.99→$7.80`, `$26.99→$9.95`, `$28.99→$7.80`, `$30.99→$12.05`, `$34.99→$14.20`, `$37.99→$11.00`.
- Orbs-only and `$0.00` collectibles are not LTC-purchasable until an operator
  sets a positive USD price override.
- Prices can be edited from the operator **Pricing** console (`/admin/pricing`)
  or with the admin APIs. Changes apply to the storefront and to new LTC quotes
  immediately; existing orders keep their locked quote.

### LTC checkout, payment monitoring & order tracking

- `POST /api/orders` creates an order for one collectible, locks a 15-minute
  (configurable) LTC quote at the resolved price and assigns a deposit address:
  - **Sandbox mode** (`sandbox`): unique testnet `tltc1…` address per order and
    a fixed mock rate.
  - **Live mode** (`live`): your real mainnet LTC wallet address from
    **Admin → Settings**, a live or fixed LTC/USD rate, and a unique exact LTC
    amount per open order (a small satoshi tag) so shared-wallet payments can
    be matched automatically.
- `POST /api/webhooks/ltc` (secret header `x-webhook-secret`) accepts payment
  observations from the built-in watcher or any external watcher. It is
  protected by transaction + idempotency logic:
  - A unique ledger (`PaymentTransaction.txid`) prevents one txid from
    crediting two orders or double-crediting the same order.
  - Underpayments are recorded/logged but never credited.
  - State progress: `pending_payment → confirming → paid → pending_fulfillment
    → delivered`; elapsed unpaid quotes become `expired`.
  - Late payments to an expired quote are still credited automatically.
  - All transactional writes retry on SQLite write contention.
- `POST /api/dev/simulate` + sandbox buttons on the order page let you exercise
  the same webhook processor without real crypto (sandbox orders only; live
  orders are rejected with 404).
- Public live order page `/order/[id]` polls for updates and shows a timeline,
  QR code + copyable deposit address, exact LTC amount, countdown timer,
  confirmation progress, fulfillment state, and the delivery link/code (the
  Discord gift URL) once delivered.
- Built-in live watcher (`src/lib/payment/live-watcher.ts`): polls an
  Esplora-compatible Litecoin mainnet API for transactions paying your wallet,
  feeds them into the same processor, follows up confirmations per txid, and
  runs inside the server (embedded worker) plus `npm run worker` and on-demand
  during live order polling.

### Operator console & admin login

- `/admin/login`: username + password from env (`ADMIN_USERNAME`,
  `ADMIN_PASSWORD`), constant-time verification, in-memory rate limit (10
  failures / 5 minutes per client), httpOnly signed session cookie (12 hours).
- `/admin/orders`: status filters, search, live polling, order detail, manual
  delivery queue, encrypted delivery payloads, operator notes, refunds,
  fulfillment logs, and Discord purchase attempt history + retry.
- `/admin/pricing`: search/filter the full catalogue (including hidden items),
  edit any collectible's USD price, clear overrides, hide/show items, and edit
  tier price rules.
- `/admin/settings`: enter the real LTC wallet address, choose sandbox vs live
  LTC, pick live auto/fixed rate (+ margin), switch between manual queue and
  **MEmu worker (Google Play)** fulfillment, and configure buyer emails through
  **Hostinger SMTP** (host `smtp.hostinger.com`, port `465` SSL/TLS or `587`
  STARTTLS, mailbox email + password / 16-character app password) or Gmail.
  Values are saved server-side in `AppSetting` and override `.env` defaults
  immediately; SMTP and Gmail passwords are stored AES-256-GCM encrypted and
  never sent back to the browser. Each email mode has a **Send test email**
  button.

### Automated Discord gift fulfillment (MEmu + Google Play)

When `FULFILLMENT_ADAPTER=memu_worker` (or **MEmu worker** is selected in
`/admin/settings`), confirmed payments queue orders as `pending_fulfillment`.
The Python worker on the Windows RDP host (`worker/main.py`) claims each order
through the heartbeat lease API, drives the Discord Android app in MEmu Play,
pays through the Google Play purchase sheet, extracts the
`https://discord.com/gifts/<gift_code>` link, and posts it back to the worker
deliver endpoint. The link is stored encrypted, shown on the order page, and
emailed to the buyer through the configured SMTP provider.

The shop no longer stores Discord user account tokens or Discord saved-card
details. The legacy `discord_gift` adapter value maps to `memu_worker`.

---

## Tech stack

- Next.js 15 (App Router) + React 19 + TypeScript
- Tailwind CSS 3 (New Year midnight-gold theme: `base`, `stage`, `panel`,
  `gold`, `plum`, `ink` tokens)
- `@fontsource-variable/sora`, `@fontsource-variable/plus-jakarta-sans`,
  `@fontsource/instrument-serif`, `@fontsource-variable/inter`,
  `@fontsource-variable/jetbrains-mono`
- Prisma ORM + SQLite by default (`prisma/schema.prisma`)
- Zod validation, `discord.js` bot, `nodemailer` (optional SMTP),
  `qrcode` for order QR codes

---

## Quick start

Requirements: Node.js 20+ (tested on Node 26), npm.

```bash
npm install
cp .env.example .env    # then edit values (see Environment variables)
npm run setup           # prisma generate + db push + seed (2,027 items + rules)
npm run dev             # http://localhost:3000
```

Then open `http://localhost:3000/admin/login`, sign in with the
`ADMIN_USERNAME` / `ADMIN_PASSWORD` from `.env`, and go to **Settings** to enter
your real LTC wallet, choose **Live LTC** and **MEmu worker (Google Play)**,
configure **Hostinger SMTP** for buyer emails, and save. Start buying from the
storefront — paid orders are detected on-chain, queued for the MEmu worker, and
the extracted Discord gift link is shown on the order page and emailed.

Production-style local run:

```bash
npm run build
npm run start
```

Useful scripts:

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run build` | `prisma generate && next build` |
| `npm run start` | Start production server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run setup` | Generate client, push schema, seed database |
| `npm run db:reset` | Force-reset schema and reseed |
| `npm run db:seed` | Reseed items + tier rules |
| `npm run db:push` | Apply schema changes |
| `npm run worker` | Background maintenance loop (expiry + paid recovery) |
| `npm run worker -- --once` | Single maintenance pass |
| `npm run smoke` | End-to-end HTTP smoke test (requires a running server) |
| `npm run gift:test` | MEmu queue, worker lease/hold/requeue/deliver test |
| `npm run live:test` | Live LTC + wallet watcher + MEmu worker queue test against local mock APIs |
| `npm run gmail:test` | SMTP/Gmail receipts test (settings, encryption, buyer emails via json transport) |
| `npm run catalog:test` | Automatic catalogue sync test (additive inserts, status, schedule, failures via stubbed fetch) |
| `npm run bot` | Run the Discord bot |
| `npm run bot:register` | Register bot slash commands |
| `npm run build:catalog` | Rebuild `prisma/data/collectibles.json` from public mirrors |

---

## Environment variables

All secrets are read server-side from `.env`; `.env` is git-ignored and
`.env.example` documents every key.

### Database & existing app auth

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | `file:./dev.db` (SQLite). For PostgreSQL, switch the provider in `prisma/schema.prisma` and use a `postgresql://…` URL. |
| `ADMIN_API_KEY` | Sent by bots/scripts as `x-admin-api-key` (or `Authorization: Bearer`). |
| `SYNC_SECRET` | `Authorization: Bearer <SYNC_SECRET>` for `/api/sync`. |
| `CRON_SECRET` | Optional bearer token accepted by `GET /api/sync` for cron. |
| `DISCORD_SHOP_SOURCE_URL` | Optional upstream JSON feed for catalogue sync. Empty → public default `https://api.discordquest.com/api/collectibles`. |
| `DISCORD_TOKEN` | Optional bearer/bot token for the upstream feed. Only sent when `DISCORD_SHOP_SOURCE_URL` is set explicitly; the public default feed never receives it. |
| `CATALOG_AUTO_SYNC` | `true` (default) or `false` — periodic catalogue fetch in the background worker. |
| `CATALOG_SYNC_INTERVAL_MS` | Catalogue check interval in ms (default `900000` = 15 min, clamped 60,000–86,400,000). |
| `DISCORD_BOT_TOKEN` / `DISCORD_CLIENT_ID` / `DISCORD_GUILD_ID` | Discord bot configuration. |
| `SHOP_API_URL` | Public base URL the bot calls (default `http://localhost:3000`). |

### Operator console

| Variable | Description |
| --- | --- |
| `ADMIN_USERNAME` | Operator console login (configured in `.env`). |
| `ADMIN_PASSWORD` | Operator console password. **Next.js expands `$` in `.env`** — escape literal dollars as `\$` (e.g. `ADMIN_PASSWORD='N190PPlo\$\$1212'`). |
| `ADMIN_SESSION_SECRET` | ≥ 32 chars; signs the httpOnly admin session cookie. |

### Encryption & payments

| Variable | Description |
| --- | --- |
| `PAYLOAD_ENCRYPTION_KEY` | 64 hex chars (32 bytes) for AES-256-GCM delivery payload encryption. |
| `PAYMENT_PROVIDER` | Default payment rail: `mock` (sandbox) or `live`. Overridden by `/admin/settings`. |
| `MOCK_LTC_USD_RATE` | Fixed LTC/USD rate for the sandbox provider (default `120.00`). |
| `LTC_WALLET_ADDRESS` | Default live mainnet wallet address (also editable in `/admin/settings`). |
| `LTC_RATE_MODE` | `auto` (default) live exchange rates or `fixed` manual rate. |
| `LTC_MANUAL_USD_RATE` | USD per LTC for fixed mode / fallback when auto sources fail. |
| `LTC_RATE_MARGIN_PERCENT` | Margin added to auto rates, 0–50 (default `0`). |
| `LTC_RATE_API_URL` | Optional custom JSON rate endpoint tried before built-in sources. |
| `LTC_ESPLORA_URL` | Esplora-compatible Litecoin mainnet API for the watcher (default `https://litecoinspace.org/api`). |
| `QUOTE_TTL_MINUTES` | Quote window in minutes (default `15`). |
| `LTC_REQUIRED_CONFIRMATIONS` | Confirmations needed before delivery (default `2`). |
| `LTC_WEBHOOK_SECRET` | Shared secret for `x-webhook-secret` on `POST /api/webhooks/ltc`. |
| `FULFILLMENT_ADAPTER` | Default fulfillment: `manual_queue` or `memu_worker` (legacy `discord_gift` maps to `memu_worker`). Overridden by `/admin/settings`. |
| `EMBEDDED_WORKER` | `true` (default) runs the background worker inside the Next.js server; `false` disables it. |

### MEmu + Google Play fulfillment (`FULFILLMENT_ADAPTER=memu_worker`)

The Next.js app queues paid orders; the Python worker and MEmu emulator perform
the purchase and report back. Worker credentials live only in `worker/.env`.

| Variable | Where | Description |
| --- | --- | --- |
| `FULFILLMENT_ADAPTER` | app `.env` / `/admin/settings` | `manual_queue` (default) or `memu_worker`. Legacy `discord_gift` maps to `memu_worker`. |
| `WORKER_LEASE_SECONDS` | app `.env` | Worker lease duration (default 90s). |
| `API_BASE_URL` | `worker/.env` | Shop API origin, e.g. `http://127.0.0.1:3000`. |
| `ADMIN_API_KEY` / `WORKER_HMAC_SECRET` | both | Shared admin/worker auth; HMAC is optional. |
| `MEMU_ADDR`, `MEMUC_PATH`, `ADB_PATH` | `worker/.env` | MEmu instance ADB endpoint and tool paths. |
| `DISCORD_PACKAGE` | `worker/.env` | Discord Android package (default `com.discord`). |
| `GOOGLE_PLAY_PACKAGE` | `worker/.env` | Google Play Store package (default `com.android.vending`). |
| `GOOGLE_PLAY_PASSWORD` | `worker/.env` | Optional Google account password/PIN when the Play purchase sheet asks for it. Leave empty to hold the order for manual approval. |
| `DRY_RUN` | `worker/.env` / `--dry-run` | Stop before the final purchase tap, hold with screenshot, never deliver. |
| `SELECTORS_FILE` | `worker/.env` | Editable selector pack (default `worker/selectors.json`). |

### Notifications & worker

| Variable | Description |
| --- | --- |
| `NOTIFICATION_PROVIDER` | `console` (default), `gmail`, or `smtp`. Saved `/admin/settings` values override this. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Gmail address + 16-character Google app password (spaces allowed) used when `NOTIFICATION_PROVIDER=gmail` or **Gmail SMTP** is selected in `/admin/settings`. |
| `APP_URL` | Public base URL used in receipt/tracking links (default `http://localhost:3000`). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | SMTP settings for `NOTIFICATION_PROVIDER=smtp`. |
| `WORKER_INTERVAL_MS` | Worker loop interval (default `10000`). |

---

## Pricing model

`resolvePrice()` in `src/lib/pricing.ts` resolves each item:

1. `customPriceOverrideCents` if set (non-null)
2. Otherwise a `PriceRule` whose `officialPriceCents` matches the item
3. Otherwise the official USD price

The resolved USD cents are what the storefront shows and what new orders lock
into `quoteUsdCents` + the LTC quote at creation time. `PriceRule.customPriceCents`
can carry an optional display `label` (e.g. a local-currency label).

**Editing prices**

- UI: `/admin/pricing` — search any item, enter e.g. `4.99`, click **Set price**.
  **Clear override** returns it to the tier/official price. **Hide from shop**
  removes it from the storefront and blocks new orders; **Show in shop**
  restores it. **Tier price rules** bulk-remap every item at an official price
  tier.
- API (admin session cookie or `x-admin-api-key`):
  - `GET /api/admin/items?q=&category=&filter=all|overrides|hidden&limit=&offset=`
  - `GET /api/admin/items/:skuId`
  - `PATCH /api/admin/items/:skuId` body `{ "customPriceOverrideCents": 499 }` (or `null` to clear) and/or `{ "isHidden": true }`
  - `GET /api/admin/price-rules`, `PATCH /api/admin/price-rules` body `{ "officialPriceCents": 499, "customPriceCents": 399, "label": null }`

---

## Litecoin checkout & payment monitoring

### Sandbox flow

1. Buyer opens an item in the Inspector and clicks **Buy with LTC**, enters an
   email, and submits. `POST /api/orders` resolves the current price and
   creates an order with a mock LTC/USD rate, exact expected LTC amount and a
   unique `tltc1…` deposit address (15-minute expiry).
2. The browser goes to `/order/[id]` which shows the QR code, address, exact
   amount and countdown, and polls every 4 seconds.
3. For local testing, use the **Sandbox tools** buttons on the order page (or
   `POST /api/dev/simulate` with `{ orderId, mode: "detect" | "confirm" }`) to
   push payment observations through the real webhook processor:
   - **Detect tx** records the txid with `requiredConfirmations - 1`
     confirmations → order becomes `confirming`.
   - **Confirm tx** pushes confirmations to the threshold → order becomes
     `paid`, enters fulfillment (`pending_fulfillment` for the MEmu worker or
     manual queue), and notifications are sent.
4. The operator console and order page both update automatically.

### Payment webhook

`POST /api/webhooks/ltc` with header `x-webhook-secret: <LTC_WEBHOOK_SECRET>`
and JSON body:

```json
{
  "txid": "<64 hex chars>",
  "toAddress": "<deposit address>",
  "amountLtc": "0.03325000",
  "confirmations": 2,
  "eventId": "optional-id"
}
```

Watcher harnesses should poll the chain for the deposit addresses and POST each
new observation (or updated confirmations). Rules enforced by the processor
(`src/lib/payment/processor.ts`):

- `PaymentTransaction.txid` is unique; reused across orders → `409 TXID_ALREADY_USED`.
- A live order cannot be settled by two different txids → `409 ORDER_TXID_CONFLICT`.
- Duplicate/replayed events are safe `200` no-ops (`duplicate: true`).
- Amount below the locked quote → recorded/logged, never credited (`underpaid: true`).
- Confirmations only move forward. Once finalized, extra transactions are
  recorded uncredited for audit.
- Unpaid orders past `expiresAt` are marked `expired` by polling/admin sweep or
  the worker; late payments to an expired order are credited and re-queued.

### Going live with real LTC

Open **/admin/settings** (signed-in operator) and set up the two cards:

1. **Litecoin payments**
   - Select **Live LTC**.
   - Enter your real mainnet wallet address (`ltc1…`, `L…`, `M…` or `3…`; the
     server validates the checksum and rejects testnet addresses).
   - Choose rate source:
     - **Live market rate (auto)** — quotes fetch LTC/USD from Coinbase, Kraken,
       Binance, CoinGecko and Bitstamp (optional custom JSON endpoint tried
       first) with a short timeout per source, plus an optional margin `%`.
     - **Fixed manual rate** — quotes use your USD-per-LTC price; in auto mode
       the fixed price is used as a fallback if every rate source is offline.
   - Click **Test wallet & rate** to confirm the address, current rate and the
     Esplora chain endpoint (default `https://litecoinspace.org/api`), then
     **Save settings**.
2. **MEmu worker + Hostinger SMTP**
   - Choose **MEmu worker (Google Play)** in `/admin/settings` so paid orders
     queue as `pending_fulfillment`. The Python worker on the RDP/MEmu host
     claims them, buys the Discord gift through Google Play, and reports the
     extracted gift link back.
   - Choose **Hostinger SMTP**, pick the `smtp.hostinger.com:465` SSL/TLS or
     `:587` STARTTLS preset, enter the full Hostinger mailbox address and its
     password (16-character app password works), save, and click **Send test
     email**. No Discord user token or card is stored by the shop.
3. How live orders are matched
   - Every live order uses your wallet address and gets a unique exact amount
     (quote converted to sats + a 1–9,999 sat tag). The watcher matches
     incoming transactions by exact amount, credits the order, tracks
     confirmations, and hands the paid order to the fulfillment adapter.
   - The embedded worker runs inside `npm run start` by default; `npm run
     worker` is also available (set `EMBEDDED_WORKER=false` if running it
     separately). The public order page polling also triggers a throttled
     watcher pass, so live orders progress even without the worker.
   - External watchers can still POST confirmed observations to
     `/api/webhooks/ltc` with `x-webhook-secret`.

If you prefer configuration files, the same values can be provided through
`PAYMENT_PROVIDER=live`, `LTC_WALLET_ADDRESS`, `LTC_RATE_MODE`, `LTC_MANUAL_USD_RATE`,
`LTC_RATE_MARGIN_PERCENT`, `LTC_RATE_API_URL`, `LTC_ESPLORA_URL`,
`FULFILLMENT_ADAPTER=memu_worker`, and the `SMTP_*` variables; saved `/admin/settings`
values take precedence over env defaults.

---

## Operator console

- **Login**: `/admin/login` (also linked as "Operator" in the storefront footer).
- **Orders**: `/admin/orders`
  - Status tabs with counts (`All`, `Pending payment`, `Confirming`, `Paid`,
    `Pending fulfillment`, `Delivered`, `Expired`, `Refunded`), search by order
    number/email/txid/SKU/item name, 8-second polling.
  - Order record: item snapshot, buyer email, quote/rate, expected/received
    LTC, confirmations, addresses (copyable), txid, decrypted delivery payload
    when present, operator note editor, refund workflow, fulfillment log.
  - Manual delivery (`POST /api/admin/orders/:id/fulfill`, session required):
    paste a delivery link/code (optional) and operator note → order becomes
    `delivered`, payload is AES-256-GCM encrypted at rest, receipt sent, buyer
    page reveals it on its next poll.
  - **MEmu worker fulfillment** panel: for `memu_worker` orders the panel
    explains the automated queue and shows a **Requeue for MEmu worker** button
    for `pending_fulfillment` orders. The requeue records a
    `fulfillment_retry_requested` log that clears the worker's local hold
    cooldown so the next heartbeat re-claims the order.
- **Pricing**: `/admin/pricing` (described above).
- **Settings**: `/admin/settings` (live LTC wallet, rate, fulfillment mode
  `manual_queue` / `memu_worker`, Hostinger SMTP or Gmail receipts with test
  email buttons, and the **Catalogue auto-fetch** card with last/next check and
  **Check for new decos now**).
- **Admin APIs** accept either the signed session cookie (console) or the
  `x-admin-api-key` header / bearer token for `/api/admin/items*`,
  `/api/admin/price-rules`, `/api/admin/orders*`, `/api/admin/settings*`, and
  `/api/admin/sync`. Existing API-key contracts still work.

---

## MEmu + Google Play gift fulfillment

`FULFILLMENT_ADAPTER=memu_worker` or the **MEmu worker (Google Play)** toggle in
`/admin/settings` selects `MemuWorkerAdapter` (`src/lib/fulfillment/memu-worker.ts`).
The adapter simply queues the order as `pending_fulfillment` with a
`fulfillment_queued` log; the Python worker on the MEmu host performs the
purchase.

### Flow

1. LTC confirmations reach the threshold (or SHKeeper/NOWPayments confirms).
   The payment processor marks the order `paid` and calls
   `queueFulfillment(orderId)`.
2. `queueFulfillment` atomically claims the order (`paid → pending_fulfillment`)
   so duplicate webhooks/worker sweeps cannot queue it twice.
3. The worker (`worker/main.py`) sends
   `POST /api/admin/worker/heartbeat` with `claim: true`. The server leases the
   oldest unleased `pending_fulfillment`/`paid` order to that worker.
4. `worker/flow.py` drives the Discord Android app inside MEmu via
   uiautomator2: search for the collectible, open the product page, choose
   **Gift**, tap **Buy**, complete the **Google Play** purchase sheet (saved
   payment method on the emulator; password/PIN from `GOOGLE_PLAY_PASSWORD` if
   prompted; biometric prompts hold for manual approval), then read the
   `discord.com/gifts/<code>` link from the success screen or the **Copy Link**
   clipboard action.
5. `POST /api/admin/worker/deliver` requires the caller's active lease, encrypts
   the gift link into `Order.deliveryPayload`, marks the order `delivered`,
   releases the lease, logs `worker_delivery`, and sends the delivery receipt
   (Hostinger SMTP, Gmail or console).
6. Any anomaly (login screen, missing selector, Play payment error, biometric
   prompt, unreadable gift link, host backpressure timeout) sends
   `POST /api/admin/worker/hold` with a reason and screenshot. The lease is
   released, the order stays `pending_fulfillment`, and the worker skips it for
   `HOLD_COOLDOWN_SECONDS`.

### Failure handling

| Condition | Worker action | Operator action |
| --- | --- | --- |
| Discord login / registration screen | `hold` + screenshot | Log the Discord Android app into the buying account on MEmu. |
| Selector/UI mismatch after a Discord update | `hold` + screenshot | Run `python worker/inspect_ui.py`, tune `worker/selectors.json`, then **Requeue for MEmu worker** in `/admin/orders`. |
| Google Play payment declined / no payment method | `hold` + screenshot with error text | Fix the payment method or account state in Google Play Store on the emulator, then requeue. |
| Google Play asks for password/PIN | Uses `GOOGLE_PLAY_PASSWORD` if set; otherwise `hold` | Set `GOOGLE_PLAY_PASSWORD` in `worker/.env` or complete the prompt manually. |
| Google Play biometric prompt | `hold` + screenshot | Disable purchase confirmation for the account or approve manually, then requeue. |
| Host overloaded / MEmu restarting / ADB offline | `paused` heartbeat + exponential backoff; active flow pauses clicks and holds after `PRESSURE_PAUSE_MAX_SECONDS` | Wait for recovery; inspect logs, screenshot and `meta.backpressure`. |
| Purchase completed but no gift link read | `hold` with screenshot | Check Discord purchase history/gifts for the purchased gift link and deliver it manually if needed before requeueing. |

- Every hold is recorded in `FulfillmentLog` (`worker_hold`) with the reason and
  screenshot path under `worker/logs/screenshots/`.
- `POST /api/admin/orders/:id/retry` records `fulfillment_retry_requested`; the
  server ignores the worker's `skipOrderIds` entry for that order so the next
  heartbeat re-claims it. Payment is never re-credited.
- Operators can always fall back to manual delivery in the same console.

### Setup checklist

1. On the RDP host, install MEmu Play, create VM #0, install the Discord
   Android APK and sign in to the buying account; sign in to Google Play Store
   and add the payment method to charge.
2. Copy `worker/.env.example` to `worker/.env`; set `API_BASE_URL`,
   `ADMIN_API_KEY`, `MEMU_ADDR`, and optionally `GOOGLE_PLAY_PASSWORD`.
3. In `/admin/settings` choose **MEmu worker (Google Play)** and **Hostinger
   SMTP**; save the mailbox settings and send a test email.
4. Run `python worker/inspect_ui.py` to confirm selectors against the installed
   Discord build, then `python worker/main.py --dry-run` on a test order. Confirm
   the hold screenshot shows the final Buy step before tapping it.
5. Start the live worker (`scripts/bootstrap-rdp.ps1` or `python worker/main.py`)
   and verify one real order end to end.
6. Make sure each order's **selling** USD price exceeds your cost basis: the
   buyer pays your mapped LTC price, while Google Play charges the card on the
   emulator for the official Discord price (plus applicable tax).
7. Run `npm run gift:test` (queue/lease/hold/deliver), `npm run live:test`
   (mock wallet/rate), and `npm run gmail:test` (SMTP/notification logic) before
   enabling on a live deployment.

---

## Background worker

Two ways to run the background loop (expire unpaid quotes, recover `paid`
orders orphaned before fulfillment, poll the live LTC wallet watcher, and check
the collectibles feed for new drops):

- **Embedded worker (default)**: `src/instrumentation.ts` starts it once per
  Node server process when `npm run start` / `npm run dev` boots. Orders/wallet
  run every `WORKER_INTERVAL_MS` (default 10 s); the catalogue check runs on
  boot (3 s delay) and every `CATALOG_SYNC_INTERVAL_MS` (default 15 min) once
  its slot is due. Disable everything with `EMBEDDED_WORKER=false`, or only the
  catalogue check with `CATALOG_AUTO_SYNC=false`.
- **Dedicated worker**: `npm run worker` (`scripts/worker.ts`) runs the same
  passes plus catalogue auto-fetch; `npm run worker -- --once` does a single
  maintenance pass without a network sync (cron).

The public order page also triggers a throttled live watcher pass on polling
(at most once every ~7 s) for pending live orders, so payments still progress
on hosts where background timers are suspended.

---

## Catalogue sync

`performSync()` (`src/lib/sync.ts`) fetches the configured feed, normalizes
Discord Shop collectibles payloads (categories, products, USD + Orb prices,
frame layers, bundle pieces, decorations/effects/nameplates) and inserts only
SKUs missing from `ShopItem`. `src/lib/catalog-sync.ts` adds scheduling and
persisted state:

- `runCatalogSyncIfDue()` is called on a timer by the embedded worker and the
  dedicated worker. It runs only when `CATALOG_SYNC_INTERVAL_MS` has elapsed
  since the last attempt (persisted in `AppSetting` key
  `catalog.sync_state_v1`), so restarts inside the window don't re-fetch.
- `runCatalogSyncTracked()` backs `POST /api/sync`, `GET /api/sync`,
  `POST /api/admin/sync` and the **Check for new decos now** button. Failures
  are recorded (`lastError`) while the previous successful result and the
  catalogue stay intact.
- `GET /api/admin/settings` includes `catalogSync`: `enabled`, `sourceUrl`,
  `intervalMinutes`, `running`, `lastAttemptAt`, `lastSuccessAt`,
  `lastResult { added, updated, matched, total, skipped, syncedAt }`,
  `lastError` and `nextRunAt`.
- Upstream SKUs that lack render data (some older effects) or are non-
  collectible credits (type 3000) are skipped and counted, never invented.
  Freshly inserted SKUs become purchasable immediately at the normal pricing
  precedence.

---

## API reference

Public / buyer:

| Method & path | Description |
| --- | --- |
| `GET /` | Storefront page |
| `GET /api/items?q=&category=&collection=&priceTier=&sort=` | Visible catalogue + resolved prices |
| `POST /api/orders` | Create LTC order `{ skuId, buyerEmail }` |
| `GET /api/orders/:id` | Public order status (email masked; payload only once delivered) |
| `GET /order/:id` | Live order tracking page |
| `POST /api/webhooks/ltc` | Payment watcher ingest (`x-webhook-secret`) |
| `POST /api/dev/simulate` | Sandbox payment simulation (`mock` provider) |
| `GET /api/sync` / `POST /api/sync` | Catalogue sync worker (bearer `SYNC_SECRET` / `CRON_SECRET`) |

Operator session (cookie) or admin API key:

| Method & path | Description |
| --- | --- |
| `POST /api/admin/login` | `{ username, password }` → signed session cookie |
| `POST /api/admin/logout` | Clear session cookie |
| `GET /api/admin/orders` | List orders, filters/counts, adapter name |
| `GET /api/admin/orders/:id` | Full order detail incl. logs |
| `PATCH /api/admin/orders/:id` | Update `operatorNote` and/or `status: "refunded"` |
| `POST /api/admin/orders/:id/fulfill` | Manual delivery `{ deliveryPayload?, operatorNote? }` |
| `POST /api/admin/orders/:id/retry` | Requeue a pending order for the MEmu worker (overrides hold cooldown) |
| `GET /api/admin/settings` | Browser-safe runtime settings snapshot |
| `PATCH /api/admin/settings` | Save wallet, rate, fulfillment mode, Hostinger SMTP / Gmail settings |
| `POST /api/admin/settings/wallet/test` | Read-only check of wallet/rate/Esplora (uses typed values or saved) |
| `POST /api/admin/settings/smtp/test` | Send one Hostinger SMTP test email using typed or saved values |
| `POST /api/admin/settings/gmail/test` | Send one Gmail SMTP test email using typed or saved values |
| `GET /api/admin/items` | Search/filter catalogue for pricing management |
| `GET /api/admin/items/:skuId` | Single item with resolved price |
| `PATCH /api/admin/items/:skuId` | Set/clear price override, hide/show item |
| `GET /api/admin/price-rules` | List tier price rules |
| `PATCH /api/admin/price-rules` | Upsert a tier price rule |
| `POST /api/admin/sync` | Trigger catalogue sync now and return `SyncResult` (operator session cookie or admin key) |

Admin-key only: all `/api/admin/*` endpoints still accept
`x-admin-api-key: <ADMIN_API_KEY>` (or `Authorization: Bearer <ADMIN_API_KEY>`)
so the existing bot (`npm run bot`) and scripts keep working.

---

## Database models

- `ShopItem` — catalogue rows keyed by unique `skuId` (the Discord SKU),
  official price/Orbs, override cents, hidden flag, asset configs, timestamps.
- `PriceRule` — unique tier mapping `officialPriceCents → customPriceCents + label`.
- `Order` — buyer email, `itemSku` relation, status, `paymentMode`
  (`sandbox | live`), `ltcAddress` (unique per sandbox order; shared operator
  wallet for live orders), expected/received LTC amounts, unique `txid`,
  confirmations, locked `quoteUsdCents`/`ltcUsdRate`, encrypted
  `deliveryPayload`, `operatorNote`, expiry and delivery timestamps.
- `FulfillmentLog` — audit trail entries (`order_created`, `payment_detected`,
  `payment_confirmed`, `fulfillment_adapter_error`, `adapter_delivered`,
  `manual_delivery`, `marked_refunded`, …).
- `PaymentTransaction` — LTC observation ledger with unique `txid` idempotency.
- `WorkerHeartbeat`, `WorkerLease` — worker liveness and exclusive per-order
  lease for automated fulfillment.
- `AppSetting` — server key/value store for saved runtime settings
  (`shop.runtime_settings_v1`, with the SMTP/Gmail passwords stored encrypted)
  and catalogue sync state.

---

## Testing

```bash
# 1) Build + run the app
npm run build
npm run start            # in another terminal

# 2) Full HTTP smoke test (storefront, catalogue, pricing edits, checkout,
#    webhook idempotency, sandbox simulator, admin auth, operator APIs,
#    manual fulfillment, expiry, late payments)
npm run smoke

# 3) MEmu fulfillment queue: paid order -> pending, worker claim/hold/retry/deliver
#    (no network, no charges; creates and removes its own test orders)
npm run gift:test

# 4) Live LTC rail + wallet watcher + MEmu worker queue end-to-end
#    against local mock Esplora / rate servers (no network/charges)
npm run live:test

# 5) SMTP / Gmail receipts: validation, encrypted storage, provider selection
#    and buyer emails
npm run gmail:test

# 6) Automatic catalogue sync: additive inserts, interval gating, persisted
#    status, failure recording and custom-source headers (stubbed fetch)
npm run catalog:test

# 7) Worker single pass
npm run worker -- --once
```

`npm run smoke` mutates test orders and restores the Doctor Doom price
override and runtime settings it temporarily changes; use a development
database. `gift:test`, `live:test`, `gmail:test` and `catalog:test` clean up
their own orders / test collectibles and restore the AppSetting rows they
touch.

---

## Project layout

```
prisma/
  schema.prisma          models: ShopItem, PriceRule, Order, FulfillmentLog,
                         PaymentTransaction, AppSetting, WorkerHeartbeat,
                         WorkerLease, OrderLease
  seed.ts                seeds 2,027 collectibles + 22 price rules
  data/collectibles.json generated catalogue snapshot
src/
  app/
    (storefront)/page.tsx  New Year storefront + loading.tsx skeleton
    help/page.tsx        themed Help Center
    order/[id]/page.tsx  live order tracking
    admin/login, admin/orders, admin/pricing, admin/settings
    api/items, api/orders, api/orders/[id], api/webhooks/ltc, api/dev/simulate
    api/admin/login, logout, orders, orders/[id], orders/[id]/fulfill,
    api/admin/orders/[id]/retry, items, items/[skuId], price-rules, sync,
    api/admin/settings, settings/wallet/test, settings/gmail/test,
    settings/smtp/test, api/admin/worker/*
  instrumentation.ts     starts the embedded background worker on server boot
  components/            storefront (StorefrontHero, ParticleField, CollectibleCard,
                         ShopExperience, useInView) + checkout/admin/Help Center views
  lib/
    pricing.ts           override → rule → official pricing
    catalog.ts, catalog-query.ts, preview.ts, constants.ts
    orders.ts, serializers.ts, validation.ts, api.ts, auth.ts, settings.ts
    ltc-address.ts       Litecoin mainnet address validation (bech32/base58)
    crypto.ts            AES-256-GCM payload + secret encryption
    tx.ts                SQLite-friendly transaction retry helper
    jobs.ts, background-runtime.ts  runtime pass + embedded worker + auto-sync loop
    catalog-sync.ts      automatic catalogue refresh schedule, state, status
    payment/             provider interface, mock + live providers, rate lookup,
                         Esplora client, live watcher, webhook processor
    fulfillment/         FulfillmentAdapter interface, manual queue, MEmu worker
                         queue adapter, queue orchestration + operator retry
    smtp.ts              Hostinger SMTP presets + pure validators
    notifications/       NotificationProvider (console / Hostinger SMTP / Gmail)
    worker.ts            Worker heartbeat lease, hold, deliver
    sync.ts, sync-handler.ts
scripts/
  worker.ts              background maintenance + wallet watcher loop
  smoke.mjs              end-to-end HTTP tests
  gift-flow.test.ts      MEmu queue + worker lease/hold/deliver tests
  live-flow.test.ts      live LTC + watcher + MEmu queue tests (mock APIs)
  gmail-flow.test.ts     SMTP/Gmail receipts tests (json transport)
  catalog-sync.test.ts   automatic catalogue sync tests (stubbed fetch)
  build-collectibles-data.mjs  catalogue builder
bot/                     Discord bot (uses existing admin APIs)
public/                  static assets / icon
```

---

## Notes

- Payment rail defaults to sandbox (`mock`, testnet addresses, no real LTC) so
  local tests stay safe. Switch to **Live LTC** in `/admin/settings` with your
  real wallet and (for automatic delivery) the MEmu worker signed into Discord
  with a Google Play payment method; the built-in watcher handles real payments.
  Older Discord API token/card fields were removed.
- Next.js expands `$VAR` in `.env` files: escape literal dollar signs in
  passwords/secrets with `\$`.
- Admin tokens, worker credentials, SMTP/Gmail passwords, session secrets,
  webhook secrets and the encryption key live only server-side — never in
  client bundles or source. Saved SMTP/Gmail passwords are encrypted with
  `PAYLOAD_ENCRYPTION_KEY` in `AppSetting` and never returned by APIs.
- Admin login rate limiting is in-memory per running process.
- Storefront previews load collectible assets from Discord's CDN. Not
  affiliated with Discord Inc.
