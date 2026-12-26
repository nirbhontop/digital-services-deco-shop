import type { Metadata } from "next";
import { HelpCenter } from "@/components/HelpCenter";
import { SubHeader } from "@/components/checkout/SubHeader";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: "Help Center",
  description: `Support, LTC checkout guides and Discord invite for ${BRAND.name}.`,
};

export default function HelpPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <SubHeader />
      <main className="flex-1 animate-fade-in">
        <HelpCenter />
      </main>
    </div>
  );
}
