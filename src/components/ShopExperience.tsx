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
  type ColorFamily,
  type ItemSort,
} from "@/lib/catalog-query";
import { CATEGORY_META, SHOP_CATEGORIES, type ShopCategory } from "@/lib/constants";
import { formatRelativeTime } from "@/lib/time";
import {
  DEFAULT_IDENTITY,
  applyItemToStack,
  emptyProfileStack,
  type ProfileContext,
  type ProfileIdentity,
  type ProfileStack,
} from "@/lib/preview";
import type { ItemsResponse, PriceRuleDTO, ShopItemDTO } from "@/lib/types";
import { CheckoutDialog } from "./CheckoutDialog";
import { CollectibleCard } from "./CollectibleCard";
import { CollectionCarousel } from "./CollectionCarousel";
import {
  FilterPanel,
  type FilterCollectionOption,
  type FilterPanelProps,
} from "./FilterPanel";
import { InspectorDrawer } from "./InspectorDrawer";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader, type TabId } from "./SiteHeader";
import { SiteRail } from "./SiteRail";
import { ParticleField } from "./ParticleField";
import {
  ChevronDownIcon,
  CloseIcon,
  ResetIcon,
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
  { value: "newest", label: "Recently added" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
  { value: "name", label: "Name A–Z" },
];

/** Cards per manual pagination batch. */
const PAGE_SIZE = 40;
const AUTO_REFRESH_MS = 60_000;
const FAVORITES_STORAGE_KEY = "decor-vault:favorites";

/**
 * The legacy Banners ("Frames") category is retired from the storefront;
 * its art still serves as collection backdrops inside cards and bundles.
 */
const HIDDEN_STOREFRONT_CATEGORIES: readonly ShopCategory[] = ["BANNER"];

/** Item Type order used across the header browse menu and filter rail. */
const STOREFRONT_CATEGORY_ORDER: readonly ShopCategory[] = [
  "AVATAR_DECORATION",
  "NAMEPLATE",
  "PROFILE_EFFECT",
  "PROFILE_FRAME",
  "BUNDLE",
];

function isStorefrontCategory(category: ShopCategory): boolean {
  return !HIDDEN_STOREFRONT_CATEGORIES.includes(category);
}

function FreshSkeleton() {
  return (
    <div aria-hidden="true" className="break-inside-avoid">
      <div className="skeleton h-[300px] w-full rounded-[18px]" />
      <div className="space-y-2 px-1 pt-3">
        <div className="skeleton h-3.5 w-3/4 rounded-full" />
        <div className="skeleton h-2.5 w-1/2 rounded-full" />
        <div className="skeleton h-4 w-16 rounded-full" />
      </div>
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
  const [query, setQuery] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<ShopCategory[]>(
    [],
  );
  const [collection, setCollection] = useState<string | null>(null);
  const [tierKey, setTierKey] = useState<string | null>(null);
  const [color, setColor] = useState<ColorFamily | null>(null);
  const [onSale, setOnSale] = useState(false);
  const [newOnly, setNewOnly] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favoriteSkus, setFavoriteSkus] = useState<string[]>([]);
  const [sort, setSort] = useState<ItemSort>("newest");
  const [compareOfficial, setCompareOfficial] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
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

  const visibleCategories = useMemo<ShopCategory[]>(
    () => SHOP_CATEGORIES.filter(isStorefrontCategory).sort(
      (a, b) =>
        STOREFRONT_CATEGORY_ORDER.indexOf(a) -
        STOREFRONT_CATEGORY_ORDER.indexOf(b),
    ),
    [],
  );

  const storefrontItems = useMemo(
    () => catalog.filter((item) => isStorefrontCategory(item.category)),
    [catalog],
  );

  const skuSetRef = useRef<Set<string>>(
    new Set(
      items
        .filter((item) => isStorefrontCategory(item.category))
        .map((item) => item.skuId),
    ),
  );
  const fingerprintRef = useRef(
    items
      .filter((item) => isStorefrontCategory(item.category))
      .map(
        (item) =>
          `${item.skuId}:${item.price.amountCents}:${item.lastSyncedAt}`,
      )
      .join("|"),
  );
  const refreshInFlightRef = useRef(false);

  // Persisted favorites.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setFavoriteSkus(
          parsed.filter((value): value is string => typeof value === "string"),
        );
      }
    } catch {
      // Storage can be unavailable in private contexts; favorites still work
      // for the current visit.
    }
  }, []);

  useEffect(() => {
    setCatalog(items);
    skuSetRef.current = new Set(
      items
        .filter((item) => isStorefrontCategory(item.category))
        .map((item) => item.skuId),
    );
    fingerprintRef.current = items
      .filter((item) => isStorefrontCategory(item.category))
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
      const nextStorefront = nextItems.filter((item) =>
        isStorefrontCategory(item.category),
      );
      const previousSkus = skuSetRef.current;
      const added = nextStorefront.filter(
        (item) => !previousSkus.has(item.skuId),
      );
      const nextFingerprint = nextStorefront
        .map(
          (item) =>
            `${item.skuId}:${item.price.amountCents}:${item.lastSyncedAt}`,
        )
        .join("|");

      if (nextFingerprint !== fingerprintRef.current) {
        fingerprintRef.current = nextFingerprint;
        skuSetRef.current = new Set(nextStorefront.map((item) => item.skuId));
        setCatalog(nextItems);

        const latestSync = nextStorefront.reduce(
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

  useEffect(() => {
    if (!mobileFiltersOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileFiltersOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileFiltersOpen]);

  const syncLabel = formatRelativeTime(lastSync, generatedAtState);
  const syncTitle = `Last synced ${syncLabel} · ${storefrontItems.length.toLocaleString("en-US")} collectibles · ${rules.length} price tiers`;

  const categoryCounts = useMemo(() => {
    const next: Record<string, number> = {};
    for (const item of storefrontItems) {
      next[item.category] = (next[item.category] ?? 0) + 1;
    }
    return next;
  }, [storefrontItems]);

  const collectionOptions = useMemo<FilterCollectionOption[]>(() => {
    const counts = new Map<string, number>();
    for (const item of storefrontItems) {
      counts.set(item.collection, (counts.get(item.collection) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [storefrontItems]);

  const tiers = useMemo(
    () => uniquePriceTierOptions(storefrontItems),
    [storefrontItems],
  );

  const storefrontSkuSet = useMemo(
    () => new Set(storefrontItems.map((item) => item.skuId)),
    [storefrontItems],
  );
  const favoriteCount = useMemo(
    () => favoriteSkus.filter((skuId) => storefrontSkuSet.has(skuId)).length,
    [favoriteSkus, storefrontSkuSet],
  );
  const favoriteSet = useMemo(() => new Set(favoriteSkus), [favoriteSkus]);

  const toggleFavorite = useCallback((skuId: string) => {
    setFavoriteSkus((current) => {
      const next = current.includes(skuId)
        ? current.filter((value) => value !== skuId)
        : [...current, skuId];
      try {
        window.localStorage.setItem(
          FAVORITES_STORAGE_KEY,
          JSON.stringify(next),
        );
      } catch {
        // Ignore storage quota/privacy failures.
      }
      return next;
    });
  }, []);

  // Filtering runs directly on the live query and state so results swap in the
  // same render as each click or keystroke instead of trailing behind.
  const filteredItems = useMemo(
    () =>
      filterAndSortItems(storefrontItems, {
        categories: selectedCategories,
        collection,
        q: query,
        tierKey,
        color,
        onSale,
        newOnly,
        skuIds: favoritesOnly ? favoriteSkus : undefined,
        sort,
      }),
    [
      storefrontItems,
      selectedCategories,
      collection,
      query,
      tierKey,
      color,
      onSale,
      newOnly,
      favoritesOnly,
      favoriteSkus,
      sort,
    ],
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
    selectedCategories.length > 0 ||
    collection !== null ||
    query.trim().length > 0 ||
    tierKey !== null ||
    color !== null ||
    onSale ||
    newOnly ||
    favoritesOnly;

  const hasActiveFilters =
    hasNarrowingFilter || sort !== "newest" || !compareOfficial;

  const activeFilterCount =
    selectedCategories.length +
    (collection ? 1 : 0) +
    (tierKey ? 1 : 0) +
    (color ? 1 : 0) +
    (onSale ? 1 : 0) +
    (newOnly ? 1 : 0) +
    (favoritesOnly ? 1 : 0);

  const visibleSummary = hasNarrowingFilter
    ? `Showing ${filteredItems.length.toLocaleString("en-US")} of ${storefrontItems.length.toLocaleString("en-US")}`
    : `${filteredItems.length.toLocaleString("en-US")} ${filteredItems.length === 1 ? "item" : "items"}`;

  const catalogueHeading = favoritesOnly
    ? "Your favorites"
    : query.trim().length > 0
      ? "Search results"
      : collection
        ? collection
        : selectedCategories.length === 1
          ? CATEGORY_META[selectedCategories[0]!].label
          : selectedCategories.length > 1
            ? "Filtered collectibles"
            : newOnly
              ? "Fresh drops"
              : "All collectibles";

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

  const handleQueryChange = useCallback(
    (value: string) => {
      resetPaging();
      setQuery(value);
    },
    [resetPaging],
  );

  const handleSearchSubmit = useCallback(() => {
    scrollToCatalogue();
  }, [scrollToCatalogue]);

  const handleSortChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const value = event.target.value as ItemSort;
      resetPaging();
      setSort(value);
    },
    [resetPaging],
  );

  const toggleCategory = useCallback(
    (category: ShopCategory) => {
      resetPaging();
      setSelectedCategories((current) =>
        current.includes(category)
          ? current.filter((value) => value !== category)
          : [...current, category],
      );
    },
    [resetPaging],
  );

  const handleSelectCategory = useCallback(
    (category: TabId) => {
      resetPaging();
      setSelectedCategories(category === "ALL" ? [] : [category]);
      scrollToCatalogue();
    },
    [resetPaging, scrollToCatalogue],
  );

  const handleCollectionChange = useCallback(
    (next: string | null) => {
      resetPaging();
      setCollection(next);
    },
    [resetPaging],
  );

  const handleCarouselCollection = useCallback(
    (next: string) => {
      resetPaging();
      setSelectedCategories([]);
      setQuery("");
      setTierKey(null);
      setColor(null);
      setOnSale(false);
      setNewOnly(false);
      setFavoritesOnly(false);
      setCollection(next);
      scrollToCatalogue();
    },
    [resetPaging, scrollToCatalogue],
  );

  const handleTierChange = useCallback(
    (next: string | null) => {
      resetPaging();
      setTierKey(next);
    },
    [resetPaging],
  );

  const handleColorChange = useCallback(
    (next: ColorFamily | null) => {
      resetPaging();
      setColor(next);
    },
    [resetPaging],
  );

  const handleToggleOnSale = useCallback(() => {
    resetPaging();
    setOnSale((value) => !value);
  }, [resetPaging]);

  const handleToggleNewOnly = useCallback(() => {
    resetPaging();
    setNewOnly((value) => !value);
  }, [resetPaging]);

  const handleToggleCompareOfficial = useCallback(() => {
    setCompareOfficial((value) => !value);
  }, []);

  const handleToggleFavorites = useCallback(() => {
    resetPaging();
    setFavoritesOnly((value) => !value);
  }, [resetPaging]);

  const handleShowFreshDrops = useCallback(() => {
    resetPaging();
    if (newOnly) {
      setNewOnly(false);
    } else {
      setNewOnly(true);
      setFavoritesOnly(false);
    }
    scrollToCatalogue();
  }, [newOnly, resetPaging, scrollToCatalogue]);

  const handleReset = useCallback(() => {
    resetPaging();
    setQuery("");
    setSelectedCategories([]);
    setCollection(null);
    setTierKey(null);
    setColor(null);
    setOnSale(false);
    setNewOnly(false);
    setFavoritesOnly(false);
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

  const handleContextChange = useCallback((next: ProfileContext) => {
    setContext(next);
  }, []);

  const handlePlayingChange = useCallback((next: boolean) => {
    setPlaying(next);
  }, []);

  const filterPanelProps: FilterPanelProps = {
    categories: visibleCategories,
    categoryCounts,
    selectedCategories,
    onToggleCategory: toggleCategory,
    onSale,
    onToggleOnSale: handleToggleOnSale,
    newOnly,
    onToggleNewOnly: handleToggleNewOnly,
    compareOfficial,
    onToggleCompareOfficial: handleToggleCompareOfficial,
    tierKey,
    tiers,
    onTierChange: handleTierChange,
    color,
    onColorChange: handleColorChange,
    collections: collectionOptions,
    selectedCollection: collection,
    onCollectionChange: handleCollectionChange,
    hasActiveFilters,
    onReset: handleReset,
  };

  const emptyTitle =
    favoritesOnly && favoriteCount === 0
      ? "No favorites yet"
      : storefrontItems.length === 0
        ? "No collectibles in the catalogue yet"
        : "No collectibles match these filters";
  const emptyCopy =
    favoritesOnly && favoriteCount === 0
      ? "Tap the heart on any collectible to keep it here for later."
      : storefrontItems.length === 0
        ? "Seed the database or trigger a sync to import real Discord collectibles, then reload this page."
        : "Try a different search, category, color, price or theme — or reset everything back to the full catalog.";

  return (
    <div id="top" className="relative flex min-h-screen flex-col">
      {/* Ambient particles — fixed behind the whole storefront */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <ParticleField maxParticles={104} className="opacity-70" />
      </div>

      <SiteRail
        favoriteCount={favoriteCount}
        favoritesOnly={favoritesOnly}
        onToggleFavorites={handleToggleFavorites}
        freshOnly={newOnly}
        onShowFreshDrops={handleShowFreshDrops}
      />

      <div className="relative z-10 flex min-h-screen flex-1 flex-col lg:pl-16">
        <SiteHeader
          syncLabel={syncLabel}
          syncTitle={syncTitle}
          query={query}
          onQueryChange={handleQueryChange}
          onSearchSubmit={handleSearchSubmit}
          favoriteCount={favoriteCount}
          favoritesOnly={favoritesOnly}
          onToggleFavorites={handleToggleFavorites}
          freshOnly={newOnly}
          onShowFreshDrops={handleShowFreshDrops}
          categories={visibleCategories}
          selectedCategories={selectedCategories}
          categoryCounts={categoryCounts}
          totalCount={storefrontItems.length}
          onSelectCategory={handleSelectCategory}
          onResetFilters={handleReset}
        />

        <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 pb-6 sm:px-6 lg:px-8">
          {/* Top controls + featured collection banner */}
          <section
            id="featured"
            aria-label="Featured collections"
            className="mt-5 scroll-mt-24"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-gold">
                  Decor Vault catalogue
                </p>
                <h1 className="mt-1 font-display text-[clamp(1.35rem,2.4vw,1.85rem)] font-extrabold tracking-[-0.03em] text-[#fbf8f0]">
                  Discord Collectibles
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="relative flex h-10 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.035] pl-3 pr-2 text-[12px] text-muted">
                  <span className="whitespace-nowrap font-medium text-muted">
                    Sort by
                  </span>
                  <span className="relative inline-flex h-full items-center">
                    <select
                      value={sort}
                      onChange={handleSortChange}
                      aria-label="Sort collectibles"
                      className="h-full cursor-pointer appearance-none bg-transparent pr-6 text-[12.5px] font-semibold text-[#f3f0e8] outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
                    >
                      {SORT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDownIcon
                      className="pointer-events-none absolute right-0 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
                      aria-hidden="true"
                    />
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => setFiltersOpen((value) => !value)}
                  aria-pressed={filtersOpen}
                  className={clsx(
                    "hidden h-10 items-center gap-2 rounded-xl border px-3.5 text-[12.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 lg:inline-flex",
                    filtersOpen
                      ? "border-gold/45 bg-gold/[0.12] text-gold-bright"
                      : "border-white/[0.08] bg-white/[0.035] text-[#d5dbea] hover:border-gold/35 hover:text-white",
                  )}
                >
                  <SlidersIcon className="h-4 w-4" />
                  {filtersOpen ? "Hide Filters" : "Show Filters"}
                </button>

                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.035] px-3.5 text-[12.5px] font-semibold text-[#d5dbea] transition hover:border-gold/35 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 lg:hidden"
                >
                  <SlidersIcon className="h-4 w-4 text-gold" />
                  Filters
                  {activeFilterCount > 0 && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-gold px-1 text-[10.5px] font-extrabold tabular-nums text-[#1a1205]">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            <div className="mt-4">
              <CollectionCarousel
                items={storefrontItems}
                onSelectCollection={handleCarouselCollection}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11.5px] text-subtle">
              <span
                className="inline-flex items-center gap-1.5"
                title={syncTitle}
              >
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-discord-green opacity-60" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-discord-green" />
                </span>
                {syncTitle}
              </span>
            </div>
          </section>

          {/* Catalogue + right filter rail */}
          <section
            id="catalogue"
            aria-labelledby="catalogue-title"
            className="mt-6 scroll-mt-20"
          >
            <span
              id="fresh-drops"
              aria-hidden="true"
              className="block scroll-mt-24"
            />
            <div
              className={clsx(
                "grid gap-6",
                filtersOpen
                  ? "lg:grid-cols-[minmax(0,1fr)_244px]"
                  : "grid-cols-1",
              )}
            >
              <div className="min-w-0">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h2
                      id="catalogue-title"
                      className="truncate font-display text-[16px] font-bold tracking-[-0.01em] text-[#fbf8f0]"
                    >
                      {catalogueHeading}
                    </h2>
                    <span
                      className="shrink-0 rounded-full border border-gold/25 bg-gold/[0.07] px-2.5 py-1 text-[11px] font-semibold tabular-nums text-gold-bright"
                      aria-live="polite"
                    >
                      {visibleSummary}
                    </span>
                  </div>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold text-muted transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
                    >
                      <ResetIcon className="h-3.5 w-3.5" />
                      Reset filters
                    </button>
                  )}
                </div>

                {filteredItems.length > 0 ? (
                  <>
                    <div
                      className={clsx(
                        "grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2",
                        filtersOpen
                          ? "xl:grid-cols-3"
                          : "xl:grid-cols-3 2xl:grid-cols-4",
                      )}
                    >
                      {visibleItems.map((item) => (
                        <CollectibleCard
                          key={item.skuId}
                          item={item}
                          identity={identity}
                          compareOfficial={compareOfficial}
                          isFresh={freshSkus.has(item.skuId)}
                          isFavorite={favoriteSet.has(item.skuId)}
                          onToggleFavorite={toggleFavorite}
                          onOpen={handleOpen}
                        />
                      ))}

                      {loadingMore &&
                        Array.from({ length: 3 }, (_, index) => (
                          <FreshSkeleton key={`skeleton-${index}`} />
                        ))}
                    </div>

                    {hasMore && (
                      <div className="flex flex-col items-center gap-2 pb-4 pt-7">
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
                          Showing{" "}
                          {visibleItems.length.toLocaleString("en-US")} of{" "}
                          {filteredItems.length.toLocaleString("en-US")}
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="mt-2 flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-[#080d19]/70 px-6 py-16 text-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-gold/25 bg-gold/[0.07] text-gold">
                      <SlidersIcon className="h-5 w-5" />
                    </span>
                    <h2 className="mt-4 font-display text-[17px] font-semibold tracking-[-0.01em] text-[#fbf8f0]">
                      {emptyTitle}
                    </h2>
                    <p className="mt-1.5 max-w-[380px] text-[13px] leading-relaxed text-muted">
                      {emptyCopy}
                    </p>
                    {storefrontItems.length > 0 && hasActiveFilters && (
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
              </div>

              {filtersOpen && (
                <aside
                  aria-label="Catalogue filters"
                  className="hidden lg:block"
                >
                  <div className="nice-scrollbar sticky top-[84px] max-h-[calc(100vh-104px)] overflow-y-auto rounded-2xl border border-white/[0.07] bg-[#080d19]/72 p-4 backdrop-blur-md">
                    <FilterPanel {...filterPanelProps} />
                  </div>
                </aside>
              )}
            </div>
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
      </div>

      {/* Mobile filter drawer */}
      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close filters"
            onClick={() => setMobileFiltersOpen(false)}
            className="absolute inset-0 animate-backdrop-in cursor-default bg-black/65 backdrop-blur-sm"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Catalogue filters"
            className="absolute inset-y-0 right-0 flex w-[min(340px,90vw)] animate-drawer-in flex-col border-l border-white/[0.08] bg-[#080d19] shadow-drawer"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.07] px-4 py-3.5">
              <h2 className="font-display text-[13px] font-bold text-[#fbf8f0]">
                Filters
              </h2>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                aria-label="Close filters"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="nice-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
              <FilterPanel {...filterPanelProps} />
            </div>
            <div className="shrink-0 border-t border-white/[0.07] p-4">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="gold-button inline-flex h-11 w-full items-center justify-center rounded-xl text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#080d19]"
              >
                Show {filteredItems.length.toLocaleString("en-US")} results
              </button>
            </div>
          </aside>
        </div>
      )}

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
          identity={identity}
          stack={stack}
          context={context}
          playing={playing}
          onClose={handleCloseInspector}
          onIdentityChange={handleIdentityChange}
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
