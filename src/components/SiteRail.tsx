"use client";

import Link from "next/link";
import clsx from "clsx";
import { BRAND } from "@/lib/brand";
import { BrandGlyph } from "./BrandMark";
import {
  CompassIcon,
  FlameIcon,
  HeartIcon,
  HelpIcon,
  SparkleIcon,
  StackIcon,
  UserIcon,
} from "./icons";

interface SiteRailProps {
  favoriteCount: number;
  favoritesOnly: boolean;
  onToggleFavorites: () => void;
  freshOnly: boolean;
  onShowFreshDrops: () => void;
}

const RAIL_ITEM =
  "relative flex h-10 w-10 items-center justify-center rounded-xl text-[#939db3] outline-none transition-colors hover:bg-white/[0.06] hover:text-gold-bright focus-visible:ring-2 focus-visible:ring-gold/70";

const RAIL_ACTIVE =
  "border border-gold/35 bg-gold/[0.12] text-gold-bright hover:bg-gold/[0.18] hover:text-gold-bright";

export function SiteRail({
  favoriteCount,
  favoritesOnly,
  onToggleFavorites,
  freshOnly,
  onShowFreshDrops,
}: SiteRailProps) {
  return (
    <aside
      aria-label="Quick navigation"
      className="fixed inset-y-0 left-0 z-50 hidden w-16 flex-col items-center border-r border-white/[0.06] bg-[#060913]/95 backdrop-blur-xl lg:flex"
    >
      <a
        href="#top"
        aria-label={`${BRAND.name} — back to top`}
        className="flex h-16 w-full shrink-0 items-center justify-center border-b border-white/[0.06] outline-none transition hover:bg-white/[0.03] focus-visible:ring-2 focus-visible:ring-gold/70"
      >
        <BrandGlyph className="h-9 w-9 drop-shadow-[0_2px_12px_rgba(242,198,109,0.45)]" />
      </a>

      <nav
        aria-label="Store sections"
        className="flex flex-1 flex-col items-center gap-1.5 py-4"
      >
        <a
          href="#featured"
          title="Featured"
          aria-label="Featured"
          className={RAIL_ITEM}
        >
          <SparkleIcon className="h-[18px] w-[18px]" />
        </a>
        <a
          href="#catalogue"
          title="Browse collectibles"
          aria-label="Browse collectibles"
          className={RAIL_ITEM}
        >
          <StackIcon className="h-[18px] w-[18px]" />
        </a>
        <button
          type="button"
          onClick={onShowFreshDrops}
          title="Fresh drops"
          aria-label="Fresh drops"
          aria-pressed={freshOnly}
          className={clsx(RAIL_ITEM, freshOnly && RAIL_ACTIVE)}
        >
          <FlameIcon className="h-[18px] w-[18px]" />
        </button>
        <button
          type="button"
          onClick={onToggleFavorites}
          title="Favorites"
          aria-label={favoritesOnly ? "Show all collectibles" : "Show favorites"}
          aria-pressed={favoritesOnly}
          className={clsx(RAIL_ITEM, favoritesOnly && RAIL_ACTIVE)}
        >
          <HeartIcon filled={favoritesOnly} className="h-[18px] w-[18px]" />
          {favoriteCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-gold px-1 text-[9.5px] font-extrabold tabular-nums text-[#1a1205] shadow-[0_2px_8px_rgba(242,198,109,0.5)]">
              {favoriteCount > 99 ? "99+" : favoriteCount}
            </span>
          )}
        </button>
        <a
          href="#how-it-works"
          title="How it works"
          aria-label="How it works"
          className={RAIL_ITEM}
        >
          <CompassIcon className="h-[18px] w-[18px]" />
        </a>
      </nav>

      <div className="flex w-full flex-col items-center gap-1.5 border-t border-white/[0.06] py-4">
        <Link
          href="/help"
          title="Help Center"
          aria-label="Help Center"
          className={RAIL_ITEM}
        >
          <HelpIcon className="h-[18px] w-[18px]" />
        </Link>
        <Link
          href="/admin/login"
          title="Operator login"
          aria-label="Operator login"
          className={RAIL_ITEM}
        >
          <UserIcon className="h-[18px] w-[18px]" />
        </Link>
      </div>
    </aside>
  );
}
