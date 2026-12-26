"use client";

import clsx from "clsx";
import {
  NEUTRAL_AVATAR_COLORS,
  type AvatarChoice,
  type PreviewPiece,
} from "@/lib/preview";
import { SwapMedia } from "./AssetMedia";

function NeutralAvatar({ choice }: { choice: AvatarChoice }) {
  const mode = choice.mode === "custom" ? "dark" : choice.mode;
  const colors = NEUTRAL_AVATAR_COLORS[mode];
  return (
    <svg
      viewBox="0 0 64 64"
      className="h-full w-full"
      role="img"
      aria-label="Default avatar placeholder"
    >
      <rect width="64" height="64" fill={colors.background} />
      <circle cx="32" cy="24.5" r="11.5" fill={colors.foreground} />
      <path
        d="M10.5 64c1.3-12.6 9.8-20 21.5-20s20.2 7.4 21.5 20Z"
        fill={colors.foreground}
      />
    </svg>
  );
}

interface AvatarBadgeProps {
  avatar: AvatarChoice;
  decoration?: PreviewPiece | null;
  playing?: boolean;
  /** Sizing / positioning for the avatar circle, e.g. "h-24 w-24". */
  className?: string;
  /** Ring / outline classes applied to the avatar circle. */
  ringClassName?: string;
}

/**
 * Circular avatar with an optional oversized decoration overlay. The outer
 * wrapper never clips, so the decoration renders at ~128% over the circle.
 */
export function AvatarBadge({
  avatar,
  decoration,
  playing = false,
  className,
  ringClassName,
}: AvatarBadgeProps) {
  const hasCustomImage =
    avatar.mode === "custom" && Boolean(avatar.customUrl);

  return (
    <span className={clsx("relative inline-block shrink-0", className)}>
      <span
        className={clsx(
          "relative block h-full w-full overflow-hidden rounded-full bg-raised",
          ringClassName,
        )}
      >
        {hasCustomImage ? (
          <img
            src={avatar.customUrl ?? ""}
            alt=""
            draggable={false}
            className="h-full w-full select-none object-cover"
          />
        ) : (
          <NeutralAvatar choice={avatar} />
        )}
      </span>

      {decoration?.assetUrl && (
        <SwapMedia
          staticUrl={decoration.assetUrl}
          animatedUrl={decoration.animatedAssetUrl}
          animatedKind={decoration.animatedAssetKind}
          playing={playing}
          alt=""
          fit="contain"
          unavailableLabel={false}
          fallback="corner"
          clip={false}
          className="pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[128%] -translate-x-1/2 -translate-y-1/2"
        />
      )}
    </span>
  );
}
