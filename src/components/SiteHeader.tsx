"use client";

import Link from "next/link";
import clsx from "clsx";
import { BRAND } from "@/lib/brand";
import type { ShopCategory } from "@/lib/constants";
import { SHOP_TABS } from "@/lib/preview";
import { BrandMark } from "./BrandMark";
import { CloseIcon, HelpIcon, SearchIcon } from "./icons";

export type TabId = "ALL" | ShopCategory;

interface SiteHeaderProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  counts: Record<string, number>;
  query: string;
  onQueryChange: (value: string) => void;
  syncLabel: string;
  syncTitle: string;
}

export function SiteHeader({
  activeTab,
  onTabChange,
  counts,
  query,
  onQueryChange,
  syncLabel,
  syncTitle,
}: SiteHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#0d0a14]/95 backdrop-blur supports-[backdrop-filter]:bg-[#0d0a14]/85">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <div className="flex h-14 items-center gap-3">
          <a
            href="#top"
            className="shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-blurple"
            aria-label={`${BRAND.name} — back to top`}
          >
            <BrandMark />
          </a>

          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 sm:gap-3">
            <label className="relative min-w-0 flex-1 sm:max-w-[400px]">
              <span className="sr-only">Search collectibles</span>
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
              <input
                type="search"
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="Search collectibles"
                autoComplete="off"
                spellCheck={false}
                className="h-9 w-full rounded-lg border border-white/[0.06] bg-surface pl-9 pr-8 text-[13px] text-white outline-none transition placeholder:text-subtle focus:border-plum/60 focus:bg-[#1b1526]"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => onQueryChange("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted transition hover:bg-white/[0.06] hover:text-white"
                >
                  <CloseIcon className="h-3.5 w-3.5" />
                </button>
              )}
            </label>

            <span
              title={syncTitle}
              className="hidden h-7 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.06] bg-surface px-2 text-[11px] font-medium text-[#cbc3dc] sm:inline-flex sm:px-2.5"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-discord-green"
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{syncLabel}</span>
              <span className="sr-only sm:hidden">{syncLabel}</span>
            </span>

            <Link
              href="/help"
              aria-label="Help Center"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-blurple/30 bg-blurple/[0.12] px-2.5 text-[12.5px] font-semibold text-[#e4d7ff] transition hover:border-plum/60 hover:bg-blurple/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
            >
              <HelpIcon className="h-4 w-4" />
              <span className="hidden md:inline">Help Center</span>
            </Link>
          </div>
        </div>

        <nav
          aria-label="Collectible categories"
          className="no-scrollbar -mx-1 flex items-center gap-0.5 overflow-x-auto px-1"
        >
          {SHOP_TABS.map((tab) => {
            const active = tab.id === activeTab;
            const count = counts[tab.id] ?? 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "relative shrink-0 px-3 pb-3 pt-1 text-[14px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blurple",
                  active ? "text-white" : "text-[#c3bbd4] hover:text-white",
                )}
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  {tab.label}
                  <span
                    className={clsx(
                      "rounded px-1.5 py-px text-[11px] font-semibold tabular-nums",
                      active
                        ? "bg-blurple/25 text-[#ddd0ff]"
                        : "bg-white/[0.06] text-muted",
                    )}
                  >
                    {count}
                  </span>
                </span>
                {active && (
                  <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-t-full bg-gradient-to-r from-plum via-blurple to-plum-fuchsia" />
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
