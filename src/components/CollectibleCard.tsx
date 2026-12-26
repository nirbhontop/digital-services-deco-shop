"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import clsx from "clsx";
import {
  applyItemToStack,
  avatarFromIdentity,
  emptyProfileStack,
  pieceFromShopItem,
  type ProfileIdentity,
  type ProfileStack,
} from "@/lib/preview";
import type { ShopItemDTO } from "@/lib/types";
import { AvatarBadge } from "./AvatarBadge";
import { EffectProfileCard } from "./EffectProfileCard";
import { FrameProfilePreview } from "./FrameProfilePreview";
import { NameplateMemberList } from "./NameplateMemberList";
import { BundlePills, ProfilePopout } from "./ProfilePopout";
import { HeartIcon } from "./icons";
import { useInView } from "./useInView";

interface CollectibleCardProps {
  item: ShopItemDTO;
  identity: ProfileIdentity;
  compareOfficial: boolean;
  onOpen: (item: ShopItemDTO) => void;
  /** Highlights a card that arrived through live auto-fetch. */
  isFresh?: boolean;
  isFavorite?: boolean;
  onToggleFavorite?: (skuId: string) => void;
}

export function CollectibleCard({
  item,
  identity,
  compareOfficial,
  onOpen,
  isFresh = false,
  isFavorite = false,
  onToggleFavorite,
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
  const bundleFrame = bundleStack.frame?.frame ?? null;
  const bundleEffect = bundleStack.effect?.assetUrl ? bundleStack.effect : null;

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

  const accentGlow = `radial-gradient(95% 70% at 50% 18%, ${item.accentColor}33 0%, transparent 72%), linear-gradient(170deg, #101829 0%, #080d19 100%)`;

  let preview: ReactNode;
  switch (item.category) {
    case "AVATAR_DECORATION":
      preview = (
        <div className="relative flex h-full w-full items-center justify-center px-4">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-30 blur-3xl"
            style={{ background: item.accentColor }}
          />
          <AvatarBadge
            avatar={avatar}
            decoration={pieceFromShopItem(item)}
            playing={animating}
            className="relative h-[132px] w-[132px]"
            ringClassName="ring-[3px] ring-[#0b1222]"
          />
        </div>
      );
      break;

    case "PROFILE_EFFECT":
      preview = (
        <div className="flex h-full w-full items-center justify-center px-4">
          <div className="w-[140px] transition-transform duration-500 group-hover:scale-[1.03]">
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
        <div className="flex h-full w-full items-center justify-center px-4">
          <div className="mx-auto w-full max-w-[286px] transition-transform duration-500 group-hover:scale-[1.03]">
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
      preview = item.frame ? (
        <div className="flex h-full w-full items-center justify-center px-4">
          <div className="w-[150px] transition-transform duration-500 group-hover:scale-[1.03]">
            <FrameProfilePreview
              frame={item.frame}
              identity={identity}
              playing={animating}
              accentColor={item.accentColor}
            />
          </div>
        </div>
      ) : (
        <div className="flex h-full w-full items-center justify-center px-4">
          <div className="mx-auto w-full max-w-[290px]">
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
        <div className="flex h-full w-full items-center justify-center px-4">
          <div className="mx-auto w-full max-w-[286px] transition-transform duration-500 group-hover:scale-[1.025]">
            <ProfilePopout
              identity={identity}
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
      preview =
        bundleFrame && bundleEffect ? (
          <div className="flex h-full w-full items-center justify-center px-4">
            <div className="w-[150px] transition-transform duration-500 group-hover:scale-[1.03]">
              <FrameProfilePreview
                frame={bundleFrame}
                banner={bundleStack.banner}
                decoration={bundleStack.decoration}
                effect={bundleEffect}
                nameplate={bundleStack.nameplate}
                identity={identity}
                playing={animating}
                accentColor={item.accentColor}
              />
            </div>
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-3">
            <div className="w-full max-w-[280px] transition-transform duration-500 group-hover:scale-[1.02]">
              <ProfilePopout
                identity={identity}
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
          "--card-glow": `${item.accentColor}88`,
        } as CSSProperties
      }
      aria-labelledby={`card-title-${item.skuId}`}
      data-category={item.category}
      data-sku={item.skuId}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      {/* Full-card click target sits below the preview layer. */}
      <button
        type="button"
        onClick={() => onOpen(item)}
        aria-label={`Open live preview for ${item.name}`}
        className="absolute inset-0 z-10 cursor-pointer rounded-[18px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
      />

      {/* Media tile */}
      <div
        className={clsx(
          "relative overflow-hidden rounded-[18px] border border-white/[0.07] bg-[#0a1020] transition-[transform,border-color,box-shadow] duration-300 group-hover:-translate-y-1 group-hover:border-gold/40 group-hover:shadow-[0_26px_54px_-30px_var(--card-glow),0_20px_42px_-28px_rgba(242,198,109,0.35)]",
          isFresh && "animate-glow-ring border-gold/70",
        )}
        style={{ backgroundImage: accentGlow }}
      >
        <div className="card-media-stage pointer-events-none relative z-20 h-[300px] w-full select-none">
          {preview}
          <span aria-hidden="true" className="card-sheen" />
        </div>

        {item.isNew && (
          <span className="pointer-events-none absolute left-2.5 top-2.5 z-30 inline-flex items-center rounded-full bg-gradient-to-b from-[#ffe5ae] to-[#dfa948] px-2 py-[3px] text-[9px] font-extrabold uppercase leading-none tracking-[0.09em] text-[#1a1205] shadow-[0_4px_14px_-2px_rgba(242,198,109,0.75)]">
            New
          </span>
        )}

        {onToggleFavorite && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onToggleFavorite(item.skuId);
            }}
            aria-label={
              isFavorite
                ? `Remove ${item.name} from favorites`
                : `Add ${item.name} to favorites`
            }
            aria-pressed={isFavorite}
            title={isFavorite ? "Remove from favorites" : "Add to favorites"}
            className={clsx(
              "absolute right-2.5 top-2.5 z-30 flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70",
              isFavorite
                ? "border-gold/50 bg-gold/[0.18] text-gold-bright"
                : "border-white/[0.1] bg-[#060a14]/70 text-[#c5ccdd] hover:border-gold/45 hover:text-gold-bright",
            )}
          >
            <HeartIcon filled={isFavorite} className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Info underneath the tile */}
      <div className="relative px-1 pb-1 pt-2.5">
        <h3
          id={`card-title-${item.skuId}`}
          title={item.name}
          className="truncate text-[13.5px] font-semibold leading-snug tracking-[-0.01em] text-[#f7f2e6] transition-colors duration-200 group-hover:text-white"
        >
          {item.name}
        </h3>
        <p className="mt-0.5 truncate text-[11px] text-subtle">
          {item.categoryLabel}
          <span className="mx-1.5 text-white/20">·</span>
          {item.collection}
        </p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-display text-[16px] font-bold leading-6 tracking-[-0.02em] tabular-nums text-gold-bright">
            {item.price.display}
          </span>
          {showOfficialStrike && (
            <span
              className="text-[11.5px] leading-none tabular-nums text-muted line-through decoration-[#667089]"
              title={`Official Discord price: ${item.price.officialDisplay}`}
            >
              {item.price.officialDisplay}
            </span>
          )}
          {savingsPct > 0 && (
            <span className="text-[11.5px] font-bold leading-none tabular-nums text-[#6ef2b5]">
              (-{savingsPct}%)
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
