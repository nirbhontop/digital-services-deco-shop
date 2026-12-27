import { encryptDeliveryPayload } from "../crypto";
import {
  sendDeliveryNotification,
  sendPaymentConfirmedNotification,
} from "../notifications";
import { prisma } from "../prisma";
import { runTransaction } from "../tx";
import type { FulfillmentAdapter, FulfillmentResult } from "./adapter";
import { getFulfillmentAdapter } from "./index";

export interface QueueOutcome {
  /** True when this call transitioned the order out of `paid`. */
  claimed: boolean;
  /** Latest order status after the adapter ran. */
  status: string | null;
}

async function runAdapterForOrder(
  orderId: string,
  adapter: FulfillmentAdapter,
  options: { allowUnknownOutcome?: boolean; notifyQueued: boolean },
): Promise<{ status: string | null }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { item: true },
  });
  if (!order) return { status: null };

  let result: FulfillmentResult;
  try {
    result = await adapter.fulfill({
      id: order.id,
      orderNumber: order.orderNumber,
      buyerEmail: order.buyerEmail,
      txid: order.txid,
      operatorNote: order.operatorNote,
      allowUnknownOutcome: options.allowUnknownOutcome,
      product: {
        id: order.item.skuId,
        slug: order.item.skuId,
        sku: order.item.skuId,
        name: order.item.name,
        category: order.item.category,
      },
    });
  } catch (error) {
    console.error(
      `[fulfillment] adapter "${adapter.name}" failed for ${order.orderNumber}`,
      error,
    );
    await prisma.fulfillmentLog.create({
      data: {
        orderId: order.id,
        action: "fulfillment_adapter_error",
        actor: `adapter:${adapter.name}`,
        note:
          error instanceof Error
            ? error.message.slice(0, 500)
            : "Adapter raised an unexpected error.",
      },
    });
    return { status: "pending_fulfillment" };
  }

  if (result.status === "delivered") {
    const encryptedPayload = result.payload
      ? encryptDeliveryPayload(result.payload)
      : null;
    await runTransaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: "delivered",
          deliveredAt: new Date(),
          ...(encryptedPayload ? { deliveryPayload: encryptedPayload } : {}),
        },
      });
      await tx.fulfillmentLog.create({
        data: {
          orderId: order.id,
          action: "adapter_delivered",
          actor: `adapter:${adapter.name}`,
          note: result.note ?? "Delivered by fulfillment adapter.",
        },
      });
    });
    await sendDeliveryNotification(order.id, result.payload ?? null);
    return { status: "delivered" };
  }

  await prisma.fulfillmentLog.create({
    data: {
      orderId: order.id,
      action: "fulfillment_queued",
      actor: `adapter:${adapter.name}`,
      note: result.note ?? "Queued for manual fulfillment.",
    },
  });
  if (options.notifyQueued) {
    await sendPaymentConfirmedNotification(order.id);
  }
  return { status: "pending_fulfillment" };
}

/**
 * Moves a `paid` order into fulfillment exactly once using an atomic
 * status claim (`paid` -> `pending_fulfillment`). Concurrent webhook retries or
 * worker sweeps observe count = 0 and do nothing. The MEmu worker adapter
 * leaves the order in `pending_fulfillment` for the RDP worker to claim.
 */
export async function queueFulfillment(orderId: string): Promise<QueueOutcome> {
  const adapter = await getFulfillmentAdapter();

  const claimed = await prisma.order.updateMany({
    where: { id: orderId, status: "paid" },
    data: { status: "pending_fulfillment" },
  });

  if (claimed.count === 0) {
    const current = await prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true },
    });
    return { claimed: false, status: current?.status ?? null };
  }

  const outcome = await runAdapterForOrder(orderId, adapter, {
    notifyQueued: true,
  });
  return { claimed: true, status: outcome.status };
}

/**
 * Operator-triggered retry for an order already sitting in
 * `pending_fulfillment` (for example after tuning the MEmu selectors or
 * confirming an issue on the emulator). Never re-credits payment and never
 * runs for orders that are not pending fulfillment. The
 * `fulfillment_retry_requested` log lets the worker ignore its local hold
 * cooldown for this order on the next heartbeat.
 */
export async function retryPendingFulfillment(
  orderId: string,
  options: { allowUnknownOutcome?: boolean } = {},
): Promise<{ status: string | null; ranAdapter: boolean }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true },
  });
  if (!order) return { status: null, ranAdapter: false };
  if (order.status !== "pending_fulfillment") {
    return { status: order.status, ranAdapter: false };
  }

  const adapter = await getFulfillmentAdapter();
  await prisma.fulfillmentLog.create({
    data: {
      orderId: order.id,
      action: "fulfillment_retry_requested",
      actor: "admin",
      note: `Operator retried automated fulfillment with adapter "${adapter.name}"${
        options.allowUnknownOutcome ? " (acknowledged previous unknown outcome)." : "."
      }`,
    },
  });
  const outcome = await runAdapterForOrder(order.id, adapter, {
    allowUnknownOutcome: options.allowUnknownOutcome,
    notifyQueued: false,
  });
  return { status: outcome.status, ranAdapter: true };
}
