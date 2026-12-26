import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import {
  PaymentProcessingError,
  processLtcWebhook,
} from "@/lib/payment/processor";
import { prisma } from "@/lib/prisma";
import { simulatePaymentSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/dev/simulate
 *
 * Sandbox-only helper behind the order page's "Sandbox tools" panel. It feeds
 * a deterministic mock transaction through the same processor as the real
 * webhook. Only orders created on the sandbox payment rail are accepted;
 * live-mode orders return 404.
 *
 * Body: { orderId, mode: "detect" | "confirm" }
 * - detect  -> confirmations just below the threshold (enters `confirming`)
 * - confirm -> confirmations at the threshold (enters paid/fulfillment)
 */
export async function POST(request: NextRequest): Promise<Response> {
  const parsed = await parseJsonBody(request, simulatePaymentSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const order = await prisma.order.findUnique({
      where: { id: parsed.data.orderId },
    });
    if (!order) {
      return jsonError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    if (order.paymentMode !== "sandbox") {
      return jsonError(
        404,
        "NOT_FOUND",
        "Sandbox simulation is only available for sandbox orders.",
      );
    }
    if (
      order.status !== "pending_payment" &&
      order.status !== "confirming" &&
      order.status !== "expired"
    ) {
      return jsonError(
        409,
        "ORDER_NOT_AWAITING_PAYMENT",
        `Order is already ${order.status}; payment simulation is no longer available.`,
      );
    }

    const txid = createHash("sha256")
      .update(`deco-sandbox-settlement:${order.id}`, "utf8")
      .digest("hex");
    const confirmations =
      parsed.data.mode === "detect"
        ? Math.max(0, order.requiredConfirmations - 1)
        : order.requiredConfirmations;

    const result = await processLtcWebhook({
      txid,
      toAddress: order.ltcAddress,
      amountLtc: order.expectedLtcAmount.toFixed(8),
      confirmations,
      eventId: `sandbox:${parsed.data.mode}:${order.id}`,
    });
    return jsonOk({ ok: true, ...result });
  } catch (error) {
    if (error instanceof PaymentProcessingError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[dev/simulate] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not simulate the payment.");
  }
}
