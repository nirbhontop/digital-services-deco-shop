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
  LTC, pick live auto/fixed rate (+ margin), enter the Discord account token,
  load the account's saved cards and pick the payment source, switch between
  manual queue and **Automatic Discord gift**, and configure **Email receipts
  (Gmail)**: enter your Gmail address + 16-character Google app password (spaces
  fine), test it with “Send test email”, and switch between console log and
  Gmail SMTP. Values are saved server-side in `AppSetting` and override `.env`
  defaults immediately; the Discord token and Gmail app password are stored
  AES-256-GCM encrypted and never sent back to the browser.

### Automated Discord gift fulfillment (`discord_gift`)

When `FULFILLMENT_ADAPTER=discord_gift`, a paid order triggers an automatic
purchase of the exact collectible SKU as a gift using the configured Discord
account + saved payment source. The gift link
`https://discord.com/gifts/<gift_code>` is stored encrypted and delivered to
the buyer (order page + receipt notification).

See [Automatic Discord gift fulfillment](#automatic-discord-gift-fulfillment)
below for the exact flow, configuration, and failure handling.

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
your real LTC wallet, Discord account token and saved card, choose **Live LTC**
and **Automatic Discord gift**, and save. Start buying from the storefront —
paid orders are detected on-chain and delivered the Discord gift link on the
order page.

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
| `npm run gift:test` | Discord gift adapter test against a local mock API |
| `npm run live:test` | Live LTC + wallet watcher + Discord gift purchase test against local mock APIs |
| `npm run gmail:test` | Gmail receipts test (settings, encryption, buyer emails via json transport) |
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
| `FULFILLMENT_ADAPTER` | Default fulfillment: `manual_queue` or `discord_gift`. Overridden by `/admin/settings`. |
| `EMBEDDED_WORKER` | `true` (default) runs the background worker inside the Next.js server; `false` disables it. |

### Automatic Discord gift purchase (`FULFILLMENT_ADAPTER=discord_gift`)

| Variable | Description |
| --- | --- |
| `DISCORD_ACCOUNT_TOKEN` | User-account token for the dedicated Discord purchasing account. Server-only; can also be saved encrypted from `/admin/settings`. |
| `DISCORD_PAYMENT_SOURCE_ID` | Snowflake id of the saved payment source (card) on that account. |
| `DISCORD_PAYMENT_CURRENCY` | Lower-cased ISO 4217 currency (default `usd`). |
| `DISCORD_PAYMENT_COUNTRY_CODE` | Optional ISO 3166-1 alpha-2 country code (e.g. `US`). |
| `DISCORD_PURCHASE_TOKEN` | Optional fixed payment-client UUIDv4; when empty one is generated once, persisted in `AppSetting`, reused and rotated before its 60-day expiry. |
| `DISCORD_API_BASE_URL` | Default `https://discord.com/api/v9`. |
| `DISCORD_PURCHASE_TIMEOUT_MS` | Outbound request timeout (default `25000`). |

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
     `paid`, enters fulfillment (`pending_fulfillment` or delivered
     immediately with `discord_gift`), and notifications are sent.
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
2. **Discord gift automation**
   - Paste the user-account token of the purchasing account (the account with
     your card saved), click **Test token & load saved cards**, pick the saved
     card, choose **Automatic Discord gift**, and save. The card must already
     exist on the Discord account (add it in Discord → User Settings → Billing
     → Payment Methods); the page lists cards by brand/last 4 only.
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
`PAYMENT_PROVIDER=live`, `LTC_WALLET_ADDRESS`, `LTC_RATE_MODE`,
`LTC_MANUAL_USD_RATE`, `LTC_RATE_MARGIN_PERCENT`, `LTC_RATE_API_URL`,
`LTC_ESPLORA_URL`, `DISCORD_ACCOUNT_TOKEN`, `DISCORD_PAYMENT_SOURCE_ID`, etc.;
saved settings take precedence over env defaults.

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
  - **Discord gift purchase** panel: shows every purchase attempt (status, SKU,
    load id, HTTP status, Discord error code/message, payment id, redirect URL,
    gift URL) and a **Retry Discord purchase** button for orders in
    `pending_fulfillment`.
- **Pricing**: `/admin/pricing` (described above).
- **Settings**: `/admin/settings` (live LTC wallet, rate, Discord account token,
  saved card / payment source, fulfillment mode, Gmail receipts and the
  **Catalogue auto-fetch** card with last/next check and **Check for new decos
  now**).
- **Admin APIs** accept either the signed session cookie (console) or the
  `x-admin-api-key` header / bearer token for `/api/admin/items*`,
  `/api/admin/price-rules`, `/api/admin/orders*`, `/api/admin/settings*`, and
  `/api/admin/sync`. Existing API-key contracts still work.

---

## Automatic Discord gift fulfillment

`FULFILLMENT_ADAPTER=discord_gift` or the **Automatic Discord gift** toggle in
`/admin/settings` selects `DiscordGiftAdapter`
(`src/lib/fulfillment/discord-gift.ts`) instead of the built-in `manual_queue`
adapter. The adapter reads the Discord account token, saved payment source,
currency, country, API base URL and optional purchase token from the runtime
settings (saved `/admin/settings` values override `.env`).

### Flow

1. LTC confirmations reach the threshold. `processLtcWebhook` marks the order
   `paid` and calls `queueFulfillment(orderId)`.
2. `queueFulfillment` atomically claims the order (`paid →
   pending_fulfillment`) so duplicate webhooks/worker sweeps cannot run twice.
3. The adapter loads/rotates the payment-client `purchase_token` (UUIDv4,
   persisted in `AppSetting` under `discord.purchase_token`; env
   `DISCORD_PURCHASE_TOKEN` overrides it) and creates a fresh `PurchaseAttempt`
   with a new `load_id` UUID.
4. It calls Discord's Store API:

   ```http
   POST https://discord.com/api/v9/store/skus/<skuId>/purchase
   Authorization: <DISCORD_ACCOUNT_TOKEN>
   Content-Type: application/json

   {
     "payment_source_id": "<DISCORD_PAYMENT_SOURCE_ID>",
     "currency": "usd",
     "gift": true,
     "purchase_token": "<persisted UUIDv4>",
     "load_id": "<fresh UUIDv4>",
     "country_code": "US"
   }
   ```

5. On success (`200` with `gift_code`), the attempt is marked `succeeded`, the
   payload `https://discord.com/gifts/<gift_code>` is encrypted into
   `Order.deliveryPayload`, the order becomes `delivered`, the buyer gets the
   delivery receipt, and `/order/[id]` reveals the gift link.
6. If no `gift_code` is returned, or Discord returns 5xx/network/timeout, the
   attempt is marked `unknown` — the request may have reached Discord.

### Failure handling

| Discord result | Attempt status | Meaning / operator action |
| --- | --- | --- |
| `400` `code: 100056` | `failed` | Payment client needs email authorization. Click the link in the email Discord sent to the purchasing account, then **Retry Discord purchase**. |
| `400` `code: 100057` (or `100047`) | `failed` | 3DS / payment confirmation required. Open `adyen_redirect_url` (shown as a link in the console), complete verification, then retry. |
| `401` / other 4xx | `failed` | Token or payment source problem; fix env/config and retry. |
| `429` | `failed` | Rate-limited; wait `retry_after` and retry. |
| timeout / network / 5xx / missing `gift_code` | `unknown` | Outcome uncertain. Check the purchasing account's purchase history / gifts / entitlements in Discord, then tick the acknowledgement checkbox and retry. |

- The order stays in `pending_fulfillment` after any failed/blocked attempt;
  its order page keeps showing "Payment confirmed — preparing your delivery".
- Every failure is recorded in `PurchaseAttempt` (visible in the console) and
  in `FulfillmentLog` (`fulfillment_adapter_error`).
- `POST /api/admin/orders/:id/retry` body `{ "allowUnknownOutcome": true }`
  re-runs the adapter without ever re-crediting payment. A succeeded attempt
  short-circuits any future call, and a recent `pending` attempt blocks
  concurrent retries.
- Operators can always fall back to manual delivery in the same console.

### Setup checklist

1. Use a dedicated Discord account with the saved credit-card payment source
   you want charged. Put its user token in `DISCORD_ACCOUNT_TOKEN` or paste it
   in **Admin → Settings** (stored encrypted server-side, never returned to the
   browser). Click **Test token & load saved cards** and select the card (or
   paste `DISCORD_PAYMENT_SOURCE_ID` in env). If no card is listed, add the card
   inside Discord (User Settings → Billing → Payment Methods) first.
2. Choose **Automatic Discord gift** in `/admin/settings` (or set
   `FULFILLMENT_ADAPTER=discord_gift`), `usd` currency and optional country code.
3. Leave `DISCORD_PURCHASE_TOKEN` empty to auto-generate/persist the
   payment-client UUID, or provide a fixed UUIDv4 of your own.
4. Make sure each order's **selling** USD price exceeds your cost basis: the
   buyer pays your mapped LTC price, while Discord charges the account's
   official price for the SKU (plus any applicable tax).
5. Test with `npm run gift:test` (mock Discord API, no real charges) and
   `npm run live:test` (mock wallet/rate/Discord servers) before enabling on a
   live deployment.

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
| `GET /api/admin/orders/:id` | Full order detail incl. logs and purchase attempts |
| `PATCH /api/admin/orders/:id` | Update `operatorNote` and/or `status: "refunded"` |
| `POST /api/admin/orders/:id/fulfill` | Manual delivery `{ deliveryPayload?, operatorNote? }` |
| `POST /api/admin/orders/:id/retry` | Retry automated Discord purchase `{ allowUnknownOutcome? }` |
| `GET /api/admin/settings` | Browser-safe runtime settings snapshot |
| `PATCH /api/admin/settings` | Save wallet, rate, Discord token/source, fulfillment settings |
| `POST /api/admin/settings/wallet/test` | Read-only check of wallet/rate/Esplora (uses typed values or saved) |
| `POST /api/admin/settings/discord/test` | Verify token via `/users/@me` and list saved payment sources (cards) |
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
- `PurchaseAttempt` — each outbound Discord gift purchase: unique `loadId`,
  persisted `purchaseToken`, SKU, status (`pending | succeeded | failed |
  unknown`), gift code/URL, HTTP status, Discord error code/message, payment id,
  redirect URL.
- `AppSetting` — server key/value store: saved runtime settings
  (`shop.runtime_settings_v1`, Discord token encrypted inside) and the
  persisted Discord `purchase_token` (`discord.purchase_token`).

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

# 3) Discord gift fulfillment adapter against a local mock Discord API
#    (no network, no charges; creates and removes its own test orders)
npm run gift:test

# 4) Live LTC rail + wallet watcher + Discord gift purchase end-to-end
#    against local mock Esplora / rate / Discord servers (no network/charges)
npm run live:test

# 5) Gmail SMTP receipts: address + 16-character app password validation,
#    encrypted storage, provider selection and buyer emails (json transport)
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
                         PaymentTransaction, PurchaseAttempt, AppSetting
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
    api/admin/settings, settings/wallet/test, settings/discord/test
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
    fulfillment/         FulfillmentAdapter interface, manual queue, Discord
                         gift adapter, queue orchestration + retries
    discord/             Store API client, account/card lookup, purchase token
    notifications/       NotificationProvider (console / SMTP / Gmail)
    sync.ts, sync-handler.ts
scripts/
  worker.ts              background maintenance + wallet watcher loop
  smoke.mjs              end-to-end HTTP tests
  gift-flow.test.ts      Discord gift adapter tests (mock API)
  live-flow.test.ts      live LTC + watcher + Discord purchase tests (mock APIs)
  gmail-flow.test.ts     Gmail receipts tests (json transport)
  catalog-sync.test.ts   automatic catalogue sync tests (stubbed fetch)
  build-collectibles-data.mjs  catalogue builder
bot/                     Discord bot (uses existing admin APIs)
public/                  static assets / icon
```

---

## Notes

- Payment rail defaults to sandbox (`mock`, testnet addresses, no real LTC) so
  local tests stay safe. Switch to **Live LTC** in `/admin/settings` with your
  real wallet and (for automatic delivery) the Discord account with a saved
  card; the built-in watcher then handles real payments. Live Discord
  purchases still depend on Discord accepting the token, card and gift
  purchase (100056/100057 challenges are surfaced for operator retry).
- Next.js expands `$VAR` in `.env` files: escape literal dollar signs in
  passwords/secrets with `\$`.
- Admin tokens, Discord account tokens, session secrets, webhook secrets and
  the encryption key live only server-side — never in client bundles or
  source. The Discord token saved from `/admin/settings` is encrypted with
  `PAYLOAD_ENCRYPTION_KEY` in `AppSetting` and only a last-4 marker is shown.
- Admin login rate limiting is in-memory per running process.
- Storefront previews load collectible assets from Discord's CDN. Not
  affiliated with Discord Inc.
