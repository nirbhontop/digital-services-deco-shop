import { formatOrbs, formatUsd } from "./pricing";
import type { PriceCurrency, ShopItemDTO } from "./types";

export const ITEM_SORTS = ["newest", "price_asc", "price_desc", "name"] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];

export interface ItemFilters {
  category?: string | null;
  collection?: string | null;
  q?: string | null;
  /** Legacy numeric USD cents filter (API-compatible). */
  tier?: number | null;
  /** Currency-aware tier key from `price.tierKey` (UI). */
  tierKey?: string | null;
  sort?: ItemSort;
}

export interface PriceTierOption {
  key: string;
  label: string;
  currency: PriceCurrency;
}

export function isItemSort(value: unknown): value is ItemSort {
  return (
    typeof value === "string" &&
    (ITEM_SORTS as readonly string[]).includes(value)
  );
}

export function filterAndSortItems(
  items: readonly ShopItemDTO[],
  filters: ItemFilters,
): ShopItemDTO[] {
  const category = filters.category?.trim() || null;
  const collection = filters.collection?.trim().toLowerCase() || null;
  const query = filters.q?.trim().toLowerCase() || "";
  const tier = typeof filters.tier === "number" && Number.isFinite(filters.tier)
    ? filters.tier
    : null;
  const tierKey = filters.tierKey?.trim() || null;

  const filtered = items.filter((item) => {
    if (category && item.category !== category) return false;
    if (collection && item.collection.toLowerCase() !== collection) return false;
    if (tierKey !== null) {
      if (item.price.tierKey !== tierKey) return false;
    } else if (tier !== null) {
      if (
        item.price.currency !== "USD" ||
        item.price.amountCents !== tier
      ) {
        return false;
      }
    }
    if (query) {
      const haystack = `${item.name} ${item.skuId}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  switch (filters.sort ?? "newest") {
    case "price_asc":
      sorted.sort(
        (a, b) => comparePrice(a, b) || a.name.localeCompare(b.name),
      );
      break;
    case "price_desc":
      sorted.sort(
        (a, b) => comparePrice(b, a) || a.name.localeCompare(b.name),
      );
      break;
    case "name":
      sorted.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case "newest":
    default:
      sorted.sort(
        (a, b) =>
          new Date(b.lastSyncedAt).getTime() -
            new Date(a.lastSyncedAt).getTime() ||
          a.name.localeCompare(b.name),
      );
      break;
  }
  return sorted;
}

/** USD prices sort before Orb prices; within a currency sort numerically. */
function comparePrice(a: ShopItemDTO, b: ShopItemDTO): number {
  const aOrb = a.price.currency === "ORBS";
  const bOrb = b.price.currency === "ORBS";
  if (aOrb !== bOrb) return aOrb ? 1 : -1;
  if (aOrb) {
    return (a.price.orbAmount ?? 0) - (b.price.orbAmount ?? 0);
  }
  return a.price.amountCents - b.price.amountCents;
}

export function uniqueCollections(items: readonly ShopItemDTO[]): string[] {
  const seen = new Map<string, string>();
  for (const item of items) {
    const key = item.collection.toLowerCase();
    if (!seen.has(key)) seen.set(key, item.collection);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export function uniquePriceTiers(items: readonly ShopItemDTO[]): number[] {
  return [
    ...new Set(
      items
        .filter((item) => item.price.currency === "USD")
        .map((item) => item.price.amountCents),
    ),
  ].sort((a, b) => a - b);
}

/** Dropdown options for every resolved price, separating USD from Orbs. */
export function uniquePriceTierOptions(
  items: readonly ShopItemDTO[],
): PriceTierOption[] {
  const usd = new Map<string, PriceTierOption>();
  const orbs = new Map<string, PriceTierOption>();
  for (const item of items) {
    const key = item.price.tierKey;
    if (item.price.currency === "ORBS") {
      if (!orbs.has(key)) {
        orbs.set(key, {
          key,
          label: formatOrbs(item.price.orbAmount ?? 0),
          currency: "ORBS",
        });
      }
    } else if (!usd.has(key)) {
      usd.set(key, {
        key,
        label: formatUsd(item.price.amountCents),
        currency: "USD",
      });
    }
  }
  const sortByKey = (map: Map<string, PriceTierOption>, prefix: string) =>
    [...map.values()].sort(
      (a, b) =>
        Number(a.key.slice(prefix.length)) - Number(b.key.slice(prefix.length)),
    );
  return [
    ...sortByKey(usd, "usd:"),
    ...sortByKey(orbs, "orbs:"),
  ];
}
