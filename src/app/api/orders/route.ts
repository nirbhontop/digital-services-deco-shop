import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api";
import { OrderError, createOrder } from "@/lib/orders";
import { toPublicOrderDTO } from "@/lib/serializers";
import { createOrderSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/orders
 *
 * Creates an order for one collectible with a locked 15-minute (configurable)
 * LTC quote and a unique deposit address. Body: { skuId, buyerEmail }.
 * The price is resolved exactly like the storefront (override → tier rule →
 * official) at the moment the order is created.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const parsed = await parseJsonBody(request, createOrderSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const order = await createOrder(parsed.data);
    return jsonOk({ order: toPublicOrderDTO(order) }, 201);
  } catch (error) {
    if (error instanceof OrderError) {
      return jsonError(error.status, error.code, error.message);
    }
    console.error("[api/orders] create failed", error);
    return jsonError(
      500,
      "INTERNAL_ERROR",
      "Could not create the order. Please try again.",
    );
  }
}
