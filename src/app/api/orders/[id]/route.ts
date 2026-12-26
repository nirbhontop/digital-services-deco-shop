import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseRouteParams } from "@/lib/api";
import { expireStaleOrders } from "@/lib/orders";
import { maybeRunLiveWatcher } from "@/lib/payment/live-watcher";
import { prisma } from "@/lib/prisma";
import { toPublicOrderDTO } from "@/lib/serializers";
import { orderIdParamsSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/orders/[id]
 *
 * Public, unguessable order status used by `/order/[id]` polling.
 * Expired quotes are swept before the order is read. For live LTC orders
 * still awaiting payment/confirmations, polling opportunistically triggers a
 * throttled wallet watcher pass so payments progress even without the worker.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const rawParams = await context.params;
  const params = parseRouteParams(rawParams, orderIdParamsSchema);
  if (!params.ok) return params.response;

  try {
    await expireStaleOrders();
    let order = await prisma.order.findUnique({
      where: { id: params.data.id },
      include: { item: true },
    });
    if (!order) {
      return jsonError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    if (
      order.paymentMode === "live" &&
      (order.status === "pending_payment" ||
        order.status === "confirming" ||
        order.status === "expired")
    ) {
      await maybeRunLiveWatcher();
      order = await prisma.order.findUnique({
        where: { id: order.id },
        include: { item: true },
      });
      if (!order) {
        return jsonError(404, "ORDER_NOT_FOUND", "Order not found.");
      }
    }
    return jsonOk({ order: toPublicOrderDTO(order) });
  } catch (error) {
    console.error("[api/orders/[id]] read failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not load the order.");
  }
}
