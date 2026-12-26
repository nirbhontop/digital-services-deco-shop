import { BRAND } from "@/lib/brand";

/**
 * Brand mark for Digital Services Deco Shop.
 *
 * The glyph is the purple gradient "DS" tile from the shop logo; the wordmark
 * stacks "Digital Services" over "Deco Shop" on two lines. `compact` renders
 * only the glyph + short name for tight spots such as the footer.
 */

function BrandGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="ds-logo-gradient"
          x1="8"
          y1="4"
          x2="56"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#C084FC" />
          <stop offset="0.5" stopColor="#A855F7" />
          <stop offset="1" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient
          id="ds-logo-shine"
          x1="10"
          y1="6"
          x2="36"
          y2="36"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#ffffff" stopOpacity="0.34" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="3" y="3" width="58" height="58" rx="15" fill="url(#ds-logo-gradient)" />
      <rect x="3" y="3" width="58" height="58" rx="15" fill="url(#ds-logo-shine)" />
      <rect
        x="4.5"
        y="4.5"
        width="55"
        height="55"
        rx="13.5"
        fill="none"
        stroke="rgba(255,255,255,0.32)"
        strokeWidth="1.5"
      />
      <text
        x="32"
        y="42.5"
        textAnchor="middle"
        fontFamily="Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
        fontWeight="900"
        fontSize="29"
        letterSpacing="-1.6"
        fill="#ffffff"
      >
        DS
      </text>
    </svg>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandGlyph className="h-8 w-8 shrink-0 drop-shadow-[0_2px_10px_rgba(168,85,247,0.5)]" />
      {compact ? (
        <span className="text-[13px] font-bold tracking-[-0.01em] text-white">
          {BRAND.shortName}
        </span>
      ) : (
        <span className="flex min-w-0 flex-col leading-none">
          <span className="truncate text-[12.5px] font-extrabold tracking-[-0.015em] text-white sm:text-[13.5px]">
            Digital Services
          </span>
          <span className="mt-[3px] truncate text-[9.5px] font-semibold uppercase tracking-[0.17em] text-[#c4b5fd] sm:text-[10px]">
            Deco Shop
          </span>
        </span>
      )}
    </span>
  );
}
