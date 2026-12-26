import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { jsonError, jsonOk, parseJsonBody, parseRouteParams } from "@/lib/api";
import { requireAdminSession } from "@/lib/auth";
import { encryptDeliveryPayload } from "@/lib/crypto";
import { HttpError } from "@/lib/http-error";
import { sendDeliveryNotification } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { toAdminOrderDetail } from "@/lib/serializers";
import { runTransaction } from "@/lib/tx";
import {
  adminDeliverOrderSchema,
  adminOrderIdParamsSchema,
} from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
 * POST /api/admin/orders/[id]/fulfill
 *
 * Operator delivery action. Body:
 *   { deliveryPayload?: string, operatorNote?: string }
 *
 * - Encrypts `deliveryPayload` before storing it and marks the order delivered.
 * - `deliveryPayload` is optional: omit it to deliver with ticket instructions.
 * - Writes a FulfillmentLog entry and dispatches the receipt notification.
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
  const parsed = await parseJsonBody(request, adminDeliverOrderSchema);
  if (!parsed.ok) return parsed.response;

  const { deliveryPayload, operatorNote } = parsed.data;

  try {
    const updated = await runTransaction(async (tx) => {
      const existing = await tx.order.findFirst({
        where: orderLookup(params.data.id),
        select: { id: true },
      });
      if (!existing) {
        throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
      }
      const order = await tx.order.findUnique({ where: { id: existing.id } });
      if (!order) {
        throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
      }

      if (order.status === "delivered") {
        throw new HttpError(
          409,
          "ORDER_ALREADY_DELIVERED",
          "Order is already marked delivered.",
        );
      }
      if (
        order.status !== "pending_fulfillment" &&
        order.status !== "paid"
      ) {
        throw new HttpError(
          409,
          "ORDER_NOT_FULFILLABLE",
          `Orders in status "${order.status}" cannot be delivered yet. Payment must be confirmed first.`,
        );
      }

      const encrypted = deliveryPayload
        ? encryptDeliveryPayload(deliveryPayload)
        : null;
      const data: Prisma.OrderUpdateInput = {
        status: "delivered",
        deliveredAt: new Date(),
      };
      if (encrypted) data.deliveryPayload = encrypted;
      if (operatorNote !== undefined) {
        data.operatorNote = operatorNote.length > 0 ? operatorNote : null;
      }

      await tx.order.update({ where: { id: order.id }, data });

      const logNote =
        operatorNote && operatorNote.length > 0
          ? operatorNote
          : deliveryPayload
            ? "Delivery payload provided from operator console."
            : "Marked delivered without a payload (ticket instructions).";
      await tx.fulfillmentLog.create({
        data: {
          orderId: order.id,
          action: "manual_delivery",
          actor: "admin",
          note: logNote,
        },
      });

      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          item: true,
          logs: { orderBy: { createdAt: "asc" } },
          purchaseAttempts: { orderBy: { createdAt: "desc" } },
        },
      });
    });

    await sendDeliveryNotification(updated.id, deliveryPayload ?? null);
    return jsonOk({ order: toAdminOrderDetail(updated) });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[api/admin/orders/[id]/fulfill] failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not deliver the order.");
  }
}
