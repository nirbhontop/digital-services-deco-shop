import {
  CATEGORY_LABELS,
  CATEGORY_META,
  NEW_WINDOW_DAYS,
  isShopCategory,
  type ShopCategory,
} from "./constants";
import type {
  AnimatedAssetKind,
  BundleItemDTO,
  BundlePieceRole,
  FrameConfig,
  FrameLayerAnchor,
  FrameLayerConfig,
  FrameLayerOrder,
  FrameLayerType,
  PriceRuleDTO,
  PriceRuleInput,
  ResolvedPrice,
  ShopItemDTO,
} from "./types";

const USD_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const ORB_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

export const NEW_WINDOW_MS = NEW_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export function formatUsd(cents: number): string {
  return USD_FORMATTER.format(cents / 100);
}

/** Formats Discord Orbs, e.g. 3500 -> "3,500 Orbs". */
export function formatOrbs(orbs: number): string {
  const rounded = Math.round(orbs);
  return `${ORB_FORMATTER.format(rounded)} ${rounded === 1 ? "Orb" : "Orbs"}`;
}

export function priceTierKey(
  price: Pick<ResolvedPrice, "currency" | "amountCents" | "orbAmount">,
): string {
  return price.currency === "ORBS"
    ? `orbs:${price.orbAmount ?? 0}`
    : `usd:${price.amountCents}`;
}

export function cleanLabel(label: string | null | undefined): string | null {
  if (typeof label !== "string") return null;
  const trimmed = label.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Rules may carry a custom display label (for example "NPR 350").
 * Without a label the custom cents are formatted as USD.
 */
export function formatCustomPrice(cents: number, label?: string | null): string {
  return cleanLabel(label) ?? formatUsd(cents);
}

export function resolvePrice(
  item: Pick<
    ShopItemRowLike,
    "officialPriceCents" | "officialOrbPrice" | "customPriceOverrideCents"
  >,
  rule: PriceRuleInput | undefined,
): ResolvedPrice {
  const officialOrbAmount =
    typeof item.officialOrbPrice === "number" &&
    Number.isFinite(item.officialOrbPrice) &&
    item.officialOrbPrice > 0
      ? Math.round(item.officialOrbPrice)
      : null;

  // Orb-only products have no USD price; their price is always in Orbs.
  if (
    item.officialPriceCents <= 0 &&
    officialOrbAmount !== null &&
    officialOrbAmount > 0
  ) {
    const display = formatOrbs(officialOrbAmount);
    return {
      currency: "ORBS",
      officialCents: 0,
      officialOrbAmount,
      officialDisplay: display,
      amountCents: 0,
      orbAmount: officialOrbAmount,
      tierKey: `orbs:${officialOrbAmount}`,
      display,
      label: null,
      source: "official",
    };
  }

  const officialDisplay = formatUsd(item.officialPriceCents);
  const usdBase = {
    currency: "USD" as const,
    officialCents: item.officialPriceCents,
    officialOrbAmount,
    officialDisplay,
    orbAmount: null,
  };

  // 1. Per-item override wins over everything.
  if (
    item.customPriceOverrideCents !== null &&
    item.customPriceOverrideCents !== undefined
  ) {
    const amountCents = item.customPriceOverrideCents;
    return {
      ...usdBase,
      amountCents,
      tierKey: `usd:${amountCents}`,
      display: formatUsd(amountCents),
      label: null,
      source: "override",
    };
  }

  // 2. Global tier mapping for the official price.
  if (rule) {
    const label = cleanLabel(rule.label);
    const amountCents = rule.customPriceCents;
    return {
      ...usdBase,
      amountCents,
      tierKey: `usd:${amountCents}`,
      display: label ?? formatUsd(amountCents),
      label,
      source: "rule",
    };
  }

  // 3. Fall back to the official price.
  return {
    ...usdBase,
    amountCents: item.officialPriceCents,
    tierKey: `usd:${item.officialPriceCents}`,
    display: officialDisplay,
    label: null,
    source: "official",
  };
}

interface ShopItemRowLike {
  id: number;
  skuId: string;
  name: string;
  description: string;
  category: string;
  collection: string;
  assetUrl: string;
  animatedAssetUrl: string | null;
  animatedAssetKind: string | null;
  backdropUrl: string | null;
  bundleItems: string;
  palette: string | null;
  paletteLabel: string | null;
  accentColor: string;
  officialPriceCents: number;
  officialOrbPrice: number | null;
  frameData: string | null;
  customPriceOverrideCents: number | null;
  isHidden: boolean;
  firstSeenAt: Date;
  lastSyncedAt: Date;
}

export interface PriceRuleRowLike {
  id: number;
  officialPriceCents: number;
  customPriceCents: number;
  label: string | null;
  updatedAt: Date;
}

export type RuleMap = Map<number, PriceRuleInput>;

export function buildRuleMap(rules: readonly PriceRuleRowLike[]): RuleMap {
  const map: RuleMap = new Map();
  for (const rule of rules) {
    map.set(rule.officialPriceCents, {
      officialPriceCents: rule.officialPriceCents,
      customPriceCents: rule.customPriceCents,
      label: rule.label,
    });
  }
  return map;
}

/** Serializes a stored tier mapping into the API/UI DTO. */
export function serializePriceRule(rule: PriceRuleRowLike): PriceRuleDTO {
  const label = cleanLabel(rule.label);
  return {
    id: rule.id,
    officialPriceCents: rule.officialPriceCents,
    customPriceCents: rule.customPriceCents,
    label,
    officialDisplay: formatUsd(rule.officialPriceCents),
    customDisplay: formatCustomPrice(rule.customPriceCents, label),
    updatedAt: rule.updatedAt.toISOString(),
  };
}

/**
 * "NEW" is tied to the last successful sync: anything synced within the
 * last seven days is considered new.
 */
export function isRecentlySynced(
  lastSyncedAt: Date | string,
  now: Date = new Date(),
): boolean {
  const syncedAt =
    lastSyncedAt instanceof Date ? lastSyncedAt : new Date(lastSyncedAt);
  const timestamp = syncedAt.getTime();
  if (Number.isNaN(timestamp)) return false;
  const age = now.getTime() - timestamp;
  return age <= NEW_WINDOW_MS;
}

const VALID_ROLES: readonly BundlePieceRole[] = [
  "decoration",
  "effect",
  "nameplate",
  "frame",
];

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function parseAnimatedKind(value: unknown): AnimatedAssetKind | null {
  return value === "IMAGE" || value === "VIDEO" ? value : null;
}

function parsePositiveInt(value: unknown, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.min(max, Math.round(value));
}

function safeFrameUrl(value: unknown): string | null {
  const url = optionalString(value);
  if (!url) return null;
  if (url.startsWith("/")) return url.startsWith("//") ? null : url;
  return /^https?:\/\//i.test(url) ? url : null;
}

const FRAME_ORDERS: readonly FrameLayerOrder[] = ["front", "back"];
const FRAME_ANCHORS: readonly FrameLayerAnchor[] = ["top", "bottom", "center"];
const FRAME_LAYER_TYPES: readonly FrameLayerType[] = [
  "staple",
  "rail",
  "border",
];

/**
 * Parses a stored FrameConfig (object from bundle JSON or JSON string from the
 * item row), dropping malformed layers. Returns null when nothing usable remains.
 */
export function parseFrameConfig(raw: unknown): FrameConfig | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const rawLayers = Array.isArray(record.layers) ? record.layers : [];
  const layers: FrameLayerConfig[] = [];
  for (const entry of rawLayers.slice(0, 32)) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const layer = entry as Record<string, unknown>;
    const id = optionalString(layer.id);
    const url = safeFrameUrl(layer.url);
    const order = optionalString(layer.order) as FrameLayerOrder | null;
    const anchor = optionalString(layer.anchor) as FrameLayerAnchor | null;
    const layerType = optionalString(
      layer.layerType ?? layer.type,
    ) as FrameLayerType | null;
    if (
      !id ||
      !url ||
      !order ||
      !FRAME_ORDERS.includes(order) ||
      !anchor ||
      !FRAME_ANCHORS.includes(anchor) ||
      !layerType ||
      !FRAME_LAYER_TYPES.includes(layerType)
    ) {
      continue;
    }
    layers.push({ id, order, anchor, layerType, url });
  }
  if (layers.length === 0) return null;
  return {
    innerWidth: Math.max(
      1,
      parsePositiveInt(record.innerWidth ?? record.inner_width, 1200, 10_000),
    ),
    overflowTop: parsePositiveInt(
      record.overflowTop ?? record.overflow_top,
      0,
      5_000,
    ),
    overflowBottom: parsePositiveInt(
      record.overflowBottom ?? record.overflow_bottom,
      0,
      5_000,
    ),
    overflowHorizontal: parsePositiveInt(
      record.overflowHorizontal ?? record.overflow_horizontal,
      0,
      5_000,
    ),
    layers,
  };
}

/** Parses the JSON-encoded bundle pieces, dropping anything malformed. */
export function parseBundleItems(raw: string | null | undefined): BundleItemDTO[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const pieces: BundleItemDTO[] = [];
  for (const entry of parsed) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const role = record.role;
    const skuId = optionalString(record.skuId);
    const name = optionalString(record.name);
    if (
      typeof role !== "string" ||
      !(VALID_ROLES as readonly string[]).includes(role) ||
      !skuId ||
      !name
    ) {
      continue;
    }
    pieces.push({
      role: role as BundlePieceRole,
      skuId,
      name,
      assetUrl: optionalString(record.assetUrl),
      animatedAssetUrl: optionalString(record.animatedAssetUrl),
      animatedAssetKind: parseAnimatedKind(record.animatedAssetKind),
      palette: optionalString(record.palette),
      paletteLabel: optionalString(record.paletteLabel),
      frame: parseFrameConfig(record.frame),
    });
  }
  return pieces;
}

export function serializeShopItem(
  item: ShopItemRowLike,
  rules: RuleMap,
  now: Date = new Date(),
): ShopItemDTO {
  const category: ShopCategory = isShopCategory(item.category)
    ? item.category
    : "AVATAR_DECORATION";
  const categoryLabel = CATEGORY_LABELS[category] ?? CATEGORY_META[category].label;
  const officialOrbPrice =
    typeof item.officialOrbPrice === "number" &&
    Number.isFinite(item.officialOrbPrice) &&
    item.officialOrbPrice > 0
      ? Math.round(item.officialOrbPrice)
      : null;
  const orbOnly = item.officialPriceCents <= 0 && officialOrbPrice !== null;
  const rule = orbOnly ? undefined : rules.get(item.officialPriceCents);

  return {
    id: item.id,
    skuId: item.skuId,
    name: item.name,
    description: item.description,
    category,
    categoryLabel,
    collection: item.collection || "General",
    assetUrl: item.assetUrl,
    animatedAssetUrl: item.animatedAssetUrl ?? null,
    animatedAssetKind: parseAnimatedKind(item.animatedAssetKind),
    backdropUrl: item.backdropUrl ?? null,
    bundleItems: parseBundleItems(item.bundleItems),
    frame: parseFrameConfig(item.frameData),
    palette: item.palette ?? null,
    paletteLabel: item.paletteLabel ?? null,
    accentColor: item.accentColor || CATEGORY_META[category].defaultAccent,
    officialPriceCents: item.officialPriceCents,
    officialOrbPrice,
    customPriceOverrideCents: item.customPriceOverrideCents,
    isHidden: item.isHidden,
    firstSeenAt: item.firstSeenAt.toISOString(),
    lastSyncedAt: item.lastSyncedAt.toISOString(),
    isNew: isRecentlySynced(item.lastSyncedAt, now),
    price: resolvePrice(
      { ...item, officialOrbPrice },
      rule,
    ),
  };
}

/** The exact line copied by the "Copy Order / SKU" button. */
export function formatOrderLine(item: Pick<ShopItemDTO, "name" | "skuId" | "price">): string {
  return `${item.name} | ${item.skuId} | ${item.price.display}`;
}
