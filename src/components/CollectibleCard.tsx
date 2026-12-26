"use client";

import { useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";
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

interface CollectibleCardProps {
  item: ShopItemDTO;
  identity: ProfileIdentity;
  compareOfficial: boolean;
  onAvatarModeChange: (mode: AvatarMode) => void;
  onOpen: (item: ShopItemDTO) => void;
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
}: CollectibleCardProps) {
  const [hovered, setHovered] = useState(false);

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

  const accentGlow = `radial-gradient(95% 55% at 50% 0%, ${item.accentColor}26 0%, transparent 70%), #1a1b1e`;

  let preview: ReactNode;
  switch (item.category) {
    case "AVATAR_DECORATION":
      preview = (
        <div
          className="relative flex min-h-[212px] items-center justify-center rounded-t-2xl px-4 pb-6 pt-12"
          style={{
            background: `radial-gradient(78% 80% at 50% 48%, ${item.accentColor}3d 0%, transparent 70%), linear-gradient(160deg, #202125 0%, #17181b 100%)`,
          }}
        >
          <AvatarBadge
            avatar={avatar}
            decoration={pieceFromShopItem(item)}
            playing={hovered}
            className="h-[104px] w-[104px]"
            ringClassName="ring-[3px] ring-[#232428]"
          />

          <div
            role="group"
            aria-label="Test avatar placeholder"
            className="pointer-events-auto absolute right-3 top-3 z-30 inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#111214]/85 p-1 backdrop-blur-sm"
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
                    "flex h-6 w-6 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple focus-visible:ring-offset-1 focus-visible:ring-offset-[#111214]",
                    selected
                      ? "ring-2 ring-blurple ring-offset-2 ring-offset-[#111214]"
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
                            "conic-gradient(from 210deg, #5865F2, #EB459E, #FEE75C, #57F287, #5865F2)",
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
          <div className="mx-auto w-full max-w-[340px]">
            <EffectProfileCard
              item={item}
              identity={identity}
              playing={hovered}
            />
          </div>
        </div>
      );
      break;

    case "NAMEPLATE":
      preview = (
        <div
          className="flex items-center justify-center px-4 py-5"
          style={{ background: accentGlow }}
        >
          <div className="mx-auto w-full max-w-[350px]">
            <NameplateMemberList
              item={item}
              identity={identity}
              playing={hovered}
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
          <div className="mx-auto w-full max-w-[320px]">
            <ProfilePopout
              identity={identity}
              stack={frameStack}
              playing={hovered}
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
          <div className="mx-auto w-full max-w-[340px]">
            <ProfilePopout
              stack={bannerStack}
              playing={hovered}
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
          <div className="mx-auto w-full max-w-[340px]">
            <ProfilePopout
              stack={bundleStack}
              playing={hovered}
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
      className={clsx(
        "group relative mb-4 break-inside-avoid rounded-2xl border border-white/[0.06] bg-surface transition-[border-color,box-shadow] duration-200 hover:border-white/[0.14] focus-within:ring-2 focus-within:ring-blurple/70",
        item.category !== "AVATAR_DECORATION" && "overflow-hidden",
      )}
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
        className="absolute inset-0 z-10 cursor-pointer rounded-2xl focus-visible:outline-none"
      />

      <div className="pointer-events-none relative z-20 select-none">
        {item.isNew && (
          <span className="absolute left-3 top-3 z-30 inline-flex items-center rounded-[5px] bg-blurple px-1.5 py-[3px] text-[9.5px] font-bold uppercase leading-none tracking-[0.06em] text-white shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
            New
          </span>
        )}
        {preview}
      </div>

      <div className="flex items-center justify-between gap-3 px-4 pb-4 pt-3">
        <h3
          id={`card-title-${item.skuId}`}
          title={item.name}
          className="min-w-0 truncate text-[14px] font-semibold leading-5 tracking-[-0.01em] text-ink"
        >
          {item.name}
        </h3>
        <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-[14px] font-semibold leading-5 tabular-nums text-white">
            {item.price.display}
          </span>
          {showOfficialStrike && (
            <span
              className="text-[11px] leading-none tabular-nums text-muted line-through decoration-[#6d6f78]"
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
