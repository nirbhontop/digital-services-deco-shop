import { prisma } from "@/lib/prisma";
import { errorResponse, jsonResponse, readJsonObject } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { buildRuleMap, serializeShopItem } from "@/lib/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CENTS = 100_000_000; // $1,000,000.00

interface RouteContext {
  params: Promise<{ skuId: string }>;
}

async function resolveSkuId(
  context: RouteContext,
): Promise<{ ok: true; skuId: string } | { ok: false; response: Response }> {
  let skuId: string;
  try {
    const params = await context.params;
    skuId = decodeURIComponent(params.skuId).trim();
  } catch {
    return { ok: false, response: errorResponse(400, "Invalid SKU identifier.") };
  }
  if (!skuId) {
    return { ok: false, response: errorResponse(400, "SKU identifier is required.") };
  }
  return { ok: true, skuId };
}

/**
 * GET /api/admin/items/[skuId]
 * Auth: admin session cookie (console) or x-admin-api-key: <ADMIN_API_KEY>.
 * Header: x-admin-api-key: <ADMIN_API_KEY>
 * Returns one item, including hidden ones, with its resolved price.
 */
export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, {
      code: auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
    });
  }

  const resolved = await resolveSkuId(context);
  if (!resolved.ok) return resolved.response;

  try {
    const [existing, rules] = await Promise.all([
      prisma.shopItem.findUnique({ where: { skuId: resolved.skuId } }),
      prisma.priceRule.findMany(),
    ]);
    if (!existing) {
      return errorResponse(404, "Item not found.", {
        details: { skuId: resolved.skuId },
      });
    }
    return jsonResponse({ item: serializeShopItem(existing, buildRuleMap(rules)) });
  } catch (error) {
    console.error("[admin/items] read failed", error);
    return errorResponse(500, "Could not load the item.");
  }
}

/**
 * PATCH /api/admin/items/[skuId]
 * Header: x-admin-api-key: <ADMIN_API_KEY>
 * Body:   { customPriceOverrideCents?: number | null, isHidden?: boolean }
 *
 * - customPriceOverrideCents: integer cents to set, null to clear.
 * - isHidden: true to remove from the storefront, false to restore.
 */
export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, {
      code: auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
    });
  }

  const resolved = await resolveSkuId(context);
  if (!resolved.ok) return resolved.response;
  const { skuId } = resolved;

  const body = await readJsonObject(request);
  if (!body) {
    return errorResponse(400, "Request body must be a JSON object.");
  }

  const details: Record<string, string> = {};
  const data: {
    customPriceOverrideCents?: number | null;
    isHidden?: boolean;
  } = {};

  if ("customPriceOverrideCents" in body) {
    const override = body.customPriceOverrideCents;
    if (override === null) {
      data.customPriceOverrideCents = null;
    } else if (
      typeof override === "number" &&
      Number.isSafeInteger(override) &&
      override >= 0 &&
      override <= MAX_CENTS
    ) {
      data.customPriceOverrideCents = override;
    } else {
      details.customPriceOverrideCents =
        "Must be a non-negative integer amount in cents, or null to clear the override.";
    }
  }

  if ("isHidden" in body) {
    if (typeof body.isHidden === "boolean") {
      data.isHidden = body.isHidden;
    } else {
      details.isHidden = "Must be a boolean.";
    }
  }

  if (Object.keys(details).length > 0) {
    return errorResponse(400, "Invalid item update payload.", { details });
  }
  if (Object.keys(data).length === 0) {
    return errorResponse(
      400,
      "Provide customPriceOverrideCents and/or isHidden.",
    );
  }

  try {
    const existing = await prisma.shopItem.findUnique({ where: { skuId } });
    if (!existing) {
      return errorResponse(404, "Item not found.", {
        details: { skuId },
      });
    }

    const [updated, rules] = await Promise.all([
      prisma.shopItem.update({ where: { skuId }, data }),
      prisma.priceRule.findMany(),
    ]);
    const item = serializeShopItem(updated, buildRuleMap(rules));
    return jsonResponse({ item });
  } catch (error) {
    console.error("[admin/items] update failed", error);
    return errorResponse(500, "Could not update the item.");
  }
}
