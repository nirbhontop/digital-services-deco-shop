"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import clsx from "clsx";
import {
  filterAndSortItems,
  uniquePriceTierOptions,
  type ItemSort,
} from "@/lib/catalog-query";
import { formatRelativeTime } from "@/lib/time";
import {
  DEFAULT_IDENTITY,
  applyItemToStack,
  emptyProfileStack,
  type AvatarMode,
  type ProfileContext,
  type ProfileIdentity,
  type ProfileStack,
} from "@/lib/preview";
import type { PriceRuleDTO, ShopItemDTO } from "@/lib/types";
import { CheckoutDialog } from "./CheckoutDialog";
import { CollectibleCard } from "./CollectibleCard";
import { InspectorDrawer } from "./InspectorDrawer";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader, type TabId } from "./SiteHeader";
import { ChevronDownIcon, ResetIcon, SlidersIcon } from "./icons";

interface ShopExperienceProps {
  items: ShopItemDTO[];
  rules: PriceRuleDTO[];
  generatedAt: string;
  lastSyncedAt: string;
}

const SORT_OPTIONS: readonly { value: ItemSort; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
  { value: "name", label: "Name A–Z" },
];

/** Cards mounted per increment; the full catalog stays reachable lazily. */
const PAGE_SIZE = 60;

const SELECT_CLASS =
  "h-8 w-full cursor-pointer appearance-none rounded-lg border border-white/[0.07] bg-surface pl-2.5 pr-7 text-[12.5px] font-medium text-[#dbdee1] outline-none transition hover:border-white/[0.14] focus:border-blurple/60 focus:ring-2 focus:ring-blurple/20";

export function ShopExperience({
  items,
  rules,
  generatedAt,
  lastSyncedAt,
}: ShopExperienceProps) {
  const [activeTab, setActiveTab] = useState<TabId>("ALL");
  const [query, setQuery] = useState("");
  const [tierKey, setTierKey] = useState<string | null>(null);
  const [sort, setSort] = useState<ItemSort>("newest");
  const [compareOfficial, setCompareOfficial] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const [selectedItem, setSelectedItem] = useState<ShopItemDTO | null>(null);
  const [checkoutItem, setCheckoutItem] = useState<ShopItemDTO | null>(null);
  const [identity, setIdentity] = useState<ProfileIdentity>(DEFAULT_IDENTITY);
  const [stack, setStack] = useState<ProfileStack>(emptyProfileStack);
  const [context, setContext] = useState<ProfileContext>("main");
  const [playing, setPlaying] = useState(true);

  const deferredQuery = useDeferredValue(query);

  const syncLabel = formatRelativeTime(lastSyncedAt, generatedAt);
  const syncTitle = `Last synced ${syncLabel} · ${items.length} collectibles · ${rules.length} price tiers`;

  const counts = useMemo(() => {
    const next: Record<string, number> = { ALL: items.length };
    for (const item of items) {
      next[item.category] = (next[item.category] ?? 0) + 1;
    }
    return next;
  }, [items]);

  const tiers = useMemo(() => uniquePriceTierOptions(items), [items]);

  const filteredItems = useMemo(
    () =>
      filterAndSortItems(items, {
        category: activeTab === "ALL" ? null : activeTab,
        q: deferredQuery,
        tierKey,
        sort,
      }),
    [items, activeTab, deferredQuery, tierKey, sort],
  );

  // Reset pagination whenever the result set changes shape.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [activeTab, deferredQuery, tierKey, sort]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  const hasMore = visibleCount < filteredItems.length;

  const showMore = useCallback(() => {
    setVisibleCount((count) => count + PAGE_SIZE);
  }, []);

  // Incrementally mount the next chunk as the sentinel nears the viewport.
  useEffect(() => {
    if (!hasMore) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) showMore();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, showMore, visibleCount]);

  const hasNarrowingFilter =
    activeTab !== "ALL" || deferredQuery.trim().length > 0 || tierKey !== null;
  const isNonDefaultView =
    hasNarrowingFilter || sort !== "newest" || !compareOfficial;

  const visibleSummary = hasNarrowingFilter
    ? `Showing ${filteredItems.length} of ${items.length}`
    : `${items.length} ${items.length === 1 ? "item" : "items"}`;

  const handleTabChange = useCallback((tab: TabId) => {
    setActiveTab(tab);
  }, []);

  const handleQueryChange = useCallback((value: string) => {
    setQuery(value);
  }, []);

  const handleTierChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const value = event.target.value;
      setTierKey(value === "ALL" ? null : value);
    },
    [],
  );

  const handleSortChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setSort(event.target.value as ItemSort);
    },
    [],
  );

  const handleReset = useCallback(() => {
    setQuery("");
    setActiveTab("ALL");
    setTierKey(null);
    setSort("newest");
    setCompareOfficial(true);
  }, []);

  const handleOpen = useCallback(
    (item: ShopItemDTO) => {
      setSelectedItem(item);
      setStack((current) => applyItemToStack(current, item, items));

      const includesNameplate =
        item.category === "NAMEPLATE" ||
        (item.category === "BUNDLE" &&
          item.bundleItems.some(
            (piece) => piece.role === "nameplate" && piece.assetUrl,
          ));
      if (includesNameplate) {
        setContext("server");
      }
    },
    [items],
  );

  const handleCloseInspector = useCallback(() => {
    setSelectedItem(null);
  }, []);

  // Checkout replaces the inspector so the dialog owns focus and scroll.
  // The ref lets closing the dialog hand the item back to the inspector.
  const checkoutItemRef = useRef<ShopItemDTO | null>(null);
  const handleBuy = useCallback((item: ShopItemDTO) => {
    checkoutItemRef.current = item;
    setCheckoutItem(item);
    setSelectedItem(null);
  }, []);

  const handleCloseCheckout = useCallback(() => {
    const item = checkoutItemRef.current;
    checkoutItemRef.current = null;
    setCheckoutItem(null);
    if (item) setSelectedItem(item);
  }, []);

  const handleIdentityChange = useCallback((next: ProfileIdentity) => {
    setIdentity(next);
  }, []);

  const handleStackChange = useCallback((next: ProfileStack) => {
    setStack(next);
  }, []);

  const handleContextChange = useCallback((next: ProfileContext) => {
    setContext(next);
  }, []);

  const handlePlayingChange = useCallback((next: boolean) => {
    setPlaying(next);
  }, []);

  const handleCardAvatarModeChange = useCallback((mode: AvatarMode) => {
    setIdentity((current) => ({ ...current, avatarMode: mode }));
  }, []);

  return (
    <div id="top" className="flex min-h-screen flex-col">
      <SiteHeader
        activeTab={activeTab}
        onTabChange={handleTabChange}
        counts={counts}
        query={query}
        onQueryChange={handleQueryChange}
        syncLabel={syncLabel}
        syncTitle={syncTitle}
      />

      <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pb-4 pt-4 sm:px-6">
        {/* Compact catalogue toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative block min-w-[132px] flex-1 sm:w-[138px] sm:flex-none">
            <span className="sr-only">Filter by price</span>
            <select
              value={tierKey ?? "ALL"}
              onChange={handleTierChange}
              className={SELECT_CLASS}
            >
              <option value="ALL">All prices</option>
              {tiers.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          </label>

          <label className="relative block min-w-[140px] flex-1 sm:w-[162px] sm:flex-none">
            <span className="sr-only">Sort collectibles</span>
            <select
              value={sort}
              onChange={handleSortChange}
              className={SELECT_CLASS}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          </label>

          <button
            type="button"
            role="switch"
            aria-checked={compareOfficial}
            onClick={() => setCompareOfficial((value) => !value)}
            className="inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-1.5 text-[12.5px] font-medium text-[#b5bac1] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/60"
          >
            <span
              className={clsx(
                "relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors",
                compareOfficial ? "bg-blurple" : "bg-[#3a3050]",
              )}
            >
              <span
                className={clsx(
                  "absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white shadow-sm transition-all",
                  compareOfficial ? "left-[13px]" : "left-[2px]",
                )}
              />
            </span>
            Compare official
          </button>

          {isNonDefaultView && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/60"
            >
              <ResetIcon className="h-3.5 w-3.5" />
              Reset
            </button>
          )}

          <span
            className="ml-auto shrink-0 text-[12px] tabular-nums text-muted"
            aria-live="polite"
          >
            {visibleSummary}
          </span>
        </div>

        {/* Live previews — rendered in incremental chunks across the full catalog */}
        {filteredItems.length > 0 ? (
          <>
            <div className="mt-4 columns-1 gap-4 sm:columns-2 xl:columns-3">
              {visibleItems.map((item) => (
                <CollectibleCard
                  key={item.skuId}
                  item={item}
                  identity={identity}
                  compareOfficial={compareOfficial}
                  onAvatarModeChange={handleCardAvatarModeChange}
                  onOpen={handleOpen}
                />
              ))}
            </div>

            {hasMore && (
              <div
                ref={sentinelRef}
                className="flex flex-col items-center gap-1.5 pb-4 pt-1"
              >
                <button
                  type="button"
                  onClick={showMore}
                  className="inline-flex h-9 items-center rounded-lg border border-white/[0.08] bg-surface px-4 text-[12.5px] font-medium text-[#dbdee1] transition hover:border-white/[0.16] hover:bg-raised hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
                >
                  Show more collectibles
                </button>
                <span className="text-[11px] tabular-nums text-subtle">
                  Showing {visibleItems.length} of {filteredItems.length}
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.09] bg-surface px-6 py-16 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.07] bg-raised text-muted">
              <SlidersIcon className="h-5 w-5" />
            </span>
            <h2 className="mt-4 text-[16px] font-semibold tracking-[-0.01em] text-white">
              {items.length === 0
                ? "No collectibles in the catalog yet"
                : "No collectibles match these filters"}
            </h2>
            <p className="mt-1.5 max-w-[380px] text-[13px] leading-relaxed text-muted">
              {items.length === 0
                ? "Seed the database or trigger a sync to import real Discord collectibles, then reload this page."
                : "Try a different search, price, or category — or reset everything back to the full catalog."}
            </p>
            {items.length > 0 && (
              <button
                type="button"
                onClick={handleReset}
                className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-blurple px-4 text-[13px] font-semibold text-white transition hover:bg-blurple-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                <ResetIcon className="h-3.5 w-3.5" />
                Reset filters
              </button>
            )}
          </div>
        )}
      </main>

      <SiteFooter />

      {selectedItem && (
        <InspectorDrawer
          key={selectedItem.skuId}
          item={selectedItem}
          items={items}
          identity={identity}
          stack={stack}
          context={context}
          playing={playing}
          onClose={handleCloseInspector}
          onIdentityChange={handleIdentityChange}
          onStackChange={handleStackChange}
          onContextChange={handleContextChange}
          onPlayingChange={handlePlayingChange}
          onBuy={handleBuy}
        />
      )}

      {checkoutItem && (
        <CheckoutDialog item={checkoutItem} onClose={handleCloseCheckout} />
      )}
    </div>
  );
}
