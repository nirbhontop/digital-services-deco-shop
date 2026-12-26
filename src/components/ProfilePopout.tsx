"use client";

import clsx from "clsx";
import type { BundleItemDTO } from "@/lib/types";
import {
  BUNDLE_ROLE_COLORS,
  BUNDLE_ROLE_LABELS,
  DEFAULT_IDENTITY,
  DEFAULT_PROFILE,
  avatarFromIdentity,
  type ProfileContext,
  type ProfileIdentity,
  type ProfileStack,
} from "@/lib/preview";
import { SwapMedia } from "./AssetMedia";
import { AvatarBadge } from "./AvatarBadge";
import { ProfileFrameShell } from "./ProfileFrameShell";

interface ProfilePopoutProps {
  identity?: ProfileIdentity;
  stack: ProfileStack;
  playing?: boolean;
  /** Nameplates only render in server context (member list / server profile). */
  context?: ProfileContext;
  /** Adds a roles block so the preview fills the inspector stage. */
  extended?: boolean;
  /** Fallback banner tint when no banner is equipped. */
  accentColor?: string;
  className?: string;
}

/**
 * A Discord-style profile popout sized entirely in container query units so
 * the same real assets compose correctly at card and inspector widths.
 */
export function ProfilePopout({
  identity = DEFAULT_IDENTITY,
  stack,
  playing = false,
  context = "main",
  extended = false,
  accentColor = "#5865F2",
  className,
}: ProfilePopoutProps) {
  const avatar = avatarFromIdentity(identity);
  const displayName =
    identity.displayName.trim() || DEFAULT_PROFILE.displayName;
  const username = identity.username.trim() || DEFAULT_PROFILE.username;
  const bio = identity.bio.trim() || DEFAULT_PROFILE.bio;

  const banner = stack.banner;
  const effect = stack.effect;
  const frame = stack.frame?.frame ?? null;
  const nameplate =
    context === "server" && stack.nameplate?.assetUrl
      ? stack.nameplate
      : null;

  const card = (
      <div className="relative overflow-hidden rounded-[5.5cqw] border border-white/[0.08] bg-panel shadow-popover">
        {/* Banner */}
        <div className="relative">
          {banner?.assetUrl ? (
            <SwapMedia
              staticUrl={banner.assetUrl}
              animatedUrl={banner.animatedAssetUrl}
              animatedKind={banner.animatedAssetKind}
              playing={playing}
              alt=""
              fit="cover"
              fallback="corner"
              className="relative aspect-[2120/360] w-full"
            />
          ) : (
            <div
              className="aspect-[2120/360] w-full"
              style={{
                background: `radial-gradient(120% 160% at 18% 0%, ${accentColor}66 0%, transparent 58%), linear-gradient(120deg, ${accentColor} 0%, #1e1f22 100%)`,
              }}
              aria-hidden="true"
            />
          )}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[64%] bg-gradient-to-t from-panel via-panel/70 to-transparent"
            aria-hidden="true"
          />
        </div>

        {/* Profile body */}
        <div className="relative z-10 px-[6cqw] pb-[6cqw]">
          <div className="-mt-[11.5cqw] flex">
            <AvatarBadge
              avatar={avatar}
              decoration={stack.decoration}
              playing={playing}
              className="h-[23cqw] w-[23cqw]"
              ringClassName="ring-[4px] ring-panel"
            />
          </div>

          {nameplate?.assetUrl ? (
            <div className="relative mt-[2.4cqw] flex h-[11.2cqw] w-[59.7cqw] max-w-full items-center overflow-hidden rounded-[1.6cqw] bg-[#1e1f22]">
              <SwapMedia
                staticUrl={nameplate.assetUrl}
                animatedUrl={nameplate.animatedAssetUrl}
                animatedKind={nameplate.animatedAssetKind}
                playing={playing}
                alt=""
                fit="cover"
                fallback="corner"
                className="absolute inset-0 h-full w-full"
              />
              <span className="relative z-10 min-w-0 flex-1 truncate pl-[2.8cqw] pr-[2.4cqw] text-[5.5cqw] font-bold leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]">
                {displayName}
              </span>
            </div>
          ) : (
            <div className="mt-[2.8cqw] max-w-full truncate text-[5.6cqw] font-semibold leading-[1.15] tracking-[-0.02em] text-white">
              {displayName}
            </div>
          )}

          <div className="mt-[1.2cqw] max-w-full truncate text-[3.5cqw] leading-none text-[#b5bac1]">
            @{username}
          </div>

          <div
            className={clsx(
              "mt-[4.4cqw] border-t border-white/[0.06] pt-[4.2cqw]",
              extended && "pb-[1cqw]",
            )}
          >
            <div className="text-[2.7cqw] font-bold uppercase tracking-[0.08em] text-[#b5bac1]">
              About me
            </div>
            <p className="mt-[1.8cqw] line-clamp-3 text-[3.5cqw] leading-[1.5] text-[#dbdee1]">
              {bio}
            </p>
          </div>

          {extended && (
            <div className="mt-[4cqw]">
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
          )}
        </div>

        {/* Profile effect overlay — exact real-asset overlay cropped from top */}
        {effect?.assetUrl && (
          <SwapMedia
            staticUrl={effect.assetUrl}
            animatedUrl={effect.animatedAssetUrl}
            animatedKind={effect.animatedAssetKind}
            playing={playing}
            alt=""
            fit="cover"
            fallback="corner"
            className="pointer-events-none absolute inset-0 z-20 h-full w-full"
            imgClassName="object-top"
          />
        )}
    </div>
  );

  return (
    <div className={clsx("cq relative w-full", className)}>
      {frame ? (
        <ProfileFrameShell frame={frame}>{card}</ProfileFrameShell>
      ) : (
        card
      )}
    </div>
  );
}

/** Compact list of the real collectibles contained in a bundle. */
export function BundlePills({ pieces }: { pieces: readonly BundleItemDTO[] }) {
  if (pieces.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {pieces.map((piece, index) => (
        <span
          key={`${piece.skuId}-${index}`}
          title={`${BUNDLE_ROLE_LABELS[piece.role]}: ${piece.name}`}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium leading-none text-[#dbdee1]"
        >
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: BUNDLE_ROLE_COLORS[piece.role] }}
            aria-hidden="true"
          />
          <span className="truncate">{piece.name}</span>
        </span>
      ))}
    </div>
  );
}
