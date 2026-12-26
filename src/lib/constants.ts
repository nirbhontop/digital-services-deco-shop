export const SHOP_CATEGORIES = [
  "AVATAR_DECORATION",
  "PROFILE_EFFECT",
  "NAMEPLATE",
  "PROFILE_FRAME",
  "BANNER",
  "BUNDLE",
] as const;

export type ShopCategory = (typeof SHOP_CATEGORIES)[number];

export const BRAND_BLURPLE = "#5865F2";

export const SHOP_CATEGORY_ORDER: readonly ShopCategory[] = SHOP_CATEGORIES;

export interface CategoryMeta {
  label: string;
  shortLabel: string;
  defaultAccent: string;
  /** Keywords used when a source omits a clean category value. */
  keywords: string[];
}

export const CATEGORY_META: Record<ShopCategory, CategoryMeta> = {
  AVATAR_DECORATION: {
    label: "Avatar Decorations",
    shortLabel: "Decorations",
    defaultAccent: BRAND_BLURPLE,
    keywords: ["avatar decoration", "avatar_decoration", "avatar-decoration", "decoration"],
  },
  PROFILE_EFFECT: {
    label: "Profile Effects",
    shortLabel: "Effects",
    defaultAccent: "#6D79F5",
    keywords: ["profile effect", "profile_effect", "profile-effect", "effect"],
  },
  NAMEPLATE: {
    label: "Nameplates",
    shortLabel: "Nameplates",
    defaultAccent: "#7E6BF2",
    keywords: ["nameplate", "name plate", "name_plate", "name-plate"],
  },
  PROFILE_FRAME: {
    label: "Profile Frames",
    shortLabel: "Frames",
    defaultAccent: "#8492F5",
    keywords: ["profile frame", "profile_frame", "profile-frame", "frame"],
  },
  BANNER: {
    label: "Banners",
    shortLabel: "Banners",
    defaultAccent: "#4779E8",
    keywords: ["banner", "profile banner", "profile_banner"],
  },
  BUNDLE: {
    label: "Bundles",
    shortLabel: "Bundles",
    defaultAccent: "#5B65E8",
    keywords: ["bundle", "bundles", "pack", "set", "kit"],
  },
};

export const CATEGORY_LABELS: Record<ShopCategory, string> = {
  AVATAR_DECORATION: CATEGORY_META.AVATAR_DECORATION.label,
  PROFILE_EFFECT: CATEGORY_META.PROFILE_EFFECT.label,
  NAMEPLATE: CATEGORY_META.NAMEPLATE.label,
  PROFILE_FRAME: CATEGORY_META.PROFILE_FRAME.label,
  BANNER: CATEGORY_META.BANNER.label,
  BUNDLE: CATEGORY_META.BUNDLE.label,
};

/** Discord nameplate palette slugs → hex + display label. */
export const NAMEPLATE_PALETTES: Record<string, { hex: string; label: string }> = {
  crimson: { hex: "#F23F43", label: "Crimson" },
  cobalt: { hex: "#4E9CF5", label: "Cobalt" },
  berry: { hex: "#EC48BD", label: "Berry" },
  violet: { hex: "#9B6DFF", label: "Violet" },
  sky: { hex: "#4CC3FF", label: "Sky" },
  bubble_gum: { hex: "#FF7EB6", label: "Bubble Gum" },
  forest: { hex: "#3BA55C", label: "Forest" },
  lemon: { hex: "#F5C84C", label: "Lemon" },
  teal: { hex: "#1FBFB8", label: "Teal" },
  clover: { hex: "#57F287", label: "Clover" },
  white: { hex: "#D8DEE8", label: "White" },
  black: { hex: "#6B7280", label: "Black" },
};

export const NEW_WINDOW_DAYS = 7;

export function isShopCategory(value: unknown): value is ShopCategory {
  return (
    typeof value === "string" &&
    (SHOP_CATEGORIES as readonly string[]).includes(value)
  );
}

const CATEGORY_ALIASES: Record<string, ShopCategory> = {
  avatar_decoration: "AVATAR_DECORATION",
  "avatar-decoration": "AVATAR_DECORATION",
  "avatar decoration": "AVATAR_DECORATION",
  decoration: "AVATAR_DECORATION",
  decorations: "AVATAR_DECORATION",
  avatar: "AVATAR_DECORATION",
  avatar_decoration_shop: "AVATAR_DECORATION",
  profile_effect: "PROFILE_EFFECT",
  "profile-effect": "PROFILE_EFFECT",
  "profile effect": "PROFILE_EFFECT",
  effect: "PROFILE_EFFECT",
  effects: "PROFILE_EFFECT",
  nameplate: "NAMEPLATE",
  nameplates: "NAMEPLATE",
  name_plate: "NAMEPLATE",
  "name-plate": "NAMEPLATE",
  "name plate": "NAMEPLATE",
  profile_frame: "PROFILE_FRAME",
  "profile-frame": "PROFILE_FRAME",
  "profile frame": "PROFILE_FRAME",
  frame: "PROFILE_FRAME",
  frames: "PROFILE_FRAME",
  banner: "BANNER",
  banners: "BANNER",
  profile_banner: "BANNER",
  "profile-banner": "BANNER",
  "profile banner": "BANNER",
  bundle: "BUNDLE",
  bundles: "BUNDLE",
  pack: "BUNDLE",
  packs: "BUNDLE",
  set: "BUNDLE",
  kit: "BUNDLE",
};

/**
 * Accepts canonical enum values, snake-case, human labels and common aliases.
 */
export function normalizeCategory(value: unknown): ShopCategory | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase().replace(/\s+/g, "_");
  if (isShopCategory(upper)) return upper;

  const lower = trimmed.toLowerCase().replace(/\s+/g, " ");
  const direct = CATEGORY_ALIASES[lower];
  if (direct) return direct;

  const snake = lower.replace(/[\s-]+/g, "_");
  const snakeMatch = CATEGORY_ALIASES[snake];
  if (snakeMatch) return snakeMatch;

  // Last resort: substring inference for labels like "Avatar Decoration (Animated)".
  for (const category of SHOP_CATEGORIES) {
    const meta = CATEGORY_META[category];
    if (meta.keywords.some((keyword) => lower.includes(keyword))) {
      return category;
    }
  }

  return null;
}

export function inferCategoryFromText(text: string): ShopCategory | null {
  const lower = text.toLowerCase();
  if (lower.includes("bundle") || lower.includes("kit") || lower.includes("set")) {
    return "BUNDLE";
  }
  if (lower.includes("nameplate") || lower.includes("nmp")) return "NAMEPLATE";
  if (lower.includes("profile frame") || lower.includes("profile_frame") || lower.includes("frame")) {
    return "PROFILE_FRAME";
  }
  if (lower.includes("banner") || lower.includes("bnr")) return "BANNER";
  if (lower.includes("effect") || lower.includes("prf")) return "PROFILE_EFFECT";
  if (
    lower.includes("decor") ||
    lower.includes("halo") ||
    lower.includes("ring") ||
    lower.includes("avd")
  ) {
    return "AVATAR_DECORATION";
  }
  return null;
}
