import { getStorefrontSnapshot } from "@/lib/catalog";
import { errorResponse, jsonResponse } from "@/lib/api";
import { filterAndSortItems, isItemSort, type ItemSort } from "@/lib/catalog-query";
import { SHOP_CATEGORIES, normalizeCategory, type ShopCategory } from "@/lib/constants";
import type { ItemsResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/items
 *
 * Optional query parameters:
 *   category   Canonical category or alias (case-insensitive)
 *   collection Theme / collection name (case-insensitive)
 *   q          Search by item name or SKU
 *   tier       Resolved custom price in integer cents (e.g. 250)
 *   sort       newest | price_asc | price_desc | name
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const { searchParams } = new URL(request.url);

    const categoryParam = searchParams.get("category")?.trim() ?? "";
    let category: ShopCategory | undefined;
    if (categoryParam && categoryParam.toLowerCase() !== "all") {
      const normalized = normalizeCategory(categoryParam);
      if (!normalized) {
        return errorResponse(400, "Invalid category filter.", {
          details: {
            category: `Use one of: ${SHOP_CATEGORIES.join(", ")}`,
          },
        });
      }
      category = normalized;
    }

    const tierParam = searchParams.get("tier")?.trim() ?? "";
    let tier: number | undefined;
    if (tierParam && tierParam.toLowerCase() !== "all") {
      if (!/^\d+$/.test(tierParam)) {
        return errorResponse(400, "Invalid tier filter.", {
          details: { tier: "Expected a non-negative integer amount in cents." },
        });
      }
      tier = Number(tierParam);
      if (!Number.isSafeInteger(tier)) {
        return errorResponse(400, "Invalid tier filter.", {
          details: { tier: "Amount is out of range." },
        });
      }
    }

    const sortParam = searchParams.get("sort")?.trim().toLowerCase() ?? "";
    let sort: ItemSort | undefined;
    if (sortParam && sortParam !== "default") {
      if (!isItemSort(sortParam)) {
        return errorResponse(400, "Invalid sort option.", {
          details: {
            sort: "Use one of: newest, price_asc, price_desc, name",
          },
        });
      }
      sort = sortParam;
    }

    const snapshot = await getStorefrontSnapshot();
    const items = filterAndSortItems(snapshot.items, {
      category: category ?? null,
      collection: searchParams.get("collection") ?? searchParams.get("theme"),
      q: searchParams.get("q") ?? searchParams.get("search"),
      tier: tier ?? null,
      sort,
    });

    const body: ItemsResponse = {
      items,
      count: items.length,
      generatedAt: snapshot.generatedAt,
    };
    return jsonResponse(body);
  } catch (error) {
    console.error("[api/items] failed to load catalogue", error);
    return errorResponse(500, "Could not load the catalogue.");
  }
}
