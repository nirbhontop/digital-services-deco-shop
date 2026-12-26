import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/sora";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "./globals.css";

import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: {
    default: `${BRAND.name} — Discord Collectibles`,
    template: `%s · ${BRAND.name}`,
  },
  description:
    "Preview avatar decorations, profile effects, nameplates, collection banners and bundles on a live Discord-style profile. Compare official prices with custom mapped prices and pay with Litecoin at Digital Services Deco Shop.",
  applicationName: BRAND.name,
  keywords: [
    "Discord Collectibles",
    "Avatar Decorations",
    "Profile Effects",
    "Nameplates",
    "Discord Banners",
    "Bundles",
  ],
  openGraph: {
    title: `${BRAND.name} — Discord Collectibles`,
    description:
      "Live Discord-style previews for real collectibles: stack a decoration, banner, effect and nameplate, then pay with Litecoin.",
    type: "website",
    siteName: BRAND.name,
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#05070F",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-base text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
