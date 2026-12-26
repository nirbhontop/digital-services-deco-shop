import type { ReactNode } from "react";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { BrandMark } from "../BrandMark";

/** Sticky Discord-native header used on order, checkout, help and admin pages. */
export function SubHeader({ right }: { right?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#05070f]/90 backdrop-blur-xl supports-[backdrop-filter]:bg-[#05070f]/75">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold/40 to-transparent"
      />
      <div className="mx-auto flex h-14 max-w-[1240px] items-center justify-between gap-3 px-4 sm:px-6">
        <Link
          href="/"
          aria-label={`${BRAND.name} — back to the collectible catalogue`}
          className="shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
        >
          <BrandMark />
        </Link>
        <div className="flex min-w-0 items-center gap-3 text-[12.5px]">
          {right ?? (
            <>
              <Link
                href="/help"
                className="font-medium text-muted transition hover:text-gold-bright"
              >
                Help Center
              </Link>
              <Link
                href="/"
                className="font-medium text-muted transition hover:text-gold-bright"
              >
                ← Collectibles
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
