/**
 * Payment provider layer test: explicit (asset, network) validation,
 * SHKeeper/NOWPayments quote creation against local mock servers, fallback
 * routing, and idempotent (provider, network, txid) ledger processing.
 * Creates and deletes its own orders; no network, no real crypto.
 *
 *   npm run payment:test
 */

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);
// Deterministic defaults regardless of local .env.
process.env.PAYMENT_PROVIDER = "shkeeper";
process.env.FULFILLMENT_ADAPTER = "manual_queue";
process.env.NOTIFICATION_PROVIDER = "console";
process.env.EMBEDDED_WORKER = "false";

import http from "node:http";
import type { AddressInfo } from "node:net";
import { Prisma } from "@prisma/client";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail = ""): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

interface CapturedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  json: unknown;
}

async function startMock(
  handler: (req: CapturedRequest) => { status?: number; body: unknown },
): Promise<{ url: string; captured: CapturedRequest[]; close: () => Promise<void> }> {
  const captured: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let json: unknown = null;
      try { json = raw ? JSON.parse(raw) : null; } catch { json = null; }
      const entry: CapturedRequest = {
        method: req.method ?? "GET",
        url: req.url ?? "/",
        headers: req.headers,
        body: raw,
        json,
      };
      captured.push(entry);
      const reply = handler(entry);
      res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    captured,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function main(): Promise<void> {
  const { validateAssetNetwork, pairForShkeeperCode, pairForNowpaymentsCode } = await import("../src/lib/payment/assets");
  const { PaymentProviderError } = await import("../src/lib/payment/errors");
  const { ShkeeperPaymentProvider } = await import("../src/lib/payment/shkeeper-provider");
  const { NowPaymentsProvider } = await import("../src/lib/payment/nowpayments-provider");
  const { FallbackPaymentProvider } = await import("../src/lib/payment/fallback-provider");
  const { processProviderPayment } = await import("../src/lib/payment/provider-processor");
  const { PaymentProcessingError } = await import("../src/lib/payment/processor");
  const { prisma } = await import("../src/lib/prisma");

  // --- 1. Explicit (asset, network) validation ---
  const ltcDefault = validateAssetNetwork(undefined, undefined, "shkeeper");
  check("omitted pair defaults to LTC/LTC", ltcDefault.ok && ltcDefault.pair.asset === "LTC" && ltcDefault.pair.network === "LTC");
  const btcCheck = validateAssetNetwork("btc", "btc", "shkeeper");
  check("BTC/BTC accepted case-insensitively", btcCheck.ok && btcCheck.pair.asset === "BTC");
  const usdtTrc = validateAssetNetwork("USDT", "TRC20", "shkeeper");
  check("USDT/TRC20 accepted and maps to SHKeeper USDT", usdtTrc.ok && usdtTrc.pair.shkeeperCode === "USDT");
  const usdtErc = validateAssetNetwork("USDT", "ERC20", "nowpayments");
  check("USDT/ERC20 maps to SHKeeper ETH-USDT + NOWPayments usdterc20", usdtErc.ok && pairForShkeeperCode("ETH-USDT")?.network === "ERC20" && pairForNowpaymentsCode("usdterc20")?.network === "ERC20");
  const pairSpl = pairForNowpaymentsCode("usdtsol");
  check("NOWPayments usdtsol maps to USDT/SPL", pairSpl?.asset === "USDT" && pairSpl?.network === "SPL");
  check("SHKeeper SOLANA-USDT maps to USDT/SPL", pairForShkeeperCode("SOLANA-USDT")?.network === "SPL");
  check("SHKeeper BNB-USDT maps to USDT/BEP20", pairForShkeeperCode("BNB-USDT")?.network === "BEP20");
  const badPair = validateAssetNetwork("USDT", "BTC", "shkeeper");
  check("USDT/BTC rejected as INVALID_ASSET_NETWORK_PAIR", !badPair.ok && badPair.code === "INVALID_ASSET_NETWORK_PAIR");
  const badAsset = validateAssetNetwork("DOGE", "DOGE", "shkeeper");
  check("DOGE rejected as INVALID_ASSET", !badAsset.ok && badAsset.code === "INVALID_ASSET");
  const badNet = validateAssetNetwork("BTC", "TRC20", "shkeeper");
  check("BTC/TRC20 rejected as INVALID_ASSET_NETWORK_PAIR", !badNet.ok && badNet.code === "INVALID_ASSET_NETWORK_PAIR");
  const oneSided = validateAssetNetwork("BTC", undefined, "shkeeper");
  check("asset without network rejected", !oneSided.ok && oneSided.code === "INVALID_ASSET_NETWORK_PAIR");
  const mockUsdt = validateAssetNetwork("USDT", "TRC20", "mock");
  check("mock provider rejects USDT/TRC20 as UNSUPPORTED_ASSET_NETWORK", !mockUsdt.ok && mockUsdt.code === "UNSUPPORTED_ASSET_NETWORK");

  // --- 2. SHKeeperPaymentProvider against a local mock SHKeeper ---
  const shkeeperServer = await startMock((req) => {
    if (req.url === "/api/v1/LTC/payment_request") {
      return {
        body: {
          status: "success",
          id: 1234,
          exchange_rate: "120.00",
          amount: "0.25000000",
          wallet: "ltc1qmockshkeeperaddress",
          display_name: "Litecoin",
        },
      };
    }
    if (req.url === "/api/v1/ETH/payment_request") {
      return { body: { status: "error", message: "Bad API key" } };
    }
    return { body: { status: "error", message: "payment gateway is unavailable" } };
  });
  try {
    const provider = new ShkeeperPaymentProvider({
      baseUrl: `${shkeeperServer.url}/`,
      apiKey: "shk-test-key",
      webhookUrl: "https://shop.test/api/webhooks/shkeeper",
    });
    const quote = await provider.createQuote({
      usdCents: 3000,
      ttlMinutes: 15,
      orderNumber: "DC-TEST-0001",
      asset: "LTC",
      network: "LTC",
    });
    const req = shkeeperServer.captured[0];
    const reqBody = req?.json as Record<string, unknown> | null;
    check(
      "SHKeeper payment_request sends API key header + invoice body",
      req?.method === "POST" &&
        req?.url === "/api/v1/LTC/payment_request" &&
        req?.headers["x-shkeeper-api-key"] === "shk-test-key" &&
        reqBody?.external_id === "DC-TEST-0001" &&
        reqBody?.fiat === "USD" &&
        reqBody?.amount === "30.00" &&
        reqBody?.callback_url === "https://shop.test/api/webhooks/shkeeper",
    );
    check(
      "SHKeeper quote returns address, amount, rate and provider/asset/network",
      quote.provider === "shkeeper" &&
        quote.asset === "LTC" &&
        quote.network === "LTC" &&
        quote.depositAddress === "ltc1qmockshkeeperaddress" &&
        quote.ltcAmount === "0.25000000" &&
        quote.rateUsdPerLtc === "120.00" &&
        quote.providerPaymentId === "1234",
    );
    check("SHKeeper HTTP 200 error status surfaces as PaymentProviderError", await (async () => {
      try {
        await provider.createQuote({ usdCents: 3000, ttlMinutes: 15, orderNumber: "DC-TEST-0002", asset: "ETH", network: "ETH" });
        return false;
      } catch (error) {
        return error instanceof PaymentProviderError && error.code === "SHKEEPER_AUTH_FAILED" && error.status === 502;
      }
    })());
    const before = shkeeperServer.captured.length;
    const pairError = await (async () => {
      try {
        await provider.createQuote({ usdCents: 3000, ttlMinutes: 15, orderNumber: "DC-TEST-0003", asset: "USDT", network: "BTC" });
        return null;
      } catch (error) {
        return error as { code?: string; status?: number };
      }
    })();
    check(
      "provider rejects invalid pair before HTTP call",
      pairError?.code === "INVALID_ASSET_NETWORK_PAIR" && pairError?.status === 400 && shkeeperServer.captured.length === before,
    );
    check("fallback createDepositAddress returns quoted address", (await provider.createDepositAddress({ orderNumber: "DC-TEST-0001", quote })) === "ltc1qmockshkeeperaddress");
  } finally {
    await shkeeperServer.close();
  }

  // --- 3. NowPaymentsProvider against a local mock gateway ---
  const nowServer = await startMock((req) => {
    const body = req.json as Record<string, unknown> | null;
    if (req.url === "/v1/payment" && body?.pay_currency === "usdttrc20") {
      return {
        body: {
          payment_id: "pay-9001",
          payment_status: "waiting",
          pay_address: "TNowPaymentsMockAddress",
          price_amount: 30,
          price_currency: "usd",
          pay_amount: 30.01,
          pay_currency: "usdttrc20",
        },
      };
    }
    return { status: 500, body: { message: "upstream error" } };
  });
  try {
    const provider = new NowPaymentsProvider({
      apiKey: "np-test-key",
      apiUrl: `${nowServer.url}/v1`,
      ipnUrl: "https://shop.test/api/webhooks/nowpayments",
    });
    const quote = await provider.createQuote({
      usdCents: 3000,
      ttlMinutes: 15,
      orderNumber: "DC-TEST-0100",
      asset: "USDT",
      network: "TRC20",
    });
    const req = nowServer.captured[0];
    const reqBody = req?.json as Record<string, unknown> | null;
    check(
      "NOWPayments payment POST sends api key + usdttrc20 payload",
      req?.method === "POST" &&
        req?.url === "/v1/payment" &&
        req?.headers["x-api-key"] === "np-test-key" &&
        reqBody?.price_amount === 30 &&
        reqBody?.price_currency === "usd" &&
        reqBody?.pay_currency === "usdttrc20" &&
        reqBody?.order_id === "DC-TEST-0100" &&
        reqBody?.ipn_callback_url === "https://shop.test/api/webhooks/nowpayments",
    );
    check(
      "NOWPayments quote returns address, payment id and derived rate",
      quote.provider === "nowpayments" &&
        quote.asset === "USDT" &&
        quote.network === "TRC20" &&
        quote.depositAddress === "TNowPaymentsMockAddress" &&
        quote.providerPaymentId === "pay-9001" &&
        quote.ltcAmount === "30.01000000" &&
        quote.rateUsdPerLtc === "1.00",
      `rate=${quote.rateUsdPerLtc} amount=${quote.ltcAmount}`,
    );
    check("NOWPayments HTTP 500 maps to 503 NOWPAYMENTS_QUOTE_FAILED", await (async () => {
      try {
        await provider.createQuote({ usdCents: 3000, ttlMinutes: 15, orderNumber: "DC-TEST-0101", asset: "LTC", network: "LTC" });
        return false;
      } catch (error) {
        return error instanceof PaymentProviderError && error.code === "NOWPAYMENTS_QUOTE_FAILED" && error.status === 503;
      }
    })());
  } finally {
    await nowServer.close();
  }

  // --- 4. Fallback routing ---
  {
    let primaryCalls = 0;
    let fallbackCalls = 0;
    const fallbackQuote = {
      usdCents: 3000,
      ltcAmount: "0.25000000",
      rateUsdPerLtc: "120.00",
      expiresAt: new Date(Date.now() + 60_000),
      provider: "nowpayments" as const,
      asset: "LTC" as const,
      network: "LTC" as const,
      depositAddress: "ltc1qfallback",
    };
    const primary = {
      name: "shkeeper" as const,
      mode: "live" as const,
      supports: () => true,
      createQuote: async () => {
        primaryCalls += 1;
        throw new PaymentProviderError(503, "SHKEEPER_UNREACHABLE", "down");
      },
      createDepositAddress: async () => { throw new Error("unused"); },
    };
    const fallback = {
      name: "nowpayments" as const,
      mode: "live" as const,
      supports: () => true,
      createQuote: async () => {
        fallbackCalls += 1;
        return fallbackQuote;
      },
      createDepositAddress: async () => "ltc1qfallback",
    };
    const routed = new FallbackPaymentProvider(primary, fallback);
    const quote = await routed.createQuote({ usdCents: 3000, ttlMinutes: 15, asset: "LTC", network: "LTC" });
    check(
      "fallback routes to secondary provider on primary outage",
      quote.provider === "nowpayments" && primaryCalls === 1 && fallbackCalls === 1 && routed.name === "shkeeper" && routed.mode === "live",
    );
    check("fallback deposit address uses quoted address", (await routed.createDepositAddress({ orderNumber: "x", quote })) === "ltc1qfallback");

    let validationFallbackCalls = 0;
    const strictPrimary = {
      ...primary,
      createQuote: async () => {
        throw new PaymentProviderError(409, "UNSUPPORTED_ASSET_NETWORK", "not supported");
      },
    };
    const strictFallback = {
      ...fallback,
      createQuote: async () => {
        validationFallbackCalls += 1;
        return fallbackQuote;
      },
    };
    const strictRouted = new FallbackPaymentProvider(strictPrimary, strictFallback);
    const strictError = await (async () => {
      try {
        await strictRouted.createQuote({ usdCents: 3000, ttlMinutes: 15, asset: "USDT", network: "TRC20" });
        return null;
      } catch (error) {
        return error as { code?: string };
      }
    })();
    check("validation errors never trigger fallback", strictError?.code === "UNSUPPORTED_ASSET_NETWORK" && validationFallbackCalls === 0);
  }

  // --- 5. Composite (provider, network, txid) idempotent ledger ---
  const item = await prisma.shopItem.findFirst({ orderBy: { skuId: "asc" } });
  if (!item) throw new Error("No seeded shop item found for payment test.");
  const stamp = Date.now().toString(36);
  const createdOrderIds: string[] = [];
  const makeOrder = async (suffix: string, data: {
    provider: string;
    asset: string;
    network: string;
    expected: string;
  }) => {
    const id = `paytest-${stamp}-${suffix}`;
    createdOrderIds.push(id);
    const now = new Date();
    return prisma.order.create({
      data: {
        id,
        orderNumber: `DC-PAYTEST-${stamp}-${suffix}`.toUpperCase(),
        buyerEmail: "payment-test@example.com",
        itemSku: item.skuId,
        status: "pending_payment",
        ltcAddress: `TESTADDR-${suffix}-${stamp}`,
        paymentMode: "live",
        paymentProvider: data.provider,
        paymentAsset: data.asset,
        paymentNetwork: data.network,
        expectedLtcAmount: new Prisma.Decimal(data.expected),
        receivedLtcAmount: new Prisma.Decimal(0),
        confirmations: 0,
        requiredConfirmations: 2,
        quoteUsdCents: 3000,
        ltcUsdRate: new Prisma.Decimal("1.00"),
        expiresAt: new Date(now.getTime() + 15 * 60_000),
        logs: {
          create: { action: "order_created", actor: "system", note: "payment-flow test order" },
        },
      },
    });
  };

  try {
    const sharedTxid = `0xpaytest${stamp}abc`;
    const trcOrder = await makeOrder("trc", { provider: "shkeeper", asset: "USDT", network: "TRC20", expected: "30.00000000" });
    const btcOrder = await makeOrder("btc", { provider: "shkeeper", asset: "BTC", network: "BTC", expected: "0.50000000" });
    const ltcOrder = await makeOrder("ltc", { provider: "shkeeper", asset: "LTC", network: "LTC", expected: "1.00000000" });

    const first = await processProviderPayment({
      provider: "shkeeper",
      asset: "USDT",
      network: "TRC20",
      orderReference: trcOrder.orderNumber,
      txid: sharedTxid,
      amountCrypto: "30.00000000",
      confirmations: 1,
      paid: true,
    });
    check(
      "paid SHKeeper callback credits order and queues fulfillment",
      first.matched && first.credited && first.status === "pending_fulfillment" && first.provider === "shkeeper" && first.network === "TRC20",
      `status=${first.status} credited=${first.credited}`,
    );

    const dup = await processProviderPayment({
      provider: "shkeeper",
      asset: "USDT",
      network: "TRC20",
      orderReference: trcOrder.orderNumber,
      txid: sharedTxid,
      amountCrypto: "30.00000000",
      confirmations: 2,
      paid: true,
    });
    check("duplicate callback is idempotent (no second credit)", dup.matched && dup.duplicate && !dup.credited && dup.status === "pending_fulfillment");

    const sameTxidOtherChain = await processProviderPayment({
      provider: "shkeeper",
      asset: "BTC",
      network: "BTC",
      orderReference: btcOrder.orderNumber,
      txid: sharedTxid,
      amountCrypto: "0.50000000",
      confirmations: 1,
      paid: true,
    });
    check(
      "same txid on another chain/provider is a distinct ledger row",
      sameTxidOtherChain.matched && sameTxidOtherChain.credited && sameTxidOtherChain.status === "pending_fulfillment",
    );
    const ledgerRows = await prisma.paymentTransaction.findMany({ where: { txid: sharedTxid } });
    check(
      "composite ledger stores (shkeeper, TRC20) and (shkeeper, BTC)",
      ledgerRows.length === 2 &&
        ledgerRows.some((row) => row.provider === "shkeeper" && row.network === "TRC20" && row.credited) &&
        ledgerRows.some((row) => row.provider === "shkeeper" && row.network === "BTC" && row.credited),
      `rows=${ledgerRows.length}`,
    );

    const underpaid = await processProviderPayment({
      provider: "shkeeper",
      asset: "LTC",
      network: "LTC",
      orderReference: ltcOrder.orderNumber,
      txid: `ltcunderpaid${stamp}`,
      amountCrypto: "0.40000000",
      confirmations: 1,
      paid: true,
    });
    const ltcAfterUnder = await prisma.order.findUnique({ where: { id: ltcOrder.id } });
    check(
      "underpaid transaction is recorded but not credited",
      underpaid.matched && underpaid.underpaid && !underpaid.credited && ltcAfterUnder?.status === "pending_payment",
    );

    const mismatch = await (async () => {
      try {
        await processProviderPayment({
          provider: "shkeeper",
          asset: "USDT",
          network: "ERC20",
          orderReference: trcOrder.orderNumber,
          txid: `mismatch${stamp}`,
          amountCrypto: "30.00000000",
          confirmations: 1,
          paid: true,
        });
        return null;
      } catch (error) {
        return error as unknown as { status?: number; code?: string };
      }
    })();
    check("wrong network for order throws 409 ORDER_PAYMENT_MISMATCH", mismatch instanceof PaymentProcessingError && mismatch.status === 409 && mismatch.code === "ORDER_PAYMENT_MISMATCH");

    const extraTx = await processProviderPayment({
      provider: "shkeeper",
      asset: "LTC",
      network: "LTC",
      orderReference: ltcOrder.orderNumber,
      txid: `ltcextra${stamp}`,
      amountCrypto: "1.00000000",
      appliedAmountCrypto: "1.00000000",
      confirmations: 1,
      paid: false,
      ledgerCredit: false,
    });
    check("extra split transaction is audit-only (not credited)", extraTx.matched && !extraTx.credited && !extraTx.underpaid);
  } finally {
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    await prisma.$disconnect();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
