"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import clsx from "clsx";
import { CATEGORY_META } from "@/lib/constants";
import {
  applyItemToStack,
  avatarFromIdentity,
  emptyProfileStack,
  pieceFromShopItem,
  type AvatarMode,
  type ProfileIdentity,
  type ProfileStack,
} from "@/lib/preview";
import type { ShopItemDTO } from "@/lib/types";
import { AvatarBadge } from "./AvatarBadge";
import { EffectProfileCard } from "./EffectProfileCard";
import { NameplateMemberList } from "./NameplateMemberList";
import { BundlePills, ProfilePopout } from "./ProfilePopout";
import { useInView } from "./useInView";

interface CollectibleCardProps {
  item: ShopItemDTO;
  identity: ProfileIdentity;
  compareOfficial: boolean;
  onAvatarModeChange: (mode: AvatarMode) => void;
  onOpen: (item: ShopItemDTO) => void;
  /** Highlights a card that arrived through live auto-fetch. */
  isFresh?: boolean;
}

const AVATAR_SWATCHES: readonly {
  mode: AvatarMode;
  color?: string;
  label: string;
  title: string;
}[] = [
  {
    mode: "dark",
    color: "#1E1F22",
    label: "Test with dark placeholder avatar",
    title: "Dark avatar",
  },
  {
    mode: "ash",
    color: "#4E5058",
    label: "Test with ash placeholder avatar",
    title: "Ash avatar",
  },
  {
    mode: "light",
    color: "#DBDEE1",
    label: "Test with light placeholder avatar",
    title: "Light avatar",
  },
  {
    mode: "custom",
    label: "Test with your custom avatar — upload one in the live preview",
    title: "Custom avatar",
  },
];

export function CollectibleCard({
  item,
  identity,
  compareOfficial,
  onAvatarModeChange,
  onOpen,
  isFresh = false,
}: CollectibleCardProps) {
  const [hovered, setHovered] = useState(false);
  const { ref: cardRef, inView } = useInView<HTMLElement>();
  // Animations play by themselves while the card is on screen; hover keeps
  // them running for visitors who prefer reduced motion.
  const animating = inView || hovered;

  const avatar = avatarFromIdentity(identity);
  const bannerStack = useMemo<ProfileStack>(
    () => ({ ...emptyProfileStack(), banner: pieceFromShopItem(item) }),
    [item],
  );
  const bundleStack = useMemo<ProfileStack>(
    () => applyItemToStack(emptyProfileStack(), item, []),
    [item],
  );
  const frameStack = useMemo<ProfileStack>(
    () => ({ ...emptyProfileStack(), frame: pieceFromShopItem(item) }),
    [item],
  );

  const showOfficialStrike =
    compareOfficial &&
    item.price.source !== "official" &&
    item.price.amountCents !== item.officialPriceCents;

  const savingsPct =
    compareOfficial &&
    item.price.currency === "USD" &&
    item.price.officialCents > 0 &&
    item.price.amountCents > 0 &&
    item.price.amountCents < item.price.officialCents
      ? Math.round((1 - item.price.amountCents / item.price.officialCents) * 100)
      : 0;

  const categoryTag = CATEGORY_META[item.category].shortLabel;
  const accentGlow = `radial-gradient(95% 62% at 50% 0%, ${item.accentColor}30 0%, transparent 72%), linear-gradient(170deg, #101829 0%, #080d19 100%)`;

  let preview: ReactNode;
  switch (item.category) {
    case "AVATAR_DECORATION":
      preview = (
        <div
          className="relative flex min-h-[224px] items-center justify-center px-4 pb-6 pt-14"
          style={{
            background: `radial-gradient(78% 76% at 50% 48%, ${item.accentColor}3d 0%, transparent 70%), linear-gradient(160deg, #111a2e 0%, #0a0f1d 100%)`,
          }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded-full opacity-35 blur-3xl"
            style={{ background: item.accentColor }}
          />
          <AvatarBadge
            avatar={avatar}
            decoration={pieceFromShopItem(item)}
            playing={animating}
            className="relative h-[112px] w-[112px]"
            ringClassName="ring-[3px] ring-[#0b1222]"
          />

          <div
            role="group"
            aria-label="Test avatar placeholder"
            className="pointer-events-auto absolute bottom-3 right-3 z-30 inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#070b16]/82 p-1 backdrop-blur-md"
          >
            {AVATAR_SWATCHES.map((swatch) => {
              const selected = identity.avatarMode === swatch.mode;
              return (
                <button
                  key={swatch.mode}
                  type="button"
                  onClick={() => onAvatarModeChange(swatch.mode)}
                  aria-pressed={selected}
                  aria-label={swatch.label}
                  title={swatch.title}
                  className={clsx(
                    "flex h-6 w-6 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-1 focus-visible:ring-offset-[#070b16]",
                    selected
                      ? "ring-2 ring-gold ring-offset-2 ring-offset-[#070b16]"
                      : "hover:bg-white/[0.08]",
                  )}
                >
                  {swatch.mode === "custom" ? (
                    identity.customAvatarUrl ? (
                      <img
                        src={identity.customAvatarUrl}
                        alt=""
                        draggable={false}
                        className="h-3.5 w-3.5 rounded-full border border-white/15 object-cover"
                      />
                    ) : (
                      <span
                        className="block h-3.5 w-3.5 rounded-full border border-white/15"
                        style={{
                          background:
                            "conic-gradient(from 210deg, #f2c66d, #f1a9b8, #ffe1a6, #f2c66d)",
                        }}
                        aria-hidden="true"
                      />
                    )
                  ) : (
                    <span
                      className="block h-3.5 w-3.5 rounded-full border border-white/15"
                      style={{ backgroundColor: swatch.color }}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      );
      break;

    case "PROFILE_EFFECT":
      preview = (
        <div
          className="flex items-center justify-center px-4 py-5"
          style={{ background: accentGlow }}
        >
          <div className="mx-auto w-full max-w-[340px] transition-transform duration-500 group-hover:scale-[1.02]">
            <EffectProfileCard
              item={item}
              identity={identity}
              playing={animating}
            />
          </div>
        </div>
      );
      break;

    case "NAMEPLATE":
      preview = (
        <div
          className="flex items-center justify-center px-4 py-6"
          style={{ background: accentGlow }}
        >
          <div className="mx-auto w-full max-w-[350px] transition-transform duration-500 group-hover:scale-[1.03]">
            <NameplateMemberList
              item={item}
              identity={identity}
              playing={animating}
            />
          </div>
        </div>
      );
      break;

    case "PROFILE_FRAME":
      preview = (
        <div
          className="flex items-center justify-center px-4 py-5"
          style={{ background: accentGlow }}
        >
          <div className="mx-auto w-full max-w-[320px] transition-transform duration-500 group-hover:scale-[1.025]">
            <ProfilePopout
              identity={identity}
              stack={frameStack}
              playing={animating}
              context="main"
              accentColor={item.accentColor}
            />
          </div>
        </div>
      );
      break;

    case "BANNER":
      preview = (
        <div
          className="flex items-center justify-center px-4 py-5"
          style={{ background: accentGlow }}
        >
          <div className="mx-auto w-full max-w-[340px] transition-transform duration-500 group-hover:scale-[1.025]">
            <ProfilePopout
              stack={bannerStack}
              playing={animating}
              context="main"
              accentColor={item.accentColor}
            />
          </div>
        </div>
      );
      break;

    case "BUNDLE":
    default:
      preview = (
        <div
          className="flex items-center justify-center px-4 py-5"
          style={{ background: accentGlow }}
        >
          <div className="mx-auto w-full max-w-[340px] transition-transform duration-500 group-hover:scale-[1.02]">
            <ProfilePopout
              stack={bundleStack}
              playing={animating}
              context="server"
              accentColor={item.accentColor}
            />
            <BundlePills pieces={item.bundleItems} />
          </div>
        </div>
      );
      break;
  }

  return (
    <article
      ref={cardRef}
      className="group relative"
      style={
        {
          "--card-glow": `${item.accentColor}aa`,
        } as CSSProperties
      }
      aria-labelledby={`card-title-${item.skuId}`}
      data-category={item.category}
      data-sku={item.skuId}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      {/* Full-card click target sits below the live preview layer. */}
      <button
        type="button"
        onClick={() => onOpen(item)}
        aria-label={`Open live preview for ${item.name}`}
        className="absolute inset-0 z-10 cursor-pointer rounded-[20px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
      />

      {/* Media tile */}
      <div
        className={clsx(
          "relative overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#0b1120] transition-[transform,border-color,box-shadow] duration-300 group-hover:-translate-y-1.5 group-hover:border-gold/45 group-hover:shadow-[0_30px_62px_-32px_var(--card-glow),0_22px_46px_-30px_rgba(242,198,109,0.4)]",
          isFresh && "animate-glow-ring border-gold/70",
        )}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
          style={{
            background: `radial-gradient(120% 80% at 50% 0%, ${item.accentColor}26 0%, transparent 62%)`,
          }}
        />

        <div className="card-media-stage pointer-events-none relative z-20 select-none">
          {preview}
          <span aria-hidden="true" className="card-sheen" />
        </div>

        {/* Badges */}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {item.isNew && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gradient-to-b from-[#ffe5ae] to-[#dfa948] px-2 py-[3px] text-[9px] font-extrabold uppercase leading-none tracking-[0.09em] text-[#1a1205] shadow-[0_4px_14px_-2px_rgba(242,198,109,0.75)]">
                New
              </span>
            )}
            <span className="inline-flex min-w-0 items-center truncate rounded-full border border-white/[0.08] bg-[#060a14]/78 px-2 py-[3px] text-[9px] font-bold uppercase leading-none tracking-[0.1em] text-[#e4e8f2] backdrop-blur-md">
              {categoryTag}
            </span>
          </div>
          {savingsPct > 0 && (
            <span className="inline-flex shrink-0 items-center rounded-full border border-[#4ade80]/30 bg-[#08231a]/88 px-2 py-[3px] text-[10px] font-bold leading-none tracking-[0.01em] text-[#6ef2b5] backdrop-blur-md">
              -{savingsPct}%
            </span>
          )}
        </div>
      </div>

      {/* Info underneath the tile, mirroring the media-card layout */}
      <div className="relative px-1 pb-1 pt-3">
        <h3
          id={`card-title-${item.skuId}`}
          title={item.name}
          className="truncate text-[14.5px] font-semibold leading-snug tracking-[-0.01em] text-[#f7f2e6] transition-colors duration-200 group-hover:text-white"
        >
          {item.name}
        </h3>
        <p className="mt-0.5 truncate text-[11.5px] text-subtle">
          {item.categoryLabel}
          <span className="mx-1.5 text-white/20">·</span>
          {item.collection}
        </p>
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-display text-[18px] font-bold leading-6 tracking-[-0.02em] tabular-nums text-gold-bright">
            {item.price.display}
          </span>
          {showOfficialStrike && (
            <span
              className="text-[12px] leading-none tabular-nums text-muted line-through decoration-[#667089]"
              title={`Official Discord price: ${item.price.officialDisplay}`}
            >
              {item.price.officialDisplay}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
