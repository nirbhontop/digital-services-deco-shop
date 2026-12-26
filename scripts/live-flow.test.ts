/**
 * End-to-end test for the LIVE LTC payment rail + automatic Discord gift
 * fulfillment configured through runtime settings (the same storage used by
 * /admin/settings): real-wallet quotes, the Esplora wallet watcher, shared
 * wallet exact-amount matching, and the Discord Store API gift purchase —
 * all against local mock HTTP servers. No network, no real LTC, no charges.
 *
 *   npm run live:test
 *
 * Creates and deletes its own orders and restores AppSetting rows it touches.
 */

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);
// Deterministic values regardless of local .env tweaks.
process.env.LTC_REQUIRED_CONFIRMATIONS = "2";
process.env.DISCORD_PURCHASE_TIMEOUT_MS = "5000";
process.env.EMBEDDED_WORKER = "false";

import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { encodeBech32, generateSandboxLtcAddress } from "../src/lib/ltc";

const DOOM_SKU = "1579627916692693103"; // Doctor Doom — seeded $4.25 override
const GIFT_CODE = "LIVETESTGIFTCODE01";
const ACCOUNT_TOKEN = "mock-live-account-token-123456";
const PAYMENT_SOURCE_ID = "222222222222222222";
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RUNTIME_SETTINGS_KEY = "shop.runtime_settings_v1";
const PURCHASE_TOKEN_KEY = "discord.purchase_token";

let passed = 0;
let failed = 0;
let checks = 0;

function check(name: string, condition: boolean, detail = ""): void {
  checks += 1;
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

// ── Test address + base58 helpers (independent encoders) ────────────────────

function convertBits(
  data: Uint8Array | readonly number[],
  from: number,
  to: number,
  pad: boolean,
): number[] {
  let accumulator = 0;
  let bits = 0;
  const maxValue = (1 << to) - 1;
  const result: number[] = [];
  for (const value of data) {
    accumulator = (accumulator << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      result.push((accumulator >>> bits) & maxValue);
    }
  }
  if (pad && bits > 0) result.push((accumulator << (to - bits)) & maxValue);
  return result;
}

function makeLtcBech32Address(): string {
  const program = randomBytes(20);
  return encodeBech32("ltc", [0, ...convertBits(program, 8, 5, true)]);
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58Encode(bytes: Uint8Array): string {
  let number = 0n;
  for (const byte of bytes) number = (number << 8n) | BigInt(byte);
  let encoded = "";
  while (number > 0n) {
    encoded = BASE58_ALPHABET[Number(number % 58n)] + encoded;
    number /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    encoded = "1" + encoded;
  }
  return encoded;
}

function makeBase58Check(version: number, payload: Uint8Array): string {
  const body = Buffer.concat([Buffer.from([version]), Buffer.from(payload)]);
  const checksum = createHash("sha256")
    .update(createHash("sha256").update(body).digest())
    .digest()
    .subarray(0, 4);
  return base58Encode(Buffer.concat([body, checksum]));
}

// ── Mock HTTP server: Esplora + rate API + Discord API ──────────────────────

interface MockTx {
  txid: string;
  status: { confirmed: boolean; block_height?: number };
  vout: Array<{ scriptpubkey_address?: string; value?: number }>;
}

interface DiscordPurchaseRequest {
  skuId: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

const TXID_A = /^[a-f0-9]{64}$/;
void TXID_A;

const tipHeight = 2_600_000;
let addressTxs: MockTx[] = [];
const txById = new Map<string, MockTx>();
const discordPurchaseRequests: DiscordPurchaseRequest[] = [];
const discordCalls: Array<{ method: string; path: string; auth: string | undefined }> = [];

const mockServer = http.createServer((req, res) => {
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk: string) => {
    raw += chunk;
  });
  req.on("end", () => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname);
    const method = req.method ?? "GET";
    const authorization = req.headers.authorization;

    const reply = (status: number, payload: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };
    const replyText = (status: number, text: string) => {
      res.writeHead(status, { "Content-Type": "text/plain" });
      res.end(text);
    };

    // Esplora-compatible endpoints under /esplora
    if (method === "GET" && pathname === "/esplora/blocks/tip/height") {
      replyText(200, String(tipHeight));
      return;
    }
    const addressMatch = /^\/esplora\/address\/([^/]+)\/txs$/.exec(pathname);
    if (method === "GET" && addressMatch) {
      reply(200, addressTxs);
      return;
    }
    const txMatch = /^\/esplora\/tx\/([a-f0-9]{64})$/i.exec(pathname);
    if (method === "GET" && txMatch) {
      const found =
        txById.get(txMatch[1]!.toLowerCase()) ??
        addressTxs.find((tx) => tx.txid.toLowerCase() === txMatch[1]!.toLowerCase());
      if (!found) {
        reply(404, { error: "tx not found" });
        return;
      }
      reply(200, found);
      return;
    }

    // Custom LTC/USD rate endpoint
    if (method === "GET" && pathname === "/rate") {
      reply(200, { price: "100.00" });
      return;
    }

    // Mock Discord API under /api/v9
    if (pathname.startsWith("/api/v9/")) {
      discordCalls.push({ method, path: pathname, auth: authorization });
      if (authorization !== ACCOUNT_TOKEN) {
        reply(401, { message: "401: Unauthorized", code: 0 });
        return;
      }
      if (method === "GET" && pathname === "/api/v9/users/@me") {
        reply(200, {
          id: "155555555555555555",
          username: "deco_buyer",
          global_name: "Deco Buyer",
        });
        return;
      }
      if (
        method === "GET" &&
        pathname === "/api/v9/users/@me/billing/payment-sources"
      ) {
        reply(200, [
          {
            id: "333333333333333333",
            type: 1,
            brand: "mastercard",
            last_4: "4444",
            expires_month: 1,
            expires_year: 2029,
            default: false,
            invalid: false,
          },
          {
            id: PAYMENT_SOURCE_ID,
            type: 1,
            brand: "visa",
            last_4: "4242",
            expires_month: 12,
            expires_year: 2028,
            default: true,
            invalid: false,
          },
        ]);
        return;
      }
      const purchaseMatch = /^\/api\/v9\/store\/skus\/([^/]+)\/purchase$/.exec(
        pathname,
      );
      if (method === "POST" && purchaseMatch) {
        let body: Record<string, unknown> = {};
        try {
          body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          body = {};
        }
        discordPurchaseRequests.push({
          skuId: purchaseMatch[1]!,
          authorization,
          body,
        });
        reply(200, {
          entitlements: [{ id: "ent-1", sku_id: purchaseMatch[1]! }],
          gift_code: GIFT_CODE,
        });
        return;
      }
    }

    reply(404, { message: "Unknown mock route" });
  });
});

const txid = () => "c3" + randomBytes(31).toString("hex");

function addTx(tx: MockTx): void {
  txById.set(tx.txid.toLowerCase(), tx);
  addressTxs = [tx, ...addressTxs.filter((t) => t.txid !== tx.txid)];
}

// ── Main ─────────────────────────────────────────────────────────────────────

const createdOrderIds: string[] = [];

async function main(): Promise<void> {
  await new Promise<void>((resolve) => {
    mockServer.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (mockServer.address() as AddressInfo).port;
  const mockBase = `http://127.0.0.1:${port}`;

  const { prisma } = await import("../src/lib/prisma");
  const settingsModule = await import("../src/lib/settings");
  const { validateLitecoinAddress } = await import("../src/lib/ltc-address");
  const { computeExpectedLtcSats, ltcToSats, satsToLtc } = await import("../src/lib/ltc");
  const {
    applyRateMarginPercent,
    fetchLtcUsdRate,
  } = await import("../src/lib/payment/rate");
  const { getPaymentProvider } = await import("../src/lib/payment");
  const { LivePaymentProvider, LivePaymentError } = await import(
    "../src/lib/payment/live-provider"
  );
  const { runLiveWatcher } = await import("../src/lib/payment/live-watcher");
  const { expireStaleOrders, createOrder } = await import("../src/lib/orders");
  const { toPublicOrderDTO } = await import("../src/lib/serializers");
  const { safeDecryptDeliveryPayload } = await import("../src/lib/crypto");
  const {
    DiscordAccountError,
    getDiscordAccount,
    listDiscordPaymentSources,
  } = await import("../src/lib/discord/account-client");
  const { getFulfillmentAdapterName } = await import("../src/lib/fulfillment");

  const savedSettingsRow = await prisma.appSetting.findUnique({
    where: { key: RUNTIME_SETTINGS_KEY },
  });
  const savedPurchaseTokenRow = await prisma.appSetting.findUnique({
    where: { key: PURCHASE_TOKEN_KEY },
  });
  await prisma.appSetting.deleteMany({
    where: { key: { in: [RUNTIME_SETTINGS_KEY, PURCHASE_TOKEN_KEY] } },
  });

  const wallet = makeLtcBech32Address();

  try {
    console.log("\n[1] Litecoin address validation");
    const goodBech32 = validateLitecoinAddress(wallet);
    check(
      "generated ltc1 P2WPKH address validates and normalizes",
      goodBech32.valid && goodBech32.kind === "p2wpkh" && goodBech32.normalized === wallet,
      JSON.stringify(goodBech32),
    );
    const upperBech32 = validateLitecoinAddress(wallet.toUpperCase());
    check(
      "all-uppercase bech32 normalizes to lowercase",
      upperBech32.valid && upperBech32.normalized === wallet,
    );
    const legacyL = makeBase58Check(48, randomBytes(20));
    const legacyM = makeBase58Check(50, randomBytes(20));
    const legacyThree = makeBase58Check(5, randomBytes(20));
    check("legacy L… (version 48) accepted", /^L/.test(legacyL) && validateLitecoinAddress(legacyL).valid === true);
    check("Litecoin P2SH M… (version 50) accepted", /^M/.test(legacyM) && validateLitecoinAddress(legacyM).valid === true);
    check("legacy 3… P2SH (version 5) accepted", /^3/.test(legacyThree) && validateLitecoinAddress(legacyThree).valid === true);
    check("testnet tltc1 sandbox address rejected", validateLitecoinAddress(generateSandboxLtcAddress()).valid === false);
    const tampered = `${wallet.slice(0, -1)}${wallet.endsWith("q") ? "p" : "q"}`;
    check("bad bech32 checksum rejected", validateLitecoinAddress(tampered).valid === false);
    const tamperedLegacy = `${legacyL.slice(0, -1)}${legacyL.endsWith("a") ? "b" : "a"}`;
    check("bad base58 checksum rejected", validateLitecoinAddress(tamperedLegacy).valid === false);
    check("testnet base58 version (111) rejected", validateLitecoinAddress(makeBase58Check(111, randomBytes(20))).valid === false);
    check("garbage and empty rejected", validateLitecoinAddress("not a wallet").valid === false && validateLitecoinAddress("   ").valid === false);

    console.log("\n[2] Rate helpers");
    const rate = await fetchLtcUsdRate({ customUrl: `${mockBase}/rate` });
    check("custom rate endpoint returns 100.00 USD/LTC", rate.rateUsdPerLtc === "100.00" && rate.source === "custom", JSON.stringify(rate));
    check("2% margin on 100.00 = 102.00", applyRateMarginPercent("100.00", "2") === "102.00");
    check("0% margin leaves rate untouched", applyRateMarginPercent("100.00", "0") === "100.00");

    console.log("\n[3] Runtime settings validation");
    const before = await settingsModule.getAdminSettings();
    check(
      "defaults stay sandbox + manual queue without saved settings",
      before.settings.paymentMode === "sandbox" &&
        before.settings.fulfillmentAdapter === "manual_queue" &&
        before.discordToken.source === "none",
      JSON.stringify(before.settings),
    );

    async function expectSettingsError(
      name: string,
      input: Parameters<typeof settingsModule.updateRuntimeSettings>[0],
      field: string,
    ): Promise<void> {
      try {
        await settingsModule.updateRuntimeSettings(input);
        check(name, false, "unexpectedly accepted");
      } catch (error) {
        const details =
          error instanceof settingsModule.SettingsValidationError ? error.details : {};
        check(name, Boolean(details[field]), JSON.stringify(details));
      }
    }

    await expectSettingsError(
      "live mode rejects an empty wallet",
      { paymentMode: "live", ltcWalletAddress: "" },
      "ltcWalletAddress",
    );
    await expectSettingsError(
      "invalid wallet address rejected",
      { paymentMode: "sandbox", ltcWalletAddress: "ltc1qnotreallyvalid" },
      "ltcWalletAddress",
    );
    await expectSettingsError(
      "live + fixed rate rejects missing manual rate",
      { paymentMode: "live", ltcWalletAddress: wallet, ltcRateMode: "fixed", ltcManualRate: "" },
      "ltcManualRate",
    );
    await expectSettingsError(
      "invalid currency rejected",
      { discordPaymentCurrency: "dollars" },
      "discordPaymentCurrency",
    );
    await expectSettingsError(
      "invalid purchase token rejected",
      { discordPurchaseToken: "not-a-uuid" },
      "discordPurchaseToken",
    );
    const afterInvalid = await prisma.appSetting.findUnique({ where: { key: RUNTIME_SETTINGS_KEY } });
    check("rejected updates write nothing", afterInvalid === null);

    console.log("\n[4] Save live + Discord gift settings");
    const saved = await settingsModule.updateRuntimeSettings({
      paymentMode: "live",
      ltcWalletAddress: wallet.toUpperCase(),
      ltcRateMode: "auto",
      ltcManualRate: "95.00",
      ltcRateMarginPercent: "2",
      ltcRateUrl: `${mockBase}/rate`,
      ltcEsploraUrl: `${mockBase}/esplora/`,
      fulfillmentAdapter: "discord_gift",
      discordAccountToken: ACCOUNT_TOKEN,
      discordPaymentSourceId: PAYMENT_SOURCE_ID,
      discordPaymentCurrency: "USD",
      discordPaymentCountryCode: "us",
      discordPurchaseToken: "",
      discordApiBaseUrl: `${mockBase}/api/v9/`,
    });
    check(
      "saved settings return browser-safe DTO",
      saved.settings.paymentMode === "live" &&
        saved.settings.ltcWalletAddress === wallet &&
        saved.settings.fulfillmentAdapter === "discord_gift" &&
        saved.settings.discordPaymentCurrency === "usd" &&
        saved.settings.discordPaymentCountryCode === "US",
      JSON.stringify(saved.settings),
    );
    check(
      "wallet recognized as valid P2WPKH and no setup issues",
      saved.ltcWallet.valid &&
        saved.ltcWallet.kind?.includes("P2WPKH") === true &&
        saved.issues.length === 0,
      JSON.stringify(saved.ltcWallet) + " " + JSON.stringify(saved.issues),
    );
    check(
      "token reported as saved preview, never exposed",
      saved.discordToken.configured &&
        saved.discordToken.source === "saved" &&
        saved.discordToken.preview === `••••${ACCOUNT_TOKEN.slice(-4)}` &&
        !JSON.stringify(saved).includes(ACCOUNT_TOKEN),
      JSON.stringify(saved.discordToken),
    );
    check("discordReady true when token + source + currency set", saved.discordReady === true);
    check(
      "URLs normalized without trailing slash",
      saved.settings.ltcEsploraUrl === `${mockBase}/esplora` &&
        saved.settings.discordApiBaseUrl === `${mockBase}/api/v9`,
      `${saved.settings.ltcEsploraUrl} | ${saved.settings.discordApiBaseUrl}`,
    );
    const storedRow = await prisma.appSetting.findUnique({ where: { key: RUNTIME_SETTINGS_KEY } });
    check(
      "token stored encrypted at rest (not plaintext in AppSetting)",
      Boolean(storedRow?.value) &&
        !storedRow!.value.includes(ACCOUNT_TOKEN) &&
        storedRow!.value.includes("discordAccountTokenEnc"),
    );

    console.log("\n[5] Live payment provider + order creation");
    const provider = await getPaymentProvider();
    check("live settings resolve LivePaymentProvider", provider.name === "live" && provider.mode === "live");
    check(
      "discord_gift adapter resolves from saved settings",
      (await getFulfillmentAdapterName()) === "discord_gift",
    );

    const rateWithMargin = applyRateMarginPercent("100.00", "2"); // 102.00
    const expectedBaseSats = computeExpectedLtcSats(425, rateWithMargin);
    const order1 = await createOrder({ skuId: DOOM_SKU, buyerEmail: "live-1@example.com" });
    createdOrderIds.push(order1.id);
    const sats1 = ltcToSats(order1.expectedLtcAmount.toFixed(8))!;
    check(
      "order1 uses live rail + operator wallet + margin rate",
      order1.paymentMode === "live" &&
        order1.ltcAddress === wallet &&
        order1.ltcUsdRate.toFixed(2) === "102.00" &&
        order1.quoteUsdCents === 425,
      JSON.stringify({
        paymentMode: order1.paymentMode,
        address: order1.ltcAddress,
        rate: order1.ltcUsdRate.toFixed(2),
        quote: order1.quoteUsdCents,
      }),
    );
    check(
      "order1 exact amount = ceil quote at 102.00 + 1–9,999 sat unique tag",
      sats1 >= expectedBaseSats + 1n && sats1 <= expectedBaseSats + 9_999n,
      `${sats1} base=${expectedBaseSats}`,
    );
    const public1 = toPublicOrderDTO(order1);
    check("public DTO exposes live paymentMode and wallet address", public1.paymentMode === "live" && public1.ltcAddress === wallet);

    const order2 = await createOrder({ skuId: DOOM_SKU, buyerEmail: "live-2@example.com" });
    createdOrderIds.push(order2.id);
    const sats2 = ltcToSats(order2.expectedLtcAmount.toFixed(8))!;
    check(
      "order2 shares the wallet but gets a different exact amount",
      order2.ltcAddress === wallet && order2.expectedLtcAmount.toFixed(8) !== order1.expectedLtcAmount.toFixed(8),
      `${order1.expectedLtcAmount.toFixed(8)} vs ${order2.expectedLtcAmount.toFixed(8)}`,
    );

    const sandboxProvider = new LivePaymentProvider({
      ...(await settingsModule.getRuntimeSettings()),
      ltcWalletAddress: "",
    });
    let sandboxError: unknown = null;
    try {
      await sandboxProvider.createQuote({ usdCents: 425, ttlMinutes: 15 });
    } catch (error) {
      sandboxError = error;
    }
    check(
      "LivePaymentProvider without wallet throws WALLET_NOT_CONFIGURED error",
      sandboxError instanceof LivePaymentError &&
        sandboxError.code === "LIVE_WALLET_NOT_CONFIGURED" &&
        sandboxError.status === 503,
      String(sandboxError),
    );

    console.log("\n[6] Discord account check (mock API)");
    const account = await getDiscordAccount(ACCOUNT_TOKEN, `${mockBase}/api/v9`);
    check(
      "account profile parsed from /users/@me",
      account.id === "155555555555555555" &&
        account.username === "deco_buyer" &&
        account.globalName === "Deco Buyer",
      JSON.stringify(account),
    );
    const sources = await listDiscordPaymentSources(ACCOUNT_TOKEN, `${mockBase}/api/v9`);
    check(
      "saved cards listed with default first and safe labels",
      sources.length === 2 &&
        sources[0]?.id === PAYMENT_SOURCE_ID &&
        sources[0]?.isDefault === true &&
        sources[0]?.label === "Visa · •••• 4242 · exp 12/2028" &&
        !JSON.stringify(sources).includes(ACCOUNT_TOKEN),
      JSON.stringify(sources),
    );
    let badTokenError: unknown = null;
    try {
      await getDiscordAccount("wrong-token-value", `${mockBase}/api/v9`);
    } catch (error) {
      badTokenError = error;
    }
    check(
      "rejected token surfaces a readable 401 error",
      badTokenError instanceof DiscordAccountError &&
        badTokenError.httpStatus === 401 &&
        badTokenError.message.includes("401"),
      String(badTokenError),
    );

    console.log("\n[7] Wallet watcher: empty wallet + receive exact payment (0 conf)");
    const emptyPass = await runLiveWatcher();
    check(
      "watcher runs live, sees no receipts yet",
      emptyPass.ran &&
        emptyPass.address === wallet &&
        emptyPass.tipHeight === tipHeight &&
        emptyPass.receipts === 0 &&
        emptyPass.errors === 0,
      JSON.stringify(emptyPass),
    );

    const tx1Id = txid();
    const tx1: MockTx = {
      txid: tx1Id,
      status: { confirmed: false },
      vout: [
        { scriptpubkey_address: wallet, value: Number(sats1) },
        { scriptpubkey_address: "ltc1qsomeoneelse", value: 12345 },
      ],
    };
    addTx(tx1);
    const pass1 = await runLiveWatcher();
    check(
      "unconfirmed exact payment matched + credited order1 as confirming",
      pass1.ran &&
        pass1.receipts === 1 &&
        pass1.credited === 1 &&
        pass1.errors === 0 &&
        pass1.unmatched === 0,
      JSON.stringify(pass1),
    );
    const order1After = await prisma.order.findUniqueOrThrow({ where: { id: order1.id } });
    check(
      "order1 is confirming with txid and credited amount",
      order1After.status === "confirming" &&
        order1After.txid === tx1Id &&
        order1After.confirmations === 0 &&
        order1After.receivedLtcAmount.toFixed(8) === order1.expectedLtcAmount.toFixed(8),
      JSON.stringify({ status: order1After.status, txid: order1After.txid, conf: order1After.confirmations }),
    );
    check("no Discord purchase yet while confirming", discordPurchaseRequests.length === 0);

    console.log("\n[8] Wrong amount is unmatched; second payment hits order2 only");
    const txWrongId = txid();
    const txWrong: MockTx = {
      txid: txWrongId,
      status: { confirmed: false },
      vout: [{ scriptpubkey_address: wallet, value: 5_000 }],
    };
    addTx(txWrong);
    const passWrong = await runLiveWatcher();
    check(
      "receipt that matches no order amount is not credited",
      passWrong.ran &&
        passWrong.receipts === 2 &&
        passWrong.credited === 0 &&
        passWrong.unmatched === 1 &&
        passWrong.errors === 0,
      JSON.stringify(passWrong),
    );
    check("wrong-amount tx is not in the ledger", (await prisma.paymentTransaction.findUnique({ where: { txid: txWrongId } })) === null);

    const tx2Id = txid();
    const tx2: MockTx = {
      txid: tx2Id,
      status: { confirmed: true, block_height: tipHeight },
      vout: [{ scriptpubkey_address: wallet, value: Number(sats2) }],
    };
    addTx(tx2);
    const pass2 = await runLiveWatcher();
    check(
      "order2 payment with 1/2 confirmations credits only order2",
      pass2.ran && pass2.credited === 1 && pass2.errors === 0,
      JSON.stringify(pass2),
    );
    const [order1Now, order2Now] = await Promise.all([
      prisma.order.findUniqueOrThrow({ where: { id: order1.id } }),
      prisma.order.findUniqueOrThrow({ where: { id: order2.id } }),
    ]);
    check(
      "order2 confirming (1 confirmation) and order1 still at 0",
      order2Now.status === "confirming" &&
        order2Now.confirmations === 1 &&
        order2Now.txid === tx2Id &&
        order1Now.status === "confirming" &&
        order1Now.confirmations === 0,
      JSON.stringify({ o1: order1Now.status, o2: order2Now.status, c2: order2Now.confirmations }),
    );
    check("shared wallet payments never credit the wrong order", order1Now.txid === tx1Id && order2Now.txid === tx2Id);

    const passDuplicate = await runLiveWatcher();
    check(
      "re-running watcher with same state re-credits nothing",
      passDuplicate.credited === 0 && passDuplicate.errors === 0,
      JSON.stringify(passDuplicate),
    );

    console.log("\n[9] Confirmations reach threshold -> automatic Discord gift purchase");
    tx2.status = { confirmed: true, block_height: tipHeight - 1 }; // 2 confirmations
    const pass2Confirm = await runLiveWatcher();
    check(
      "2nd confirmation triggers payment confirmed + fulfillment",
      pass2Confirm.ran && pass2Confirm.credited === 0 && pass2Confirm.errors === 0,
      JSON.stringify(pass2Confirm),
    );
    const order2Delivered = await prisma.order.findUniqueOrThrow({
      where: { id: order2.id },
      include: {
        logs: { orderBy: { createdAt: "asc" } },
        purchaseAttempts: { orderBy: { createdAt: "desc" } },
      },
    });
    check(
      "order2 delivered with encrypted payload (not plaintext on disk)",
      order2Delivered.status === "delivered" &&
        Boolean(order2Delivered.deliveredAt) &&
        Boolean(order2Delivered.deliveryPayload) &&
        order2Delivered.deliveryPayload!.startsWith("v1.") &&
        !order2Delivered.deliveryPayload!.includes(GIFT_CODE),
      JSON.stringify({ status: order2Delivered.status, payload: order2Delivered.deliveryPayload?.slice(0, 12) }),
    );
    const decrypted2 = safeDecryptDeliveryPayload(order2Delivered.deliveryPayload);
    check(
      "buyer order page payload is the Discord gift link",
      decrypted2 === `https://discord.com/gifts/${GIFT_CODE}`,
      String(decrypted2),
    );
    const publicRow2 = await prisma.order.findUniqueOrThrow({ where: { id: order2.id }, include: { item: true } });
    const publicDTO2 = toPublicOrderDTO(publicRow2);
    check(
      "public order DTO reveals gift link + live rail once delivered",
      publicDTO2.status === "delivered" &&
        publicDTO2.deliveryPayload === `https://discord.com/gifts/${GIFT_CODE}` &&
        publicDTO2.paymentMode === "live",
      JSON.stringify({ status: publicDTO2.status, payload: publicDTO2.deliveryPayload }),
    );
    check(
      "purchase attempt recorded succeeded with gift code/url",
      order2Delivered.purchaseAttempts.length === 1 &&
        order2Delivered.purchaseAttempts[0]?.status === "succeeded" &&
        order2Delivered.purchaseAttempts[0]?.giftCode === GIFT_CODE &&
        order2Delivered.purchaseAttempts[0]?.giftUrl === `https://discord.com/gifts/${GIFT_CODE}` &&
        order2Delivered.purchaseAttempts[0]?.skuId === DOOM_SKU,
      JSON.stringify(order2Delivered.purchaseAttempts[0]),
    );
    check(
      "fulfillment logs include payment_detected, payment_confirmed, adapter_delivered",
      ["payment_detected", "payment_confirmed", "adapter_delivered"].every((action) =>
        order2Delivered.logs.some((log) => log.action === action),
      ),
      order2Delivered.logs.map((log) => log.action).join(","),
    );
    const firstReq = discordPurchaseRequests[0];
    check(
      "Discord request: POST /store/skus/<sku>/purchase with saved token",
      discordPurchaseRequests.length === 1 &&
        firstReq?.skuId === DOOM_SKU &&
        firstReq?.authorization === ACCOUNT_TOKEN,
      JSON.stringify(firstReq),
    );
    check(
      "purchase body: gift=true, selected card, currency, country, UUIDv4 tokens",
      firstReq?.body.gift === true &&
        firstReq.body.payment_source_id === PAYMENT_SOURCE_ID &&
        firstReq.body.currency === "usd" &&
        firstReq.body.country_code === "US" &&
        UUID_V4.test(String(firstReq.body.purchase_token)) &&
        UUID_V4.test(String(firstReq.body.load_id)),
      JSON.stringify(firstReq?.body),
    );

    console.log("\n[10] Order1 confirmations progress + second purchase reuses purchase_token");
    tx1.status = { confirmed: true, block_height: tipHeight - 1 }; // 2 confirmations
    const pass1Confirm = await runLiveWatcher();
    check("watcher pass completes without errors", pass1Confirm.ran && pass1Confirm.errors === 0, JSON.stringify(pass1Confirm));
    const order1Delivered = await prisma.order.findUniqueOrThrow({
      where: { id: order1.id },
      include: { purchaseAttempts: { orderBy: { createdAt: "desc" } } },
    });
    check(
      "order1 delivered with gift link",
      order1Delivered.status === "delivered" &&
        safeDecryptDeliveryPayload(order1Delivered.deliveryPayload) === `https://discord.com/gifts/${GIFT_CODE}`,
      JSON.stringify({ status: order1Delivered.status }),
    );
    const secondReq = discordPurchaseRequests[1];
    check(
      "second order pays a distinct load_id with the same persisted purchase_token",
      discordPurchaseRequests.length === 2 &&
        secondReq?.body.purchase_token === firstReq?.body.purchase_token &&
        secondReq?.body.load_id !== firstReq?.body.load_id &&
        secondReq?.body.payment_source_id === PAYMENT_SOURCE_ID,
      JSON.stringify(secondReq?.body),
    );
    check(
      "payment client purchase_token persisted in AppSetting",
      Boolean((await prisma.appSetting.findUnique({ where: { key: PURCHASE_TOKEN_KEY } }))?.value.includes(String(firstReq?.body.purchase_token))),
    );

    console.log("\n[11] Confirming follow-up when tx drops out of recent address history");
    const order3 = await createOrder({ skuId: DOOM_SKU, buyerEmail: "live-3@example.com" });
    createdOrderIds.push(order3.id);
    const sats3 = ltcToSats(order3.expectedLtcAmount.toFixed(8))!;
    const tx3Id = txid();
    const tx3: MockTx = {
      txid: tx3Id,
      status: { confirmed: false },
      vout: [{ scriptpubkey_address: wallet, value: Number(sats3) }],
    };
    addTx(tx3);
    const pass3Detect = await runLiveWatcher();
    check("order3 detected in mempool", pass3Detect.credited === 1 && pass3Detect.errors === 0, JSON.stringify(pass3Detect));
    // Explorer now returns no recent address txs, but /tx/<txid> knows tx3 confirmed.
    addressTxs = [];
    tx3.status = { confirmed: true, block_height: tipHeight - 1 };
    const pass3Confirm = await runLiveWatcher();
    check(
      "watcher follows up confirming tx via /tx/<txid>",
      pass3Confirm.receipts === 0 &&
        pass3Confirm.confirmationsChecked === 1 &&
        pass3Confirm.errors === 0,
      JSON.stringify(pass3Confirm),
    );
    const order3Delivered = await prisma.order.findUniqueOrThrow({ where: { id: order3.id } });
    check(
      "order3 delivered through the confirmation follow-up path",
      order3Delivered.status === "delivered" &&
        safeDecryptDeliveryPayload(order3Delivered.deliveryPayload) === `https://discord.com/gifts/${GIFT_CODE}` &&
        discordPurchaseRequests.length === 3,
      JSON.stringify({ status: order3Delivered.status, requests: discordPurchaseRequests.length }),
    );

    console.log("\n[12] Late live payment to an expired quote still credits + delivers");
    const order4 = await createOrder({ skuId: DOOM_SKU, buyerEmail: "live-4@example.com" });
    createdOrderIds.push(order4.id);
    await prisma.order.update({
      where: { id: order4.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expiredCount = await expireStaleOrders();
    const order4Expired = await prisma.order.findUniqueOrThrow({ where: { id: order4.id } });
    check(
      "unpaid live quote is marked expired by the sweep",
      expiredCount >= 1 && order4Expired.status === "expired",
      `${expiredCount} ${order4Expired.status}`,
    );
    const tx4Id = txid();
    const sats4 = ltcToSats(order4.expectedLtcAmount.toFixed(8))!;
    addTx({
      txid: tx4Id,
      status: { confirmed: true, block_height: tipHeight - 1 },
      vout: [{ scriptpubkey_address: wallet, value: Number(sats4) }],
    });
    const pass4 = await runLiveWatcher();
    const order4After = await prisma.order.findUniqueOrThrow({ where: { id: order4.id }, include: { logs: true } });
    check(
      "late payment re-opens expired order, credits it and delivers the gift link",
      pass4.errors === 0 &&
        order4After.status === "delivered" &&
        order4After.txid === tx4Id &&
        safeDecryptDeliveryPayload(order4After.deliveryPayload) === `https://discord.com/gifts/${GIFT_CODE}` &&
        order4After.logs.some((log) => log.action === "late_payment_accepted"),
      JSON.stringify({ pass4, status: order4After.status, txid: order4After.txid }),
    );

    console.log(`\nResult: ${passed}/${checks} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    await prisma.appSetting.deleteMany({
      where: { key: { in: [RUNTIME_SETTINGS_KEY, PURCHASE_TOKEN_KEY] } },
    });
    if (savedSettingsRow) {
      await prisma.appSetting.create({
        data: { key: savedSettingsRow.key, value: savedSettingsRow.value },
      });
    }
    if (savedPurchaseTokenRow) {
      await prisma.appSetting.create({
        data: { key: savedPurchaseTokenRow.key, value: savedPurchaseTokenRow.value },
      });
    }
    await prisma.$disconnect();
    mockServer.close();
  }
}

main().catch((error) => {
  console.error("Live-flow test crashed:", error);
  process.exitCode = 1;
});
