import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { BrandMark } from "./BrandMark";
import { ExternalLinkIcon, HelpIcon } from "./icons";

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="mt-12 border-t border-white/[0.06] bg-[#0b0812]/60">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-4 py-6 text-[12px] text-subtle sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link
            href="/"
            aria-label={`${BRAND.name} — home`}
            className="rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
          >
            <BrandMark compact />
          </Link>
          <nav aria-label="Footer links" className="flex flex-wrap items-center gap-1">
            <Link
              href="/help"
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-[#cbc3dc] transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
            >
              <HelpIcon className="h-3.5 w-3.5" />
              Help Center
            </Link>
            <a
              href={BRAND.supportServerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-[#cbc3dc] transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
            >
              Support server
              <ExternalLinkIcon className="h-3 w-3" />
            </a>
            <Link
              href="/admin/login"
              className="rounded-lg px-2 py-1 text-[11.5px] font-medium text-subtle transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70"
            >
              Operator
            </Link>
          </nav>
        </div>
        <div className="text-[11.5px] leading-relaxed lg:text-right">
          <p>
            © {year} {BRAND.name}. Owner{" "}
            <span className="font-mono text-[11px] text-[#cbc3dc]">
              {BRAND.ownerDiscordId}
            </span>
          </p>
          <p className="mt-1 max-w-xl">
            Live previews use real collectible assets served from the Discord
            CDN. Prices are shown in USD. Not affiliated with Discord Inc.
          </p>
        </div>
      </div>
    </footer>
  );
}
