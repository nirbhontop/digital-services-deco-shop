"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import type { ShopItemDTO } from "@/lib/types";
import { ChevronLeftIcon, ChevronRightIcon, SparkleIcon } from "./icons";

interface CollectionCarouselProps {
  items: readonly ShopItemDTO[];
  onSelectCollection: (collection: string) => void;
}

interface CollectionSlide {
  name: string;
  backdropUrl: string;
  count: number;
  accentColor: string;
}

/** Preferred collections shown first when they exist in the catalogue. */
const FEATURED_COLLECTIONS = [
  "Avengers: Doomsday",
  "Dark Mode Friday",
  "Winter Wonderland",
  "Hello Kitty and Friends",
  "12 Days of Discord",
  "Dead by Daylight",
  "Gothica",
  "Spider-Man vs. Venom",
];

const MAX_SLIDES = 5;
const AUTOPLAY_MS = 6500;

function buildSlides(items: readonly ShopItemDTO[]): CollectionSlide[] {
  const grouped = new Map<
    string,
    { count: number; backdropUrl: string | null; accentColor: string }
  >();
  for (const item of items) {
    const entry = grouped.get(item.collection) ?? {
      count: 0,
      backdropUrl: null,
      accentColor: item.accentColor,
    };
    entry.count += 1;
    if (!entry.backdropUrl && item.backdropUrl) {
      entry.backdropUrl = item.backdropUrl;
    }
    grouped.set(item.collection, entry);
  }

  const slides: CollectionSlide[] = [];
  const seen = new Set<string>();
  const push = (name: string) => {
    const entry = grouped.get(name);
    if (!entry?.backdropUrl || entry.count < 6 || seen.has(name)) return;
    seen.add(name);
    slides.push({
      name,
      backdropUrl: entry.backdropUrl,
      count: entry.count,
      accentColor: entry.accentColor,
    });
  };

  for (const name of FEATURED_COLLECTIONS) {
    if (slides.length >= MAX_SLIDES) break;
    push(name);
  }
  if (slides.length < MAX_SLIDES) {
    const rest = [...grouped.entries()]
      .filter(
        ([name, entry]) =>
          !seen.has(name) && Boolean(entry.backdropUrl) && entry.count >= 6,
      )
      .sort((a, b) => b[1].count - a[1].count);
    for (const [name] of rest) {
      if (slides.length >= MAX_SLIDES) break;
      push(name);
    }
  }
  return slides;
}

/**
 * Wide collection-art carousel mirroring the reference storefront banner:
 * collection backdrop art, name, item count, rotating arrows and a CTA that
 * applies the collection filter.
 */
export function CollectionCarousel({
  items,
  onSelectCollection,
}: CollectionCarouselProps) {
  const slides = useMemo(() => buildSlides(items), [items]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = slides.length;
  const activeIndex = count > 0 ? index % count : 0;

  const go = useCallback(
    (direction: number) => {
      if (count === 0) return;
      setIndex((current) => (current + direction + count) % count);
    },
    [count],
  );

  useEffect(() => {
    if (count <= 1 || paused) return;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % count);
    }, AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [count, paused]);

  if (count === 0) return null;

  return (
    <div
      className="relative overflow-hidden rounded-[22px] border border-white/[0.07] bg-[#080d19] shadow-[0_28px_70px_-40px_rgba(0,0,0,0.95)]"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div
        className="flex transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ transform: `translateX(-${activeIndex * 100}%)` }}
      >
        {slides.map((slide) => (
          <div
            key={slide.name}
            className="relative h-[192px] w-full shrink-0 sm:h-[224px] lg:h-[248px]"
            style={{
              background: `radial-gradient(90% 130% at 20% 20%, ${slide.accentColor}55 0%, transparent 68%), linear-gradient(120deg, #0b1224 0%, #060a14 100%)`,
            }}
          >
            <img
              src={slide.backdropUrl}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#05070f] via-[#05070f]/62 to-transparent"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#05070f]/80 via-transparent to-transparent"
            />

            <div className="relative z-10 flex h-full max-w-full flex-col justify-center gap-1.5 py-2 pl-14 pr-12 sm:max-w-[86%] sm:gap-2 sm:pl-16 sm:pr-16">
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-gold/35 bg-gold/[0.12] px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.14em] text-gold-bright backdrop-blur-md">
                <SparkleIcon className="h-2.5 w-2.5" />
                Featured collection
              </span>
              <h2 className="line-clamp-1 font-display text-[clamp(1.3rem,3vw,2.25rem)] font-extrabold leading-[1.05] tracking-[-0.03em] text-[#fbf8f0] drop-shadow-[0_2px_14px_rgba(0,0,0,0.65)]">
                {slide.name}
              </h2>
              <p className="text-[12px] font-medium text-[#cfd5e3] sm:text-[13px]">
                {slide.count.toLocaleString("en-US")} collectibles in this
                collection
              </p>
              <div className="mt-1.5">
                <button
                  type="button"
                  onClick={() => onSelectCollection(slide.name)}
                  className="gold-button inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060a14]"
                >
                  Shop collection
                  <ChevronRightIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous featured collection"
            className="absolute left-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.14] bg-[#070b16]/70 text-white backdrop-blur-md transition hover:border-gold/55 hover:text-gold-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
          >
            <ChevronLeftIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next featured collection"
            className="absolute right-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.14] bg-[#070b16]/70 text-white backdrop-blur-md transition hover:border-gold/55 hover:text-gold-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
          >
            <ChevronRightIcon className="h-4 w-4" />
          </button>
          <div className="absolute bottom-3 right-5 z-20 flex items-center gap-1.5">
            {slides.map((slide, slideIndex) => (
              <button
                key={slide.name}
                type="button"
                onClick={() => setIndex(slideIndex)}
                aria-label={`Show ${slide.name}`}
                aria-current={slideIndex === activeIndex}
                className={clsx(
                  "h-1.5 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70",
                  slideIndex === activeIndex
                    ? "w-5 bg-gold"
                    : "w-1.5 bg-white/30 hover:bg-white/60",
                )}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
