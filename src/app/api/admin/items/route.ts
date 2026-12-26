import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { jsonError, jsonOk, parseSearchParams } from "@/lib/api";
import { verifyAdminAccess } from "@/lib/auth";
import { buildRuleMap, serializeShopItem } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { adminItemsQuerySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/items
 *
 * Operator price/catalog management list. Includes hidden items and the
 * resolved storefront price (`override` → tier rule → official).
 *
 * Auth: admin session cookie (console) or ADMIN_API_KEY header/bearer.
 * Query: q, category, filter=all|overrides|hidden, limit (1–100), offset.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const auth = verifyAdminAccess(request);
  if (!auth.ok) {
    return jsonError(
      auth.status,
      auth.status === 401 ? "UNAUTHORIZED" : "ADMIN_NOT_CONFIGURED",
      auth.error,
    );
  }

  const parsed = parseSearchParams(
    request.nextUrl.searchParams,
    adminItemsQuerySchema,
  );
  if (!parsed.ok) return parsed.response;

  const { q, category, filter, limit, offset } = parsed.data;

  try {
    const where: Prisma.ShopItemWhereInput = {};
    if (category && category !== "ALL") where.category = category;
    if (filter === "hidden") where.isHidden = true;
    if (filter === "overrides") where.customPriceOverrideCents = { not: null };
    if (q && q.length > 0) {
      where.OR = [
        { name: { contains: q } },
        { skuId: { contains: q } },
        { collection: { contains: q } },
        { description: { contains: q } },
      ];
    }

    const [items, total, rules] = await Promise.all([
      prisma.shopItem.findMany({
        where,
        orderBy: [{ name: "asc" }],
        take: limit,
        skip: offset,
      }),
      prisma.shopItem.count({ where }),
      prisma.priceRule.findMany(),
    ]);
    const ruleMap = buildRuleMap(rules);

    return jsonOk({
      items: items.map((item) => serializeShopItem(item, ruleMap)),
      total,
      limit,
      offset,
    });
  } catch (error) {
    console.error("[api/admin/items] list failed", error);
    return jsonError(500, "INTERNAL_ERROR", "Could not load the catalogue.");
  }
}
