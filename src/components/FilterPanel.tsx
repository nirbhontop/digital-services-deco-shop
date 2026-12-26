"use client";

import clsx from "clsx";
import { CATEGORY_META, type ShopCategory } from "@/lib/constants";
import {
  COLOR_FAMILIES,
  type ColorFamily,
  type PriceTierOption,
} from "@/lib/catalog-query";
import { CheckIcon, ChevronDownIcon, ResetIcon } from "./icons";

export interface FilterCollectionOption {
  name: string;
  count: number;
}

export interface FilterPanelProps {
  categories: readonly ShopCategory[];
  categoryCounts: Record<string, number>;
  selectedCategories: readonly ShopCategory[];
  onToggleCategory: (category: ShopCategory) => void;
  onSale: boolean;
  onToggleOnSale: () => void;
  newOnly: boolean;
  onToggleNewOnly: () => void;
  compareOfficial: boolean;
  onToggleCompareOfficial: () => void;
  tierKey: string | null;
  tiers: readonly PriceTierOption[];
  onTierChange: (tierKey: string | null) => void;
  color: string | null;
  onColorChange: (color: ColorFamily | null) => void;
  collections: readonly FilterCollectionOption[];
  selectedCollection: string | null;
  onCollectionChange: (collection: string | null) => void;
  hasActiveFilters: boolean;
  onReset: () => void;
}

function SectionHeading({ children }: { children: string }) {
  return (
    <h3 className="text-[12px] font-bold tracking-[-0.005em] text-[#fbf8f0]">
      {children}
    </h3>
  );
}

function FilterCheck({
  checked,
  onChange,
  label,
  count,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  count?: number;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onChange}
      className="group flex w-full items-center gap-2.5 rounded-lg px-1 py-[5px] text-left outline-none transition hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-gold/60"
    >
      <span
        className={clsx(
          "flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border transition",
          checked
            ? "border-gold bg-gold text-[#1a1205]"
            : "border-white/20 bg-white/[0.03] text-transparent group-hover:border-white/35",
        )}
        aria-hidden="true"
      >
        <CheckIcon className="h-3 w-3" strokeWidth={3} />
      </span>
      <span
        className={clsx(
          "min-w-0 flex-1 truncate text-[12.5px] font-medium transition",
          checked ? "text-white" : "text-[#c3cadb] group-hover:text-white",
        )}
      >
        {label}
      </span>
      {typeof count === "number" && (
        <span className="shrink-0 text-[10.5px] tabular-nums text-subtle">
          {count}
        </span>
      )}
    </button>
  );
}

/**
 * Right-hand catalogue filter rail: item type checkboxes, quick toggles,
 * price tier, accent-color swatches and collection theme chips.
 */
export function FilterPanel({
  categories,
  categoryCounts,
  selectedCategories,
  onToggleCategory,
  onSale,
  onToggleOnSale,
  newOnly,
  onToggleNewOnly,
  compareOfficial,
  onToggleCompareOfficial,
  tierKey,
  tiers,
  onTierChange,
  color,
  onColorChange,
  collections,
  selectedCollection,
  onCollectionChange,
  hasActiveFilters,
  onReset,
}: FilterPanelProps) {
  const selectedCollectionKey = selectedCollection?.toLowerCase() ?? null;

  return (
    <div className="space-y-5">
      {hasActiveFilters && (
        <button
          type="button"
          onClick={onReset}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.035] text-[11.5px] font-semibold text-[#d5dbea] transition hover:border-gold/35 hover:text-gold-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
        >
          <ResetIcon className="h-3.5 w-3.5" />
          Reset filters
        </button>
      )}

      <section aria-label="Item Type">
        <SectionHeading>Item Type</SectionHeading>
        <div id="filter-item-type" className="mt-2 space-y-0.5">
          {categories.map((category) => (
            <FilterCheck
              key={category}
              checked={selectedCategories.includes(category)}
              onChange={() => onToggleCategory(category)}
              label={CATEGORY_META[category].label}
              count={categoryCounts[category] ?? 0}
            />
          ))}
        </div>
      </section>

      <section aria-label="Show Only">
        <SectionHeading>Show Only</SectionHeading>
        <div id="filter-show-only" className="mt-2 space-y-0.5">
          <FilterCheck
            checked={onSale}
            onChange={onToggleOnSale}
            label="On sale"
          />
          <FilterCheck
            checked={newOnly}
            onChange={onToggleNewOnly}
            label="New arrivals"
          />
        </div>
      </section>

      <section aria-label="Price">
        <SectionHeading>Price</SectionHeading>
        <label className="relative mt-2 block">
          <span className="sr-only">Filter by price</span>
          <select
            value={tierKey ?? "ALL"}
            onChange={(event) =>
              onTierChange(
                event.target.value === "ALL" ? null : event.target.value,
              )
            }
            className="h-9 w-full cursor-pointer appearance-none rounded-lg border border-white/[0.08] bg-white/[0.035] pl-2.5 pr-7 text-[12px] font-medium text-[#dfe3ee] outline-none transition hover:border-white/[0.16] focus:border-gold/55 focus:ring-2 focus:ring-gold/15"
          >
            <option value="ALL">All prices</option>
            {tiers.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDownIcon
            className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
        </label>
      </section>

      <section aria-label="Color">
        <div className="flex items-center justify-between gap-2">
          <SectionHeading>Color</SectionHeading>
          {color && (
            <button
              type="button"
              onClick={() => onColorChange(null)}
              className="text-[10.5px] font-semibold text-muted transition hover:text-white"
            >
              Clear
            </button>
          )}
        </div>
        <div
          id="filter-color"
          role="group"
          aria-label="Filter by accent color"
          className="mt-2.5 grid grid-cols-8 gap-2"
        >
          {COLOR_FAMILIES.map((family) => {
            const selected = color === family.key;
            return (
              <button
                key={family.key}
                type="button"
                onClick={() =>
                  onColorChange(selected ? null : family.key)
                }
                aria-pressed={selected}
                aria-label={`${family.label} collectibles`}
                title={family.label}
                style={{ backgroundColor: family.hex }}
                className={clsx(
                  "aspect-square w-full rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-gold/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#080d19]",
                  selected &&
                    "ring-2 ring-gold ring-offset-2 ring-offset-[#080d19]",
                )}
              />
            );
          })}
        </div>
      </section>

      <section aria-label="Theme">
        <div className="flex items-center justify-between gap-2">
          <SectionHeading>Theme</SectionHeading>
          {selectedCollection && (
            <button
              type="button"
              onClick={() => onCollectionChange(null)}
              className="text-[10.5px] font-semibold text-muted transition hover:text-white"
            >
              Clear
            </button>
          )}
        </div>
        <div
          id="filter-theme"
          className="nice-scrollbar mt-2 max-h-[232px] space-y-1 overflow-y-auto pr-1"
        >
          <div className="flex flex-wrap gap-1.5">
            {collections.map((entry) => {
              const selected =
                selectedCollectionKey === entry.name.toLowerCase();
              return (
                <button
                  key={entry.name}
                  type="button"
                  onClick={() =>
                    onCollectionChange(selected ? null : entry.name)
                  }
                  aria-pressed={selected}
                  title={`${entry.name} (${entry.count})`}
                  className={clsx(
                    "inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60",
                    selected
                      ? "border-gold/60 bg-gold/[0.16] text-gold-bright"
                      : "border-white/[0.07] bg-white/[0.035] text-[#c5ccdd] hover:border-gold/35 hover:bg-white/[0.06] hover:text-white",
                  )}
                >
                  <span className="truncate max-w-[150px]">{entry.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section
        aria-label="Display"
        className="border-t border-white/[0.07] pt-4"
      >
        <SectionHeading>Display</SectionHeading>
        <div id="filter-display" className="mt-2 space-y-0.5">
          <FilterCheck
            checked={compareOfficial}
            onChange={onToggleCompareOfficial}
            label="Compare official prices"
          />
        </div>
      </section>
    </div>
  );
}
