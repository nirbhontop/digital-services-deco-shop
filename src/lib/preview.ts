import {
  NAMEPLATE_PALETTES,
  SHOP_CATEGORIES,
  type ShopCategory,
} from "./constants";
import type {
  BundleItemDTO,
  BundlePieceRole,
  FrameConfig,
  ShopItemDTO,
} from "./types";

export type NeutralAvatarMode = "dark" | "ash" | "light";
export type AvatarMode = NeutralAvatarMode | "custom";

export interface AvatarChoice {
  mode: AvatarMode;
  customUrl: string | null;
}

/** A real collectible rendered inside a preview (from the catalogue or a bundle). */
export interface PreviewPiece {
  skuId: string | null;
  name: string;
  assetUrl: string | null;
  animatedAssetUrl: string | null;
  animatedAssetKind: string | null;
  palette: string | null;
  paletteLabel: string | null;
  frame: FrameConfig | null;
}

export interface ProfileIdentity {
  displayName: string;
  username: string;
  bio: string;
  avatarMode: AvatarMode;
  customAvatarUrl: string | null;
}

export type ProfileStackKey =
  | "decoration"
  | "banner"
  | "effect"
  | "nameplate"
  | "frame";
export type ProfileStack = Record<ProfileStackKey, PreviewPiece | null>;
export type ProfileContext = "main" | "server";

/** Neutral placeholder identity — never a fabricated persona. */
export const DEFAULT_PROFILE = {
  displayName: "Display Name",
  username: "username",
  bio: "Your bio appears here.",
} as const;

export const DEFAULT_IDENTITY: ProfileIdentity = {
  displayName: DEFAULT_PROFILE.displayName,
  username: DEFAULT_PROFILE.username,
  bio: DEFAULT_PROFILE.bio,
  avatarMode: "dark",
  customAvatarUrl: null,
};

export const AVATAR_MODES: readonly {
  id: AvatarMode;
  label: string;
  description: string;
}[] = [
  { id: "dark", label: "Dark", description: "Dark placeholder avatar" },
  { id: "ash", label: "Ash", description: "Ash placeholder avatar" },
  { id: "light", label: "Light", description: "Light placeholder avatar" },
  { id: "custom", label: "Custom", description: "Use your own avatar image" },
] as const;

export const NEUTRAL_AVATAR_COLORS: Record<
  NeutralAvatarMode,
  { background: string; foreground: string }
> = {
  dark: { background: "#1E1F22", foreground: "#6D6F78" },
  ash: { background: "#4E5058", foreground: "#B5BAC1" },
  light: { background: "#DBDEE1", foreground: "#4E5058" },
};

export const BUNDLE_ROLE_LABELS: Record<BundlePieceRole, string> = {
  decoration: "Avatar decoration",
  effect: "Profile effect",
  nameplate: "Nameplate",
  frame: "Profile frame",
};

export const BUNDLE_ROLE_COLORS: Record<BundlePieceRole, string> = {
  decoration: "#EB459E",
  effect: "#A78BFA",
  nameplate: "#57F287",
  frame: "#949BA4",
};

export const SHOP_TABS: readonly { id: "ALL" | ShopCategory; label: string }[] = [
  { id: "ALL", label: "All" },
  ...SHOP_CATEGORIES.map((category) => ({
    id: category,
    label: categoryLabel(category),
  })),
];

function categoryLabel(category: ShopCategory): string {
  switch (category) {
    case "AVATAR_DECORATION":
      return "Avatar Decorations";
    case "PROFILE_EFFECT":
      return "Profile Effects";
    case "NAMEPLATE":
      return "Nameplates";
    case "PROFILE_FRAME":
      return "Profile Frames";
    case "BANNER":
      return "Banners";
    case "BUNDLE":
      return "Bundles";
  }
}

export function emptyProfileStack(): ProfileStack {
  return {
    decoration: null,
    banner: null,
    effect: null,
    nameplate: null,
    frame: null,
  };
}

export function pieceFromShopItem(item: ShopItemDTO): PreviewPiece {
  return {
    skuId: item.skuId,
    name: item.name,
    assetUrl: item.assetUrl,
    animatedAssetUrl: item.animatedAssetUrl,
    animatedAssetKind: item.animatedAssetKind,
    palette: item.palette,
    paletteLabel: item.paletteLabel,
    frame: item.frame ?? null,
  };
}

export function pieceFromBundleItem(piece: BundleItemDTO): PreviewPiece {
  return {
    skuId: piece.skuId,
    name: piece.name,
    assetUrl: piece.assetUrl,
    animatedAssetUrl: piece.animatedAssetUrl,
    animatedAssetKind: piece.animatedAssetKind,
    palette: piece.palette,
    paletteLabel: piece.paletteLabel,
    frame: piece.frame ?? null,
  };
}

/**
 * Applies a clicked catalogue item to the try-on stack. Bundles fill every
 * slot they contain, including profile frames when the bundle ships one.
 */
export function applyItemToStack(
  stack: ProfileStack,
  item: ShopItemDTO,
  catalog: readonly ShopItemDTO[],
): ProfileStack {
  const next: ProfileStack = { ...stack };

  if (item.category === "AVATAR_DECORATION") {
    next.decoration = pieceFromShopItem(item);
  } else if (item.category === "PROFILE_EFFECT") {
    next.effect = pieceFromShopItem(item);
  } else if (item.category === "NAMEPLATE") {
    next.nameplate = pieceFromShopItem(item);
  } else if (item.category === "PROFILE_FRAME") {
    if (item.frame) next.frame = pieceFromShopItem(item);
  } else if (item.category === "BANNER") {
    next.banner = pieceFromShopItem(item);
  } else if (item.category === "BUNDLE") {
    for (const piece of item.bundleItems) {
      if (piece.role === "frame") {
        if (piece.frame) next.frame = pieceFromBundleItem(piece);
        continue;
      }
      if (!piece.assetUrl) continue;
      if (piece.role === "decoration") next.decoration = pieceFromBundleItem(piece);
      else if (piece.role === "effect") next.effect = pieceFromBundleItem(piece);
      else if (piece.role === "nameplate") next.nameplate = pieceFromBundleItem(piece);
    }
    if (item.backdropUrl) {
      const bannerItem = catalog.find(
        (candidate) =>
          candidate.category === "BANNER" &&
          (candidate.assetUrl === item.backdropUrl ||
            candidate.collection === item.collection),
      );
      next.banner = bannerItem
        ? pieceFromShopItem(bannerItem)
        : {
            skuId: null,
            name: `${item.collection} Banner`,
            assetUrl: item.backdropUrl,
            animatedAssetUrl: null,
            animatedAssetKind: null,
            palette: null,
            paletteLabel: null,
            frame: null,
          };
    }
  }

  return next;
}

export function avatarFromIdentity(identity: ProfileIdentity): AvatarChoice {
  return { mode: identity.avatarMode, customUrl: identity.customAvatarUrl };
}

export function paletteHex(palette: string | null | undefined): string | null {
  if (!palette) return null;
  return NAMEPLATE_PALETTES[palette]?.hex ?? null;
}

export function paletteLabel(
  palette: string | null | undefined,
  label?: string | null,
): string | null {
  if (label && label.trim()) return label.trim();
  if (!palette) return null;
  return NAMEPLATE_PALETTES[palette]?.label ?? palette;
}

/** True when an item's animated render is a video file (WebM/MP4). */
export function isVideoAnimated(item: {
  animatedAssetUrl: string | null;
  animatedAssetKind: string | null;
}): boolean {
  if (!item.animatedAssetUrl) return false;
  if (item.animatedAssetKind === "VIDEO") return true;
  if (item.animatedAssetKind === "IMAGE") return false;
  return /\.(webm|mp4)(\?|$)/i.test(item.animatedAssetUrl);
}
