"use client";

import clsx from "clsx";
import {
  DEFAULT_IDENTITY,
  DEFAULT_PROFILE,
  avatarFromIdentity,
  type PreviewPiece,
  type ProfileIdentity,
} from "@/lib/preview";
import type { ShopItemDTO } from "@/lib/types";
import { AvatarBadge } from "./AvatarBadge";
import { SwapMedia } from "./AssetMedia";

interface EffectProfileCardProps {
  item: ShopItemDTO;
  identity?: ProfileIdentity;
  decoration?: PreviewPiece | null;
  playing?: boolean;
  className?: string;
}

/**
 * Tall Discord-style profile card using the profile effect's real 450×880
 * aspect ratio. The effect renders full-bleed over the entire card so nothing
 * is squished or cropped horizontally.
 */
export function EffectProfileCard({
  item,
  identity = DEFAULT_IDENTITY,
  decoration = null,
  playing = false,
  className,
}: EffectProfileCardProps) {
  const avatar = avatarFromIdentity(identity);
  const displayName =
    identity.displayName.trim() || DEFAULT_PROFILE.displayName;
  const username = identity.username.trim() || DEFAULT_PROFILE.username;
  const bio = identity.bio.trim() || DEFAULT_PROFILE.bio;

  return (
    <div
      className={clsx(
        "cq relative aspect-[450/880] w-full max-w-[340px] overflow-hidden rounded-2xl border border-white/[0.08] bg-panel shadow-popover",
        className,
      )}
    >
      {/* Base surface */}
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(72% 38% at 50% 26%, ${item.accentColor}33 0%, transparent 70%), linear-gradient(180deg, #2b2d31 0%, #232428 46%, #1e1f22 100%)`,
        }}
        aria-hidden="true"
      />

      {/* Collection backdrop banner, matched to the profile popout */}
      {item.backdropUrl && (
        <div className="absolute inset-x-0 top-0">
          <SwapMedia
            staticUrl={item.backdropUrl}
            alt=""
            fit="cover"
            fallback="corner"
            unavailableLabel={false}
            className="relative aspect-[2120/360] w-full"
            imgClassName="opacity-95"
          />
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[70%] bg-gradient-to-t from-panel via-panel/75 to-transparent"
            aria-hidden="true"
          />
        </div>
      )}

      {/* Mock profile content */}
      <div className="relative flex h-full flex-col items-center px-[8cqw] pb-[8cqw] text-center">
        <div className="mt-[16cqw]">
          <AvatarBadge
            avatar={avatar}
            decoration={decoration}
            playing={playing}
            className="h-[23cqw] w-[23cqw]"
            ringClassName="ring-[4px] ring-panel"
          />
        </div>

        <div className="mt-[3.6cqw] line-clamp-1 max-w-full text-[6.2cqw] font-bold leading-[1.15] tracking-[-0.02em] text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.45)]">
          {displayName}
        </div>
        <div className="mt-[1.2cqw] max-w-full truncate text-[3.5cqw] leading-none text-[#b5bac1]">
          @{username}
        </div>

        <div className="mt-[4.5cqw] h-px w-full bg-white/[0.07]" />

        <div className="mt-[4.2cqw] w-full text-left">
          <div className="text-[2.7cqw] font-bold uppercase tracking-[0.08em] text-[#b5bac1]">
            About me
          </div>
          <p className="mt-[1.8cqw] line-clamp-3 text-[3.5cqw] leading-[1.5] text-[#dbdee1]">
            {bio}
          </p>
        </div>

        <div className="mt-[5cqw] w-full text-left">
          <div className="text-[2.7cqw] font-bold uppercase tracking-[0.08em] text-[#b5bac1]">
            Roles
          </div>
          <div className="mt-[2cqw] flex flex-wrap gap-[1.5cqw]">
            <span className="inline-flex items-center gap-[1.2cqw] rounded-[1.4cqw] border border-white/[0.07] bg-white/[0.04] px-[2cqw] py-[1.2cqw] text-[3.1cqw] leading-none text-[#dbdee1]">
              <span
                className="h-[1.8cqw] w-[1.8cqw] rounded-full bg-[#949BA4]"
                aria-hidden="true"
              />
              Member
            </span>
            <span className="inline-flex items-center gap-[1.2cqw] rounded-[1.4cqw] border border-white/[0.07] bg-white/[0.04] px-[2cqw] py-[1.2cqw] text-[3.1cqw] leading-none text-[#dbdee1]">
              <span
                className="h-[1.8cqw] w-[1.8cqw] rounded-full bg-[#5865F2]"
                aria-hidden="true"
              />
              Collectibles
            </span>
          </div>
        </div>

        <div
          className="mt-[5cqw] w-full space-y-[2.4cqw] text-left"
          aria-hidden="true"
        >
          <div className="h-[2.8cqw] w-[34%] rounded-full bg-white/[0.08]" />
          <div className="h-[2.8cqw] w-full rounded-[1.4cqw] bg-white/[0.05]" />
          <div className="h-[2.8cqw] w-[78%] rounded-[1.4cqw] bg-white/[0.05]" />
          <div className="h-[2.8cqw] w-[58%] rounded-[1.4cqw] bg-white/[0.05]" />
        </div>
      </div>

      {/* Full-bleed real effect overlay at the asset's native aspect ratio */}
      <SwapMedia
        staticUrl={item.assetUrl}
        animatedUrl={item.animatedAssetUrl}
        animatedKind={item.animatedAssetKind}
        playing={playing}
        alt={`${item.name} profile effect preview`}
        fit="cover"
        fallback="corner"
        className="pointer-events-none absolute inset-0 z-20 h-full w-full"
        imgClassName="object-top"
      />
    </div>
  );
}
