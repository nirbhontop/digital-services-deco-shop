import { prisma } from "./prisma";
import {
  buildRuleMap,
  serializePriceRule,
  serializeShopItem,
  type RuleMap,
} from "./pricing";
import type { PriceRuleDTO, ShopItemDTO } from "./types";

export interface CatalogSnapshot {
  items: ShopItemDTO[];
  rules: PriceRuleDTO[];
  generatedAt: string;
}

async function getRuleMap(): Promise<RuleMap> {
  const rules = await prisma.priceRule.findMany({
    orderBy: { officialPriceCents: "asc" },
  });
  return buildRuleMap(rules);
}

/**
 * Storefront snapshot: visible items only, with prices already resolved.
 * Used by both the server-rendered page and GET /api/items.
 */
export async function getStorefrontSnapshot(
  options: { includeHidden?: boolean; now?: Date } = {},
): Promise<CatalogSnapshot> {
  const now = options.now ?? new Date();
  const [items, rules] = await Promise.all([
    prisma.shopItem.findMany({
      where: options.includeHidden ? undefined : { isHidden: false },
      orderBy: [{ lastSyncedAt: "desc" }, { name: "asc" }],
    }),
    prisma.priceRule.findMany({ orderBy: { officialPriceCents: "asc" } }),
  ]);

  const ruleMap = buildRuleMap(rules);
  return {
    items: items.map((item) => serializeShopItem(item, ruleMap, now)),
    rules: rules.map(serializePriceRule),
    generatedAt: now.toISOString(),
  };
}

export async function getShopItemBySku(
  skuId: string,
  now: Date = new Date(),
): Promise<ShopItemDTO | null> {
  const item = await prisma.shopItem.findUnique({ where: { skuId } });
  if (!item) return null;
  const ruleMap = await getRuleMap();
  return serializeShopItem(item, ruleMap, now);
}

export async function getAdminPriceRules(): Promise<PriceRuleDTO[]> {
  const rules = await prisma.priceRule.findMany({
    orderBy: { officialPriceCents: "asc" },
  });
  return rules.map(serializePriceRule);
}
