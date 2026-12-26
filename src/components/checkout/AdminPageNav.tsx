import Link from "next/link";
import clsx from "clsx";

type AdminSection = "orders" | "pricing" | "settings";

/** Compact nav shown in the sub-header on operator console pages. */
export function AdminPageNav({ active }: { active: AdminSection }) {
  const links: Array<{ key: AdminSection; href: string; label: string }> = [
    { key: "orders", href: "/admin/orders", label: "Orders" },
    { key: "pricing", href: "/admin/pricing", label: "Pricing" },
    { key: "settings", href: "/admin/settings", label: "Settings" },
  ];
  return (
    <nav aria-label="Operator console sections" className="flex items-center gap-1">
      {links.map((link) => (
        <Link
          key={link.key}
          href={link.href}
          aria-current={active === link.key ? "page" : undefined}
          className={clsx(
            "rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70",
            active === link.key
              ? "bg-white/[0.09] text-white"
              : "text-muted hover:bg-white/[0.04] hover:text-white",
          )}
        >
          {link.label}
        </Link>
      ))}
      <Link
        href="/"
        className="ml-1 hidden rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-muted transition hover:bg-white/[0.04] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blurple/70 sm:inline-flex"
      >
        Storefront ↗
      </Link>
    </nav>
  );
}
