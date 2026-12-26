"use client";

import {
  useCallback,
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
import { SHOP_TABS } from "@/lib/preview";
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
import type { ItemsResponse, PriceRuleDTO, ShopItemDTO } from "@/lib/types";
import { CheckoutDialog } from "./CheckoutDialog";
import { CollectibleCard } from "./CollectibleCard";
import { InspectorDrawer } from "./InspectorDrawer";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader, type TabId } from "./SiteHeader";
import { ParticleField } from "./ParticleField";
import { StorefrontHero } from "./StorefrontHero";
import { SwapMedia } from "./AssetMedia";
import {
  ChevronDownIcon,
  CloseIcon,
  ResetIcon,
  SearchIcon,
  SlidersIcon,
  SparkleIcon,
} from "./icons";
import { useInView } from "./useInView";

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

/** Cards in the first batch — 10 rows across a 4-column desktop grid. */
const PAGE_SIZE = 40;
const AUTO_REFRESH_MS = 60_000;

const SELECT_CLASS =
  "h-10 w-full cursor-pointer appearance-none rounded-xl border border-white/[0.09] bg-[#080d19] pl-3 pr-8 text-[12.5px] font-semibold text-[#e9e5da] outline-none transition hover:border-white/[0.18] focus:border-gold/60 focus:ring-2 focus:ring-gold/15";

const CHIP_CLASS =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition-[background-color,border-color,color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70";

function FreshDropCard({
  item,
  onOpen,
}: {
  item: ShopItemDTO;
  onOpen: (item: ShopItemDTO) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const { ref: cardRef, inView } = useInView<HTMLDivElement>();

  return (
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(item)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(item);
        }
      }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      aria-label={`Open live preview for ${item.name}`}
      className="group relative w-[162px] shrink-0 cursor-pointer snap-start text-left outline-none focus-visible:ring-2 focus-visible:ring-gold/70 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
    >
      <span
        className="relative block aspect-[5/4] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0b1120] transition-[transform,border-color,box-shadow] duration-300 group-hover:-translate-y-1 group-hover:border-gold/45 group-hover:shadow-[0_22px_46px_-26px_rgba(242,198,109,0.5)]"
        style={{
          background: `radial-gradient(85% 80% at 50% 30%, ${item.accentColor}30 0%, transparent 70%), linear-gradient(170deg, #101829 0%, #080d19 100%)`,
        }}
      >
        <span className="absolute inset-2.5">
          <SwapMedia
            staticUrl={item.assetUrl}
            animatedUrl={item.animatedAssetUrl}
            animatedKind={item.animatedAssetKind}
            playing={hovered || inView}
            alt=""
            fit="contain"
            className="h-full w-full transition-transform duration-500 group-hover:scale-[1.05]"
            fallback="corner"
          />
        </span>
        <span className="card-sheen" />
        {item.isNew && (
          <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-gradient-to-b from-[#ffe5ae] to-[#dfa948] px-2 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.09em] text-[#1a1205] shadow-[0_4px_14px_-2px_rgba(242,198,109,0.75)]">
            <SparkleIcon className="h-2.5 w-2.5" />
            New
          </span>
        )}
      </span>
      <span className="block px-0.5 pt-2.5">
        <span className="block truncate text-[12.5px] font-semibold text-[#f7f2e6]">
          {item.name}
        </span>
        <span className="mt-0.5 block truncate text-[10.5px] text-subtle">
          {item.categoryLabel}
        </span>
        <span className="mt-1 flex items-baseline gap-1.5">
          <span className="font-display text-[14px] font-bold tabular-nums text-gold-bright">
            {item.price.display}
          </span>
          {item.price.currency === "USD" &&
            item.price.officialCents > 0 &&
            item.price.amountCents < item.price.officialCents && (
              <span className="text-[11px] tabular-nums text-muted line-through decoration-[#667089]">
                {item.price.officialDisplay}
              </span>
            )}
        </span>
      </span>
    </div>
  );
}

export function ShopExperience({
  items,
  rules,
  generatedAt,
  lastSyncedAt,
}: ShopExperienceProps) {
  const [catalog, setCatalog] = useState<ShopItemDTO[]>(items);
  const [activeTab, setActiveTab] = useState<TabId>("ALL");
  const [query, setQuery] = useState("");
  const [tierKey, setTierKey] = useState<string | null>(null);
  const [sort, setSort] = useState<ItemSort>("newest");
  const [compareOfficial, setCompareOfficial] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedItem, setSelectedItem] = useState<ShopItemDTO | null>(null);
  const [checkoutItem, setCheckoutItem] = useState<ShopItemDTO | null>(null);
  const [identity, setIdentity] = useState<ProfileIdentity>(DEFAULT_IDENTITY);
  const [stack, setStack] = useState<ProfileStack>(emptyProfileStack);
  const [context, setContext] = useState<ProfileContext>("main");
  const [playing, setPlaying] = useState(true);

  // Live auto-fetch state: keeps the storefront in step with the worker.
  const [lastSync, setLastSync] = useState(lastSyncedAt);
  const [generatedAtState, setGeneratedAtState] = useState(generatedAt);
  const [freshSkus, setFreshSkus] = useState<Set<string>>(new Set());
  const [liveNotice, setLiveNotice] = useState<{
    id: number;
    message: string;
  } | null>(null);
  const skuSetRef = useRef<Set<string>>(
    new Set(items.map((item) => item.skuId)),
  );
  const fingerprintRef = useRef(
    items
      .map(
        (item) =>
          `${item.skuId}:${item.price.amountCents}:${item.lastSyncedAt}`,
      )
      .join("|"),
  );
  const refreshInFlightRef = useRef(false);

  useEffect(() => {
    setCatalog(items);
    skuSetRef.current = new Set(items.map((item) => item.skuId));
    fingerprintRef.current = items
      .map(
        (item) =>
          `${item.skuId}:${item.price.amountCents}:${item.lastSyncedAt}`,
      )
      .join("|");
  }, [items]);

  const refreshCatalog = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return;
    }
    refreshInFlightRef.current = true;
    try {
      const response = await fetch("/api/items", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as ItemsResponse;
      if (!Array.isArray(data.items)) return;

      const nextItems = data.items;
      const previousSkus = skuSetRef.current;
      const added = nextItems.filter((item) => !previousSkus.has(item.skuId));
      const nextFingerprint = nextItems
        .map(
          (item) =>
            `${item.skuId}:${item.price.amountCents}:${item.lastSyncedAt}`,
        )
        .join("|");

      if (nextFingerprint !== fingerprintRef.current) {
        fingerprintRef.current = nextFingerprint;
        skuSetRef.current = new Set(nextItems.map((item) => item.skuId));
        setCatalog(nextItems);

        const latestSync = nextItems.reduce(
          (latest, item) =>
            item.lastSyncedAt > latest ? item.lastSyncedAt : latest,
          data.generatedAt,
        );
        setLastSync(latestSync);
        setGeneratedAtState(data.generatedAt);

        setSelectedItem((current) =>
          current
            ? nextItems.find((item) => item.skuId === current.skuId) ?? current
            : current,
        );

        if (added.length > 0) {
          setFreshSkus(new Set(added.map((item) => item.skuId)));
          setLiveNotice({
            id: Date.now(),
            message: `${added.length} new collectible${added.length === 1 ? "" : "s"} just auto-fetched`,
          });
        }
      } else {
        setGeneratedAtState(data.generatedAt);
      }
    } catch {
      // Background refresh is best-effort; keep serving the current catalog.
    } finally {
      refreshInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshCatalog();
    }, AUTO_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshCatalog();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refreshCatalog]);

  useEffect(() => {
    if (freshSkus.size === 0) return;
    const timer = window.setTimeout(() => setFreshSkus(new Set()), 14_000);
    return () => window.clearTimeout(timer);
  }, [freshSkus]);

  useEffect(() => {
    if (!liveNotice) return;
    const timer = window.setTimeout(() => setLiveNotice(null), 9_000);
    return () => window.clearTimeout(timer);
  }, [liveNotice]);

  const syncLabel = formatRelativeTime(lastSync, generatedAtState);
  const syncTitle = `Last synced ${syncLabel} · ${catalog.length} collectibles · ${rules.length} price tiers`;

  const collectionCount = useMemo(
    () => new Set(catalog.map((item) => item.collection)).size,
    [catalog],
  );

  const counts = useMemo(() => {
    const next: Record<string, number> = { ALL: catalog.length };
    for (const item of catalog) {
      next[item.category] = (next[item.category] ?? 0) + 1;
    }
    return next;
  }, [catalog]);

  const tiers = useMemo(() => uniquePriceTierOptions(catalog), [catalog]);

  const freshRailItems = useMemo(
    () =>
      [...catalog]
        .sort((a, b) => {
          const delta =
            new Date(b.lastSyncedAt).getTime() -
            new Date(a.lastSyncedAt).getTime();
          return delta !== 0 ? delta : a.name.localeCompare(b.name);
        })
        .slice(0, 10),
    [catalog],
  );

  // Filtering runs directly on the live query and state so results swap in the
  // same render as each keystroke instead of trailing behind a transition.
  const filteredItems = useMemo(
    () =>
      filterAndSortItems(catalog, {
        category: activeTab === "ALL" ? null : activeTab,
        q: query,
        tierKey,
        sort,
      }),
    [catalog, activeTab, query, tierKey, sort],
  );

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  const hasMore = visibleCount < filteredItems.length;
  const remaining = Math.max(0, filteredItems.length - visibleItems.length);

  const requestMore = useCallback(() => {
    setLoadingMore(true);
  }, []);

  // Give the skeleton row a beat before mounting the next chunk so large
  // batches feel progressive instead of snapping in.
  useEffect(() => {
    if (!loadingMore) return;
    const timer = window.setTimeout(() => {
      setVisibleCount((count) => count + PAGE_SIZE);
      setLoadingMore(false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadingMore]);

  const hasNarrowingFilter =
    activeTab !== "ALL" || query.trim().length > 0 || tierKey !== null;
  const isNonDefaultView =
    hasNarrowingFilter || sort !== "newest" || !compareOfficial;

  const visibleSummary = hasNarrowingFilter
    ? `Showing ${filteredItems.length.toLocaleString("en-US")} of ${catalog.length.toLocaleString("en-US")}`
    : `${filteredItems.length.toLocaleString("en-US")} ${filteredItems.length === 1 ? "item" : "items"}`;

  const scrollToCatalogue = useCallback(() => {
    const target = document.getElementById("catalogue");
    if (!target) return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "start",
    });
  }, []);

  // Filtering from the sticky toolbar while deep in a long catalogue collapses
  // the page and strands the viewport at the footer. Bring the catalogue top
  // back into view at the same instant the result set changes.
  const reanchorCatalogue = useCallback(() => {
    const target = document.getElementById("catalogue");
    if (!target) return;
    if (target.getBoundingClientRect().top < -80) {
      // "instant" bypasses the global smooth-scroll rule so results are on
      // screen in the same frame they swap in.
      target.scrollIntoView({ behavior: "instant", block: "start" });
    }
  }, []);

  const resetPaging = useCallback(() => {
    reanchorCatalogue();
    setVisibleCount(PAGE_SIZE);
    setLoadingMore(false);
    setFreshSkus(new Set());
  }, [reanchorCatalogue]);

  const handleTabChange = useCallback(
    (tab: TabId) => {
      resetPaging();
      setActiveTab(tab);
    },
    [resetPaging],
  );

  const handleQueryChange = useCallback(
    (value: string) => {
      resetPaging();
      setQuery(value);
    },
    [resetPaging],
  );

  const handleTierChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const value = event.target.value;
      resetPaging();
      setTierKey(value === "ALL" ? null : value);
    },
    [resetPaging],
  );

  const handleSortChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const value = event.target.value as ItemSort;
      resetPaging();
      setSort(value);
    },
    [resetPaging],
  );

  const handleReset = useCallback(() => {
    resetPaging();
    setQuery("");
    setActiveTab("ALL");
    setTierKey(null);
    setSort("newest");
    setCompareOfficial(true);
  }, [resetPaging]);

  const handleOpen = useCallback(
    (item: ShopItemDTO) => {
      setSelectedItem(item);
      setStack((current) => applyItemToStack(current, item, catalog));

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
    [catalog],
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
    <div id="top" className="relative flex min-h-screen flex-col">
      {/* Ambient New-Year particles — fixed behind the whole storefront */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <ParticleField maxParticles={104} className="opacity-80" />
      </div>

      <SiteHeader syncLabel={syncLabel} syncTitle={syncTitle} />

      <main className="relative z-10 mx-auto w-full max-w-[1320px] flex-1 px-4 pb-4 sm:px-6">
        <StorefrontHero
          items={catalog}
          totalCount={catalog.length}
          collectionCount={collectionCount}
          query={query}
          onQueryChange={handleQueryChange}
          lastSyncedAt={lastSync}
          generatedAt={generatedAtState}
          onJumpToCatalogue={scrollToCatalogue}
          onOpenItem={handleOpen}
        />

        {/* Fresh drops rail */}
        {freshRailItems.length > 0 && (
          <section
            id="fresh-drops"
            aria-labelledby="fresh-drops-title"
            className="mt-12 scroll-mt-24"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.16em] text-gold">
                  <SparkleIcon className="h-3.5 w-3.5" />
                  Just landed
                </p>
                <h2
                  id="fresh-drops-title"
                  className="mt-1.5 font-display text-[24px] font-bold tracking-[-0.03em] text-[#fbf8f0]"
                >
                  Fresh drops
                </h2>
                <p className="mt-1 text-[12.5px] text-muted">
                  Newest additions to the catalogue, pulled automatically from
                  the collectibles feed.
                </p>
              </div>
              <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 text-[10.5px] font-semibold text-[#b9c1d4] sm:inline-flex">
                <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-discord-green" />
                Auto-refreshes every minute
              </span>
            </div>

            <div className="no-scrollbar -mx-1 mt-5 flex snap-x snap-mandatory gap-4 overflow-x-auto px-1 pb-3">
              {freshRailItems.map((item) => (
                <FreshDropCard key={item.skuId} item={item} onOpen={handleOpen} />
              ))}
            </div>
          </section>
        )}

        {/* Catalogue */}
        <section
          id="catalogue"
          aria-labelledby="catalogue-title"
          className="mt-12 scroll-mt-20"
        >
          <div className="flex flex-wrap items-end justify-between gap-3 border-t border-white/[0.07] pt-10">
            <div>
              <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-gold">
                Shop all
              </p>
              <h2
                id="catalogue-title"
                className="mt-1.5 font-display text-[clamp(1.7rem,3vw,2.35rem)] font-bold tracking-[-0.035em] text-[#fbf8f0]"
              >
                All decorations
              </h2>
              <p className="mt-1.5 max-w-[62ch] text-[13px] leading-relaxed text-muted">
                Avatar decorations, profile effects, nameplates, frames, banners
                and bundles — every preview plays automatically as you browse.
              </p>
            </div>
            <span
              className="shrink-0 rounded-full border border-gold/25 bg-gold/[0.07] px-3.5 py-1.5 text-[12px] font-semibold tabular-nums text-gold-bright"
              aria-live="polite"
            >
              {visibleSummary}
            </span>
          </div>

          {/* Filter toolbar */}
          <div className="glass-bar sticky top-[68px] z-30 mt-5 rounded-2xl p-3 shadow-[0_20px_44px_-30px_rgba(0,0,0,0.95)]">
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative block min-w-[190px] flex-1">
                <span className="sr-only">Search collectibles</span>
                <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gold/75" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => handleQueryChange(event.target.value)}
                  placeholder="Search collectibles — name or SKU"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-10 w-full rounded-xl border border-white/[0.09] bg-[#080d19] pl-10 pr-9 text-[13px] text-[#fbf8f0] outline-none transition placeholder:text-subtle focus:border-gold/60 focus:ring-2 focus:ring-gold/15"
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleQueryChange("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted transition hover:bg-white/[0.07] hover:text-white"
                  >
                    <CloseIcon className="h-3.5 w-3.5" />
                  </button>
                )}
              </label>

              <label className="relative block w-[calc(50%-0.25rem)] sm:w-[138px]">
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

              <label className="relative block w-[calc(50%-0.25rem)] sm:w-[158px]">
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
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-transparent px-2 text-[12.5px] font-semibold text-[#cdd3e3] transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
              >
                <span
                  className={clsx(
                    "relative h-[18px] w-[31px] shrink-0 rounded-full transition-colors",
                    compareOfficial ? "bg-gold" : "bg-[#2a3550]",
                  )}
                >
                  <span
                    className={clsx(
                      "absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white shadow-sm transition-all",
                      compareOfficial ? "left-[14px]" : "left-[2px]",
                    )}
                  />
                </span>
                Compare official
              </button>

              {isNonDefaultView && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-[12.5px] font-semibold text-muted transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
                >
                  <ResetIcon className="h-3.5 w-3.5" />
                  Reset
                </button>
              )}
            </div>

            <div className="no-scrollbar -mx-1 mt-3 flex items-center gap-1.5 overflow-x-auto border-t border-white/[0.07] px-1 pt-3">
              {SHOP_TABS.map((tab) => {
                const active = tab.id === activeTab;
                const count = counts[tab.id] ?? 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleTabChange(tab.id)}
                    aria-pressed={active}
                    className={clsx(
                      CHIP_CLASS,
                      active
                        ? "gold-button border-transparent font-bold"
                        : "border-white/[0.09] bg-white/[0.03] text-[#bcc3d4] hover:border-gold/30 hover:bg-white/[0.055] hover:text-white",
                    )}
                  >
                    {tab.label}
                    <span
                      className={clsx(
                        "rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums",
                        active
                          ? "bg-black/15 text-[#2a1d07]"
                          : "bg-white/[0.06] text-muted",
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live previews — first batch renders at once; more mount on request */}
          {filteredItems.length > 0 ? (
            <>
              <div className="mt-5 columns-1 gap-4 sm:columns-2 lg:columns-3 xl:columns-4">
                {visibleItems.map((item) => (
                  <div key={item.skuId} className="mb-7 break-inside-avoid">
                    <CollectibleCard
                      item={item}
                      identity={identity}
                      compareOfficial={compareOfficial}
                      onAvatarModeChange={handleCardAvatarModeChange}
                      onOpen={handleOpen}
                      isFresh={freshSkus.has(item.skuId)}
                    />
                  </div>
                ))}

                {loadingMore &&
                  Array.from({ length: 4 }, (_, index) => (
                    <div
                      key={`skeleton-${index}`}
                      aria-hidden="true"
                      className="mb-7 break-inside-avoid"
                    >
                      <div className="skeleton h-[228px] w-full rounded-[20px]" />
                      <div className="space-y-2 px-1 pt-3">
                        <div className="skeleton h-3.5 w-3/4 rounded-full" />
                        <div className="skeleton h-2.5 w-1/2 rounded-full" />
                        <div className="skeleton h-4 w-16 rounded-full" />
                      </div>
                    </div>
                  ))}
              </div>

              {hasMore && (
                <div className="flex flex-col items-center gap-2 pb-6 pt-1">
                  <button
                    type="button"
                    onClick={requestMore}
                    disabled={loadingMore}
                    className="inline-flex h-11 items-center gap-2 rounded-xl border border-gold/30 bg-gold/[0.08] px-6 text-[13px] font-bold text-gold-bright transition hover:border-gold/60 hover:bg-gold/[0.15] disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                  >
                    {loadingMore
                      ? "Loading more…"
                      : `Load more collectibles · ${remaining.toLocaleString("en-US")} remaining`}
                  </button>
                  <span className="text-[11.5px] tabular-nums text-subtle">
                    Showing {visibleItems.length.toLocaleString("en-US")} of{" "}
                    {filteredItems.length.toLocaleString("en-US")}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="mt-6 flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-[#080d19]/70 px-6 py-16 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-gold/25 bg-gold/[0.07] text-gold">
                <SlidersIcon className="h-5 w-5" />
              </span>
              <h2 className="mt-4 font-display text-[17px] font-semibold tracking-[-0.01em] text-[#fbf8f0]">
                {catalog.length === 0
                  ? "No collectibles in the catalog yet"
                  : "No collectibles match these filters"}
              </h2>
              <p className="mt-1.5 max-w-[380px] text-[13px] leading-relaxed text-muted">
                {catalog.length === 0
                  ? "Seed the database or trigger a sync to import real Discord collectibles, then reload this page."
                  : "Try a different search, price, or category — or reset everything back to the full catalog."}
              </p>
              {catalog.length > 0 && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="gold-button mt-5 inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
                >
                  <ResetIcon className="h-3.5 w-3.5" />
                  Reset filters
                </button>
              )}
            </div>
          )}
        </section>

        {/* How it works */}
        <section
          id="how-it-works"
          aria-labelledby="how-it-works-title"
          className="mt-14 scroll-mt-24 border-t border-white/[0.07] pt-10"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-gold">
                How it works
              </p>
              <h2
                id="how-it-works-title"
                className="mt-1.5 font-display text-[clamp(1.5rem,2.6vw,2rem)] font-bold tracking-[-0.035em] text-[#fbf8f0]"
              >
                From checkout to profile in three steps
              </h2>
            </div>
            <a
              href="/help"
              className="text-[12.5px] font-bold text-gold-bright underline-offset-4 transition hover:text-white hover:underline"
            >
              Read the Help Center →
            </a>
          </div>

          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              {
                step: "01",
                title: "Pick your deco",
                copy: "Browse real previews of every collectible type, stack them on a live Discord-style profile, and check the saving against Discord's price.",
              },
              {
                step: "02",
                title: "Pay with Litecoin",
                copy: "Enter your email and lock a USD quote. Send the exact LTC amount to the address shown — the order page tracks confirmations live.",
              },
              {
                step: "03",
                title: "Claim your gift",
                copy: "Once confirmed, we buy the collectible as a Discord gift and show the gift link on your order page and by email. Open it in Discord to claim.",
              },
            ].map((item) => (
              <li
                key={item.step}
                className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#080d19]/60 p-6 transition-colors duration-300 hover:border-gold/30"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-gold/10 blur-2xl transition-opacity duration-300 group-hover:bg-gold/20"
                />
                <span className="gold-text-gradient font-serif text-[42px] italic leading-none">
                  {item.step}
                </span>
                <h3 className="mt-4 text-[15px] font-bold text-[#fbf8f0]">
                  {item.title}
                </h3>
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                  {item.copy}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <SiteFooter />

      {liveNotice && (
        <div
          role="status"
          key={liveNotice.id}
          className="glass-panel fixed bottom-5 right-4 z-50 flex max-w-[calc(100vw-2rem)] animate-toast-in items-center gap-2.5 rounded-2xl border-gold/30 px-4 py-3 text-[12.5px] font-semibold text-[#fbf8f0] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.95)] sm:right-6"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold-bright">
            <SparkleIcon className="h-3.5 w-3.5" />
          </span>
          <span>{liveNotice.message}</span>
          <button
            type="button"
            onClick={() => setLiveNotice(null)}
            aria-label="Dismiss update"
            className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-white/[0.08] hover:text-white"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {selectedItem && (
        <InspectorDrawer
          key={selectedItem.skuId}
          item={selectedItem}
          items={catalog}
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
