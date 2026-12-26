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
// The Discord purchase call can take several seconds on retry.
export const maxDuration = 60;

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
 * Operator-triggered retry of automated fulfillment for a paid order that is
 * sitting in `pending_fulfillment` (for example after completing Discord's
 * email authorization or 3DS confirmation). Body: { allowUnknownOutcome? }.
 * The payment is never re-credited here.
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
  if (adapterName !== "discord_gift") {
    return jsonError(
      409,
      "AUTOMATED_FULFILLMENT_DISABLED",
      'Automated Discord purchase is disabled. Set FULFILLMENT_ADAPTER="discord_gift" and configure the Discord account/payment source.',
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
        `Only orders awaiting fulfillment can retry the purchase (current status: ${order.status}).`,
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
        purchaseAttempts: { orderBy: { createdAt: "desc" } },
      },
    });
    return jsonOk({ order: toAdminOrderDetail(updated), outcome });
  } catch (error) {
    console.error("[api/admin/orders/[id]/retry] failed", error);
    return jsonError(
      500,
      "INTERNAL_ERROR",
      "Could not retry the automated purchase.",
    );
  }
}
