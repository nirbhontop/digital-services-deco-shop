import { prisma } from "./prisma";
import {
  CATEGORY_META,
  NAMEPLATE_PALETTES,
  inferCategoryFromText,
  normalizeCategory,
  type ShopCategory,
} from "./constants";
import type {
  AnimatedAssetKind,
  BundleItemDTO,
  BundlePieceRole,
  FrameConfig,
  FrameLayerConfig,
  SyncResult,
} from "./types";
import { parseFrameConfig } from "./pricing";

export const DEFAULT_CATALOG_SOURCE_URL =
  "https://api.discordquest.com/api/collectibles";

const FETCH_TIMEOUT_MS = 20_000;
const MAX_SOURCE_ENTRIES = 3000;
const MAX_NORMALIZED_ITEMS = 3000;
const MAX_PRICE_CENTS = 100_000_000;
const MAX_BUNDLE_PIECES = 24;

export class SyncError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    message: string,
    options: { status?: number; code?: string } = {},
  ) {
    super(message);
    this.name = "SyncError";
    this.status = options.status ?? 502;
    this.code = options.code ?? "SYNC_FAILED";
  }
}

export interface NormalizedShopItem {
  skuId: string;
  name: string;
  description: string;
  category: ShopCategory;
  collection: string;
  assetUrl: string;
  animatedAssetUrl: string | null;
  animatedAssetKind: AnimatedAssetKind | null;
  backdropUrl: string | null;
  bundleItems: BundleItemDTO[];
  palette: string | null;
  paletteLabel: string | null;
  accentColor: string;
  officialPriceCents: number;
  officialOrbPrice: number | null;
  frameData: FrameConfig | null;
}

export interface NormalizedPayload {
  items: NormalizedShopItem[];
  skipped: number;
  skippedReasons: Record<string, number>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function firstValue(
  record: Record<string, unknown>,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function toTrimmedString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function clampString(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength).trimEnd() : value;
}

/**
 * Only http(s) URLs and same-origin root-relative asset paths are accepted.
 * This keeps arbitrary schemes (javascript:, data:, etc.) out of image srcs.
 */
export function sanitizeAssetUrl(value: unknown): string | null {
  let raw: string | null = null;
  if (typeof value === "string") {
    raw = value.trim();
  } else if (isRecord(value)) {
    raw = toTrimmedString(
      firstValue(value, ["url", "src", "assetUrl", "asset_url", "imageUrl", "image_url"]),
    );
  }

  if (!raw) return null;
  if (raw.startsWith("/")) {
    return raw.startsWith("//") ? null : raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeHexColor(value: unknown): string | null {
  const raw = toTrimmedString(value);
  if (!raw) return null;
  const match = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(raw);
  if (!match?.[1]) return null;
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((character) => character + character)
      .join("");
  }
  return `#${hex.toUpperCase()}`;
}

function intToHex(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const n = Math.max(0, Math.min(0xffffff, Math.floor(value)));
  return `#${n.toString(16).padStart(6, "0").toUpperCase()}`;
}

function luma(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match?.[1]) return 0;
  const n = parseInt(match[1], 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
}

/** Picks the brightest readable background colour from Discord `styles`. */
function accentFromStyles(styles: unknown, fallback: string): string {
  if (!isRecord(styles)) return fallback;
  const raw = styles.background_colors;
  if (!Array.isArray(raw)) return fallback;
  const colors = raw
    .map(intToHex)
    .filter((hex): hex is string => hex !== null && luma(hex) >= 48);
  colors.sort((a, b) => luma(b) - luma(a));
  return colors[0] ?? fallback;
}

function centsFromNumber(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const rounded = Math.round(value);
  if (rounded > MAX_PRICE_CENTS) return null;
  return rounded;
}

/**
 * Handles the common price shapes found in community and Discord JSON:
 *   officialPriceCents: 499        (explicit cents)
 *   price: 499                     (cents; values >= 50 are treated as cents)
 *   price: 4.99 / "4.99" / "$4.99" (dollars)
 *   price: { amount: 499, currency: "USD" }
 */
function parseFlexiblePrice(value: unknown, depth = 0): number | null {
  if (depth > 3) return null;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    if (!Number.isInteger(value)) return centsFromNumber(value * 100);
    return centsFromNumber(value < 50 ? value * 100 : value);
  }

  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw) return null;
    const cleaned = raw.replace(/[^0-9.,-]/g, "");
    if (!cleaned) return null;

    let numeric: number;
    if (cleaned.includes(".")) {
      numeric = Number(cleaned.replace(/,/g, ""));
    } else if (/^-?\d+,\d{2}$/.test(cleaned)) {
      numeric = Number(cleaned.replace(",", "."));
    } else {
      numeric = Number(cleaned.replace(/,/g, ""));
    }
    return parseFlexiblePrice(numeric, depth + 1);
  }

  if (isRecord(value)) {
    const nested = firstValue(value, [
      "amount",
      "value",
      "price",
      "cents",
      "priceCents",
      "price_cents",
    ]);
    if (nested !== undefined) return parseFlexiblePrice(nested, depth + 1);
  }

  return null;
}

/** Discord product shape: prices["0"].country_prices.prices[] with currency usd. */
function dqUsdCents(product: Record<string, unknown>): number | null {
  const prices = product.prices;
  if (!isRecord(prices)) return null;
  for (const key of ["0", 0]) {
    const tier = prices[key as keyof typeof prices];
    if (!isRecord(tier)) continue;
    const country = tier.country_prices;
    if (!isRecord(country) || !Array.isArray(country.prices)) continue;
    const usd = country.prices.find(
      (entry): entry is Record<string, unknown> =>
        isRecord(entry) && entry.currency === "usd",
    );
    if (!usd) continue;
    if (typeof usd.amount === "number") {
      const cents = centsFromNumber(usd.amount);
      if (cents !== null) return cents;
    }
  }
  return null;
}

/** Discord Orbs amount from the same prices["0"] US list, when present. */
function dqOrbAmount(product: Record<string, unknown>): number | null {
  const prices = product.prices;
  if (!isRecord(prices)) return null;
  for (const key of ["0", 0]) {
    const tier = prices[key as keyof typeof prices];
    if (!isRecord(tier)) continue;
    const country = tier.country_prices;
    if (!isRecord(country) || !Array.isArray(country.prices)) continue;
    const orb = country.prices.find(
      (entry): entry is Record<string, unknown> =>
        isRecord(entry) && entry.currency === "discord_orb",
    );
    if (!orb || typeof orb.amount !== "number" || !Number.isFinite(orb.amount)) {
      continue;
    }
    if (orb.amount <= 0) continue;
    const rounded = Math.round(orb.amount);
    if (rounded > 0 && rounded <= MAX_PRICE_CENTS) return rounded;
  }
  return null;
}

function extractOfficialPriceCents(record: Record<string, unknown>): number | null {
  const dq = dqUsdCents(record);
  if (dq !== null) return dq;

  const explicit = firstValue(record, [
    "officialPriceCents",
    "official_price_cents",
    "priceCents",
    "price_cents",
  ]);

  if (explicit !== undefined) {
    const parsed =
      typeof explicit === "number"
        ? centsFromNumber(explicit)
        : typeof explicit === "string" && /^\d+$/.test(explicit.trim())
          ? centsFromNumber(Number(explicit.trim()))
          : parseFlexiblePrice(explicit);
    if (parsed !== null) return parsed;
  }

  const flexible = firstValue(record, [
    "price",
    "officialPrice",
    "official_price",
    "amount",
    "cost",
  ]);
  return parseFlexiblePrice(flexible);
}

// ── Generic payload normalization ───────────────────────────────────────────

const VARIANT_KEY_GROUPS: readonly (readonly string[])[] = [
  [
    "skuId",
    "sku_id",
    "sku",
    "skuCode",
    "sku_code",
    "id",
    "productId",
    "product_id",
    "itemId",
    "item_id",
    "variantId",
    "variant_id",
  ],
  [
    "name",
    "title",
    "label",
    "displayName",
    "display_name",
    "productName",
    "product_name",
  ],
  [
    "category",
    "type",
    "kind",
    "itemType",
    "item_type",
    "productType",
    "product_type",
    "collectibleType",
    "collectible_type",
  ],
  [
    "officialPriceCents",
    "official_price_cents",
    "priceCents",
    "price_cents",
    "price",
    "officialPrice",
    "official_price",
    "amount",
    "cost",
  ],
  [
    "assetUrl",
    "asset_url",
    "imageUrl",
    "image_url",
    "image",
    "thumbnailUrl",
    "thumbnail_url",
    "thumbnail",
    "iconUrl",
    "icon_url",
    "icon",
    "asset",
    "assets",
    "images",
    "media",
  ],
  [
    "animatedAssetUrl",
    "animated_asset_url",
    "animationUrl",
    "animation_url",
    "videoUrl",
    "video_url",
  ],
  [
    "backdropUrl",
    "backdrop_url",
    "previewAssetUrl",
    "preview_asset_url",
    "secondaryAssetUrl",
    "secondary_asset_url",
    "bundleDecorationUrl",
    "bundle_decoration_url",
  ],
  [
    "bundleItems",
    "bundle_items",
    "bundledItems",
    "bundled_items",
    "bundled_products",
  ],
  ["description", "summary", "subtitle", "about", "tagline"],
  [
    "collection",
    "theme",
    "series",
    "collectionName",
    "collection_name",
    "franchise",
  ],
  ["accentColor", "accent_color", "color", "tint"],
];

/**
 * Some sources model a collectible as a parent with `styles`, `variants`,
 * `skus` or `options`. Each variant becomes its own shop item.
 */
function expandVariants(record: Record<string, unknown>): Record<string, unknown>[] {
  const keys = ["styles", "variants", "skus", "options"] as const;
  for (const key of keys) {
    const value = record[key];
    if (!Array.isArray(value) || value.length === 0) continue;
    const variants = value.filter(isRecord);
    if (variants.length === 0) return [record];

    const base: Record<string, unknown> = { ...record };
    delete base[key];
    return variants.map((variant) => {
      const merged: Record<string, unknown> = { ...base };
      // A variant that supplies any field in a logical group (identity, price,
      // asset, etc.) supersedes every parent field in that group, so the
      // parent's `skuId`/`priceCents` never shadow the variant's `id`/`price`.
      for (const group of VARIANT_KEY_GROUPS) {
        const provided = group.some(
          (groupKey) =>
            variant[groupKey] !== undefined && variant[groupKey] !== null,
        );
        if (!provided) continue;
        for (const groupKey of group) delete merged[groupKey];
      }
      for (const [variantKey, variantValue] of Object.entries(variant)) {
        if (variantValue !== undefined && variantValue !== null) {
          merged[variantKey] = variantValue;
        }
      }
      return merged;
    });
  }
  return [record];
}

function extractAssetUrl(record: Record<string, unknown>): string | null {
  const directKeys = [
    "assetUrl",
    "asset_url",
    "imageUrl",
    "image_url",
    "image",
    "thumbnailUrl",
    "thumbnail_url",
    "thumbnail",
    "iconUrl",
    "icon_url",
    "icon",
    "asset",
  ] as const;

  for (const key of directKeys) {
    const url = sanitizeAssetUrl(record[key]);
    if (url) return url;
  }

  const arrayKeys = ["assets", "images", "media"] as const;
  for (const key of arrayKeys) {
    const list = record[key];
    if (!Array.isArray(list)) continue;
    for (const entry of list.slice(0, 8)) {
      const url = sanitizeAssetUrl(entry);
      if (url) return url;
    }
  }
  return null;
}

function extractAnimatedAssetUrl(
  record: Record<string, unknown>,
  staticUrl: string,
): { url: string | null; kind: AnimatedAssetKind | null } {
  const raw = firstValue(record, [
    "animatedAssetUrl",
    "animated_asset_url",
    "animationUrl",
    "animation_url",
    "videoUrl",
    "video_url",
  ]);
  const url = sanitizeAssetUrl(raw);
  if (!url || url === staticUrl) return { url: null, kind: null };
  const declared = toTrimmedString(record.animatedAssetKind)?.toUpperCase();
  const kind: AnimatedAssetKind =
    declared === "IMAGE" || declared === "VIDEO"
      ? declared
      : /\.(webm|mp4)(\?|$)/i.test(url)
        ? "VIDEO"
        : "IMAGE";
  return { url, kind };
}

const PART_ROLE_ALIASES: Record<string, BundlePieceRole> = {
  decoration: "decoration",
  avatar_decoration: "decoration",
  avatar: "decoration",
  effect: "effect",
  profile_effect: "effect",
  nameplate: "nameplate",
  name_plate: "nameplate",
  frame: "frame",
  profile_frame: "frame",
  avatar_frame: "frame",
};

function normalizePartRole(value: unknown): BundlePieceRole | null {
  const raw = toTrimmedString(value)?.toLowerCase().replace(/[\s-]+/g, "_");
  if (!raw) return null;
  return PART_ROLE_ALIASES[raw] ?? null;
}

function parseGenericBundleItems(record: Record<string, unknown>): BundleItemDTO[] {
  const list = firstValue(record, [
    "bundleItems",
    "bundle_items",
    "bundledItems",
    "bundled_items",
  ]);
  if (!Array.isArray(list)) return [];
  const pieces: BundleItemDTO[] = [];
  for (const entry of list.slice(0, MAX_BUNDLE_PIECES)) {
    if (!isRecord(entry)) continue;
    const role = normalizePartRole(firstValue(entry, ["role", "kind", "pieceType"]));
    const skuId = toTrimmedString(firstValue(entry, ["skuId", "sku_id", "sku", "id"]));
    const name = toTrimmedString(firstValue(entry, ["name", "title", "label"]));
    if (!role || !skuId || !name) continue;
    const assetUrl = extractAssetUrl(entry);
    const animated = extractAnimatedAssetUrl(entry, assetUrl ?? "");
    const palette = toTrimmedString(entry.palette);
    pieces.push({
      role,
      skuId: clampString(skuId, 128),
      name: clampString(name, 140),
      assetUrl,
      animatedAssetUrl: animated.url,
      animatedAssetKind: animated.kind,
      palette,
      paletteLabel:
        toTrimmedString(firstValue(entry, ["paletteLabel", "palette_label"])) ??
        (palette ? (NAMEPLATE_PALETTES[palette]?.label ?? palette) : null),
      frame: null,
    });
  }
  return pieces;
}

type NormalizedItemResult =
  | { ok: true; item: NormalizedShopItem }
  | { ok: false; reason: string };

function normalizeRawItem(raw: Record<string, unknown>): NormalizedItemResult {
  const skuRaw = firstValue(raw, [
    "skuId",
    "sku_id",
    "sku",
    "skuCode",
    "sku_code",
    "id",
    "productId",
    "product_id",
    "itemId",
    "item_id",
    "variantId",
    "variant_id",
  ]);
  const skuId = toTrimmedString(skuRaw);
  if (!skuId) return { ok: false, reason: "missing_sku" };

  const nameRaw = firstValue(raw, [
    "name",
    "title",
    "label",
    "displayName",
    "display_name",
    "productName",
    "product_name",
  ]);
  const name = toTrimmedString(nameRaw);
  if (!name) return { ok: false, reason: "missing_name" };

  const assetUrl = extractAssetUrl(raw);
  if (!assetUrl) return { ok: false, reason: "missing_asset" };

  const price = extractOfficialPriceCents(raw);
  if (price === null || price <= 0) {
    return { ok: false, reason: "invalid_price" };
  }

  const categoryValue = firstValue(raw, [
    "category",
    "type",
    "kind",
    "itemType",
    "item_type",
    "productType",
    "product_type",
    "collectibleType",
    "collectible_type",
  ]);
  const category =
    normalizeCategory(categoryValue) ??
    inferCategoryFromText(
      `${skuId} ${name} ${toTrimmedString(firstValue(raw, ["type", "kind"])) ?? ""}`,
    );
  if (!category) return { ok: false, reason: "unknown_category" };

  const descriptionRaw = firstValue(raw, [
    "description",
    "summary",
    "subtitle",
    "about",
    "tagline",
  ]);
  const description = clampString(toTrimmedString(descriptionRaw) ?? "", 1200);

  const collectionRaw = firstValue(raw, [
    "collection",
    "theme",
    "series",
    "collectionName",
    "collection_name",
    "franchise",
  ]);
  const collection = clampString(toTrimmedString(collectionRaw) ?? "General", 64);

  const accentColor =
    normalizeHexColor(
      firstValue(raw, ["accentColor", "accent_color", "color", "tint"]),
    ) ?? CATEGORY_META[category].defaultAccent;

  const backdropUrl = sanitizeAssetUrl(
    firstValue(raw, [
      "backdropUrl",
      "backdrop_url",
      "previewAssetUrl",
      "preview_asset_url",
      "secondaryAssetUrl",
      "secondary_asset_url",
      "bundleDecorationUrl",
      "bundle_decoration_url",
    ]),
  );
  const animated = extractAnimatedAssetUrl(raw, assetUrl);
  const palette = toTrimmedString(raw.palette);
  const paletteLabel =
    toTrimmedString(firstValue(raw, ["paletteLabel", "palette_label"])) ??
    (palette ? (NAMEPLATE_PALETTES[palette]?.label ?? palette) : null);

  return {
    ok: true,
    item: {
      skuId: clampString(skuId, 128),
      name: clampString(name, 140),
      description,
      category,
      collection: collection || "General",
      assetUrl,
      animatedAssetUrl: animated.url,
      animatedAssetKind: animated.kind,
      backdropUrl: backdropUrl && backdropUrl !== assetUrl ? backdropUrl : null,
      bundleItems: parseGenericBundleItems(raw),
      palette,
      paletteLabel,
      accentColor,
      officialPriceCents: price,
      officialOrbPrice: null,
      frameData: null,
    },
  };
}

// ── Discord Shop collectibles payload normalization ─────────────────────────

const DQ_TYPE_CATEGORY: Record<number, ShopCategory> = {
  0: "AVATAR_DECORATION",
  1: "PROFILE_EFFECT",
  2: "NAMEPLATE",
  3: "PROFILE_FRAME",
  1000: "BUNDLE",
};

const DQ_ROLE_BY_TYPE: Record<number, BundlePieceRole> = {
  0: "decoration",
  1: "effect",
  2: "nameplate",
  3: "frame",
};

const DQ_FRAME_ORDERS = new Set(["front", "back"]);
const DQ_FRAME_ANCHORS = new Set(["top", "bottom", "center"]);
const DQ_FRAME_LAYER_TYPES = new Set(["staple", "rail", "border"]);

function dqDecorationUrls(asset: string): { static: string; animated: string } {
  return {
    static: `https://cdn.discordapp.com/avatar-decoration-presets/${asset}.png?passthrough=false`,
    animated: `https://cdn.discordapp.com/avatar-decoration-presets/${asset}.png?passthrough=true`,
  };
}

function dqNameplateUrls(assetPath: string): { static: string; animated: string } {
  const base = `https://cdn.discordapp.com/assets/collectibles/${assetPath}`;
  const normalized = base.endsWith("/") ? base : `${base}/`;
  return {
    static: `${normalized}static.png`,
    animated: `${normalized}asset.webm`,
  };
}

function dqEffectUrls(entry: Record<string, unknown>): {
  static: string | null;
  animated: string | null;
} {
  const staticUrl =
    sanitizeAssetUrl(entry.reducedMotionSrc) ??
    sanitizeAssetUrl(entry.staticFrameSrc) ??
    sanitizeAssetUrl(entry.thumbnailPreviewSrc);
  const effects = Array.isArray(entry.effects) ? entry.effects : [];
  const first = effects.find(isRecord);
  const animatedUrl =
    (first ? sanitizeAssetUrl(first.src) : null) ?? sanitizeAssetUrl(entry.src);
  return { static: staticUrl, animated: animatedUrl };
}

function dqNameplatePalette(entry: Record<string, unknown>): {
  palette: string | null;
  paletteLabel: string | null;
} {
  const palette = toTrimmedString(entry.palette);
  if (!palette) return { palette: null, paletteLabel: null };
  return {
    palette,
    paletteLabel: NAMEPLATE_PALETTES[palette]?.label ?? palette,
  };
}

function dqFrameLayerUrl(frameSku: string, layerId: string): string {
  return `https://cdn.discordapp.com/media/v1/collectibles-shop/${encodeURIComponent(frameSku)}/${encodeURIComponent(layerId)}/static`;
}

/**
 * Builds + validates a FrameConfig from a Discord frame item entry. Layers
 * resolve to the public collectibles-shop media endpoint by frame + layer id.
 */
function dqFrameFromEntry(
  entry: Record<string, unknown>,
  frameSku: string,
): { config: FrameConfig; representativeUrl: string } | null {
  const sourceLayers = Array.isArray(entry.layers) ? entry.layers : [];
  if (sourceLayers.length === 0) return null;

  const innerWidth = Number(entry.inner_width ?? 1200);
  const overflowTop = Number(entry.overflow_top ?? 0);
  const overflowBottom = Number(entry.overflow_bottom ?? 0);
  const overflowHorizontal = Number(entry.overflow_horizontal ?? 0);
  if (
    ![innerWidth, overflowTop, overflowBottom, overflowHorizontal].every(
      (value) => Number.isFinite(value) && value >= 0,
    ) ||
    innerWidth <= 0
  ) {
    return null;
  }

  const layers: FrameLayerConfig[] = [];
  for (const layer of sourceLayers.slice(0, 32)) {
    if (!isRecord(layer)) continue;
    const id = toTrimmedString(layer.id);
    const order = layer.order;
    const anchor = layer.anchor;
    const layerType = layer.type;
    if (
      !id ||
      typeof order !== "string" ||
      !DQ_FRAME_ORDERS.has(order) ||
      typeof anchor !== "string" ||
      !DQ_FRAME_ANCHORS.has(anchor) ||
      typeof layerType !== "string" ||
      !DQ_FRAME_LAYER_TYPES.has(layerType)
    ) {
      continue;
    }
    layers.push({
      id,
      order: order as FrameLayerConfig["order"],
      anchor: anchor as FrameLayerConfig["anchor"],
      layerType: layerType as FrameLayerConfig["layerType"],
      url: dqFrameLayerUrl(frameSku, id),
    });
  }
  if (layers.length === 0) return null;

  const config = parseFrameConfig({
    innerWidth: Math.round(innerWidth),
    overflowTop: Math.round(overflowTop),
    overflowBottom: Math.round(overflowBottom),
    overflowHorizontal: Math.round(overflowHorizontal),
    layers,
  });
  if (!config) return null;

  const rank = (layer: FrameLayerConfig): string =>
    `${
      layer.order === "front" ? "0" : "1"
    }-${layer.anchor === "top" ? "0" : layer.anchor === "bottom" ? "1" : "2"}-${
      layer.layerType === "staple" ? "0" : layer.layerType === "rail" ? "1" : "2"
    }`;
  const [firstLayer] = [...config.layers].sort((a, b) =>
    rank(a).localeCompare(rank(b)),
  );
  if (!firstLayer) return null;
  return { config, representativeUrl: firstLayer.url };
}

/**
 * Turns a Discord Shop collectible component entry (decoration / effect /
 * nameplate / frame) into a bundle piece.
 */
function dqPieceFromComponent(
  bundled: Record<string, unknown>,
  component: Record<string, unknown> | undefined,
): BundleItemDTO | null {
  const skuId = toTrimmedString(bundled.sku_id);
  const name = toTrimmedString(bundled.name);
  const type = typeof bundled.type === "number" ? bundled.type : -1;
  const role = DQ_ROLE_BY_TYPE[type];
  if (!skuId || !name || !role) return null;

  const piece: BundleItemDTO = {
    role,
    skuId: clampString(skuId, 128),
    name: clampString(name, 140),
    assetUrl: null,
    animatedAssetUrl: null,
    animatedAssetKind: null,
    palette: null,
    paletteLabel: null,
    frame: null,
  };

  const entry = component ?? {};
  if (type === 0) {
    const asset = toTrimmedString(entry.asset);
    if (asset) {
      const urls = dqDecorationUrls(asset);
      piece.assetUrl = urls.static;
      piece.animatedAssetUrl = urls.animated;
      piece.animatedAssetKind = "IMAGE";
    }
  } else if (type === 1) {
    const urls = dqEffectUrls(entry);
    if (urls.static && urls.animated) {
      piece.assetUrl = urls.static;
      piece.animatedAssetUrl = urls.animated;
      piece.animatedAssetKind = "IMAGE";
    }
  } else if (type === 2) {
    const asset = toTrimmedString(entry.asset);
    if (asset) {
      const urls = dqNameplateUrls(asset);
      piece.assetUrl = urls.static;
      piece.animatedAssetUrl = urls.animated;
      piece.animatedAssetKind = "VIDEO";
      const resolved = dqNameplatePalette(entry);
      piece.palette = resolved.palette;
      piece.paletteLabel = resolved.paletteLabel;
    }
  } else if (type === 3) {
    const resolved = dqFrameFromEntry(entry, skuId);
    if (resolved) {
      piece.frame = resolved.config;
      piece.assetUrl = resolved.representativeUrl;
    }
  }
  return piece;
}

function dqDescription(product: Record<string, unknown>, entry: Record<string, unknown>): string {
  return clampString(
    toTrimmedString(entry.accessibilityLabel) ??
      toTrimmedString(entry.label) ??
      toTrimmedString(product.summary) ??
      "",
    1200,
  );
}

function normalizeDqProduct(
  product: Record<string, unknown>,
  collectionName: string,
  collectionBackdrop: string | null,
  canonicalEntries: ReadonlyMap<string, Record<string, unknown>>,
): NormalizedItemResult {
  const skuId = toTrimmedString(product.sku_id);
  if (!skuId) return { ok: false, reason: "missing_sku" };
  const name = toTrimmedString(product.name);
  if (!name) return { ok: false, reason: "missing_name" };

  const type = typeof product.type === "number" ? product.type : -1;
  const category = DQ_TYPE_CATEGORY[type];
  if (!category) return { ok: false, reason: "unsupported_type" };

  const usdCents = dqUsdCents(product);
  const orbAmount = dqOrbAmount(product);
  if (usdCents === null && orbAmount === null) {
    return { ok: false, reason: "invalid_price" };
  }

  const items = Array.isArray(product.items) ? product.items.filter(isRecord) : [];
  const entry = items[0] ?? {};
  const fallbackAccent = CATEGORY_META[category].defaultAccent;

  const base = {
    skuId: clampString(skuId, 128),
    name: clampString(name, 140),
    category,
    collection: collectionName,
    officialPriceCents: usdCents ?? 0,
    officialOrbPrice: orbAmount,
    frameData: null as FrameConfig | null,
  };

  if (type === 0) {
    const asset = toTrimmedString(entry.asset);
    if (!asset) return { ok: false, reason: "missing_asset" };
    const urls = dqDecorationUrls(asset);
    return {
      ok: true,
      item: {
        ...base,
        description: dqDescription(product, entry),
        assetUrl: urls.static,
        animatedAssetUrl: urls.animated,
        animatedAssetKind: "IMAGE",
        backdropUrl: collectionBackdrop,
        bundleItems: [],
        palette: null,
        paletteLabel: null,
        accentColor: accentFromStyles(product.styles, fallbackAccent),
      },
    };
  }

  if (type === 1) {
    const urls = dqEffectUrls(entry);
    if (!urls.static || !urls.animated) return { ok: false, reason: "missing_asset" };
    return {
      ok: true,
      item: {
        ...base,
        description: dqDescription(product, entry),
        assetUrl: urls.static,
        animatedAssetUrl: urls.animated,
        animatedAssetKind: "IMAGE",
        backdropUrl: collectionBackdrop,
        bundleItems: [],
        palette: null,
        paletteLabel: null,
        accentColor: accentFromStyles(product.styles, fallbackAccent),
      },
    };
  }

  if (type === 2) {
    const asset = toTrimmedString(entry.asset);
    if (!asset) return { ok: false, reason: "missing_asset" };
    const urls = dqNameplateUrls(asset);
    const { palette, paletteLabel } = dqNameplatePalette(entry);
    return {
      ok: true,
      item: {
        ...base,
        description: dqDescription(product, entry),
        assetUrl: urls.static,
        animatedAssetUrl: urls.animated,
        animatedAssetKind: "VIDEO",
        backdropUrl: collectionBackdrop,
        bundleItems: [],
        palette,
        paletteLabel,
        accentColor:
          (palette ? NAMEPLATE_PALETTES[palette]?.hex : null) ??
          accentFromStyles(product.styles, fallbackAccent),
      },
    };
  }

  if (type === 3) {
    const resolved = dqFrameFromEntry(entry, skuId);
    if (!resolved) return { ok: false, reason: "missing_frame_layers" };
    return {
      ok: true,
      item: {
        ...base,
        description: dqDescription(product, entry),
        assetUrl: resolved.representativeUrl,
        animatedAssetUrl: null,
        animatedAssetKind: null,
        backdropUrl: collectionBackdrop,
        bundleItems: [],
        palette: null,
        paletteLabel: null,
        accentColor: accentFromStyles(product.styles, fallbackAccent),
        frameData: resolved.config,
      },
    };
  }

  // type === 1000 → BUNDLE
  const assets = isRecord(product.preview_assets) ? product.preview_assets : null;
  const fgStatic = assets ? sanitizeAssetUrl(assets.fg_static) : null;
  let fgVideo = assets ? sanitizeAssetUrl(assets.fg_video) : null;
  if (fgVideo === fgStatic) fgVideo = null;
  const bundled = Array.isArray(product.bundled_products)
    ? product.bundled_products.filter(isRecord)
    : [];
  if (bundled.length === 0) {
    return { ok: false, reason: "missing_bundle_assets" };
  }
  const components = new Map<string, Record<string, unknown>>();
  for (const component of items) {
    const componentSku = toTrimmedString(component.sku_id);
    if (componentSku) components.set(componentSku, component);
  }
  const pieces = bundled
    .slice(0, MAX_BUNDLE_PIECES)
    .map((entryProduct) => {
      const bundledSku = toTrimmedString(entryProduct.sku_id) ?? "";
      return dqPieceFromComponent(
        entryProduct,
        components.get(bundledSku) ?? canonicalEntries.get(bundledSku),
      );
    })
    .filter((piece): piece is BundleItemDTO => piece !== null);
  if (pieces.length === 0) {
    return { ok: false, reason: "missing_bundle_assets" };
  }

  // Bundles lacking fg_static borrow a real bundled piece render instead.
  let assetUrl = fgStatic;
  let animatedAssetUrl = fgStatic ? fgVideo : null;
  if (!assetUrl) {
    const fallback =
      pieces.find((piece) => piece.role === "effect" && piece.assetUrl) ??
      pieces.find((piece) => piece.assetUrl);
    if (!fallback || !fallback.assetUrl) {
      return { ok: false, reason: "missing_bundle_assets" };
    }
    assetUrl = fallback.assetUrl;
    animatedAssetUrl = null;
  }

  return {
    ok: true,
    item: {
      ...base,
      description: dqDescription(product, entry),
      assetUrl,
      animatedAssetUrl,
      animatedAssetKind: animatedAssetUrl ? "VIDEO" : null,
      backdropUrl: collectionBackdrop,
      bundleItems: pieces,
      palette: null,
      paletteLabel: null,
      accentColor: accentFromStyles(product.styles, fallbackAccent),
    },
  };
}

interface DqCategoryRecord extends Record<string, unknown> {
  products: unknown[];
}

function isDqCategory(value: unknown): value is DqCategoryRecord {
  return (
    isRecord(value) &&
    Array.isArray(value.products) &&
    (typeof value.sku_id === "string" || typeof value.name === "string")
  );
}

function dqCategoryBannerRank(category: DqCategoryRecord): number {
  const raw = category.catalog_banner_url;
  return typeof raw === "string" && raw.trim().length > 0 ? 1 : 0;
}

/** Richer collections claim shared SKUs first: banner, more products, name, sku. */
function compareDqCategories(a: DqCategoryRecord, b: DqCategoryRecord): number {
  const bannerDiff = dqCategoryBannerRank(b) - dqCategoryBannerRank(a);
  if (bannerDiff !== 0) return bannerDiff;
  const productCountDiff = b.products.length - a.products.length;
  if (productCountDiff !== 0) return productCountDiff;
  const nameDiff = String(a.name ?? "").localeCompare(String(b.name ?? ""));
  if (nameDiff !== 0) return nameDiff;
  return String(a.sku_id ?? "").localeCompare(String(b.sku_id ?? ""));
}

function normalizeDqCategories(
  categories: DqCategoryRecord[],
  record: (item: NormalizedShopItem) => void,
  skip: (reason: string) => void,
  limitReached: () => boolean,
): void {
  // Canonical item entries for bundle pieces whose bundle omits a component.
  const canonicalEntries = new Map<string, Record<string, unknown>>();
  for (const category of categories) {
    for (const product of category.products) {
      if (!isRecord(product) || product.type === 1000) continue;
      const sku = toTrimmedString(product.sku_id);
      if (!sku || canonicalEntries.has(sku)) continue;
      const entry = Array.isArray(product.items) ? product.items.find(isRecord) : undefined;
      if (entry) canonicalEntries.set(sku, entry);
    }
  }

  const ranked = [...categories].sort(compareDqCategories);
  const usedSkus = new Set<string>();

  for (const category of ranked) {
    if (!isDqCategory(category)) {
      skip("invalid_category");
      continue;
    }
    const collectionName = clampString(
      toTrimmedString(category.name) ?? "General",
      64,
    );
    const backdrop = sanitizeAssetUrl(category.catalog_banner_url);
    const categoryProducts = category.products.filter(isRecord);

    let lowestUsdSingle: number | null = null;
    let lowestOrbSingle: number | null = null;

    for (const product of categoryProducts) {
      const type = typeof product.type === "number" ? product.type : -1;
      if (type === 3000) {
        skip("excluded_external");
        continue;
      }
      const sku = toTrimmedString(product.sku_id);
      if (!sku) {
        skip("missing_sku");
        continue;
      }
      // Duplicate SKU already claimed by a richer collection.
      if (usedSkus.has(sku)) continue;
      if (limitReached()) {
        skip("item_limit_reached");
        continue;
      }
      const result = normalizeDqProduct(
        product,
        collectionName,
        backdrop,
        canonicalEntries,
      );
      if (!result.ok) {
        skip(result.reason);
        continue;
      }
      usedSkus.add(result.item.skuId);
      record(result.item);
      if (result.item.category !== "BUNDLE") {
        if (
          result.item.officialPriceCents > 0 &&
          (lowestUsdSingle === null ||
            result.item.officialPriceCents < lowestUsdSingle)
        ) {
          lowestUsdSingle = result.item.officialPriceCents;
        }
        if (
          result.item.officialOrbPrice !== null &&
          result.item.officialOrbPrice > 0 &&
          (lowestOrbSingle === null ||
            result.item.officialOrbPrice < lowestOrbSingle)
        ) {
          lowestOrbSingle = result.item.officialOrbPrice;
        }
      }
    }

    // Each collection's catalog banner becomes a BANNER entry anchored on the
    // lowest positive USD single, else the lowest positive Orb single.
    const categorySku = toTrimmedString(category.sku_id);
    const anchorOrb = lowestUsdSingle === null ? lowestOrbSingle : null;
    if (
      !backdrop ||
      !categorySku ||
      (lowestUsdSingle === null && anchorOrb === null) ||
      usedSkus.has(categorySku)
    ) {
      continue;
    }
    if (limitReached()) {
      skip("item_limit_reached");
      continue;
    }
    const animated = sanitizeAssetUrl(category.catalog_banner_animated_url);
    const hasDistinctAnimation = Boolean(animated && animated !== backdrop);
    usedSkus.add(categorySku);
    record({
      skuId: clampString(categorySku, 128),
      name: clampString(collectionName, 140),
      description: `Collection key art for the ${collectionName} drop.`,
      category: "BANNER",
      collection: collectionName,
      assetUrl: backdrop,
      animatedAssetUrl: hasDistinctAnimation ? animated : null,
      animatedAssetKind: hasDistinctAnimation ? "VIDEO" : null,
      backdropUrl: null,
      bundleItems: [],
      palette: null,
      paletteLabel: null,
      accentColor: accentFromStyles(
        category.styles,
        CATEGORY_META.BANNER.defaultAccent,
      ),
      officialPriceCents: lowestUsdSingle ?? 0,
      officialOrbPrice: anchorOrb,
      frameData: null,
    });
  }
}

// ── Payload discovery ───────────────────────────────────────────────────────

function findItemArray(value: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (depth >= 4 || !isRecord(value)) return null;

  const wrapperKeys = [
    "items",
    "collectibles",
    "products",
    "results",
    "shop",
    "entries",
    "categories",
    "data",
  ];
  for (const key of wrapperKeys) {
    if (!(key in value)) continue;
    const nested = value[key];
    if (Array.isArray(nested)) return nested;
    if (isRecord(nested)) {
      const found = findItemArray(nested, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Locates a Discord Shop categories list: an array of category records, a
 * numeric-keyed object ("0", "1", ... — Object.values), or either wrapped under
 * a common envelope key.
 */
function findDqCategoryArray(
  value: unknown,
  depth = 0,
): DqCategoryRecord[] | null {
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    return value.every(isDqCategory) ? (value as DqCategoryRecord[]) : null;
  }
  if (depth >= 4 || !isRecord(value)) return null;

  const values = Object.values(value);
  if (values.length > 0 && values.every(isDqCategory)) {
    return values as DqCategoryRecord[];
  }

  const wrapperKeys = [
    "categories",
    "collectibles",
    "data",
    "shop",
    "result",
    "results",
  ];
  for (const key of wrapperKeys) {
    if (!(key in value)) continue;
    const nested = value[key];
    if (nested === null || typeof nested !== "object") continue;
    const found = findDqCategoryArray(nested, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * Normalizes every payload shape accepted from DISCORD_SHOP_SOURCE_URL:
 *   - Discord Shop collectibles payload: [{ sku_id, name, products[], ... }]
 *     or numeric-keyed object (live/cached DQ mirror), optionally wrapped
 *   - Generic item lists: [...] or { items | collectibles | products | ... }
 * Unknown or incomplete entries are skipped and counted, never invented.
 */
export function normalizeUpstreamPayload(payload: unknown): NormalizedPayload {
  const normalized = new Map<string, NormalizedShopItem>();
  const skippedReasons: Record<string, number> = {};
  let skipped = 0;
  let processed = 0;

  const skip = (reason: string) => {
    skipped += 1;
    skippedReasons[reason] = (skippedReasons[reason] ?? 0) + 1;
  };

  const limitReached = () => processed >= MAX_NORMALIZED_ITEMS;
  const record = (item: NormalizedShopItem) => {
    processed += 1;
    normalized.set(item.skuId, item);
  };

  const dqCategories = findDqCategoryArray(payload);
  if (dqCategories) {
    let productCount = 0;
    for (const category of dqCategories) {
      productCount += category.products.length;
    }
    if (productCount > MAX_SOURCE_ENTRIES) {
      throw new SyncError(
        `Upstream payload contains too many entries (${productCount}). Maximum is ${MAX_SOURCE_ENTRIES}.`,
        { status: 502, code: "SOURCE_TOO_LARGE" },
      );
    }
    normalizeDqCategories(dqCategories, record, skip, limitReached);
    return { items: [...normalized.values()], skipped, skippedReasons };
  }

  const rawItems = findItemArray(payload);
  if (!rawItems) {
    throw new SyncError(
      "Upstream payload did not contain an item array. Expected a list of collectibles or collectible categories.",
      { status: 502, code: "UNSUPPORTED_PAYLOAD" },
    );
  }

  if (rawItems.length > MAX_SOURCE_ENTRIES) {
    throw new SyncError(
      `Upstream payload contains too many entries (${rawItems.length}). Maximum is ${MAX_SOURCE_ENTRIES}.`,
      { status: 502, code: "SOURCE_TOO_LARGE" },
    );
  }

  for (const entry of rawItems) {
    if (!isRecord(entry)) {
      skip("invalid_entry");
      continue;
    }
    for (const candidate of expandVariants(entry)) {
      if (limitReached()) {
        skip("item_limit_reached");
        continue;
      }
      const result = normalizeRawItem(candidate);
      if (!result.ok) {
        skip(result.reason);
        continue;
      }
      // Deduplicate by SKU; later variants win and still count as one item.
      record(result.item);
    }
  }

  return { items: [...normalized.values()], skipped, skippedReasons };
}

// ── Fetch + persist ─────────────────────────────────────────────────────────

function isValidHttpUrl(value: string): URL | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function isDiscordApiHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "discord.com" ||
    lower === "discordapp.com" ||
    lower.endsWith(".discord.com") ||
    lower.endsWith(".discordapp.com")
  );
}

function buildUpstreamHeaders(source: URL, token: string | undefined): Headers {
  const headers = new Headers({
    Accept: "application/json",
    "User-Agent": "deco-collectibles-sync/1.0",
  });

  if (token) {
    const trimmed = token.trim();
    if (/^(Bot|Bearer)\s+/i.test(trimmed)) {
      headers.set("Authorization", trimmed);
    } else if (
      isDiscordApiHost(source.hostname) &&
      source.pathname.startsWith("/api/")
    ) {
      headers.set("Authorization", `Bot ${trimmed}`);
    } else {
      headers.set("Authorization", `Bearer ${trimmed}`);
    }
  }
  return headers;
}

async function fetchUpstreamSource(
  source: URL,
  options: { sendToken?: boolean } = {},
): Promise<unknown> {
  const headers = buildUpstreamHeaders(
    source,
    options.sendToken === false
      ? undefined
      : process.env.DISCORD_TOKEN?.trim() || undefined,
  );

  let response: Response;
  try {
    response = await fetch(source.toString(), {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    const reason =
      error instanceof Error && error.name === "TimeoutError"
        ? "timed out"
        : "could not be reached";
    throw new SyncError(
      `Upstream shop source ${reason}. Cached items remain available.`,
      { status: 502, code: "UPSTREAM_UNREACHABLE" },
    );
  }

  if (!response.ok) {
    throw new SyncError(
      `Upstream shop source returned HTTP ${response.status}. Cached items remain available.`,
      { status: 502, code: "UPSTREAM_BAD_STATUS" },
    );
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    throw new SyncError(
      "Upstream shop source did not return valid JSON. Cached items remain available.",
      { status: 502, code: "UPSTREAM_INVALID_JSON" },
    );
  }
}

/**
 * Fetches the configured source, normalizes its items and adds every SKU that
 * is not in the catalogue yet. Existing rows are never rewritten, so curated
 * previews, official prices, operator overrides, hidden flags and drop
 * freshness ages survive repeated syncs. New SKUs are inserted with
 * firstSeenAt = lastSyncedAt = now so they sort first and carry the NEW tag
 * for seven days.
 */
export async function performSync(): Promise<SyncResult> {
  const explicitUrl = process.env.DISCORD_SHOP_SOURCE_URL?.trim() || "";
  const configuredUrl = explicitUrl || DEFAULT_CATALOG_SOURCE_URL;
  const sourceUrl = isValidHttpUrl(configuredUrl);
  if (!sourceUrl) {
    throw new SyncError(
      "DISCORD_SHOP_SOURCE_URL must be a valid http(s) URL.",
      { status: 503, code: "INVALID_SOURCE_URL" },
    );
  }

  // A token is only sent when the operator configured the source explicitly;
  // the built-in public mirror never receives a Discord token.
  const payload = await fetchUpstreamSource(sourceUrl, {
    sendToken: Boolean(explicitUrl),
  });
  const { items, skipped, skippedReasons } = normalizeUpstreamPayload(payload);
  if (items.length === 0) {
    throw new SyncError(
      "Upstream source returned no usable collectibles. The existing catalogue was left unchanged.",
      { status: 502, code: "NO_VALID_ITEMS" },
    );
  }
  if (skipped > 0) {
    console.warn("[sync] skipped upstream entries", skipped, skippedReasons);
  }

  const now = new Date();
  const existing = await prisma.shopItem.findMany({ select: { skuId: true } });
  const existingSkus = new Set(existing.map((item) => item.skuId));
  const fresh = items.filter((item) => !existingSkus.has(item.skuId));
  const matched = items.length - fresh.length;

  const operations = fresh.map((item) =>
    prisma.shopItem.upsert({
      where: { skuId: item.skuId },
      // Never touch an existing row (including one inserted concurrently).
      update: {},
      create: {
        skuId: item.skuId,
        name: item.name,
        description: item.description,
        category: item.category,
        collection: item.collection,
        assetUrl: item.assetUrl,
        animatedAssetUrl: item.animatedAssetUrl,
        animatedAssetKind: item.animatedAssetKind,
        backdropUrl: item.backdropUrl,
        bundleItems: JSON.stringify(item.bundleItems),
        palette: item.palette,
        paletteLabel: item.paletteLabel,
        accentColor: item.accentColor,
        officialPriceCents: item.officialPriceCents,
        officialOrbPrice: item.officialOrbPrice,
        frameData: item.frameData ? JSON.stringify(item.frameData) : null,
        customPriceOverrideCents: null,
        isHidden: false,
        firstSeenAt: now,
        lastSyncedAt: now,
      },
    }),
  );

  // Chunked transactions keep SQLite parameter counts well under the limit.
  const CHUNK_SIZE = 100;
  for (let index = 0; index < operations.length; index += CHUNK_SIZE) {
    await prisma.$transaction(operations.slice(index, index + CHUNK_SIZE));
  }

  return {
    added: fresh.length,
    updated: 0,
    matched,
    total: items.length,
    skipped,
    syncedAt: now.toISOString(),
  };
}
