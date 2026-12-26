"use client";

import Link from "next/link";
import { BRAND } from "@/lib/brand";
import type { ShopCategory } from "@/lib/constants";
import { BrandMark } from "./BrandMark";
import { HelpIcon, SparkleIcon } from "./icons";

export type TabId = "ALL" | ShopCategory;

interface SiteHeaderProps {
  syncLabel: string;
  syncTitle: string;
}

export function SiteHeader({ syncLabel, syncTitle }: SiteHeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#05070f]/80 backdrop-blur-xl supports-[backdrop-filter]:bg-[#05070f]/65">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold/45 to-transparent"
      />
      <div className="mx-auto flex h-16 max-w-[1320px] items-center gap-3 px-4 sm:gap-4 sm:px-6">
        <a
          href="#top"
          className="shrink-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
          aria-label={`${BRAND.name} — back to top`}
        >
          <BrandMark />
        </a>

        <span className="hidden shrink-0 items-center gap-1 rounded-full border border-gold/35 bg-gold/[0.09] px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.16em] text-gold-bright lg:inline-flex">
          <SparkleIcon className="h-3 w-3" />
          New Year
        </span>

        <nav
          aria-label="Primary"
          className="ml-2 hidden items-center gap-0.5 md:flex lg:ml-4"
        >
          <a
            href="#catalogue"
            className="rounded-lg px-3 py-2 text-[13px] font-semibold text-[#c0c7d9] transition-colors hover:bg-white/[0.05] hover:text-white"
          >
            Shop
          </a>
          <a
            href="#fresh-drops"
            className="rounded-lg px-3 py-2 text-[13px] font-semibold text-[#c0c7d9] transition-colors hover:bg-white/[0.05] hover:text-white"
          >
            Fresh drops
          </a>
          <a
            href="#how-it-works"
            className="rounded-lg px-3 py-2 text-[13px] font-semibold text-[#c0c7d9] transition-colors hover:bg-white/[0.05] hover:text-white"
          >
            How it works
          </a>
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <span
            title={syncTitle}
            className="hidden h-9 items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 text-[11.5px] font-medium text-[#cdd3e3] sm:inline-flex"
          >
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-discord-green opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-discord-green" />
            </span>
            <span className="lg:hidden">Sync</span>
            <span className="hidden lg:inline">Auto-sync</span>
            <span className="text-subtle">·</span>
            <span className="tabular-nums">{syncLabel}</span>
          </span>

          <Link
            href="/help"
            aria-label="Help Center"
            className="gold-button inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#05070f]"
          >
            <HelpIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Help Center</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
