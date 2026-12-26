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

interface NameplateMemberListProps {
  item: ShopItemDTO;
  identity?: ProfileIdentity;
  decoration?: PreviewPiece | null;
  playing?: boolean;
  className?: string;
}

/**
 * Renders the nameplate inside a real member-list row (avatar, status dot,
 * display name) so the bar's contrast and art placement are judged in context.
 */
export function NameplateMemberList({
  item,
  identity = DEFAULT_IDENTITY,
  decoration = null,
  playing = false,
  className,
}: NameplateMemberListProps) {
  const avatar = avatarFromIdentity(identity);
  const displayName =
    identity.displayName.trim() || DEFAULT_PROFILE.displayName;

  return (
    <div
      className={clsx(
        "w-full rounded-2xl border border-white/[0.07] bg-panel p-3 shadow-popover",
        className,
      )}
    >
      <div className="px-1 pb-2 text-[11px] font-semibold uppercase leading-none tracking-[0.03em] text-muted">
        Online — 1
      </div>

      <div className="flex items-center gap-2.5 rounded-lg bg-[#2b2d31] p-1.5 pr-2.5">
        <span className="relative shrink-0">
          <AvatarBadge
            avatar={avatar}
            decoration={decoration}
            playing={playing}
            className="h-9 w-9"
            ringClassName="ring-2 ring-[#2b2d31]"
          />
          <span
            className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-[3px] border-[#2b2d31] bg-[#23A55A]"
            aria-hidden="true"
          />
        </span>

        <div className="relative h-[44px] min-w-0 flex-1 overflow-hidden rounded-md bg-[#1e1f22]">
          <SwapMedia
            staticUrl={item.assetUrl}
            animatedUrl={item.animatedAssetUrl}
            animatedKind={item.animatedAssetKind}
            playing={playing}
            alt={`${item.name} nameplate preview`}
            fit="cover"
            fallback="corner"
            unavailableLabel={false}
            className="absolute inset-0 h-full w-full"
          />
          <span className="relative z-10 flex h-full min-w-0 items-center pl-3 pr-3 text-[14px] font-semibold leading-none text-white">
            <span className="truncate [text-shadow:0_1px_2px_rgba(0,0,0,0.65)]">
              {displayName}
            </span>
          </span>
        </div>
      </div>

      <div
        className="mt-1 flex items-center gap-2.5 p-1.5 pr-2.5 opacity-45"
        aria-hidden="true"
      >
        <span className="h-9 w-9 shrink-0 rounded-full bg-[#3f4147]" />
        <span className="h-3.5 w-28 rounded-full bg-[#3f4147]" />
      </div>
    </div>
  );
}
