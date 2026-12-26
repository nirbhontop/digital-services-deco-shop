import type { NextRequest } from "next/server";
import type { OrderStatus, Prisma } from "@prisma/client";
import { jsonError, jsonOk, parseJsonBody, parseRouteParams } from "@/lib/api";
import { requireAdminSession } from "@/lib/auth";
import { HttpError } from "@/lib/http-error";
import { expireStaleOrders } from "@/lib/orders";
import { prisma } from "@/lib/prisma";
import {
  toAdminOrderDetail,
} from "@/lib/serializers";
import { runTransaction } from "@/lib/tx";
import {
  adminOrderIdParamsSchema,
  adminUpdateOrderSchema,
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

const REFUNDABLE_STATUSES: readonly OrderStatus[] = [
  "confirming",
  "paid",
  "pending_fulfillment",
  "delivered",
];

/**
 * GET /api/admin/orders/[id]
 * `id` may be the internal order id or the human order number.
 */
export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const auth = requireAdminSession(request);
  if (!auth.ok) return auth.response;

  const rawParams = await context.params;
  const params = parseRouteParams(rawParams, adminOrderIdParamsSchema);
  if (!params.ok) return params.response;

  try {
    await expireStaleOrders();
    const order = await prisma.order.findFirst({
      where: orderLookup(params.data.id),
      include: {
        item: true,
        logs: { orderBy: { createdAt: "asc" } },
        purchaseAttempts: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!order) {
      return jsonError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    return jsonOk({ order: toAdminOrderDetail(order) });
  } catch (error) {
    console.error("[api/admin/orders/[id]] read failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not load the order.");
  }
}

/**
 * PATCH /api/admin/orders/[id]
 * Body: { operatorNote?: string, status?: "refunded", note?: string }
 */
export async function PATCH(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const auth = requireAdminSession(request);
  if (!auth.ok) return auth.response;

  const rawParams = await context.params;
  const params = parseRouteParams(rawParams, adminOrderIdParamsSchema);
  if (!params.ok) return params.response;
  const parsed = await parseJsonBody(request, adminUpdateOrderSchema);
  if (!parsed.ok) return parsed.response;

  const { operatorNote, status, note } = parsed.data;

  try {
    await expireStaleOrders();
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

      const data: Prisma.OrderUpdateInput = {};
      const logs: Array<{ action: string; note: string | null }> = [];

      if (operatorNote !== undefined) {
        const trimmed = operatorNote.length > 0 ? operatorNote : null;
        data.operatorNote = trimmed;
        logs.push({
          action: "operator_note_updated",
          note: trimmed ?? "Operator note cleared.",
        });
      }

      if (status === "refunded") {
        if (order.status === "refunded") {
          throw new HttpError(
            409,
            "ORDER_ALREADY_REFUNDED",
            "Order is already refunded.",
          );
        }
        if (!REFUNDABLE_STATUSES.includes(order.status)) {
          throw new HttpError(
            409,
            "ORDER_NOT_REFUNDABLE",
            `Orders in status "${order.status}" cannot be marked refunded.`,
          );
        }
        data.status = "refunded";
        logs.push({
          action: "marked_refunded",
          note:
            note && note.length > 0
              ? note
              : "Marked refunded by operator.",
        });
      }

      await tx.order.update({ where: { id: order.id }, data });
      for (const log of logs) {
        await tx.fulfillmentLog.create({
          data: {
            orderId: order.id,
            action: log.action,
            actor: "admin",
            note: log.note,
          },
        });
      }
      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          item: true,
          logs: { orderBy: { createdAt: "asc" } },
          purchaseAttempts: { orderBy: { createdAt: "desc" } },
        },
      });
    });

    return jsonOk({ order: toAdminOrderDetail(updated) });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[api/admin/orders/[id]] update failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not update the order.");
  }
}
