import { formatOrbs, formatUsd } from "./pricing";
import type { PriceCurrency, ShopItemDTO } from "./types";

export const ITEM_SORTS = ["newest", "price_asc", "price_desc", "name"] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];

export const COLOR_FAMILIES = [
  { key: "purple", label: "Purple", hex: "#8B5CF6" },
  { key: "blue", label: "Blue", hex: "#3B82F6" },
  { key: "green", label: "Green", hex: "#22C55E" },
  { key: "brown", label: "Brown", hex: "#A16207" },
  { key: "orange", label: "Orange", hex: "#F97316" },
  { key: "red", label: "Red", hex: "#EF4444" },
  { key: "pink", label: "Pink", hex: "#EC4899" },
  { key: "white", label: "White", hex: "#F4F4F5" },
] as const;
export type ColorFamily = (typeof COLOR_FAMILIES)[number]["key"];

export interface ItemFilters {
  /** Legacy single-category filter (API-compatible). */
  category?: string | null;
  /** Multi-select categories used by the storefront filter sidebar. */
  categories?: readonly string[] | null;
  collection?: string | null;
  q?: string | null;
  /** Legacy numeric USD cents filter (API-compatible). */
  tier?: number | null;
  /** Currency-aware tier key from `price.tierKey` (UI). */
  tierKey?: string | null;
  /** Accent color family (see COLOR_FAMILIES). */
  color?: string | null;
  /** Show only discounted items. */
  onSale?: boolean;
  /** Show only new arrivals. */
  newOnly?: boolean;
  /** Restrict to a price currency (USD or ORBS). */
  currency?: PriceCurrency | null;
  /** Restrict to a specific set of SKUs (favorites). */
  skuIds?: readonly string[] | null;
  sort?: ItemSort;
}

function hexToHsl(raw: string): { h: number; s: number; l: number } | null {
  const hex = raw.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(hex)) return null;
  const full =
    hex.length === 3
      ? hex.split("").map((ch) => ch + ch).join("")
      : hex;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/** Buckets any accent hex into the 8 storefront filter swatches. */
export function colorFamilyForHex(raw: string): ColorFamily {
  const hsl = hexToHsl(raw);
  if (!hsl) return "blue";
  const { h, s, l } = hsl;
  if (l >= 0.86 || s <= 0.16) return "white";
  if (h >= 250 && h < 305) return "purple";
  if (h >= 305 && h < 345) return "pink";
  if (h >= 345 || h < 15) return "red";
  if (h >= 15 && h < 55) return l < 0.42 ? "brown" : "orange";
  if (h >= 55 && h < 85) return "orange";
  if (h >= 85 && h < 195) return "green";
  if (h >= 195 && h < 250) return "blue";
  return "blue";
}

export function colorFamilyForItem(
  item: Pick<ShopItemDTO, "accentColor">,
): ColorFamily {
  return colorFamilyForHex(item.accentColor);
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
  const categories = (filters.categories ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  const collection = filters.collection?.trim().toLowerCase() || null;
  const query = filters.q?.trim().toLowerCase() || "";
  const color = filters.color?.trim().toLowerCase() || null;
  const skuSet =
    filters.skuIds !== undefined && filters.skuIds !== null
      ? new Set(filters.skuIds)
      : null;
  const tier = typeof filters.tier === "number" && Number.isFinite(filters.tier)
    ? filters.tier
    : null;
  const tierKey = filters.tierKey?.trim() || null;

  const filtered = items.filter((item) => {
    if (category && item.category !== category) return false;
    if (categories.length > 0 && !categories.includes(item.category)) {
      return false;
    }
    if (collection && item.collection.toLowerCase() !== collection) return false;
    if (color && colorFamilyForItem(item) !== color) return false;
    if (filters.newOnly && !item.isNew) return false;
    if (filters.currency && item.price.currency !== filters.currency) return false;
    if (skuSet && !skuSet.has(item.skuId)) return false;
    if (filters.onSale) {
      const discounted =
        item.price.currency === "USD" &&
        item.price.officialCents > 0 &&
        item.price.amountCents > 0 &&
        item.price.amountCents < item.price.officialCents;
      if (!discounted) return false;
    }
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
