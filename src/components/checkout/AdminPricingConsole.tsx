"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { CATEGORY_LABELS, SHOP_CATEGORIES } from "@/lib/constants";
import { BRAND } from "@/lib/brand";
import type { PriceRuleDTO, ShopItemDTO } from "@/lib/types";
import { ArrowRightIcon, CopyAction, RefreshIcon } from "./CheckoutUi";
import { CheckIcon } from "../icons";

const PAGE_SIZE = 20;
const MAX_CENTS = 100_000_000; // $1,000,000.00 — matches the admin API
const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

const INPUT_CLASS =
  "w-full rounded-lg border border-white/[0.08] bg-[#14101d] px-3 text-[13px] text-white outline-none transition placeholder:text-subtle focus:border-blurple/70 focus:ring-2 focus:ring-blurple/20";
const PRIMARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-blurple font-semibold text-white transition hover:bg-blurple-hover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55";
const SECONDARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] font-semibold text-ink transition hover:border-white/[0.16] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-55";

type FilterKey = "all" | "overrides" | "hidden";

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "All collectibles" },
  { key: "overrides", label: "Custom prices" },
  { key: "hidden", label: "Hidden" },
];

function formatCents(cents: number): string {
  return USD.format(cents / 100);
}

function centsToInput(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2);
}

/** Parses a USD amount like "4.99" or "$4.99" into integer cents. */
function parseDollars(raw: string): number | null {
  const trimmed = raw.trim().replace(/^\$/, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_CENTS) return null;
  return cents;
}

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: string;
      details?: Record<string, string>;
    };
    const detail = body.details ? Object.values(body.details)[0] : undefined;
    if (detail) return detail;
    if (body.error) return body.error;
  } catch {
    // Non-JSON response body.
  }
  return fallback;
}

interface AdminItemsResponse {
  items: ShopItemDTO[];
  total: number;
  limit: number;
  offset: number;
}

function sourceBadge(item: ShopItemDTO) {
  const source = item.price.source;
  const styles =
    source === "override"
      ? "border-discord-green/40 bg-discord-green/10 text-[#57F287]"
      : source === "rule"
        ? "border-blurple/45 bg-blurple/10 text-[#c9cdfb]"
        : "border-white/[0.08] bg-white/[0.03] text-muted";
  const label =
    source === "override" ? "Item override" : source === "rule" ? "Tier rule" : "Official";
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold",
        styles,
      )}
    >
      {label}
    </span>
  );
}

function ItemRow({
  item,
  onSaved,
  onUnauthorized,
}: {
  item: ShopItemDTO;
  onSaved: (item: ShopItemDTO) => void;
  onUnauthorized: () => void;
}) {
  const [draft, setDraft] = useState(() => centsToInput(item.customPriceOverrideCents));
  const [busy, setBusy] = useState<"save" | "clear" | "visibility" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function patch(
    body: Record<string, unknown>,
    mode: "save" | "clear" | "visibility",
  ) {
    if (busy) return;
    setError(null);
    setBusy(mode);
    try {
      const response = await fetch(
        `/api/admin/items/${encodeURIComponent(item.skuId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setError(await readError(response, "Could not update the collectible."));
        return;
      }
      const result = (await response.json()) as { item: ShopItemDTO };
      onSaved(result.item);
    } catch {
      setError("Network error while updating the collectible.");
    } finally {
      setBusy(null);
    }
  }

  function handleSave() {
    const cents = parseDollars(draft);
    if (cents === null) {
      setError("Enter a USD amount like 4.99 (0 to 1,000,000). Leave blank to clear.");
      return;
    }
    void patch({ customPriceOverrideCents: cents }, "save");
  }

  function handleClear() {
    void patch({ customPriceOverrideCents: null }, "clear");
  }

  function handleVisibility() {
    const nextHidden = !item.isHidden;
    setBusy("visibility");
    setError(null);
    fetch(`/api/admin/items/${encodeURIComponent(item.skuId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isHidden: nextHidden }),
    })
      .then(async (response) => {
        if (response.status === 401) {
          onUnauthorized();
          return;
        }
        if (!response.ok) {
          setError(await readError(response, "Could not change visibility."));
          return;
        }
        const result = (await response.json()) as { item: ShopItemDTO };
        onSaved(result.item);
      })
      .catch(() => setError("Network error while changing visibility."))
      .finally(() => setBusy(null));
  }

  const orbOnly = item.price.currency === "ORBS";

  return (
    <li
      className={clsx(
        "flex flex-col gap-3 px-4 py-3.5 sm:px-5",
        item.isHidden && "bg-white/[0.015]",
      )}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.07] bg-[#14101d]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.assetUrl}
            alt=""
            loading="lazy"
            className="h-full w-full object-contain p-1"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-[13.5px] font-semibold text-white">
              {item.name}
            </p>
            {item.isHidden ? (
              <span className="rounded-full border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-subtle">
                Hidden
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-[11.5px] text-subtle">
            {item.categoryLabel} · {item.collection}
          </p>
          <p className="mt-0.5 font-mono text-[10.5px] text-subtle">{item.skuId}</p>
        </div>
        <div className="text-right">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">
            Selling price
          </p>
          <p className="mt-0.5 text-[17px] font-bold leading-tight tabular-nums text-white">
            {item.price.display}
          </p>
          <div className="mt-1 flex items-center justify-end gap-1.5">
            {sourceBadge(item)}
            {item.price.source === "override" && item.price.officialCents > 0 ? (
              <span className="font-mono text-[10.5px] text-subtle line-through">
                {formatCents(item.price.officialCents)}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pl-0 sm:pl-[60px]">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-[210px]">
          <span className="sr-only">Custom USD price for {item.name}</span>
          <span className="text-[12px] text-subtle">$</span>
          <input
            type="text"
            inputMode="decimal"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleSave();
              }
            }}
            placeholder={
              orbOnly ? "Orbs only — set price" : centsToInput(item.officialPriceCents) || "0.00"
            }
            aria-label={`Custom USD price for ${item.name}`}
            className={clsx(INPUT_CLASS, "h-8 font-mono text-[12px]")}
          />
        </label>
        <button
          type="button"
          onClick={handleSave}
          disabled={busy !== null}
          className={clsx(PRIMARY_BUTTON, "h-8 px-3 text-[12px]")}
        >
          {busy === "save" ? "Saving…" : "Set price"}
        </button>
        {item.customPriceOverrideCents !== null ? (
          <button
            type="button"
            onClick={handleClear}
            disabled={busy !== null}
            className={clsx(SECONDARY_BUTTON, "h-8 px-3 text-[12px]")}
          >
            {busy === "clear" ? "Clearing…" : "Clear override"}
          </button>
        ) : null}
        <button
          type="button"
          onClick={handleVisibility}
          disabled={busy !== null}
          className={clsx(SECONDARY_BUTTON, "h-8 px-3 text-[12px]")}
        >
          {busy === "visibility"
            ? "Updating…"
            : item.isHidden
              ? "Show in shop"
              : "Hide from shop"}
        </button>
        <span className="ml-auto hidden font-mono text-[10.5px] text-subtle md:inline">
          {orbOnly
            ? `Orbs only${item.officialOrbPrice ? ` · ${item.officialOrbPrice} Orbs` : ""}`
            : `Official ${formatCents(item.officialPriceCents)}`}
        </span>
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-discord-red/40 bg-discord-red/10 px-3 py-2 text-[12px] leading-relaxed text-[#fda4a6] sm:ml-[60px]"
        >
          {error}
        </p>
      ) : null}
    </li>
  );
}

function RuleRow({
  rule,
  onUpdated,
  onUnauthorized,
}: {
  rule: PriceRuleDTO;
  onUpdated: (rule: PriceRuleDTO) => void;
  onUnauthorized: () => void;
}) {
  const [priceDraft, setPriceDraft] = useState(() => centsToInput(rule.customPriceCents));
  const [labelDraft, setLabelDraft] = useState(rule.label ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setPriceDraft(centsToInput(rule.customPriceCents));
    setLabelDraft(rule.label ?? "");
  }, [rule.customPriceCents, rule.label]);

  async function save() {
    if (busy) return;
    setError(null);
    setSaved(false);
    const cents = parseDollars(priceDraft);
    if (cents === null) {
      setError("Enter a USD amount like 4.99.");
      return;
    }
    const trimmedLabel = labelDraft.trim();
    if (trimmedLabel.length > 40) {
      setError("Label must be 40 characters or fewer.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/admin/price-rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          officialPriceCents: rule.officialPriceCents,
          customPriceCents: cents,
          label: trimmedLabel.length > 0 ? trimmedLabel : null,
        }),
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setError(await readError(response, "Could not update the tier rule."));
        return;
      }
      const result = (await response.json()) as { rule: PriceRuleDTO };
      setSaved(true);
      onUpdated(result.rule);
    } catch {
      setError("Network error while updating the tier rule.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12.5px] font-semibold text-white">
          Official {rule.officialDisplay}
        </p>
        <p className="font-mono text-[11px] text-subtle">
          → {rule.customDisplay}
        </p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          <span className="sr-only">Custom USD price for official {rule.officialDisplay}</span>
          <span className="text-[12px] text-subtle">$</span>
          <input
            type="text"
            inputMode="decimal"
            value={priceDraft}
            onChange={(event) => {
              setPriceDraft(event.target.value);
              setSaved(false);
            }}
            aria-label={`Custom USD price for official ${rule.officialDisplay} tier`}
            className={clsx(INPUT_CLASS, "h-8 w-[92px] font-mono text-[12px]")}
          />
        </label>
        <label className="min-w-0 flex-1">
          <span className="sr-only">Optional display label</span>
          <input
            type="text"
            value={labelDraft}
            maxLength={40}
            onChange={(event) => {
              setLabelDraft(event.target.value);
              setSaved(false);
            }}
            placeholder="Label (optional)"
            aria-label={`Optional display label for official ${rule.officialDisplay} tier`}
            className={clsx(INPUT_CLASS, "h-8 text-[12px]")}
          />
        </label>
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy}
          className={clsx(SECONDARY_BUTTON, "h-8 px-3 text-[12px]")}
        >
          {busy ? "Saving…" : saved ? (
            <>
              <CheckIcon className="h-3.5 w-3.5 text-[#57F287]" /> Saved
            </>
          ) : (
            "Save"
          )}
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-[11.5px] leading-relaxed text-[#fda4a6]">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function AdminPricingConsole({ username }: { username: string }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [category, setCategory] = useState<string>("ALL");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<ShopItemDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rules, setRules] = useState<PriceRuleDTO[]>([]);
  const [rulesLoading, setRulesLoading] = useState(true);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const requestSeq = useRef(0);

  const goToLogin = useCallback(() => {
    router.replace("/admin/login");
    router.refresh();
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadItems = useCallback(
    async (silent = false) => {
      const seq = ++requestSeq.current;
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({
          filter,
          limit: String(PAGE_SIZE),
          offset: String(offset),
        });
        if (debouncedQuery) params.set("q", debouncedQuery);
        if (category !== "ALL") params.set("category", category);
        const response = await fetch(`/api/admin/items?${params.toString()}`, {
          cache: "no-store",
        });
        if (response.status === 401) {
          goToLogin();
          return;
        }
        if (!response.ok) {
          if (seq === requestSeq.current) {
            setError(await readError(response, "Could not load the catalogue."));
          }
          return;
        }
        const data = (await response.json()) as AdminItemsResponse;
        if (seq !== requestSeq.current) return;
        setItems(data.items);
        setTotal(data.total);
        setError(null);
      } catch {
        if (seq === requestSeq.current) {
          setError("Network error while loading the catalogue.");
        }
      } finally {
        if (seq === requestSeq.current && !silent) setLoading(false);
      }
    },
    [category, debouncedQuery, filter, offset, goToLogin],
  );

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/price-rules", { cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) {
          goToLogin();
          return;
        }
        if (!response.ok) {
          throw new Error(await readError(response, "Could not load tier rules."));
        }
        const data = (await response.json()) as { rules: PriceRuleDTO[] };
        if (active) {
          setRules(data.rules);
          setRulesError(null);
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setRulesError(
            loadError instanceof Error ? loadError.message : "Could not load tier rules.",
          );
        }
      })
      .finally(() => {
        if (active) setRulesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [goToLogin]);

  const handleSaved = useCallback(
    (updated: ShopItemDTO) => {
      setItems((current) => {
        const leavesList =
          (filter === "overrides" && updated.customPriceOverrideCents === null) ||
          (filter === "hidden" && !updated.isHidden);
        if (leavesList) {
          setTotal((value) => Math.max(0, value - 1));
          return current.filter((row) => row.skuId !== updated.skuId);
        }
        return current.map((row) => (row.skuId === updated.skuId ? updated : row));
      });
    },
    [filter],
  );

  const handleRuleUpdated = useCallback((updated: PriceRuleDTO) => {
    setRules((current) =>
      current
        .map((rule) =>
          rule.officialPriceCents === updated.officialPriceCents ? updated : rule,
        )
        .sort((a, b) => a.officialPriceCents - b.officialPriceCents),
    );
  }, []);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
    } catch {
      // Even if the call fails, send the operator back to sign-in.
    }
    goToLogin();
  }

  const rangeStart = total === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(offset + items.length, total);
  const hasNext = offset + PAGE_SIZE < total;
  const hasPrev = offset > 0;

  const rowCountLabel = useMemo(() => {
    if (loading && items.length === 0) return "Loading collectibles…";
    if (total === 0) return "No collectibles match this view.";
    return `Showing ${rangeStart}–${rangeEnd} of ${total} collectible${total === 1 ? "" : "s"}`;
  }, [items.length, loading, rangeEnd, rangeStart, total]);

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pb-24 pt-7 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            {BRAND.name} · Operator console
          </p>
          <h1 className="mt-2 text-[28px] font-bold leading-[1.05] tracking-[-0.02em] text-white sm:text-[36px]">
            Collectible pricing
          </h1>
          <p className="mt-2 max-w-[620px] text-[13px] leading-relaxed text-muted">
            Set any collectible&rsquo;s USD price (for example <span className="font-mono text-[#dbdee1]">4.99</span>)
            with a per-item override, or remap every collectible at an official
            price tier at once. The storefront and new LTC quotes use the new
            price immediately; existing orders keep their locked quote.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle">
              Signed in
            </p>
            <p className="font-mono text-[12px] text-[#dbdee1]">{username}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            className={clsx(SECONDARY_BUTTON, "h-10 px-3.5 text-[12.5px]")}
          >
            {loggingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Item overrides */}
        <section className="lg:col-span-8" aria-label="Per-collectible prices">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div
              role="tablist"
              aria-label="Filter collectibles"
              className="flex flex-wrap items-center gap-1.5"
            >
              {FILTERS.map((entry) => {
                const active = filter === entry.key;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setFilter(entry.key);
                      setOffset(0);
                    }}
                    className={clsx(
                      "inline-flex h-8 items-center rounded-full border px-3 text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
                      active
                        ? "border-blurple/50 bg-blurple/15 text-[#c9cdfb]"
                        : "border-white/[0.07] bg-white/[0.025] text-muted hover:border-white/[0.14] hover:text-white",
                    )}
                  >
                    {entry.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="min-w-0">
                <span className="sr-only">Filter by category</span>
                <select
                  value={category}
                  onChange={(event) => {
                    setCategory(event.target.value);
                    setOffset(0);
                  }}
                  className={clsx(INPUT_CLASS, "h-9 w-[160px]")}
                >
                  <option value="ALL">All categories</option>
                  {SHOP_CATEGORIES.map((key) => (
                    <option key={key} value={key}>
                      {CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                <span className="sr-only">Search collectibles</span>
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Name, SKU, collection…"
                  className={clsx(INPUT_CLASS, "h-9 w-[220px]")}
                />
              </label>
              <button
                type="button"
                onClick={() => void loadItems()}
                aria-label="Refresh collectibles"
                title="Refresh collectibles"
                className={clsx(SECONDARY_BUTTON, "h-9 w-9 shrink-0 !p-0")}
              >
                <RefreshIcon className={clsx("h-3.5 w-3.5", loading && "animate-spin")} />
              </button>
            </div>
          </div>

          <p className="mt-3 px-1 text-[11.5px] text-subtle">{rowCountLabel}</p>

          {error ? (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-discord-red/40 bg-discord-red/10 px-4 py-3 text-[13px] text-[#fda4a6]"
            >
              {error}
            </div>
          ) : null}

          <div className="mt-2 overflow-hidden rounded-2xl border border-white/[0.07] bg-surface">
            {items.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <p className="text-[15px] font-semibold text-white">
                  {loading ? "Loading collectibles…" : "Nothing here."}
                </p>
                {!loading ? (
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                    Try another category, clear the search, or switch the filter.
                  </p>
                ) : null}
              </div>
            ) : (
              <ul className="divide-y divide-white/[0.05]">
                {items.map((item) => (
                  <ItemRow
                    key={`${item.skuId}:${item.customPriceOverrideCents ?? "none"}:${item.isHidden ? "hidden" : "visible"}`}
                    item={item}
                    onSaved={handleSaved}
                    onUnauthorized={goToLogin}
                  />
                ))}
              </ul>
            )}
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={!hasPrev || loading}
              onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
              className={clsx(SECONDARY_BUTTON, "h-9 px-3.5 text-[12.5px]")}
            >
              ← Previous
            </button>
            <span className="font-mono text-[11px] text-subtle">
              {offset / PAGE_SIZE + 1} / {Math.max(1, Math.ceil(total / PAGE_SIZE))}
            </span>
            <button
              type="button"
              disabled={!hasNext || loading}
              onClick={() => setOffset((value) => value + PAGE_SIZE)}
              className={clsx(SECONDARY_BUTTON, "h-9 px-3.5 text-[12.5px]")}
            >
              Next
              <ArrowRightIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>

        {/* Tier rules */}
        <aside className="lg:col-span-4" aria-label="Price tier rules">
          <div className="flex flex-col gap-4 lg:sticky lg:top-20">
            <section className="overflow-hidden rounded-2xl border border-white/[0.07] bg-surface">
              <div className="border-b border-white/[0.07] bg-[#14101d] px-4 py-3.5">
                <h2 className="text-[13px] font-semibold text-white">
                  Tier price rules
                </h2>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                  Applied to every collectible whose official USD price matches
                  the tier — unless that item has its own override. Precedence:{" "}
                  <span className="text-[#dbdee1]">item override → tier rule → official price</span>.
                </p>
              </div>
              {rulesError ? (
                <p
                  role="alert"
                  className="border-b border-discord-red/30 bg-discord-red/10 px-4 py-2.5 text-[12px] text-[#fda4a6]"
                >
                  {rulesError}
                </p>
              ) : null}
              {rulesLoading ? (
                <p className="px-4 py-8 text-center text-[12.5px] text-muted">
                  Loading tier rules…
                </p>
              ) : rules.length === 0 ? (
                <p className="px-4 py-8 text-center text-[12.5px] text-muted">
                  No tier rules yet. Add one by setting an item&rsquo;s official
                  tier or using the admin price-rules API.
                </p>
              ) : (
                <ul className="max-h-[560px] divide-y divide-white/[0.05] overflow-y-auto">
                  {rules.map((rule) => (
                    <RuleRow
                      key={rule.officialPriceCents}
                      rule={rule}
                      onUpdated={handleRuleUpdated}
                      onUnauthorized={goToLogin}
                    />
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-surface p-4">
              <h2 className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted">
                How checkout uses prices
              </h2>
              <ul className="mt-2.5 flex flex-col gap-2 text-[12px] leading-relaxed text-muted">
                <li>
                  The storefront displays the resolved price and new orders lock
                  that USD amount into a 15-minute LTC quote at order time.
                </li>
                <li>
                  Orbs-only and $0.00 collectibles cannot be bought with LTC
                  until they have a payable USD price.
                </li>
                <li>
                  Hiding a collectible removes it from the storefront and blocks
                  new orders, without deleting it or its past orders.
                </li>
              </ul>
              <div className="mt-3 border-t border-white/[0.06] pt-3">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-subtle">
                  Bot / API access
                </p>
                <p className="mt-1 break-all font-mono text-[10.5px] leading-relaxed text-subtle">
                  GET /api/admin/items · PATCH /api/admin/items/&lt;skuId&gt; · PATCH
                  /api/admin/price-rules — x-admin-api-key or operator session
                </p>
                <CopyAction
                  text={'PATCH /api/admin/items/{skuId} {"customPriceOverrideCents": 499}'}
                  label="Copy example"
                  className="mt-2"
                />
              </div>
            </section>
          </div>
        </aside>
      </div>
    </div>
  );
}
