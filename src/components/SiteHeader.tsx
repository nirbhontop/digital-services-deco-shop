"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { BRAND } from "@/lib/brand";
import { CATEGORY_META, type ShopCategory } from "@/lib/constants";
import { BrandMark } from "./BrandMark";
import {
  ChevronDownIcon,
  CloseIcon,
  HeartIcon,
  HelpIcon,
  SearchIcon,
  SparkleIcon,
} from "./icons";

export type TabId = "ALL" | ShopCategory;

interface SiteHeaderProps {
  syncLabel: string;
  syncTitle: string;
  query: string;
  onQueryChange: (value: string) => void;
  onSearchSubmit: () => void;
  favoriteCount: number;
  favoritesOnly: boolean;
  onToggleFavorites: () => void;
  freshOnly: boolean;
  onShowFreshDrops: () => void;
  categories: readonly ShopCategory[];
  selectedCategories: readonly ShopCategory[];
  categoryCounts: Record<string, number>;
  totalCount: number;
  onSelectCategory: (category: TabId) => void;
  onResetFilters: () => void;
}

const NAV_LINK =
  "relative whitespace-nowrap rounded-lg px-3 py-2 text-[13px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70";

function NavUnderline() {
  return (
    <span
      aria-hidden="true"
      className="absolute inset-x-3 -bottom-[19px] h-0.5 rounded-full bg-gold"
    />
  );
}

export function SiteHeader({
  syncLabel,
  syncTitle,
  query,
  onQueryChange,
  onSearchSubmit,
  favoriteCount,
  favoritesOnly,
  onToggleFavorites,
  freshOnly,
  onShowFreshDrops,
  categories,
  selectedCategories,
  categoryCounts,
  totalCount,
  onSelectCategory,
  onResetFilters,
}: SiteHeaderProps) {
  const [browseOpen, setBrowseOpen] = useState(false);
  const browseRef = useRef<HTMLDivElement>(null);
  const hasCategoryFilter = selectedCategories.length > 0;
  const hasAnyFilter =
    hasCategoryFilter || favoritesOnly || freshOnly || query.trim().length > 0;

  useEffect(() => {
    if (!browseOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (
        browseRef.current &&
        !browseRef.current.contains(event.target as Node)
      ) {
        setBrowseOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setBrowseOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [browseOpen]);

  const handleCategory = (category: TabId) => {
    setBrowseOpen(false);
    onSelectCategory(category);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#060912]/88 backdrop-blur-xl">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold/35 to-transparent"
      />
      <div className="mx-auto flex h-16 max-w-[1480px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          aria-label={`${BRAND.name} home`}
          className="shrink-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-gold/70 lg:hidden"
        >
          <BrandMark />
        </Link>

        <nav
          aria-label="Primary"
          className="ml-1 hidden items-center gap-0.5 lg:ml-0 lg:flex"
        >
          <a
            href="#featured"
            className={clsx(
              NAV_LINK,
              !hasCategoryFilter && !freshOnly
                ? "text-[#f3f0e8] hover:text-gold-bright"
                : "text-[#c5ccdd] hover:bg-white/[0.04] hover:text-white",
            )}
          >
            Featured
            {!hasCategoryFilter && !freshOnly && <NavUnderline />}
          </a>

          <div ref={browseRef} className="relative">
            <button
              type="button"
              onClick={() => setBrowseOpen((open) => !open)}
              aria-expanded={browseOpen}
              aria-haspopup="menu"
              className={clsx(
                NAV_LINK,
                "inline-flex items-center gap-1",
                hasCategoryFilter
                  ? "text-[#f3f0e8] hover:text-gold-bright"
                  : "text-[#c5ccdd] hover:bg-white/[0.04] hover:text-white",
              )}
            >
              Browse
              <ChevronDownIcon
                className={clsx(
                  "h-3.5 w-3.5 text-subtle transition-transform",
                  browseOpen && "rotate-180",
                )}
              />
              {hasCategoryFilter && <NavUnderline />}
            </button>
            {browseOpen && (
              <div
                role="menu"
                aria-label="Browse categories"
                className="absolute left-0 top-[calc(100%+10px)] w-[264px] animate-fade-in rounded-2xl border border-white/[0.09] bg-[#0a0f1d]/98 p-2 shadow-popover backdrop-blur-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleCategory("ALL")}
                  className={clsx(
                    "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] font-semibold transition",
                    selectedCategories.length === 0
                      ? "bg-gold/[0.12] text-gold-bright"
                      : "text-[#d5dbea] hover:bg-white/[0.06] hover:text-white",
                  )}
                >
                  <span className="truncate">All collectibles</span>
                  <span className="text-[10.5px] tabular-nums text-subtle">
                    {totalCount}
                  </span>
                </button>
                <div className="my-1.5 h-px bg-white/[0.06]" />
                {categories.map((category) => (
                  <button
                    key={category}
                    type="button"
                    role="menuitem"
                    onClick={() => handleCategory(category)}
                    className={clsx(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] font-semibold transition",
                      selectedCategories.includes(category)
                        ? "bg-gold/[0.12] text-gold-bright"
                        : "text-[#d5dbea] hover:bg-white/[0.06] hover:text-white",
                    )}
                  >
                    <span className="truncate">
                      {CATEGORY_META[category].label}
                    </span>
                    <span className="text-[10.5px] tabular-nums text-subtle">
                      {categoryCounts[category] ?? 0}
                    </span>
                  </button>
                ))}
                {hasAnyFilter && (
                  <>
                    <div className="my-1.5 h-px bg-white/[0.06]" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setBrowseOpen(false);
                        onResetFilters();
                      }}
                      className="flex w-full items-center gap-1.5 rounded-lg px-3 py-2 text-left text-[12px] font-semibold text-muted transition hover:bg-white/[0.06] hover:text-white"
                    >
                      Reset filters
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onShowFreshDrops}
            aria-pressed={freshOnly}
            className={clsx(
              NAV_LINK,
              freshOnly
                ? "text-[#f3f0e8] hover:text-gold-bright"
                : "text-[#c5ccdd] hover:bg-white/[0.04] hover:text-white",
            )}
          >
            Fresh drops
            {freshOnly && <NavUnderline />}
          </button>
          <a
            href="#how-it-works"
            className={clsx(
              NAV_LINK,
              "hidden text-[#c5ccdd] hover:bg-white/[0.04] hover:text-white xl:inline-flex",
            )}
          >
            How it works
          </a>
          <Link
            href="/help"
            className={clsx(
              NAV_LINK,
              "inline-flex items-center gap-1.5 text-[#c5ccdd] hover:bg-white/[0.04] hover:text-white",
            )}
          >
            <HelpIcon className="h-3.5 w-3.5 text-gold/80" />
            Help Center
          </Link>
        </nav>

        <div className="ml-auto flex min-w-0 shrink-0 items-center gap-2">
          <span
            title={syncTitle}
            className="hidden h-9 items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 text-[11.5px] font-medium text-[#cdd3e3] 2xl:inline-flex"
          >
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-discord-green opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-discord-green" />
            </span>
            <span className="text-subtle">Sync</span>
            <span className="tabular-nums">{syncLabel}</span>
          </span>

          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              onSearchSubmit();
            }}
            className="hidden h-10 w-[200px] items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 transition focus-within:border-gold/55 focus-within:bg-white/[0.06] focus-within:ring-2 focus-within:ring-gold/10 lg:flex lg:w-[228px] xl:w-[300px]"
          >
            <SearchIcon className="h-4 w-4 shrink-0 text-subtle" />
            <label htmlFor="header-search" className="sr-only">
              Search collectibles
            </label>
            <input
              id="header-search"
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Search collectibles"
              autoComplete="off"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-[#fbf8f0] outline-none placeholder:text-subtle"
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => onQueryChange("")}
                aria-label="Clear search"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-white/[0.08] hover:text-white"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          <button
            type="button"
            onClick={onToggleFavorites}
            aria-pressed={favoritesOnly}
            aria-label={favoritesOnly ? "Show all collectibles" : "Show favorites"}
            title="Favorites"
            className={clsx(
              "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70",
              favoritesOnly
                ? "border-gold/45 bg-gold/[0.14] text-gold-bright"
                : "border-white/[0.08] bg-white/[0.04] text-[#c5ccdd] hover:border-gold/35 hover:text-gold-bright",
            )}
          >
            <HeartIcon filled={favoritesOnly} className="h-[18px] w-[18px]" />
            {favoriteCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-gold px-1 text-[9.5px] font-extrabold tabular-nums text-[#1a1205] shadow-[0_2px_8px_rgba(242,198,109,0.5)]">
                {favoriteCount > 99 ? "99+" : favoriteCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Tablet + mobile search and section links */}
      <div className="flex flex-col gap-2 border-t border-white/[0.05] px-4 pb-2.5 pt-2 sm:px-6 lg:hidden">
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            onSearchSubmit();
          }}
          className="flex h-10 w-full items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 focus-within:border-gold/55"
        >
          <SearchIcon className="h-4 w-4 shrink-0 text-subtle" />
          <label htmlFor="header-search-mobile" className="sr-only">
            Search collectibles
          </label>
          <input
            id="header-search-mobile"
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search collectibles"
            autoComplete="off"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-[#fbf8f0] outline-none placeholder:text-subtle"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => onQueryChange("")}
              aria-label="Clear search"
              className="flex h-5 w-5 items-center justify-center rounded-md text-muted"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </form>
        <nav
          aria-label="Sections"
          className="no-scrollbar -mx-1 flex items-center gap-1 overflow-x-auto px-1"
        >
          <a
            href="#featured"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#e9e5da]"
          >
            <SparkleIcon className="h-3 w-3 text-gold" />
            Featured
          </a>
          {categories.map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => handleCategory(category)}
              aria-pressed={selectedCategories.includes(category)}
              className={clsx(
                "shrink-0 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold transition",
                selectedCategories.includes(category)
                  ? "bg-gold/[0.14] text-gold-bright ring-1 ring-gold/40"
                  : "bg-white/[0.04] text-[#c5ccdd]",
              )}
            >
              {CATEGORY_META[category].label}
            </button>
          ))}
          <button
            type="button"
            onClick={onShowFreshDrops}
            aria-pressed={freshOnly}
            className={clsx(
              "shrink-0 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold transition",
              freshOnly
                ? "bg-gold/[0.14] text-gold-bright ring-1 ring-gold/40"
                : "bg-white/[0.04] text-[#c5ccdd]",
            )}
          >
            Fresh drops
          </button>
          <Link
            href="/help"
            className="shrink-0 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#c5ccdd]"
          >
            Help Center
          </Link>
        </nav>
      </div>
    </header>
  );
}
