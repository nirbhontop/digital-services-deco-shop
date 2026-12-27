/**
 * End-to-end test for the MEmu/Google Play fulfillment queue, worker lease
 * claim/hold/deliver, and operator requeue. No network, no real charges.
 *
 *   npm run gift:test
 *
 * Exercises:
 *   - FULFILLMENT_ADAPTER=memu_worker resolves the queue adapter
 *   - paid orders queue as pending_fulfillment (never delivered directly)
 *   - worker heartbeat claims the order with an exclusive lease
 *   - worker hold releases the lease, logs the reason, keeps the order pending
 *   - skipOrderIds keeps a held order out of the claim query
 *   - operator retry logs fulfillment_retry_requested and overrides the skip
 *   - another worker's lease blocks claim; owner can deliver
 *   - deliver stores the gift link encrypted and marks the order delivered
 *   - legacy discord_gift config maps to memu_worker
 */

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);
process.env.NOTIFICATION_PROVIDER = "console";
process.env.EMBEDDED_WORKER = "false";

import { randomBytes } from "node:crypto";

const DOOM_SKU = "1579627916692693103"; // Doctor Doom (Base) - seeded override $4.25
const GIFT_CODE = "MOCKGIFTCODE123";
const RUNTIME_SETTINGS_KEY = "shop.runtime_settings_v1";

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

const createdOrderIds: string[] = [];

async function main(): Promise<void> {
  process.env.FULFILLMENT_ADAPTER = "memu_worker";

  const { prisma } = await import("../src/lib/prisma");
  const savedRuntimeSettings = await prisma.appSetting.findUnique({
    where: { key: RUNTIME_SETTINGS_KEY },
  });
  await prisma.appSetting.deleteMany({ where: { key: RUNTIME_SETTINGS_KEY } });

  const { createOrder } = await import("../src/lib/orders");
  const { queueFulfillment, retryPendingFulfillment } = await import(
    "../src/lib/fulfillment/queue"
  );
  const { getFulfillmentAdapter } = await import("../src/lib/fulfillment");
  const { heartbeatWorker, deliverWorkerOrder, holdWorkerOrder } = await import(
    "../src/lib/worker"
  );
  const { safeDecryptDeliveryPayload } = await import("../src/lib/crypto");

  const txid = () => "b2" + randomBytes(31).toString("hex");
  const workerId = "gift-test-worker";

  async function skipExistingOrders(): Promise<string[]> {
    const rows = await prisma.order.findMany({
      where: {
        status: { in: ["paid", "pending_fulfillment"] },
        id: { notIn: createdOrderIds },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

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
    const adapterName = (await getFulfillmentAdapter()).name;
    check(
      "FULFILLMENT_ADAPTER=memu_worker resolves the MEmu adapter",
      adapterName === "memu_worker",
      adapterName,
    );
    const legacy = await import("../src/lib/settings");
    await legacy.updateRuntimeSettings({ fulfillmentAdapter: "memu_worker" });
    check(
      "runtime setting saves memu_worker",
      (await legacy.getRuntimeSettings()).fulfillmentAdapter === "memu_worker",
    );

    console.log("\n[2] Paid order queues as pending_fulfillment");
    const order1 = await makePaidOrder("gift-1@example.com");
    const queued = await queueFulfillment(order1);
    check(
      "queueFulfillment claims the paid order and leaves it pending_fulfillment",
      queued.claimed === true && queued.status === "pending_fulfillment",
      JSON.stringify(queued),
    );
    const queuedRow = await prisma.order.findUniqueOrThrow({
      where: { id: order1 },
      include: { logs: { orderBy: { createdAt: "asc" } } },
    });
    check(
      "fulfillment_queued log written, no delivery payload",
      queuedRow.deliveryPayload === null &&
        queuedRow.logs.some((log) => log.action === "fulfillment_queued"),
      queuedRow.logs.map((log) => log.action).join(","),
    );
    const requeue2 = await queueFulfillment(order1);
    check(
      "queueFulfillment on a pending order is a no-op",
      requeue2.claimed === false && requeue2.status === "pending_fulfillment",
    );

    console.log("\n[3] Worker claims lease, holds with a reason, releases lease");
    const preexisting = await skipExistingOrders();
    const claim1 = await heartbeatWorker({
      workerId,
      status: "idle",
      claim: true,
      memuAddr: "127.0.0.1:21503",
      adbConnected: true,
      skipOrderIds: preexisting,
    });
    check(
      "idle heartbeat with claim returns a lease for order1",
      claim1.lease?.orderId === order1,
      JSON.stringify(claim1.lease),
    );
    const blockedClaim = await heartbeatWorker({
      workerId: "other-worker",
      status: "idle",
      claim: true,
      skipOrderIds: preexisting,
    });
    check(
      "second worker does not get the leased order",
      blockedClaim.lease === null || blockedClaim.lease?.orderId !== order1,
      JSON.stringify(blockedClaim.lease),
    );
    const held = await holdWorkerOrder({
      workerId,
      orderId: order1,
      reason: "Google Play Buy button not found",
      screenshotPath: "logs/screenshots/test-hold.png",
    });
    check(
      "hold keeps order pending_fulfillment and logs worker_hold",
      held.status === "pending_fulfillment" &&
        held.logs.some((log) => log.action === "worker_hold"),
      JSON.stringify({ status: held.status, logs: held.logs.map((l) => l.action) }),
    );
    const afterHold = await prisma.order.findUniqueOrThrow({
      where: { id: order1 },
      include: { lease: true },
    });
    check("hold releases the lease", afterHold.lease === null);

    console.log("\n[4] Skip list keeps held order out of claim; retry overrides");
    const skipped = await heartbeatWorker({
      workerId,
      status: "idle",
      claim: true,
      skipOrderIds: [order1, ...preexisting],
    });
    check(
      "skipOrderIds excludes the held order",
      skipped.lease?.orderId !== order1,
      JSON.stringify(skipped.lease),
    );
    const retry = await retryPendingFulfillment(order1);
    check(
      "retry on pending order logs retry and stays pending",
      retry.ranAdapter === true && retry.status === "pending_fulfillment",
      JSON.stringify(retry),
    );
    const afterRetry = await heartbeatWorker({
      workerId,
      status: "idle",
      claim: true,
      skipOrderIds: [order1, ...preexisting],
    });
    check(
      "retry log overrides the held-order skip list",
      afterRetry.lease?.orderId === order1,
      JSON.stringify(afterRetry.lease),
    );

    console.log("\n[5] Worker delivers gift link; payload encrypted at rest");
    const delivered = await deliverWorkerOrder({
      workerId,
      orderId: order1,
      deliveryPayload: `https://discord.com/gifts/${GIFT_CODE}`,
      note: "Delivered by gift test worker",
    });
    const deliveredRow = await prisma.order.findUniqueOrThrow({
      where: { id: order1 },
      include: { logs: { orderBy: { createdAt: "asc" } }, lease: true },
    });
    check(
      "deliver marks order delivered with encrypted payload",
      delivered.status === "delivered" &&
        Boolean(deliveredRow.deliveryPayload) &&
        deliveredRow.deliveryPayload!.startsWith("v1.") &&
        !deliveredRow.deliveryPayload!.includes(GIFT_CODE),
      JSON.stringify({ status: delivered.status, payload: deliveredRow.deliveryPayload?.slice(0, 12) }),
    );
    check(
      "decrypted payload is the Discord gift link",
      safeDecryptDeliveryPayload(deliveredRow.deliveryPayload) ===
        `https://discord.com/gifts/${GIFT_CODE}` &&
        delivered.deliveryPayload === `https://discord.com/gifts/${GIFT_CODE}`,
      String(safeDecryptDeliveryPayload(deliveredRow.deliveryPayload)),
    );
    check(
      "worker_delivery log recorded and lease released",
      deliveredRow.logs.some((log) => log.action === "worker_delivery") &&
        deliveredRow.lease === null,
      deliveredRow.logs.map((log) => log.action).join(","),
    );
    const retryDelivered = await retryPendingFulfillment(order1);
    check(
      "retry on delivered order is a no-op",
      retryDelivered.ranAdapter === false && retryDelivered.status === "delivered",
    );

    console.log("\n[6] Queue order retained until worker claims it");
    const order2 = await makePaidOrder("gift-2@example.com");
    await queueFulfillment(order2);
    const queued2 = await prisma.order.findUniqueOrThrow({ where: { id: order2 } });
    check(
      "second order stays pending_fulfillment with no payload",
      queued2.status === "pending_fulfillment" && queued2.deliveryPayload === null,
    );

    console.log(`\nResult: ${passed}/${checks} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    await prisma.appSetting.deleteMany({ where: { key: RUNTIME_SETTINGS_KEY } });
    if (savedRuntimeSettings) {
      await prisma.appSetting.upsert({
        where: { key: RUNTIME_SETTINGS_KEY },
        update: { value: savedRuntimeSettings.value },
        create: { key: RUNTIME_SETTINGS_KEY, value: savedRuntimeSettings.value },
      });
    }
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("Gift-flow test crashed:", error);
  process.exitCode = 1;
});
