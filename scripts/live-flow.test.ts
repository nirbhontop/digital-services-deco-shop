/**
 * End-to-end test for the LIVE LTC payment rail configured through runtime
 * settings (the same storage used by /admin/settings): real-wallet quotes,
 * the Esplora wallet watcher, shared wallet exact-amount matching, and
 * queueing confirmed orders for the MEmu Google Play worker — all against a
 * local mock Esplora/rate server. No network, no real LTC, no charges.
 *
 *   npm run live:test
 *
 * Creates and deletes its own orders and restores AppSetting rows it touches.
 */

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);
// Deterministic values regardless of local .env tweaks.
process.env.LTC_REQUIRED_CONFIRMATIONS = "2";
process.env.EMBEDDED_WORKER = "false";
process.env.NOTIFICATION_PROVIDER = "console";

import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { encodeBech32, generateSandboxLtcAddress } from "../src/lib/ltc";

const DOOM_SKU = "1579627916692693103"; // Doctor Doom — seeded $4.25 override
const GIFT_CODE = "LIVETESTGIFTCODE01";
const RUNTIME_SETTINGS_KEY = "shop.runtime_settings_v1";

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

// ── Mock HTTP server: Esplora + rate API ─────────────────────────────────────

interface MockTx {
  txid: string;
  status: { confirmed: boolean; block_height?: number };
  vout: Array<{ scriptpubkey_address?: string; value?: number }>;
}

const TXID_A = /^[a-f0-9]{64}$/;
void TXID_A;

const tipHeight = 2_600_000;
let addressTxs: MockTx[] = [];
const txById = new Map<string, MockTx>();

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

    void raw;
    reply(404, { message: "Unknown mock route" });
  });
});

/** Simulates the MEmu worker claiming and delivering a gift link. */
async function deliverViaWorker(orderId: string, giftCode = GIFT_CODE): Promise<void> {
  const { heartbeatWorker, deliverWorkerOrder } = await import("../src/lib/worker");
  await heartbeatWorker({
    workerId: "live-test-worker",
    status: "busy",
    currentOrderId: orderId,
    claim: false,
  });
  await deliverWorkerOrder({
    workerId: "live-test-worker",
    orderId,
    deliveryPayload: `https://discord.com/gifts/${giftCode}`,
    note: "Delivered by test worker",
  });
}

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
  const { getFulfillmentAdapterName } = await import("../src/lib/fulfillment");

  const savedSettingsRow = await prisma.appSetting.findUnique({
    where: { key: RUNTIME_SETTINGS_KEY },
  });
  await prisma.appSetting.deleteMany({
    where: { key: { in: [RUNTIME_SETTINGS_KEY] } },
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
        before.smtp.source === "none",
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
      "smtp mode rejects a missing host/password without saving",
      { notificationProvider: "smtp", smtpHost: "", smtpUser: "" },
      "smtpHost",
    );
    const afterInvalid = await prisma.appSetting.findUnique({ where: { key: RUNTIME_SETTINGS_KEY } });
    check("rejected updates write nothing", afterInvalid === null);

    console.log("\n[4] Save live + MEmu worker settings");
    const saved = await settingsModule.updateRuntimeSettings({
      paymentMode: "live",
      ltcWalletAddress: wallet.toUpperCase(),
      ltcRateMode: "auto",
      ltcManualRate: "95.00",
      ltcRateMarginPercent: "2",
      ltcRateUrl: `${mockBase}/rate`,
      ltcEsploraUrl: `${mockBase}/esplora/`,
      fulfillmentAdapter: "memu_worker",
    });
    check(
      "saved settings return browser-safe DTO",
      saved.settings.paymentMode === "live" &&
        saved.settings.ltcWalletAddress === wallet &&
        saved.settings.fulfillmentAdapter === "memu_worker",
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
      "no legacy Discord token/card fields leak into the settings snapshot",
      !JSON.stringify(saved).includes("discordToken") &&
        !JSON.stringify(saved).includes("discordAccountToken") &&
        !JSON.stringify(saved).includes("discordPaymentSourceId"),
    );
    check(
      "URLs normalized without trailing slash",
      saved.settings.ltcEsploraUrl === `${mockBase}/esplora`,
      saved.settings.ltcEsploraUrl,
    );

    console.log("\n[5] Live payment provider + order creation");
    const provider = await getPaymentProvider();
    check("live settings resolve LivePaymentProvider", provider.name === "live" && provider.mode === "live");
    check(
      "memu_worker adapter resolves from saved settings",
      (await getFulfillmentAdapterName()) === "memu_worker",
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

    console.log("\n[6] Wallet watcher: empty wallet + receive exact payment (0 conf)");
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
    console.log("\n[7] Wrong amount is unmatched; second payment hits order2 only");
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
    check("wrong-amount tx is not in the ledger", (await prisma.paymentTransaction.findFirst({ where: { txid: txWrongId } })) === null);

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

    console.log("\n[8] Confirmations reach threshold -> queued for MEmu worker");
    tx2.status = { confirmed: true, block_height: tipHeight - 1 }; // 2 confirmations
    const pass2Confirm = await runLiveWatcher();
    check(
      "2nd confirmation triggers payment confirmed + fulfillment queue",
      pass2Confirm.ran && pass2Confirm.credited === 0 && pass2Confirm.errors === 0,
      JSON.stringify(pass2Confirm),
    );
    const order2Queued = await prisma.order.findUniqueOrThrow({
      where: { id: order2.id },
      include: { logs: { orderBy: { createdAt: "asc" } } },
    });
    check(
      "order2 stays pending_fulfillment for the MEmu worker",
      order2Queued.status === "pending_fulfillment" &&
        order2Queued.deliveryPayload === null,
      JSON.stringify({ status: order2Queued.status }),
    );
    check(
      "fulfillment logs include payment_detected, payment_confirmed, fulfillment_queued",
      ["payment_detected", "payment_confirmed", "fulfillment_queued"].every((action) =>
        order2Queued.logs.some((log) => log.action === action),
      ),
      order2Queued.logs.map((log) => log.action).join(","),
    );

    await deliverViaWorker(order2.id);
    const order2Delivered = await prisma.order.findUniqueOrThrow({
      where: { id: order2.id },
      include: { logs: { orderBy: { createdAt: "asc" } } },
    });
    check(
      "worker delivery stores encrypted payload (not plaintext on disk)",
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
      "worker delivery log appended",
      order2Delivered.logs.some((log) => log.action === "worker_delivery"),
      order2Delivered.logs.map((log) => log.action).join(","),
    );

    console.log("\n[9] Order1 confirmations progress + worker delivery");
    tx1.status = { confirmed: true, block_height: tipHeight - 1 }; // 2 confirmations
    const pass1Confirm = await runLiveWatcher();
    check("watcher pass completes without errors", pass1Confirm.ran && pass1Confirm.errors === 0, JSON.stringify(pass1Confirm));
    const order1Queued = await prisma.order.findUniqueOrThrow({ where: { id: order1.id } });
    check(
      "order1 queued for MEmu worker after 2nd confirmation",
      order1Queued.status === "pending_fulfillment",
      order1Queued.status,
    );
    await deliverViaWorker(order1.id);
    const order1Delivered = await prisma.order.findUniqueOrThrow({ where: { id: order1.id } });
    check(
      "order1 delivered with gift link",
      order1Delivered.status === "delivered" &&
        safeDecryptDeliveryPayload(order1Delivered.deliveryPayload) === `https://discord.com/gifts/${GIFT_CODE}`,
      JSON.stringify({ status: order1Delivered.status }),
    );

    console.log("\n[10] Confirming follow-up when tx drops out of recent address history");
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
    const order3Queued = await prisma.order.findUniqueOrThrow({ where: { id: order3.id } });
    check(
      "order3 queued through the confirmation follow-up path",
      order3Queued.status === "pending_fulfillment",
      order3Queued.status,
    );
    await deliverViaWorker(order3.id);
    const order3Delivered = await prisma.order.findUniqueOrThrow({ where: { id: order3.id } });
    check(
      "order3 delivered through the confirmation follow-up path",
      order3Delivered.status === "delivered" &&
        safeDecryptDeliveryPayload(order3Delivered.deliveryPayload) === `https://discord.com/gifts/${GIFT_CODE}`,
      JSON.stringify({ status: order3Delivered.status }),
    );

    console.log("\n[11] Late live payment to an expired quote still credits + queues");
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
    const order4Queued = await prisma.order.findUniqueOrThrow({ where: { id: order4.id }, include: { logs: true } });
    check(
      "late payment re-opens expired order, credits it and queues the MEmu worker",
      pass4.errors === 0 &&
        order4Queued.status === "pending_fulfillment" &&
        order4Queued.txid === tx4Id &&
        order4Queued.logs.some((log) => log.action === "late_payment_accepted") &&
        order4Queued.logs.some((log) => log.action === "fulfillment_queued"),
      JSON.stringify({ pass4, status: order4Queued.status, txid: order4Queued.txid }),
    );
    await deliverViaWorker(order4.id);
    const order4After = await prisma.order.findUniqueOrThrow({ where: { id: order4.id } });
    check(
      "late payment order delivers the gift link through the worker",
      order4After.status === "delivered" &&
        safeDecryptDeliveryPayload(order4After.deliveryPayload) === `https://discord.com/gifts/${GIFT_CODE}`,
      JSON.stringify({ status: order4After.status }),
    );

    console.log(`\nResult: ${passed}/${checks} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    await prisma.appSetting.deleteMany({
      where: { key: { in: [RUNTIME_SETTINGS_KEY] } },
    });
    if (savedSettingsRow) {
      await prisma.appSetting.create({
        data: { key: savedSettingsRow.key, value: savedSettingsRow.value },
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
