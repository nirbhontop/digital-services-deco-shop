import { ShopExperience } from "@/components/ShopExperience";
import { getStorefrontSnapshot, type CatalogSnapshot } from "@/lib/catalog";

export const dynamic = "force-dynamic";

async function loadSnapshot(): Promise<CatalogSnapshot> {
  try {
    return await getStorefrontSnapshot();
  } catch (error) {
    // The storefront still renders (with an empty-cabinet state) if the
    // database is unreachable, instead of crashing the whole page.
    console.error("[storefront] could not load catalogue snapshot", error);
    return { items: [], rules: [], generatedAt: new Date().toISOString() };
  }
}

export default async function HomePage() {
  const snapshot = await loadSnapshot();

  const lastSyncedAt = snapshot.items.reduce((latest, item) => {
    return new Date(item.lastSyncedAt).getTime() > new Date(latest).getTime()
      ? item.lastSyncedAt
      : latest;
  }, snapshot.generatedAt);

  return (
    <ShopExperience
      items={snapshot.items}
      rules={snapshot.rules}
      generatedAt={snapshot.generatedAt}
      lastSyncedAt={lastSyncedAt}
    />
  );
}
