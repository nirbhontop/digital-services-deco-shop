import { BRAND } from "@/lib/brand";

/**
 * Decor Vault brand mark.
 *
 * The glyph is a champagne-gold vault door: a dark dial ringed in gold, four
 * bolts and a faceted gemstone at its core. `compact` renders only the glyph
 * plus the short wordmark for tight spots such as the footer.
 */

export function BrandGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="dv-tile"
          x1="8"
          y1="4"
          x2="56"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFF2CC" />
          <stop offset="0.45" stopColor="#F2C66D" />
          <stop offset="1" stopColor="#BE8126" />
        </linearGradient>
        <linearGradient
          id="dv-tile-shine"
          x1="12"
          y1="4"
          x2="40"
          y2="42"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id="dv-door"
          x1="18"
          y1="12"
          x2="46"
          y2="52"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#16243F" />
          <stop offset="1" stopColor="#060A14" />
        </linearGradient>
        <linearGradient
          id="dv-gem"
          x1="23"
          y1="23"
          x2="41"
          y2="41"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFF7E0" />
          <stop offset="0.5" stopColor="#FFE1A6" />
          <stop offset="1" stopColor="#D99B35" />
        </linearGradient>
        <radialGradient
          id="dv-glow"
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(32 32) rotate(90) scale(20)"
        >
          <stop stopColor="#F2C66D" stopOpacity="0.3" />
          <stop offset="1" stopColor="#F2C66D" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Gold tile */}
      <rect x="3" y="3" width="58" height="58" rx="17" fill="url(#dv-tile)" />
      <rect x="3" y="3" width="58" height="58" rx="17" fill="url(#dv-tile-shine)" />
      <rect
        x="4.6"
        y="4.6"
        width="54.8"
        height="54.8"
        rx="15.4"
        fill="none"
        stroke="rgba(255,255,255,0.48)"
        strokeWidth="1.2"
      />

      {/* Vault dial */}
      <circle cx="32" cy="32" r="20.5" fill="url(#dv-door)" />
      <circle cx="32" cy="32" r="20.5" fill="url(#dv-glow)" />
      <circle
        cx="32"
        cy="32"
        r="20.5"
        fill="none"
        stroke="#5A3A10"
        strokeOpacity="0.65"
        strokeWidth="1.5"
      />
      <circle
        cx="32"
        cy="32"
        r="15.8"
        fill="none"
        stroke="#F2C66D"
        strokeOpacity="0.9"
        strokeWidth="1.6"
      />
      <circle
        cx="32"
        cy="32"
        r="12.3"
        fill="none"
        stroke="#F2C66D"
        strokeOpacity="0.24"
        strokeWidth="1"
      />

      {/* Vault bolts */}
      <circle cx="32" cy="16.4" r="1.65" fill="#FFE7B4" />
      <circle cx="32" cy="47.6" r="1.65" fill="#FFE7B4" />
      <circle cx="16.4" cy="32" r="1.65" fill="#FFE7B4" />
      <circle cx="47.6" cy="32" r="1.65" fill="#FFE7B4" />

      {/* Faceted gemstone core */}
      <path
        d="M32 21.8 42.2 32 32 42.2 21.8 32Z"
        fill="url(#dv-gem)"
        stroke="#6D4916"
        strokeOpacity="0.55"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M32 21.8V42.2M21.8 32H42.2"
        stroke="#8A5D18"
        strokeOpacity="0.35"
        strokeWidth="1"
      />
      <path
        d="M32 26.5 37.5 32 32 37.5 26.5 32Z"
        fill="#FFF9EA"
        fillOpacity="0.55"
      />

      {/* Corner sparkle */}
      <path
        d="M52 8.2 52.9 10.5 55.2 11.4 52.9 12.3 52 14.6 51.1 12.3 48.8 11.4 51.1 10.5Z"
        fill="#FFF9EA"
      />
    </svg>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandGlyph className="h-8 w-8 shrink-0 drop-shadow-[0_2px_12px_rgba(242,198,109,0.45)]" />
      {compact ? (
        <span className="text-[13px] font-bold tracking-[-0.015em] text-[#fffaf0]">
          {BRAND.shortName}
        </span>
      ) : (
        <span className="flex min-w-0 flex-col leading-none">
          <span className="truncate font-display text-[14px] font-extrabold tracking-[-0.03em] text-[#fffaf0] sm:text-[15px]">
            {BRAND.name}
          </span>
          <span className="mt-[3px] truncate text-[8px] font-bold uppercase tracking-[0.2em] text-gold sm:text-[8.5px]">
            {BRAND.tagline}
          </span>
        </span>
      )}
    </span>
  );
}
