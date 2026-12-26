"use client";

import {
  DEFAULT_IDENTITY,
  DEFAULT_PROFILE,
  avatarFromIdentity,
  type PreviewPiece,
  type ProfileIdentity,
} from "@/lib/preview";
import type { FrameConfig } from "@/lib/types";
import { SwapMedia } from "./AssetMedia";
import { AvatarBadge } from "./AvatarBadge";
import { ProfileFrameShell } from "./ProfileFrameShell";

interface FrameProfilePreviewProps {
  frame: FrameConfig;
  identity?: ProfileIdentity;
  playing?: boolean;
  accentColor?: string;
  /** Optional banner art (used by framed bundle previews). */
  banner?: PreviewPiece | null;
  decoration?: PreviewPiece | null;
  effect?: PreviewPiece | null;
  nameplate?: PreviewPiece | null;
  className?: string;
}

/**
 * Tall Discord-style profile wireframe that mirrors the real collectible
 * frame artboard geometry. The inner card uses Discord's 1200 x 2086 profile
 * preview aspect so the frame's top/bottom staples land exactly where the
 * shared ProfileFrameShell expects them. Bundle previews can layer in the
 * banner, avatar decoration, profile effect and nameplate on top.
 */
export function FrameProfilePreview({
  frame,
  identity = DEFAULT_IDENTITY,
  playing = false,
  accentColor = "#4E9CF5",
  banner = null,
  decoration = null,
  effect = null,
  nameplate = null,
  className,
}: FrameProfilePreviewProps) {
  const avatar = avatarFromIdentity(identity);
  const displayName =
    identity.displayName.trim() || DEFAULT_PROFILE.displayName;
  const username = identity.username.trim() || DEFAULT_PROFILE.username;

  return (
    <ProfileFrameShell frame={frame} className={className}>
      <div className="cq relative aspect-[1200/2086] w-full overflow-hidden rounded-[4.4cqw] border border-white/[0.07] bg-[#141718] shadow-popover">
        {/* Banner */}
        {banner?.assetUrl ? (
          <>
            <SwapMedia
              staticUrl={banner.assetUrl}
              animatedUrl={banner.animatedAssetUrl}
              animatedKind={banner.animatedAssetKind}
              playing={playing}
              alt=""
              fit="cover"
              fallback="corner"
              unavailableLabel={false}
              className="absolute inset-x-0 top-0 h-[37cqw] w-full"
            />
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-[37cqw] bg-gradient-to-t from-[#141718] via-transparent to-transparent"
              aria-hidden="true"
            />
          </>
        ) : (
          <>
            <div
              className="absolute inset-x-0 top-0 h-[37cqw]"
              style={{
                background: `radial-gradient(120% 130% at 28% 0%, ${accentColor}55 0%, transparent 62%), linear-gradient(180deg, #0b5c8c 0%, #0a3a5c 42%, #10212c 78%, #141718 100%)`,
              }}
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-[37cqw] bg-gradient-to-b from-white/[0.08] via-transparent to-transparent"
              aria-hidden="true"
            />
          </>
        )}

        {/* Avatar overlapping the banner edge */}
        <div className="absolute left-[4.6cqw] top-[22.8cqw] z-10">
          <AvatarBadge
            avatar={avatar}
            decoration={decoration}
            playing={playing}
            className="h-[28.4cqw] w-[28.4cqw]"
            ringClassName="ring-[1.5cqw] ring-[#101214]"
          />
        </div>

        {/* Display name + handle */}
        {nameplate?.assetUrl ? (
          <>
            <div className="absolute left-[8.6cqw] right-[8.6cqw] top-[53.5cqw] flex h-[10.6cqw] items-center overflow-hidden rounded-[1.8cqw] bg-[#1e1f22]">
              <SwapMedia
                staticUrl={nameplate.assetUrl}
                animatedUrl={nameplate.animatedAssetUrl}
                animatedKind={nameplate.animatedAssetKind}
                playing={playing}
                alt=""
                fit="cover"
                fallback="corner"
                unavailableLabel={false}
                className="absolute inset-0 h-full w-full"
              />
              <span className="relative z-10 min-w-0 flex-1 truncate px-[2.6cqw] text-[5.4cqw] font-bold leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]">
                {displayName}
              </span>
            </div>
            <div className="absolute left-[8.6cqw] right-[6cqw] top-[67.2cqw] truncate text-[3.3cqw] font-medium leading-none text-[#949ba4]">
              @{username}
            </div>
          </>
        ) : (
          <>
            <div className="absolute left-[8.6cqw] right-[6cqw] top-[53.5cqw] z-10">
              <div className="truncate text-[6.4cqw] font-extrabold leading-[1.08] tracking-[-0.02em] text-[#f2f3f5]">
                {displayName}
              </div>
            </div>
            <div className="absolute left-[8.6cqw] right-[6cqw] top-[68cqw] z-10 truncate text-[3.3cqw] font-medium leading-none text-[#949ba4]">
              @{username}
            </div>
          </>
        )}

        {/* Wireframe profile body */}
        <div
          className="absolute inset-x-[8.6cqw] top-[81cqw] space-y-[2.6cqw]"
          aria-hidden="true"
        >
          <div className="h-[2.8cqw] w-[18cqw] rounded-full bg-white/[0.06]" />
          <div className="h-[4.4cqw] w-[74cqw] rounded-[1.2cqw] bg-white/[0.055]" />
          <div className="!mt-[3.2cqw] h-[3.4cqw] w-[45cqw] rounded-full bg-white/[0.055]" />
          <div className="h-[3.4cqw] w-[31cqw] rounded-full bg-white/[0.055]" />
          <div className="!mt-[4.6cqw] h-[2.3cqw] w-[26cqw] rounded-full bg-white/[0.05]" />
          <div className="!mt-[2.4cqw] flex items-center gap-[2.4cqw]">
            <div className="h-[16.5cqw] w-[17.5cqw] shrink-0 rounded-[2cqw] bg-white/[0.055]" />
            <div className="space-y-[2.5cqw]">
              <div className="h-[3.5cqw] w-[27cqw] rounded-full bg-white/[0.055]" />
              <div className="h-[3.5cqw] w-[19cqw] rounded-full bg-white/[0.055]" />
            </div>
          </div>
        </div>

        {/* Footer wireframe rows */}
        <div
          className="absolute inset-x-[8.6cqw] bottom-[10.6cqw] h-[2.7cqw] rounded-full bg-white/[0.035]"
          aria-hidden="true"
        />
        <div
          className="absolute bottom-[3.4cqw] left-[8.6cqw] flex items-center gap-[1.8cqw]"
          aria-hidden="true"
        >
          <div className="h-[3.4cqw] w-[3.4cqw] rounded-full bg-white/[0.055]" />
          <div className="h-[2.7cqw] w-[23cqw] rounded-full bg-white/[0.055]" />
        </div>

        {/* Profile effect overlay (sits under the frame's front layers) */}
        {effect?.assetUrl && (
          <SwapMedia
            staticUrl={effect.assetUrl}
            animatedUrl={effect.animatedAssetUrl}
            animatedKind={effect.animatedAssetKind}
            playing={playing}
            alt=""
            fit="cover"
            fallback="corner"
            unavailableLabel={false}
            className="pointer-events-none absolute inset-0 z-20 h-full w-full"
            imgClassName="object-top"
          />
        )}
      </div>
    </ProfileFrameShell>
  );
}
