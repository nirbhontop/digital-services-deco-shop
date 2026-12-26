import { BRAND } from "@/lib/brand";

/**
 * Brand mark for Digital Services Deco Shop.
 *
 * The glyph is the "DS" tile, recoloured in champagne gold for the New Year
 * theme; the wordmark stacks "Digital Services" over "Deco Shop" on two lines.
 * `compact` renders only the glyph + short name for tight spots such as the
 * footer.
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
          x1="6"
          y1="4"
          x2="58"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFE9B8" />
          <stop offset="0.48" stopColor="#F2C66D" />
          <stop offset="1" stopColor="#C28A2C" />
        </linearGradient>
        <linearGradient
          id="ds-logo-shine"
          x1="10"
          y1="4"
          x2="40"
          y2="40"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#ffffff" stopOpacity="0.42" />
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
        stroke="rgba(255,255,255,0.42)"
        strokeWidth="1.4"
      />
      <rect
        x="8.5"
        y="8.5"
        width="47"
        height="47"
        rx="10.5"
        fill="none"
        stroke="rgba(70,45,8,0.22)"
        strokeWidth="1"
      />
      <text
        x="32"
        y="42.5"
        textAnchor="middle"
        fontFamily="Sora Variable, Sora, Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
        fontWeight="800"
        fontSize="27"
        letterSpacing="-1.8"
        fill="#10141F"
      >
        DS
      </text>
    </svg>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandGlyph className="h-8 w-8 shrink-0 drop-shadow-[0_2px_12px_rgba(242,198,109,0.45)]" />
      {compact ? (
        <span className="text-[13px] font-bold tracking-[-0.01em] text-[#f7f2e6]">
          {BRAND.shortName}
        </span>
      ) : (
        <span className="flex min-w-0 flex-col leading-none">
          <span className="truncate text-[12.5px] font-extrabold tracking-[-0.015em] text-[#fffaf0] sm:text-[13.5px]">
            Digital Services
          </span>
          <span className="mt-[3px] truncate text-[9.5px] font-semibold uppercase tracking-[0.2em] text-gold sm:text-[10px]">
            Deco Shop
          </span>
        </span>
      )}
    </span>
  );
}
