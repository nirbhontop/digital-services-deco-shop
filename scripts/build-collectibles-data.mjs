#!/usr/bin/env node
/**
 * Builds prisma/data/collectibles.json from real, public Discord Shop mirrors.
 *
 * Sources (re-fetched at build time unless --cache is passed):
 *   1. https://api.discordquest.com/api/collectibles
 *      Full catalogue: every collection + product (type 0 decoration, 1 effect,
 *      2 nameplate, 3 profile frame, 1000 bundle), prices, item entries, frame
 *      layer configs, bundle pieces and catalog banners.
 *   2. https://github.com/litruv/discord-collectibles/releases/download/latest/
 *        avatardecorations.json, nameplate.json, profileeffects.json
 *      Explicit static / animated asset URLs, nameplate palette labels. Fills
 *      in older effect products whose DQ item entries omit asset fields.
 *   3. https://dripcord.me/api/catalog/by-skus/?skus=...
 *      Public item mirror that supplies real static + animated renders for the
 *      remaining effect SKUs whose asset fields are missing from sources 1 & 2.
 *
 * Usage:
 *   node scripts/build-collectibles-data.mjs
 *   node scripts/build-collectibles-data.mjs --cache <dir-with-the-json-files>
 *
 * Build rules:
 *   - Every collection and product is included; retired / unpublished entries
 *     stay in. Only type 3000 (non-collectible Nitro credit / badge) is skipped.
 *   - Duplicate SKUs across collections (old vs. re-released collection, shared
 *     bundles) resolve to the richer collection: banner present first, then
 *     more products.
 *   - Orb-only products get officialPriceCents 0 + officialOrbPrice. USD-priced
 *     products keep officialPriceCents and carry officialOrbPrice when Discord
 *     also lists Orbs. Zero-USD products stay at 0.
 *   - Every collection with a catalog banner gets one BANNER row whose skuId is
 *     the collection sku_id, anchored on the lowest positive USD single (else
 *     lowest positive Orb single, else 0).
 *   - Frames carry a FrameConfig whose layer images live at
 *     cdn.discordapp.com/media/v1/collectibles-shop/<sku>/<layerId>/static.
 *   - Bundles without fg_static fall back to a real bundled piece render
 *     (effect piece first, then any piece).
 *   - Deterministic relative freshness: known recent drops keep their age so
 *     the 7-day NEW tag stays readable; all other collections get unique ages
 *     starting at 75 days.
 *
 * Nothing here invents a SKU, name, asset URL or price.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = path.join(ROOT, "prisma", "data", "collectibles.json");

const SOURCES = {
  collectibles: "https://api.discordquest.com/api/collectibles",
  decorations:
    "https://github.com/litruv/discord-collectibles/releases/download/latest/avatardecorations.json",
  nameplates:
    "https://github.com/litruv/discord-collectibles/releases/download/latest/nameplate.json",
  effects:
    "https://github.com/litruv/discord-collectibles/releases/download/latest/profileeffects.json",
  dripcord: "https://dripcord.me/api/catalog/by-skus/",
};

const CACHE_FILES = {
  collectibles: "dq-collectibles.json",
  decorations: "litruv-avatardecorations.json",
  nameplates: "litruv-nameplate.json",
  effects: "litruv-profileeffects.json",
  dripcord: "dripcord-effects.json",
};

const DRIPCORD_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Referer: "https://dripcord.me/",
};

// ── Categories / roles ──────────────────────────────────────────────────────

const CATEGORY_BY_TYPE = {
  0: "AVATAR_DECORATION",
  1: "PROFILE_EFFECT",
  2: "NAMEPLATE",
  3: "PROFILE_FRAME",
  1000: "BUNDLE",
};

const ROLE_BY_TYPE = {
  0: "decoration",
  1: "effect",
  2: "nameplate",
  3: "frame",
};

const ROLE_LABEL = {
  decoration: "avatar decoration",
  effect: "profile effect",
  nameplate: "nameplate",
  frame: "profile frame",
};

const CATEGORY_DEFAULT_ACCENT = {
  AVATAR_DECORATION: "#5865F2",
  PROFILE_EFFECT: "#6D79F5",
  NAMEPLATE: "#7E6BF2",
  PROFILE_FRAME: "#8492F5",
  BANNER: "#4779E8",
  BUNDLE: "#5B65E8",
};

const FRAME_ORDERS = new Set(["front", "back"]);
const FRAME_ANCHORS = new Set(["top", "bottom", "center"]);
const FRAME_LAYER_TYPES = new Set(["staple", "rail", "border"]);

// ── Palette helpers ─────────────────────────────────────────────────────────

const PALETTE_HEX = {
  crimson: "#F23F43",
  cobalt: "#4E9CF5",
  berry: "#EC48BD",
  violet: "#9B6DFF",
  sky: "#4CC3FF",
  bubble_gum: "#FF7EB6",
  forest: "#3BA55C",
  lemon: "#F5C84C",
  teal: "#1FBFB8",
  clover: "#57F287",
  white: "#D8DEE8",
  black: "#6B7280",
};

const PALETTE_LABEL = {
  crimson: "Crimson",
  cobalt: "Cobalt",
  berry: "Berry",
  violet: "Violet",
  sky: "Sky",
  bubble_gum: "Bubble Gum",
  forest: "Forest",
  lemon: "Lemon",
  teal: "Teal",
  clover: "Clover",
  white: "White",
  black: "Black",
};

// Our own price map, keyed by official USD cents (never used for orb-only or $0).
// Operator price list: 4.99→1.35, 5.99→1.65, 6.99→1.90, 7.99→2.30, 8.99→2.70,
// 9.99→3.00, 11.99→3.50, 12.99→3.60, 15.99→4.10, 16.99→4.70, 17.99→5.20,
// 23.99→7.80, 28.99→11.00. Tiers not listed are linearly interpolated between
// the nearest anchors (below 4.99 extrapolated from the first two).
const PRICE_RULES = {
  399: 105,
  499: 135,
  599: 165,
  699: 190,
  799: 230,
  899: 270,
  999: 300,
  1099: 325,
  1199: 350,
  1299: 360,
  1499: 395,
  1599: 410,
  1699: 470,
  1799: 520,
  1999: 625,
  2099: 675,
  2399: 780,
  2699: 995,
  2899: 1100,
  3099: 1205,
  3499: 1420,
  3799: 1580,
};

// One per-item override and one hidden item so those admin paths stay exercised.
const OVERRIDES = {
  "1579627916692693103": 425, // Doctor Doom (Base) — priced below its tier
};
const HIDDEN = new Set([
  "1488244383466651909", // Chococat — kept out of the window for now
]);

// Known recent drops keep relative freshness so NEW lands on real recent sets.
const RECENT_COLLECTION_AGE = new Map([
  ["Avengers: Doomsday", 1],
  ["Winter Hello Kitty And Friends", 2],
  ["12 Days of Discord", 3],
  ["Dark Mode Friday", 5],
  ["Deadpool/Wolverine", 9],
  ["Dead by Daylight", 14],
  ["The Nightmare Before Christmas", 21],
  ["Hello Kitty and Friends", 28],
  ["Gothica", 36],
  ["Arcane", 44],
  ["Zodiac", 52],
  ["Cyberpunk", 61],
  ["TRON", 72],
]);
const OLDER_AGE_START = 75;
const OLDER_AGE_STEP = 2;

// ── Small utilities ─────────────────────────────────────────────────────────

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, maxLength = 320) {
  if (typeof value !== "string") return "";
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  return trimmed.length > maxLength
    ? `${trimmed.slice(0, maxLength - 1).trimEnd()}…`
    : trimmed;
}

function httpUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

function intToHex(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const n = Math.max(0, Math.floor(value));
  return `#${n.toString(16).padStart(6, "0").toUpperCase()}`;
}

function luma(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  return (
    0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)
  );
}

function accentFromStyles(styles, fallback = "#5865F2") {
  const colors = asArray(styles?.background_colors)
    .map(intToHex)
    .filter((hex) => hex && luma(hex) >= 48);
  colors.sort((a, b) => luma(b) - luma(a));
  return colors[0] ?? fallback;
}

function decorationUrls(asset) {
  return {
    static: `https://cdn.discordapp.com/avatar-decoration-presets/${asset}.png?passthrough=false`,
    animated: `https://cdn.discordapp.com/avatar-decoration-presets/${asset}.png?passthrough=true`,
  };
}

function nameplateUrls(assetPath) {
  const base = `https://cdn.discordapp.com/assets/collectibles/${assetPath}`;
  const normalized = base.endsWith("/") ? base : `${base}/`;
  return {
    static: `${normalized}static.png`,
    animated: `${normalized}asset.webm`,
  };
}

function findRole(assets, role) {
  if (!Array.isArray(assets)) return null;
  const url = assets.find((asset) => asset?.role === role)?.url;
  return httpUrl(url);
}

/** Prices["0"] carries the US list price; "4" is the Nitro alternate. */
function readDqPrices(product) {
  const entries = asArray(product?.prices?.["0"]?.country_prices?.prices);
  const usd = entries.find((entry) => entry?.currency === "usd");
  const orb = entries.find((entry) => entry?.currency === "discord_orb");
  const usdCents =
    typeof usd?.amount === "number" && Number.isFinite(usd.amount) && usd.amount >= 0
      ? Math.round(usd.amount)
      : null;
  const orbAmount =
    typeof orb?.amount === "number" && Number.isFinite(orb.amount) && orb.amount > 0
      ? Math.round(orb.amount)
      : null;
  return { usdCents, orbAmount };
}

function rawCollections(raw) {
  // DQ returns a numeric-keyed object wrapper ("0".."115"); live may be an array.
  const list = Array.isArray(raw) ? raw : isRecord(raw) ? Object.values(raw) : [];
  return list.filter((c) => isRecord(c) && Array.isArray(c.products));
}

function inlineEffectUrls(entry) {
  const e = isRecord(entry) ? entry : {};
  const firstEffect = asArray(e.effects).find(isRecord);
  return {
    staticUrl:
      httpUrl(e.reducedMotionSrc) ??
      httpUrl(e.staticFrameSrc) ??
      httpUrl(e.thumbnailPreviewSrc),
    animatedUrl: httpUrl(firstEffect?.src) ?? httpUrl(e.src),
  };
}

function effectInlineComplete(entry) {
  const urls = inlineEffectUrls(entry);
  return Boolean(urls.staticUrl && urls.animatedUrl);
}

function litEffectComplete(lit) {
  return Boolean(findRole(lit?.assets, "reduced_motion") && findRole(lit?.assets, "effect_0"));
}

// ── Loading sources ─────────────────────────────────────────────────────────

function cachePath(cacheDir, key) {
  return path.join(cacheDir, CACHE_FILES[key]);
}

async function fetchJson(url, headers = {}) {
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "deco-collectibles-data/1.0", ...headers },
  });
  if (!response.ok) {
    throw new Error(`${url} returned HTTP ${response.status}`);
  }
  return response.json();
}

function readCacheJson(cacheDir, key) {
  const file = cachePath(cacheDir, key);
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  console.log(`[data] cache ${key}: ${file}`);
  return parsed;
}

async function loadCoreSources(cacheDir) {
  const loaded = {};
  for (const key of ["collectibles", "decorations", "nameplates", "effects"]) {
    if (cacheDir) {
      loaded[key] = readCacheJson(cacheDir, key);
      continue;
    }
    console.log(`[data] fetching ${key}: ${SOURCES[key]}`);
    loaded[key] = await fetchJson(SOURCES[key]);
  }
  return loaded;
}

/** Every effect SKU (standalone or bundled) lacking a render in sources 1 & 2. */
function findEffectSkusNeedingMirror(collections, effectsBySku) {
  const needed = new Set();
  const check = (sku, entry) => {
    if (!sku) return;
    if (litEffectComplete(effectsBySku.get(sku))) return;
    if (effectInlineComplete(entry)) return;
    needed.add(sku);
  };
  for (const collection of collections) {
    for (const product of collection.products) {
      if (!isRecord(product)) continue;
      const sku = text(product.sku_id, 128);
      if (product.type === 1) check(sku, product.items?.[0]);
      if (product.type === 1000) {
        for (const item of asArray(product.items)) {
          if (isRecord(item) && item.type === 1) check(text(item.sku_id, 128), item);
        }
      }
    }
  }
  return [...needed].sort();
}

async function loadDripcordEffects(cacheDir, skusNeeding) {
  if (cacheDir) {
    const cached = readCacheJson(cacheDir, "dripcord");
    const items = asArray(cached?.items).filter(isRecord);
    return new Map(items.map((item) => [text(item.skuId, 128), item]).filter(([sku]) => sku));
  }
  if (skusNeeding.length === 0) return new Map();
  const url = `${SOURCES.dripcord}?skus=${encodeURIComponent(skusNeeding.join(","))}`;
  console.log(`[data] fetching dripcord effects for ${skusNeeding.length} sku(s)`);
  const payload = await fetchJson(url, DRIPCORD_HEADERS);
  const items = asArray(payload?.items).filter(isRecord);
  return new Map(items.map((item) => [text(item.skuId, 128), item]).filter(([sku]) => sku));
}

// ── Build ───────────────────────────────────────────────────────────────────

function build(collections, litruv, dripcordBySku) {
  const problems = [];
  const fallbackBundles = [];
  const stats = {
    mirrorEffectsUsed: 0,
    litruvEffectsUsed: 0,
  };

  const decorationsBySku = new Map(
    asArray(litruv.decorations?.items).filter(isRecord).map((item) => [item.skuId, item]),
  );
  const effectsBySku = new Map(
    asArray(litruv.effects?.items).filter(isRecord).map((item) => [item.skuId, item]),
  );
  const nameplatesBySku = new Map(
    asArray(litruv.nameplates?.items).filter(isRecord).map((item) => [item.skuId, item]),
  );

  // Canonical item entries for bundle pieces whose bundle omits a component.
  const productItemBySku = new Map();
  for (const collection of collections) {
    for (const product of collection.products) {
      if (!isRecord(product) || product.type === 1000) continue;
      const sku = text(product.sku_id, 128);
      const entry = asArray(product.items)[0];
      if (sku && isRecord(entry) && !productItemBySku.has(sku)) {
        productItemBySku.set(sku, entry);
      }
    }
  }

  // Freshness ages: known recent sets, then deterministic unique ages for all.
  const ageByCollection = new Map(RECENT_COLLECTION_AGE);
  const olderNames = [
    ...new Set(
      collections
        .map((collection) => text(collection.name, 64))
        .filter((name) => name && !ageByCollection.has(name)),
    ),
  ].sort((a, b) => a.localeCompare(b));
  olderNames.forEach((name, index) => {
    ageByCollection.set(name, OLDER_AGE_START + index * OLDER_AGE_STEP);
  });

  function resolveDecoration(sku, asset) {
    if (!asset) return null;
    const lit = decorationsBySku.get(sku);
    const urls = decorationUrls(asset);
    return {
      assetUrl: findRole(lit?.assets, "static") ?? urls.static,
      animatedAssetUrl: findRole(lit?.assets, "animated") ?? urls.animated,
      animatedAssetKind: "IMAGE",
    };
  }

  function resolveEffect(sku, entry) {
    const lit = effectsBySku.get(sku);
    const inline = inlineEffectUrls(entry);
    const mirror = dripcordBySku.get(sku);
    const litStatic = findRole(lit?.assets, "reduced_motion");
    const litAnimated = findRole(lit?.assets, "effect_0");
    const staticUrl =
      litStatic ??
      inline.staticUrl ??
      httpUrl(lit?.thumbnailUrl) ??
      httpUrl(mirror?.staticImageUrl);
    const animatedUrl =
      litAnimated ?? inline.animatedUrl ?? httpUrl(mirror?.animatedImageUrl);
    if (!staticUrl || !animatedUrl) return null;
    if (!inline.staticUrl || !inline.animatedUrl) {
      if (litStatic && litAnimated) stats.litruvEffectsUsed += 1;
      else if (mirror) stats.mirrorEffectsUsed += 1;
    }
    return {
      assetUrl: staticUrl,
      animatedAssetUrl: animatedUrl,
      animatedAssetKind: "IMAGE",
    };
  }

  function resolveNameplate(sku, asset, entry) {
    if (!asset) return null;
    const lit = nameplatesBySku.get(sku);
    const urls = nameplateUrls(asset);
    const palette = text(entry?.palette, 64) || text(lit?.palette, 64) || null;
    const paletteLabel = palette
      ? text(lit?.paletteLabel, 64) || PALETTE_LABEL[palette] || palette
      : null;
    return {
      assetUrl: findRole(lit?.assets, "static") ?? urls.static,
      animatedAssetUrl: findRole(lit?.assets, "animated") ?? urls.animated,
      animatedAssetKind: "VIDEO",
      palette,
      paletteLabel,
      paletteHex: palette ? (PALETTE_HEX[palette] ?? null) : null,
    };
  }

  function frameUrl(frameSku, layerId) {
    return `https://cdn.discordapp.com/media/v1/collectibles-shop/${frameSku}/${layerId}/static`;
  }

  function representativeLayerUrl(layers) {
    const rank = (layer) =>
      `${layer.order === "front" ? "0" : "1"}-${
        layer.anchor === "top" ? "0" : layer.anchor === "bottom" ? "1" : "2"
      }-${layer.layerType === "staple" ? "0" : layer.layerType === "rail" ? "1" : "2"}`;
    return [...layers].sort((a, b) => rank(a).localeCompare(rank(b)))[0].url;
  }

  function resolveFrame(frameSku, entry) {
    const sourceLayers = asArray(entry?.layers);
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
    const layers = [];
    for (const layer of sourceLayers) {
      if (!isRecord(layer)) continue;
      const id = text(typeof layer.id === "string" ? layer.id : String(layer.id ?? ""), 64);
      const order = layer.order;
      const anchor = layer.anchor;
      const layerType = layer.type;
      if (
        !id ||
        !FRAME_ORDERS.has(order) ||
        !FRAME_ANCHORS.has(anchor) ||
        !FRAME_LAYER_TYPES.has(layerType)
      ) {
        continue;
      }
      layers.push({ id, order, anchor, layerType, url: frameUrl(frameSku, id) });
    }
    if (layers.length === 0) return null;
    return {
      config: {
        innerWidth: Math.round(innerWidth),
        overflowTop: Math.round(overflowTop),
        overflowBottom: Math.round(overflowBottom),
        overflowHorizontal: Math.round(overflowHorizontal),
        layers,
      },
      representativeUrl: representativeLayerUrl(layers),
    };
  }

  function baseEntry(product, collection, ageDays, category) {
    const prices = readDqPrices(product);
    if (prices.usdCents === null && prices.orbAmount === null) {
      problems.push(`${collection.name} / ${product.sku_id} (${product.name}): no price`);
      return null;
    }
    return {
      skuId: text(product.sku_id, 128),
      name: text(product.name, 120),
      description: "",
      category,
      collection: text(collection.name, 64) || "General",
      assetUrl: "",
      animatedAssetUrl: null,
      animatedAssetKind: null,
      backdropUrl: httpUrl(collection.catalog_banner_url),
      bundleItems: [],
      frameData: null,
      palette: null,
      paletteLabel: null,
      accentColor: accentFromStyles(
        product.styles,
        CATEGORY_DEFAULT_ACCENT[category],
      ),
      officialPriceCents: prices.usdCents ?? 0,
      officialOrbPrice: prices.orbAmount,
      _ageDays: ageDays,
    };
  }

  function decorationEntry(product, collection, ageDays) {
    const base = baseEntry(product, collection, ageDays, "AVATAR_DECORATION");
    if (!base) return null;
    const item = asArray(product.items)[0] ?? {};
    const resolved = resolveDecoration(base.skuId, item.asset);
    if (!resolved) {
      problems.push(`${collection.name} / ${product.sku_id} (${product.name}): decoration lacks asset`);
      return null;
    }
    return {
      ...base,
      description:
        text(item.label, 300) ||
        text(product.summary, 300) ||
        `Avatar decoration from the ${collection.name} collection.`,
      ...resolved,
    };
  }

  function effectEntry(product, collection, ageDays) {
    const base = baseEntry(product, collection, ageDays, "PROFILE_EFFECT");
    if (!base) return null;
    const item = asArray(product.items)[0] ?? {};
    const resolved = resolveEffect(base.skuId, item);
    if (!resolved) {
      problems.push(`${collection.name} / ${product.sku_id} (${product.name}): effect lacks static/animated asset`);
      return null;
    }
    return {
      ...base,
      description:
        text(item.accessibilityLabel, 300) ||
        text(item.label, 300) ||
        text(product.summary, 300) ||
        `Profile effect from the ${collection.name} collection.`,
      ...resolved,
    };
  }

  function nameplateEntry(product, collection, ageDays) {
    const base = baseEntry(product, collection, ageDays, "NAMEPLATE");
    if (!base) return null;
    const item = asArray(product.items)[0] ?? {};
    const resolved = resolveNameplate(base.skuId, item.asset, item);
    if (!resolved) {
      problems.push(`${collection.name} / ${product.sku_id} (${product.name}): nameplate lacks asset`);
      return null;
    }
    return {
      ...base,
      description:
        text(item.label, 300) ||
        text(product.summary, 300) ||
        `Nameplate from the ${collection.name} collection.`,
      assetUrl: resolved.assetUrl,
      animatedAssetUrl: resolved.animatedAssetUrl,
      animatedAssetKind: resolved.animatedAssetKind,
      palette: resolved.palette,
      paletteLabel: resolved.paletteLabel,
      accentColor: resolved.paletteHex ?? base.accentColor,
    };
  }

  function frameEntry(product, collection, ageDays) {
    const base = baseEntry(product, collection, ageDays, "PROFILE_FRAME");
    if (!base) return null;
    const item = asArray(product.items)[0] ?? {};
    const resolved = resolveFrame(base.skuId, item);
    if (!resolved) {
      problems.push(`${collection.name} / ${product.sku_id} (${product.name}): frame lacks layer config`);
      return null;
    }
    return {
      ...base,
      description:
        text(item.label, 300) ||
        text(product.summary, 300) ||
        `Profile frame from the ${collection.name} collection.`,
      assetUrl: resolved.representativeUrl,
      frameData: resolved.config,
    };
  }

  function bundlePiece(bundled, component, collectionName, parentSku) {
    const role = ROLE_BY_TYPE[bundled.type];
    const skuId = text(bundled.sku_id, 128);
    const name = text(bundled.name, 120);
    if (!role || !skuId || !name) {
      problems.push(`${collectionName} / ${parentSku}: invalid bundled product ${JSON.stringify(bundled?.sku_id ?? null)}`);
      return null;
    }
    const entry = isRecord(component) ? component : productItemBySku.get(skuId) ?? {};
    const piece = {
      role,
      skuId,
      name,
      assetUrl: null,
      animatedAssetUrl: null,
      animatedAssetKind: null,
      palette: null,
      paletteLabel: null,
      frame: null,
    };
    if (bundled.type === 0) {
      const resolved = resolveDecoration(skuId, entry.asset);
      if (resolved) Object.assign(piece, resolved);
    } else if (bundled.type === 1) {
      const resolved = resolveEffect(skuId, entry);
      if (resolved) Object.assign(piece, resolved);
    } else if (bundled.type === 2) {
      const resolved = resolveNameplate(skuId, entry.asset, entry);
      if (resolved) {
        piece.assetUrl = resolved.assetUrl;
        piece.animatedAssetUrl = resolved.animatedAssetUrl;
        piece.animatedAssetKind = resolved.animatedAssetKind;
        piece.palette = resolved.palette;
        piece.paletteLabel = resolved.paletteLabel;
      }
    } else if (bundled.type === 3) {
      const resolved = resolveFrame(skuId, entry);
      if (resolved) {
        piece.frame = resolved.config;
        piece.assetUrl = resolved.representativeUrl;
      }
    }
    if (!piece.assetUrl) {
      problems.push(`${collectionName} / ${parentSku}: ${role} piece ${skuId} (${name}) lacks an asset`);
    }
    return piece;
  }

  function bundleEntry(product, collection, ageDays) {
    const base = baseEntry(product, collection, ageDays, "BUNDLE");
    if (!base) return null;
    const bundled = asArray(product.bundled_products).filter(isRecord);
    if (bundled.length === 0) {
      problems.push(`${collection.name} / ${product.sku_id} (${product.name}): bundle has no pieces`);
      return null;
    }
    const components = new Map();
    for (const entry of asArray(product.items)) {
      if (!isRecord(entry)) continue;
      const sku = text(entry.sku_id, 128);
      if (sku) components.set(sku, entry);
    }
    const pieces = bundled
      .map((item) => bundlePiece(item, components.get(text(item.sku_id, 128)), collection.name, base.skuId))
      .filter(Boolean);
    if (pieces.length === 0) {
      problems.push(`${collection.name} / ${product.sku_id} (${product.name}): no usable bundle pieces`);
      return null;
    }

    const assets = isRecord(product.preview_assets) ? product.preview_assets : {};
    let assetUrl = httpUrl(assets.fg_static);
    let animatedAssetUrl = assetUrl ? httpUrl(assets.fg_video) : null;
    if (animatedAssetUrl === assetUrl) animatedAssetUrl = null;
    if (!assetUrl) {
      const fallback =
        pieces.find((piece) => piece.role === "effect" && piece.assetUrl) ??
        pieces.find((piece) => piece.assetUrl);
      if (!fallback) {
        problems.push(`${collection.name} / ${product.sku_id} (${product.name}): no fg_static and no piece render to fall back on`);
        return null;
      }
      assetUrl = fallback.assetUrl;
      animatedAssetUrl = null;
      fallbackBundles.push({
        collection: collection.name,
        bundle: base.name,
        skuId: base.skuId,
        piece: fallback.name,
        role: fallback.role,
      });
    }
    const list = pieces
      .map((piece) => `${piece.name} (${ROLE_LABEL[piece.role]})`)
      .join(", ");
    return {
      ...base,
      description: text(`One bundle, ${pieces.length} pieces: ${list}.`, 1000),
      assetUrl,
      animatedAssetUrl,
      animatedAssetKind: animatedAssetUrl ? "VIDEO" : null,
      bundleItems: pieces,
    };
  }

  function bannerEntry(collection, ageDays) {
    const bannerUrl = httpUrl(collection.catalog_banner_url);
    if (!bannerUrl) return null;
    const singles = collection.products.filter(
      (product) => isRecord(product) && product.type !== 1000 && product.type !== 3000,
    );
    let anchorCents = null;
    for (const product of singles) {
      const usd = readDqPrices(product).usdCents;
      if (usd !== null && usd > 0) {
        anchorCents = anchorCents === null ? usd : Math.min(anchorCents, usd);
      }
    }
    let anchorOrb = null;
    if (anchorCents === null) {
      for (const product of singles) {
        const orb = readDqPrices(product).orbAmount;
        if (orb !== null && orb > 0) {
          anchorOrb = anchorOrb === null ? orb : Math.min(anchorOrb, orb);
        }
      }
    }
    if (anchorCents === null && anchorOrb === null) {
      problems.push(`${collection.name}: banner has no price anchor`);
      return null;
    }
    const animated = httpUrl(collection.catalog_banner_animated_url);
    const hasDistinctAnimation = Boolean(animated && animated !== bannerUrl);
    return {
      skuId: text(collection.sku_id, 128),
      name: text(collection.name, 120),
      description: `Collection key art for the ${text(collection.name, 120)} drop.`,
      category: "BANNER",
      collection: text(collection.name, 64) || "General",
      assetUrl: bannerUrl,
      animatedAssetUrl: hasDistinctAnimation ? animated : null,
      animatedAssetKind: hasDistinctAnimation ? "VIDEO" : null,
      backdropUrl: null,
      bundleItems: [],
      frameData: null,
      palette: null,
      paletteLabel: null,
      accentColor: accentFromStyles(
        collection.styles,
        CATEGORY_DEFAULT_ACCENT.BANNER,
      ),
      officialPriceCents: anchorCents ?? 0,
      officialOrbPrice: anchorOrb,
      _ageDays: ageDays,
    };
  }

  // Richer collections claim shared SKUs first: banner present, then more products.
  const ranked = [...collections].sort((a, b) => {
    const aBanner = a.catalog_banner_url ? 1 : 0;
    const bBanner = b.catalog_banner_url ? 1 : 0;
    if (aBanner !== bBanner) return bBanner - aBanner;
    const aCount = a.products.length;
    const bCount = b.products.length;
    if (aCount !== bCount) return bCount - aCount;
    return (
      String(a.name).localeCompare(String(b.name)) ||
      String(a.sku_id).localeCompare(String(b.sku_id))
    );
  });

  const items = [];
  const usedSkus = new Set();
  const duplicateSamples = [];
  let duplicateProducts = 0;
  let excludedExternal = 0;
  let seenExternal = new Set();
  const builderByType = new Map([
    [0, decorationEntry],
    [1, effectEntry],
    [2, nameplateEntry],
    [3, frameEntry],
    [1000, bundleEntry],
  ]);

  const addItem = (entry, sourceLabel) => {
    if (!entry) return false;
    if (!entry.skuId) {
      problems.push(`${sourceLabel}: empty sku`);
      return false;
    }
    if (usedSkus.has(entry.skuId)) {
      problems.push(`${sourceLabel}: duplicate output sku ${entry.skuId}`);
      return false;
    }
    usedSkus.add(entry.skuId);
    items.push(entry);
    return true;
  };

  for (const collection of ranked) {
    const collectionName = text(collection.name, 64) || "General";
    const ageDays = ageByCollection.get(collectionName) ?? OLDER_AGE_START;
    for (const product of collection.products) {
      if (!isRecord(product)) continue;
      const sku = text(product.sku_id, 128);
      if (product.type === 3000) {
        if (!seenExternal.has(sku)) {
          seenExternal.add(sku);
          excludedExternal += 1;
        }
        continue;
      }
      const builder = builderByType.get(product.type);
      if (!builder) {
        problems.push(`${collectionName} / ${sku}: unsupported product type ${product.type}`);
        continue;
      }
      if (usedSkus.has(sku)) {
        duplicateProducts += 1;
        if (duplicateSamples.length < 6) {
          duplicateSamples.push(`${text(product.name, 60)} (${sku}) in ${collectionName}`);
        }
        continue;
      }
      addItem(builder(product, collection, ageDays), `${collectionName} / ${sku}`);
    }
    if (collection.catalog_banner_url) {
      addItem(bannerEntry(collection, ageDays), `${collectionName} / banner`);
    }
  }

  // Apply admin-path fixtures and validate price coverage.
  let overridesApplied = 0;
  let hiddenApplied = 0;
  for (const item of items) {
    if (item.skuId in OVERRIDES) {
      item.customPriceOverrideCents = OVERRIDES[item.skuId];
      overridesApplied += 1;
    }
    if (HIDDEN.has(item.skuId)) {
      item.isHidden = true;
      hiddenApplied += 1;
    }
    if (item.officialPriceCents > 0 && !(item.officialPriceCents in PRICE_RULES)) {
      problems.push(
        `No price rule for ${item.name} (${item.skuId}) at ${item.officialPriceCents} cents`,
      );
    }
  }
  if (overridesApplied !== Object.keys(OVERRIDES).length) {
    problems.push(`Applied ${overridesApplied} overrides, expected ${Object.keys(OVERRIDES).length}`);
  }
  if (hiddenApplied !== HIDDEN.size) {
    problems.push(`Applied ${hiddenApplied} hidden flags, expected ${HIDDEN.size}`);
  }

  // Validate every emitted item and bundle piece.
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.skuId)) problems.push(`duplicate sku ${item.skuId}`);
    seen.add(item.skuId);
    if (!httpUrl(item.assetUrl)) problems.push(`${item.skuId} (${item.name}): invalid assetUrl ${JSON.stringify(item.assetUrl)}`);
    if (item.animatedAssetUrl !== null && !httpUrl(item.animatedAssetUrl)) {
      problems.push(`${item.skuId} (${item.name}): invalid animatedAssetUrl ${JSON.stringify(item.animatedAssetUrl)}`);
    }
    if (item.backdropUrl !== null && !httpUrl(item.backdropUrl)) {
      problems.push(`${item.skuId} (${item.name}): invalid backdropUrl`);
    }
    if (item.category === "PROFILE_FRAME") {
      if (!item.frameData || !Array.isArray(item.frameData.layers) || item.frameData.layers.length === 0) {
        problems.push(`${item.skuId} (${item.name}): frame missing frameData`);
      } else {
        for (const layer of item.frameData.layers) {
          if (!httpUrl(layer.url)) problems.push(`${item.skuId}: invalid frame layer URL`);
        }
      }
    } else if (item.frameData !== null) {
      problems.push(`${item.skuId} (${item.name}): non-frame has frameData`);
    }
    if (item.category === "BUNDLE") {
      if (item.bundleItems.length === 0) problems.push(`${item.skuId}: bundle without pieces`);
      for (const piece of item.bundleItems) {
        if (!httpUrl(piece.assetUrl)) problems.push(`${item.skuId}: piece ${piece.skuId} invalid assetUrl`);
        if (piece.role === "frame") {
          if (!piece.frame || !Array.isArray(piece.frame.layers) || piece.frame.layers.length === 0) {
            problems.push(`${item.skuId}: frame piece ${piece.skuId} missing frame config`);
          }
        } else if (piece.frame !== null) {
          problems.push(`${item.skuId}: non-frame piece ${piece.skuId} carries frame config`);
        }
        if (
          (piece.role === "decoration" || piece.role === "effect" || piece.role === "nameplate") &&
          !httpUrl(piece.animatedAssetUrl)
        ) {
          problems.push(`${item.skuId}: piece ${piece.skuId} missing animated asset`);
        }
      }
    } else if (item.bundleItems.length > 0) {
      problems.push(`${item.skuId} (${item.name}): non-bundle has bundleItems`);
    }
    if (item.category === "BANNER" && item.backdropUrl !== null) {
      problems.push(`${item.skuId}: banner carries backdropUrl`);
    }
  }

  const counts = {};
  for (const item of items) counts[item.category] = (counts[item.category] ?? 0) + 1;
  const banners = items.filter((item) => item.category === "BANNER");
  const frames = items.filter((item) => item.category === "PROFILE_FRAME");
  const bundles = items.filter((item) => item.category === "BUNDLE");
  const bundlePieces = bundles.reduce((sum, item) => sum + item.bundleItems.length, 0);
  const framePieces = bundles.reduce(
    (sum, item) => sum + item.bundleItems.filter((piece) => piece.role === "frame").length,
    0,
  );
  const orbOnly = items.filter(
    (item) => item.officialPriceCents === 0 && item.officialOrbPrice !== null,
  );
  const zeroUsd = items.filter(
    (item) => item.officialPriceCents === 0 && item.officialOrbPrice === null,
  );
  const withOrb = items.filter((item) => item.officialOrbPrice !== null);
  const collectionsWithBanner = new Set(banners.map((item) => item.collection));

  const report = {
    collectionsWithProducts: collections.length,
    rankedCollections: ranked.length,
    productItems: items.length - banners.length,
    duplicateProductsSkipped: duplicateProducts,
    excludedType3000: excludedExternal,
    counts,
    banners: banners.length,
    collectionsWithBanner: collectionsWithBanner.size,
    frames: frames.length,
    frameLayers: frames.reduce((sum, item) => sum + item.frameData.layers.length, 0),
    bundles: bundles.length,
    bundlePieces,
    framePieces,
    bundleFallbacks: fallbackBundles.length,
    orbOnly: orbOnly.length,
    zeroUsd: zeroUsd.length,
    withOrbPrice: withOrb.length,
    litruvEffectsUsed: stats.litruvEffectsUsed,
    mirrorEffectsUsed: stats.mirrorEffectsUsed,
    overridesApplied,
    hiddenApplied,
    priceRules: Object.keys(PRICE_RULES).length,
  };

  return { items, report, problems, duplicateSamples, fallbackBundles };
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const cacheIndex = process.argv.indexOf("--cache");
  const cacheDir = cacheIndex >= 0 ? process.argv[cacheIndex + 1] : null;
  if (cacheIndex >= 0 && !cacheDir) {
    throw new Error("--cache requires a directory path");
  }

  const sources = await loadCoreSources(cacheDir);
  const collections = rawCollections(sources.collectibles);
  const effectsBySku = new Map(
    asArray(sources.effects?.items).filter(isRecord).map((item) => [item.skuId, item]),
  );
  const needed = findEffectSkusNeedingMirror(collections, effectsBySku);
  const dripcordBySku = await loadDripcordEffects(cacheDir, needed);
  const missingMirror = needed.filter((sku) => !dripcordBySku.has(sku));
  if (missingMirror.length > 0) {
    console.warn(`[data] Dripcord mirror has no record for ${missingMirror.length} effect sku(s): ${missingMirror.join(", ")}`);
  }

  const { items, report, problems, duplicateSamples, fallbackBundles } = build(
    collections,
    sources,
    dripcordBySku,
  );

  console.log("[data] report:", JSON.stringify(report, null, 2));
  if (duplicateSamples.length > 0) {
    console.log("[data] duplicate samples (kept in richer collection):", duplicateSamples);
  }
  if (fallbackBundles.length > 0) {
    console.log("[data] bundle fg_static fallbacks:");
    for (const entry of fallbackBundles) {
      console.log(`  - ${entry.collection} / ${entry.bundle}: ${entry.role} piece "${entry.piece}"`);
    }
  }

  if (problems.length > 0) {
    console.error("[data] problems:");
    for (const problem of problems.slice(0, 50)) console.error("  -", problem);
    if (problems.length > 50) console.error(`  ... and ${problems.length - 50} more`);
    throw new Error(`${problems.length} build problem(s); refusing to write incomplete data.`);
  }

  const payload = {
    generatedBy: "scripts/build-collectibles-data.mjs",
    sources: {
      collectibles: SOURCES.collectibles,
      decorations: SOURCES.decorations,
      nameplates: SOURCES.nameplates,
      effects: SOURCES.effects,
      dripcord: SOURCES.dripcord,
    },
    priceRules: PRICE_RULES,
    items,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`[data] wrote ${items.length} items to ${path.relative(ROOT, OUT_FILE)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
