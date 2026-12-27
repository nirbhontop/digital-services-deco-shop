import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { jsonError, jsonOk, parseJsonBody, parseRouteParams } from "@/lib/api";
import { requireAdminSession } from "@/lib/auth";
import { getFulfillmentAdapter } from "@/lib/fulfillment";
import { retryPendingFulfillment } from "@/lib/fulfillment/queue";
import { prisma } from "@/lib/prisma";
import { toAdminOrderDetail } from "@/lib/serializers";
import {
  adminOrderIdParamsSchema,
  adminRetryFulfillmentSchema,
} from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type RouteContext = { params: Promise<{ id: string }> };

function orderLookup(rawId: string): Prisma.OrderWhereInput {
  return {
    OR: [
      { id: rawId },
      { orderNumber: rawId },
      { orderNumber: rawId.toUpperCase() },
    ],
  };
}

/**
 * POST /api/admin/orders/[id]/retry
 *
 * Operator-triggered requeue of an order sitting in `pending_fulfillment`.
 * For the MEmu worker adapter this records a retry log (which clears the
 * worker's local hold cooldown for this order) and leaves it ready for the
 * next worker heartbeat. The payment is never re-credited here.
 */
export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const auth = requireAdminSession(request);
  if (!auth.ok) return auth.response;

  const rawParams = await context.params;
  const params = parseRouteParams(rawParams, adminOrderIdParamsSchema);
  if (!params.ok) return params.response;
  const parsed = await parseJsonBody(request, adminRetryFulfillmentSchema);
  if (!parsed.ok) return parsed.response;

  let adapterName: string;
  try {
    adapterName = (await getFulfillmentAdapter()).name;
  } catch (error) {
    console.error("[api/admin/orders/[id]/retry] adapter config invalid", error);
    return jsonError(
      503,
      "FULFILLMENT_NOT_CONFIGURED",
      "Fulfillment adapter configuration is invalid.",
    );
  }
  if (adapterName !== "memu_worker") {
    return jsonError(
      409,
      "AUTOMATED_FULFILLMENT_DISABLED",
      'Automated MEmu fulfillment is disabled. Set FULFILLMENT_ADAPTER="memu_worker" (or choose the MEmu worker in Admin → Settings).',
    );
  }

  try {
    const order = await prisma.order.findFirst({
      where: orderLookup(params.data.id),
      select: { id: true, status: true, orderNumber: true },
    });
    if (!order) {
      return jsonError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    if (order.status === "delivered") {
      return jsonError(
        409,
        "ORDER_ALREADY_DELIVERED",
        "Order is already delivered.",
      );
    }
    if (order.status !== "pending_fulfillment") {
      return jsonError(
        409,
        "ORDER_NOT_AWAITING_FULFILLMENT",
        `Only orders awaiting fulfillment can be requeued (current status: ${order.status}).`,
      );
    }

    const outcome = await retryPendingFulfillment(order.id, {
      allowUnknownOutcome: parsed.data.allowUnknownOutcome,
    });
    const updated = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        item: true,
        logs: { orderBy: { createdAt: "asc" } },
      },
    });
    return jsonOk({ order: toAdminOrderDetail(updated), outcome });
  } catch (error) {
    console.error("[api/admin/orders/[id]/retry] failed", error);
    return jsonError(
      500,
      "INTERNAL_ERROR",
      "Could not requeue the order for the MEmu worker.",
    );
  }
}
