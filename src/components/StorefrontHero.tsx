"use client";

import { useMemo, useState, type CSSProperties, type FormEvent } from "react";
import clsx from "clsx";
import { formatRelativeTime } from "@/lib/time";
import type { ShopItemDTO } from "@/lib/types";
import { SwapMedia } from "./AssetMedia";
import { useInView } from "./useInView";
import {
  CheckIcon,
  SearchIcon,
  ShieldIcon,
  SparkleIcon,
  StackIcon,
} from "./icons";

interface StorefrontHeroProps {
  items: readonly ShopItemDTO[];
  totalCount: number;
  collectionCount: number;
  query: string;
  onQueryChange: (value: string) => void;
  lastSyncedAt: string;
  generatedAt: string;
  onJumpToCatalogue: () => void;
  onOpenItem: (item: ShopItemDTO) => void;
}

interface FeaturedCard {
  item: ShopItemDTO;
  slot: "center" | "left" | "right";
}

const SLOT_CLASS: Record<FeaturedCard["slot"], string> = {
  center:
    "left-1/2 top-1/2 z-20 w-[224px] -translate-x-1/2 -translate-y-[53%] sm:w-[244px]",
  left: "left-[1%] top-[43%] z-10 w-[146px] sm:left-[2%] sm:w-[168px]",
  right: "right-[1%] top-[11%] z-10 w-[152px] sm:right-[2%] sm:w-[174px]",
};

function FeaturedTile({
  item,
  slot,
  delayMs,
  onOpen,
}: {
  item: ShopItemDTO;
  slot: FeaturedCard["slot"];
  delayMs: number;
  onOpen: (item: ShopItemDTO) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const { ref: cardRef, inView } = useInView<HTMLDivElement>();
  const tilt =
    slot === "center" ? "-1.5deg" : slot === "left" ? "-7deg" : "6.5deg";
  const floatClass =
    slot === "center"
      ? "animate-float-slow"
      : slot === "left"
        ? "animate-float-slow [animation-duration:8.5s]"
        : "animate-float-slow [animation-duration:9.5s]";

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
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      aria-label={`Open live preview for ${item.name}`}
      className={clsx(
        "group absolute cursor-pointer text-left outline-none",
        SLOT_CLASS[slot],
      )}
      style={{ perspective: "900px" }}
    >
      <span
        className={clsx(
          "block rounded-[22px] border border-gold/25 bg-[#090e1c]/90 p-2 shadow-[0_28px_70px_-28px_rgba(0,0,0,0.95)] backdrop-blur-xl transition-[transform,border-color,box-shadow] duration-300 group-hover:-translate-y-1.5 group-hover:border-gold/60 group-hover:shadow-[0_32px_74px_-26px_rgba(242,198,109,0.45)] group-focus-visible:ring-2 group-focus-visible:ring-gold/70",
          floatClass,
        )}
        style={
          {
            "--tilt": tilt,
            animationDelay: `${delayMs}ms`,
          } as CSSProperties
        }
      >
        <span
          className="relative block aspect-[4/5] overflow-hidden rounded-[16px]"
          style={{
            background: `radial-gradient(95% 75% at 50% 22%, ${item.accentColor}38 0%, transparent 68%), linear-gradient(170deg, #101728 0%, #070b16 100%)`,
          }}
        >
          <SwapMedia
            staticUrl={item.assetUrl}
            animatedUrl={item.animatedAssetUrl}
            animatedKind={item.animatedAssetKind}
            playing={hovered || inView}
            alt=""
            fit={item.category === "AVATAR_DECORATION" ? "contain" : "cover"}
            className="absolute inset-0 h-full w-full"
            imgClassName={item.category === "AVATAR_DECORATION" ? "p-[12%]" : ""}
            fallback="corner"
          />
          <span className="card-sheen" />
          {item.isNew && (
            <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-gradient-to-b from-[#ffe5ae] to-[#dfa948] px-2 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.09em] text-[#1a1205] shadow-[0_4px_14px_-2px_rgba(242,198,109,0.7)]">
              <SparkleIcon className="h-2.5 w-2.5" />
              New
            </span>
          )}
        </span>
        <span className="flex items-center justify-between gap-2 px-1.5 pb-1 pt-2.5">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12px] font-semibold text-[#f7f2e6]">
              {item.name}
            </span>
            <span className="mt-0.5 block truncate text-[10px] text-subtle">
              {item.categoryLabel}
            </span>
          </span>
          <span className="shrink-0 font-display text-[13px] font-bold tabular-nums text-gold-bright">
            {item.price.display}
          </span>
        </span>
      </span>
    </div>
  );
}

function NewYearSeal() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute right-0 top-0 z-30"
    >
      <div className="animate-float-slow [animation-duration:9s]" style={{ "--tilt": "7deg" } as CSSProperties}>
        <div className="relative flex h-[86px] w-[86px] flex-col items-center justify-center rounded-full border border-gold/60 bg-[#080d19]/95 text-center shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9),0_0_0_4px_rgba(242,198,109,0.08)]">
          <span className="pointer-events-none absolute inset-[5px] rounded-full border border-dashed border-gold/40" />
          <span className="font-serif text-[27px] italic leading-none text-gold-bright">
            2027
          </span>
          <span className="mt-1 text-[7.5px] font-bold uppercase tracking-[0.24em] text-gold">
            New Year
          </span>
        </div>
      </div>
    </div>
  );
}

export function StorefrontHero({
  items,
  totalCount,
  collectionCount,
  query,
  onQueryChange,
  lastSyncedAt,
  generatedAt,
  onJumpToCatalogue,
  onOpenItem,
}: StorefrontHeroProps) {
  const featured = useMemo<FeaturedCard[]>(() => {
    const preferred = ["AVATAR_DECORATION", "PROFILE_EFFECT", "NAMEPLATE"];
    const picked: ShopItemDTO[] = [];
    const seenSkus = new Set<string>();

    for (const category of preferred) {
      const match = items.find(
        (item) =>
          item.category === category &&
          item.assetUrl &&
          !seenSkus.has(item.skuId),
      );
      if (match) {
        picked.push(match);
        seenSkus.add(match.skuId);
      }
    }
    for (const item of items) {
      if (picked.length >= 3) break;
      if (!seenSkus.has(item.skuId) && item.assetUrl) {
        picked.push(item);
        seenSkus.add(item.skuId);
      }
    }

    const slots: FeaturedCard["slot"][] = ["center", "left", "right"];
    return picked.slice(0, 3).map((item, index) => ({
      item,
      slot: slots[index] ?? "center",
    }));
  }, [items]);

  const syncLabel = formatRelativeTime(lastSyncedAt, generatedAt);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onJumpToCatalogue();
  };

  return (
    <section
      aria-label="Shop introduction"
      className="relative mt-2 overflow-hidden sm:mt-3"
    >
      {/* Ambient New Year backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(700px 400px at 16% 14%, rgba(242,198,109,0.12), transparent 64%), radial-gradient(620px 380px at 88% 36%, rgba(242,198,109,0.1), transparent 66%), radial-gradient(520px 340px at 62% 100%, rgba(62,99,221,0.12), transparent 70%)",
        }}
      />
      <div aria-hidden="true" className="hero-rays pointer-events-none absolute inset-0" />
      <div aria-hidden="true" className="hero-dots pointer-events-none absolute inset-0" />

      <div className="relative z-10 grid gap-8 px-1 pb-10 pt-9 sm:px-4 sm:pb-12 sm:pt-12 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-6 lg:px-6 lg:pb-14 lg:pt-16">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/40 bg-gold/[0.1] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.15em] text-gold-bright">
              <SparkleIcon className="h-3.5 w-3.5" />
              New Year Drop
            </span>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.03] px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#b9c1d4]">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-discord-green opacity-70" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-discord-green" />
              </span>
              Live catalogue · auto-refreshed
            </span>
          </div>

          <h1 className="mt-6 font-display text-[clamp(2.75rem,6vw,4.85rem)] font-extrabold leading-[0.98] tracking-[-0.045em] text-[#fbf8f0]">
            <span className="block">New year,</span>
            <span className="gold-text-gradient block pb-1 pr-2 font-serif text-[1.1em] font-normal italic leading-[0.95] tracking-[-0.015em]">
              new aura.
            </span>
          </h1>

          <p className="mt-5 max-w-[54ch] text-[14.5px] leading-relaxed text-[#b4bbcd] sm:text-[15.5px]">
            Step into the new year with genuine Discord collectibles at{" "}
            <span className="font-semibold text-[#fbf8f0]">
              Digital Services Deco Shop
            </span>{" "}
            — avatar decorations, profile effects, nameplates, frames and
            bundles. Live previews, Litecoin checkout, real gift delivery.
          </p>

          <form
            role="search"
            onSubmit={submitSearch}
            className="mt-7 flex max-w-[580px] items-center gap-2 rounded-2xl border border-white/[0.1] bg-[#070b16]/85 p-1.5 pl-4 shadow-[0_22px_50px_-28px_rgba(0,0,0,0.95)] backdrop-blur-xl transition-[border-color,box-shadow] focus-within:border-gold/55 focus-within:shadow-[0_0_0_4px_rgba(242,198,109,0.13)]"
          >
            <SearchIcon className="h-[18px] w-[18px] shrink-0 text-gold/80" />
            <label htmlFor="hero-search" className="sr-only">
              Search collectibles
            </label>
            <input
              id="hero-search"
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Search collectibles by name or SKU"
              autoComplete="off"
              spellCheck={false}
              className="h-11 min-w-0 flex-1 bg-transparent text-[14px] text-[#fbf8f0] outline-none placeholder:text-subtle"
            />
            <button
              type="submit"
              className="gold-button inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-5 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070b16]"
            >
              Search
            </button>
          </form>

          <dl className="mt-8 flex flex-wrap gap-x-9 gap-y-3">
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-subtle">
                Collectibles
              </dt>
              <dd className="mt-1 font-display text-[21px] font-bold tabular-nums leading-none text-[#fbf8f0]">
                {totalCount.toLocaleString("en-US")}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-subtle">
                Collections
              </dt>
              <dd className="mt-1 font-display text-[21px] font-bold tabular-nums leading-none text-[#fbf8f0]">
                {collectionCount}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-subtle">
                Last auto-fetch
              </dt>
              <dd className="mt-1 flex items-center gap-2 font-display text-[17px] font-bold leading-[21px] text-[#fbf8f0]">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-discord-green shadow-[0_0_10px_rgba(74,222,128,0.8)]" />
                {syncLabel}
              </dd>
            </div>
          </dl>
        </div>

        {/* Floating fan of real, self-playing collectible previews */}
        <div className="relative mx-auto hidden h-[460px] w-full max-w-[490px] lg:block">
          <div
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 h-[430px] w-[430px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-gold/15"
          />
          <div
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 h-[336px] w-[336px] -translate-x-1/2 -translate-y-1/2 animate-spin-slow rounded-full border border-dashed border-gold/20"
          />
          <div
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 h-[230px] w-[230px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gold/20 blur-[80px]"
          />
          <div
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 h-[270px] w-[270px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-gold/25"
          />

          <NewYearSeal />

          {/* twinkling star accents */}
          <span
            aria-hidden="true"
            className="absolute left-[6%] top-[12%] h-1.5 w-1.5 rotate-45 bg-gold-bright shadow-[0_0_12px_2px_rgba(255,225,166,0.8)]"
          />
          <span
            aria-hidden="true"
            className="absolute left-[16%] top-[24%] h-1 w-1 rotate-45 animate-pulse-dot bg-gold shadow-[0_0_10px_2px_rgba(242,198,109,0.7)]"
          />
          <span
            aria-hidden="true"
            className="absolute bottom-[14%] right-[10%] h-1.5 w-1.5 rotate-45 bg-gold-bright shadow-[0_0_12px_2px_rgba(255,225,166,0.8)]"
          />

          {featured.map((card, index) => (
            <FeaturedTile
              key={card.item.skuId}
              item={card.item}
              slot={card.slot}
              delayMs={index * 900}
              onOpen={onOpenItem}
            />
          ))}
          <span className="absolute bottom-1 left-1/2 z-30 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-gold/25 bg-[#070b16]/90 px-3.5 py-1.5 text-[10.5px] font-semibold tracking-[0.02em] text-gold-bright backdrop-blur-md">
            <SparkleIcon className="h-3 w-3" />
            Live previews play on their own
          </span>
        </div>
      </div>

      {/* Trust strip */}
      <div className="relative z-10 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.035] sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            icon: <StackIcon className="h-4 w-4" />,
            title: `${totalCount.toLocaleString("en-US")} real collectibles`,
            copy: "Every asset rendered from Discord's CDN",
          },
          {
            icon: <ShieldIcon className="h-4 w-4" />,
            title: "Litecoin checkout",
            copy: "Price locked at quote, stored on-chain",
          },
          {
            icon: <CheckIcon className="h-4 w-4" />,
            title: "Automatic gift delivery",
            copy: "Discord gift link as soon as payment confirms",
          },
          {
            icon: <SparkleIcon className="h-4 w-4" />,
            title: "Auto-fetched drops",
            copy: "New releases appear without a redeploy",
          },
        ].map((feature) => (
          <div
            key={feature.title}
            className="flex items-start gap-3 bg-[#070b16]/75 px-4 py-4 backdrop-blur-md sm:px-5"
          >
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/25 bg-gold/[0.08] text-gold">
              {feature.icon}
            </span>
            <span className="min-w-0">
              <span className="block text-[12.5px] font-semibold text-[#f7f2e6]">
                {feature.title}
              </span>
              <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                {feature.copy}
              </span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
