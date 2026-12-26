import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { jsonError, jsonOk, parseSearchParams } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { getFulfillmentAdapterName } from "@/lib/fulfillment";
import { expireStaleOrders } from "@/lib/orders";
import { ORDER_STATUSES, type OrderStatusValue } from "@/lib/order-status";
import { prisma } from "@/lib/prisma";
import { toAdminOrderSummary } from "@/lib/serializers";
import type { StatusCounts } from "@/lib/types";
import { adminOrdersQuerySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/orders
 * Query: status (all | OrderStatus), q (order number, email, txid, SKU,
 * product name/slug), limit (1–100). Accepts an admin session cookie or
 * Bearer / x-admin-api-key ADMIN_API_KEY (worker fleet polling).
 */
export async function GET(request: NextRequest): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return jsonError(auth.status, "UNAUTHORIZED", auth.error);
  }

  const parsed = parseSearchParams(
    request.nextUrl.searchParams,
    adminOrdersQuerySchema,
  );
  if (!parsed.ok) return parsed.response;

  try {
    await expireStaleOrders();

    const { status, q, limit } = parsed.data;
    const where: Prisma.OrderWhereInput = {};
    if (status !== "all") where.status = status;
    if (q && q.length > 0) {
      where.OR = [
        { orderNumber: { contains: q } },
        { buyerEmail: { contains: q } },
        { txid: { contains: q } },
        { itemSku: { contains: q } },
        { item: { name: { contains: q } } },
        { item: { collection: { contains: q } } },
        { item: { category: { contains: q } } },
      ];
    }

    const [orders, grouped] = await Promise.all([
      prisma.order.findMany({
        where,
        include: { item: true },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      prisma.order.groupBy({ by: ["status"], _count: { _all: true } }),
    ]);

    const counts: StatusCounts = {
      pending_payment: 0,
      confirming: 0,
      paid: 0,
      pending_fulfillment: 0,
      delivered: 0,
      expired: 0,
      refunded: 0,
      total: 0,
    };
    for (const group of grouped) {
      if (!ORDER_STATUSES.includes(group.status as OrderStatusValue)) continue;
      const key = group.status as OrderStatusValue;
      counts[key] = group._count._all;
      counts.total += group._count._all;
    }

    const adapterName = await getFulfillmentAdapterName();
    return jsonOk({
      orders: orders.map(toAdminOrderSummary),
      counts,
      fulfillment: { adapter: adapterName },
    });
  } catch (error) {
    console.error("[api/admin/orders] list failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not load orders.");
  }
}
