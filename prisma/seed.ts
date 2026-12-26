import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Seeds the shop from prisma/data/collectibles.json, which is generated from
 * real, public Discord Shop mirrors by scripts/build-collectibles-data.mjs.
 * Nothing in the seed is synthetic: every SKU, name, asset URL and price is
 * copied verbatim from that generated file.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(HERE, "data", "collectibles.json");

type SeedBundleItem = {
  role: "decoration" | "effect" | "nameplate" | "frame";
  skuId: string;
  name: string;
  assetUrl: string | null;
  animatedAssetUrl: string | null;
  animatedAssetKind: "IMAGE" | "VIDEO" | null;
  palette: string | null;
  paletteLabel: string | null;
  frame?: unknown;
};

type SeedFrameData = {
  innerWidth: number;
  overflowTop: number;
  overflowBottom: number;
  overflowHorizontal: number;
  layers: { id: string; order: "front" | "back"; anchor: "top" | "bottom" | "center"; layerType: "staple" | "rail" | "border"; url: string }[];
};

type SeedItem = {
  skuId: string;
  name: string;
  description: string;
  category:
    | "AVATAR_DECORATION"
    | "PROFILE_EFFECT"
    | "NAMEPLATE"
    | "PROFILE_FRAME"
    | "BANNER"
    | "BUNDLE";
  collection: string;
  assetUrl: string;
  animatedAssetUrl: string | null;
  animatedAssetKind: "IMAGE" | "VIDEO" | null;
  backdropUrl: string | null;
  palette: string | null;
  paletteLabel: string | null;
  accentColor: string;
  officialPriceCents: number;
  officialOrbPrice?: number | null;
  frameData?: SeedFrameData | null;
  bundleItems: SeedBundleItem[];
  customPriceOverrideCents?: number;
  isHidden?: boolean;
  _ageDays: number;
};

type SeedData = {
  generatedBy: string;
  priceRules: Record<string, number>;
  items: SeedItem[];
};

const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) as SeedData;

if (!Array.isArray(raw.items) || raw.items.length === 0) {
  throw new Error(`No items found in ${DATA_FILE}. Run scripts/build-collectibles-data.mjs first.`);
}

const now = Date.now();
const daysAgo = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000);

const priceRules = Object.entries(raw.priceRules).map(([official, custom]) => ({
  officialPriceCents: Number(official),
  customPriceCents: Number(custom),
  label: null as string | null,
}));

const items = raw.items.map((item) => ({
  skuId: item.skuId,
  name: item.name,
  description: item.description,
  category: item.category,
  collection: item.collection,
  assetUrl: item.assetUrl,
  animatedAssetUrl: item.animatedAssetUrl,
  animatedAssetKind: item.animatedAssetKind,
  backdropUrl: item.backdropUrl,
  bundleItems: JSON.stringify(item.bundleItems ?? []),
  palette: item.palette,
  paletteLabel: item.paletteLabel,
  accentColor: item.accentColor,
  officialPriceCents: item.officialPriceCents,
  officialOrbPrice: item.officialOrbPrice ?? null,
  frameData: item.frameData ? JSON.stringify(item.frameData) : null,
  customPriceOverrideCents: item.customPriceOverrideCents ?? null,
  isHidden: item.isHidden ?? false,
  // firstSeenAt precedes the drop; lastSyncedAt carries the drop freshness so
  // the 7-day NEW tag lights up only on the latest collections.
  firstSeenAt: daysAgo(item._ageDays + 21),
  lastSyncedAt: daysAgo(item._ageDays),
}));

async function main() {
  await prisma.shopItem.deleteMany();
  await prisma.priceRule.deleteMany();

  await prisma.priceRule.createMany({ data: priceRules });
  // SQLite has a bound-parameter ceiling; chunk inserts so the full catalogue
  // (2,000+ rows with bundle/frame JSON) stays well under it.
  const CHUNK = 200;
  for (let index = 0; index < items.length; index += CHUNK) {
    await prisma.shopItem.createMany({ data: items.slice(index, index + CHUNK) });
  }

  const counts: Record<string, number> = {};
  for (const item of items) counts[item.category] = (counts[item.category] ?? 0) + 1;
  console.log(
    `Seeded ${items.length} collectibles from ${path.relative(process.cwd(), DATA_FILE)} and ${priceRules.length} price rules.`,
    counts,
  );
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
