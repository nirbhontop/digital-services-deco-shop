/**
 * End-to-end test for the automatic Discord gift-purchase fulfillment adapter
 * against a local mock of Discord's Store API. No network, no real charges.
 *
 *   npx tsx scripts/gift-flow.test.ts
 *
 * Exercises:
 *   - paids orders claimed exactly once and handed to the discord_gift adapter
 *   - persisted payment-client purchase_token + per-attempt load_id
 *   - 100056 email-authorization failure -> operator retry -> delivered
 *   - direct success -> delivered with encrypted https://discord.com/gifts/<code>
 *   - 100057 payment confirmation + redirect url capture
 *   - unknown outcome (5xx) requires explicit acknowledgement before retry
 */

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);

import http from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";

const DOOM_SKU = "1579627916692693103"; // Doctor Doom (Base) - seeded override $4.25
const GIFT_CODE = "MOCKGIFTCODE123";
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type MockMode =
  | "success"
  | "email_auth"
  | "confirm"
  | "server_error"
  | "missing_gift_code";

interface RecordedRequest {
  method: string;
  url: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

const mockRequests: RecordedRequest[] = [];
let mockMode: MockMode = "success";

const mockServer = http.createServer((req, res) => {
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk: string) => {
    raw += chunk;
  });
  req.on("end", () => {
    let body: Record<string, unknown> = {};
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    mockRequests.push({
      method: req.method ?? "GET",
      url: req.url ?? "/",
      authorization: req.headers.authorization,
      body,
    });

    const reply = (status: number, payload: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };

    const isPurchase =
      req.method === "POST" &&
      /^\/api\/v9\/store\/skus\/[^/]+\/purchase$/.test(req.url ?? "");
    if (!isPurchase) {
      reply(404, { message: "Unknown mock route", code: 0 });
      return;
    }

    switch (mockMode) {
      case "email_auth":
        reply(400, {
          message:
            "This client needs to be authorized for purchases. We've sent you an email. Click the link on the email and then retry the purchase.",
          code: 100056,
          payment_id: "1434311883015458937",
        });
        return;
      case "confirm":
        reply(400, {
          message: "Confirmation required",
          code: 100057,
          payment_id: "1434311883015458937",
          adyen_redirect_url: "https://example.test/3ds/challenge",
        });
        return;
      case "server_error":
        reply(502, { message: "Bad Gateway" });
        return;
      case "missing_gift_code":
        reply(200, { entitlements: [] });
        return;
      case "success":
      default:
        reply(200, {
          entitlements: [{ id: "1", sku_id: DOOM_SKU }],
          gift_code: GIFT_CODE,
        });
    }
  });
});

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

let passed = 0;
let failed = 0;
let checks = 0;

async function listen(): Promise<number> {
  await new Promise<void>((resolve) => {
    mockServer.listen(0, "127.0.0.1", () => resolve());
  });
  return (mockServer.address() as AddressInfo).port;
}

const createdOrderIds: string[] = [];

async function main(): Promise<void> {
  const port = await listen();
  process.env.FULFILLMENT_ADAPTER = "discord_gift";
  process.env.DISCORD_ACCOUNT_TOKEN = "mock-account-token";
  process.env.DISCORD_PAYMENT_SOURCE_ID = "123456789012345678";
  process.env.DISCORD_PAYMENT_CURRENCY = "usd";
  process.env.DISCORD_PAYMENT_COUNTRY_CODE = "US";
  process.env.DISCORD_PURCHASE_TOKEN = "";
  process.env.DISCORD_API_BASE_URL = `http://127.0.0.1:${port}/api/v9`;
  process.env.DISCORD_PURCHASE_TIMEOUT_MS = "5000";

  // Import after env overrides so getEnv() sees the discord_gift config.
  const { prisma } = await import("../src/lib/prisma");
  const savedRuntimeSettings = await prisma.appSetting.findUnique({
    where: { key: "shop.runtime_settings_v1" },
  });
  await prisma.appSetting.deleteMany({ where: { key: "shop.runtime_settings_v1" } });
  const { createOrder } = await import("../src/lib/orders");
  const { queueFulfillment, retryPendingFulfillment } = await import(
    "../src/lib/fulfillment/queue"
  );
  const { getFulfillmentAdapter } = await import("../src/lib/fulfillment");
  const { safeDecryptDeliveryPayload } = await import("../src/lib/crypto");

  const txid = () => "b2" + randomBytes(31).toString("hex");

  async function makePaidOrder(email: string): Promise<string> {
    const order = await createOrder({ skuId: DOOM_SKU, buyerEmail: email });
    createdOrderIds.push(order.id);
    await prisma.order.update({
      where: { id: order.id },
      data: { status: "paid", txid: txid() },
    });
    return order.id;
  }

  try {
    console.log("\n[1] Adapter selection");
    check(
      "FULFILLMENT_ADAPTER=discord_gift resolves the adapter",
      (await getFulfillmentAdapter()).name === "discord_gift",
    );

    console.log("\n[2] 100056 email authorization -> operator retry -> delivered");
    mockMode = "email_auth";
    const order1 = await makePaidOrder("gift-1@example.com");
    const queued = await queueFulfillment(order1);
    check(
      "queueFulfillment claims the paid order and leaves it pending_fulfillment",
      queued.claimed === true && queued.status === "pending_fulfillment",
      JSON.stringify(queued),
    );
    const afterFail = await prisma.order.findUniqueOrThrow({
      where: { id: order1 },
      include: {
        logs: { orderBy: { createdAt: "asc" } },
        purchaseAttempts: { orderBy: { createdAt: "desc" } },
      },
    });
    check("order not delivered after 100056", afterFail.status === "pending_fulfillment");
    const attempt1 = afterFail.purchaseAttempts[0];
    check(
      "attempt recorded as failed with error 100056 + payment id",
      attempt1?.status === "failed" &&
        attempt1.errorCode === 100056 &&
        attempt1.paymentId === "1434311883015458937" &&
        (attempt1.errorMessage ?? "").includes("100056"),
      JSON.stringify(attempt1),
    );
    check(
      "adapter failure is in the fulfillment log",
      afterFail.logs.some((log) => log.action === "fulfillment_adapter_error"),
    );
    check("exactly one request reached the mock Discord API", mockRequests.length === 1);
    const firstReq = mockRequests[0];
    check(
      "request uses POST /store/skus/{sku}/purchase with the account token",
      firstReq?.method === "POST" &&
        firstReq.url === `/api/v9/store/skus/${DOOM_SKU}/purchase` &&
        firstReq.authorization === "mock-account-token",
      JSON.stringify(firstReq),
    );
    check(
      "body buys the exact SKU as a gift with payment source + currency + country",
      firstReq?.body.gift === true &&
        firstReq.body.payment_source_id === "123456789012345678" &&
        firstReq.body.currency === "usd" &&
        firstReq.body.country_code === "US" &&
        firstReq.body.payment_source_id === "123456789012345678",
      JSON.stringify(firstReq?.body),
    );
    check(
      "body carries UUIDv4 purchase_token + load_id",
      UUID_V4.test(String(firstReq?.body.purchase_token)) &&
        UUID_V4.test(String(firstReq?.body.load_id)),
      JSON.stringify(firstReq?.body),
    );
    check(
      "purchase_token is persisted in AppSetting for reuse",
      Boolean(
        firstReq &&
          (await prisma.appSetting.findUnique({ where: { key: "discord.purchase_token" } }))
            ?.value.includes(String(firstReq.body.purchase_token)),
      ),
    );

    mockMode = "success";
    const retry = await retryPendingFulfillment(order1);
    check(
      "retry delivers the order immediately",
      retry.ranAdapter === true && retry.status === "delivered",
      JSON.stringify(retry),
    );
    const delivered1 = await prisma.order.findUniqueOrThrow({
      where: { id: order1 },
      include: { purchaseAttempts: { orderBy: { createdAt: "desc" } } },
    });
    check(
      "order delivered with encrypted payload",
      delivered1.status === "delivered" &&
        Boolean(delivered1.deliveredAt) &&
        Boolean(delivered1.deliveryPayload) &&
        delivered1.deliveryPayload?.startsWith("v1.") === true &&
        !delivered1.deliveryPayload?.includes(GIFT_CODE),
    );
    check(
      "decrypted payload is the Discord gift link",
      safeDecryptDeliveryPayload(delivered1.deliveryPayload) ===
        `https://discord.com/gifts/${GIFT_CODE}`,
      String(safeDecryptDeliveryPayload(delivered1.deliveryPayload)),
    );
    const successAttempt = delivered1.purchaseAttempts[0];
    check(
      "second attempt succeeded with gift code + URL",
      delivered1.purchaseAttempts.length === 2 &&
        successAttempt?.status === "succeeded" &&
        successAttempt.giftCode === GIFT_CODE &&
        successAttempt.giftUrl === `https://discord.com/gifts/${GIFT_CODE}`,
    );
    const secondReq = mockRequests[1];
    check(
      "retry reuses the same purchase_token but a new load_id",
      secondReq?.body.purchase_token === firstReq?.body.purchase_token &&
        secondReq?.body.load_id !== firstReq?.body.load_id,
      JSON.stringify(secondReq?.body),
    );
    const retryAgain = await retryPendingFulfillment(order1);
    check(
      "retrying a delivered order is a no-op (no extra purchase)",
      retryAgain.ranAdapter === false &&
        retryAgain.status === "delivered" &&
        mockRequests.length === 2,
    );

    console.log("\n[3] Direct success path through queueFulfillment");
    const order2 = await makePaidOrder("gift-2@example.com");
    const queued2 = await queueFulfillment(order2);
    check(
      "paid order is delivered straight from the webhook queue",
      queued2.claimed === true && queued2.status === "delivered",
      JSON.stringify(queued2),
    );
    const delivered2 = await prisma.order.findUniqueOrThrow({
      where: { id: order2 },
      include: { purchaseAttempts: true },
    });
    check(
      "second order delivered with gift link payload",
      delivered2.status === "delivered" &&
        safeDecryptDeliveryPayload(delivered2.deliveryPayload) ===
          `https://discord.com/gifts/${GIFT_CODE}` &&
        delivered2.purchaseAttempts[0]?.status === "succeeded",
    );
    check(
      "third request shares the persisted purchase_token",
      mockRequests[2]?.body.purchase_token === firstReq?.body.purchase_token,
    );
    const requeue = await queueFulfillment(order2);
    check(
      "queueFulfillment on an already delivered order does nothing",
      requeue.claimed === false && requeue.status === "delivered" && mockRequests.length === 3,
    );

    console.log("\n[4] 100057 payment confirmation with redirect URL");
    mockMode = "confirm";
    const order3 = await makePaidOrder("gift-3@example.com");
    const queued3 = await queueFulfillment(order3);
    const failed3 = await prisma.order.findUniqueOrThrow({
      where: { id: order3 },
      include: { purchaseAttempts: { orderBy: { createdAt: "desc" } } },
    });
    const attempt3 = failed3.purchaseAttempts[0];
    check(
      "100057 keeps the order pending_fulfillment",
      queued3.status === "pending_fulfillment" && failed3.status === "pending_fulfillment",
    );
    check(
      "100057 attempt records redirect URL + payment id",
      attempt3?.status === "failed" &&
        attempt3.errorCode === 100057 &&
        attempt3.redirectUrl === "https://example.test/3ds/challenge" &&
        attempt3.paymentId === "1434311883015458937",
      JSON.stringify(attempt3),
    );

    console.log("\n[5] Unknown outcome (5xx) requires acknowledgement");
    mockMode = "server_error";
    const order4 = await makePaidOrder("gift-4@example.com");
    await queueFulfillment(order4);
    const unknown4 = await prisma.order.findUniqueOrThrow({
      where: { id: order4 },
      include: { purchaseAttempts: { orderBy: { createdAt: "desc" } } },
    });
    check(
      "5xx is recorded as unknown (charge may have happened)",
      unknown4.status === "pending_fulfillment" &&
        unknown4.purchaseAttempts[0]?.status === "unknown" &&
        unknown4.purchaseAttempts[0]?.httpStatus === 502,
      JSON.stringify(unknown4.purchaseAttempts[0]),
    );
    mockMode = "success";
    const requestCountBefore = mockRequests.length;
    const blocked = await retryPendingFulfillment(order4);
    check(
      "retry without acknowledgement is blocked before any request",
      blocked.status === "pending_fulfillment" &&
        mockRequests.length === requestCountBefore,
    );
    const afterBlocked = await prisma.order.findUniqueOrThrow({
      where: { id: order4 },
      include: { purchaseAttempts: { orderBy: { createdAt: "desc" } } },
    });
    check(
      "blocked retry keeps the order pending with only the unknown attempt",
      afterBlocked.status === "pending_fulfillment" &&
        afterBlocked.purchaseAttempts.length === 1,
    );
    const forced = await retryPendingFulfillment(order4, { allowUnknownOutcome: true });
    check(
      "retry with acknowledgement proceeds and delivers",
      forced.status === "delivered" && mockRequests.length === requestCountBefore + 1,
      JSON.stringify(forced),
    );

    console.log("\n[6] 200 response without gift_code is treated as unknown");
    mockMode = "missing_gift_code";
    const order5 = await makePaidOrder("gift-5@example.com");
    await queueFulfillment(order5);
    const unknown5 = await prisma.order.findUniqueOrThrow({
      where: { id: order5 },
      include: { purchaseAttempts: { orderBy: { createdAt: "desc" } } },
    });
    check(
      "missing gift_code does not deliver an empty order",
      unknown5.status === "pending_fulfillment" &&
        unknown5.purchaseAttempts[0]?.status === "unknown" &&
        (unknown5.purchaseAttempts[0]?.errorMessage ?? "").includes("gift_code"),
      JSON.stringify(unknown5.purchaseAttempts[0]),
    );

    console.log(`\nResult: ${passed}/${checks} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    await prisma.appSetting.deleteMany({ where: { key: "discord.purchase_token" } });
    if (savedRuntimeSettings) {
      await prisma.appSetting.upsert({
        where: { key: "shop.runtime_settings_v1" },
        update: { value: savedRuntimeSettings.value },
        create: { key: "shop.runtime_settings_v1", value: savedRuntimeSettings.value },
      });
    }
    await prisma.$disconnect();
    mockServer.close();
  }
}

main().catch((error) => {
  console.error("Gift-flow test crashed:", error);
  process.exitCode = 1;
});
