/**
 * End-to-end test for automatic catalogue sync: source configuration, additive
 * inserts (existing rows are never rewritten), skip counting, persisted sync
 * status, interval gating, failure recording and admin settings exposure.
 *
 * Uses a stubbed global fetch (no network) and a dev database. Creates and
 * removes its own ShopItem rows and restores the AppSetting rows it touches.
 *
 *   npm run catalog:test
 */

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);
process.env.EMBEDDED_WORKER = "false";
process.env.CATALOG_AUTO_SYNC = "true";
process.env.CATALOG_SYNC_INTERVAL_MS = "60000";

const NEW_DECO_SKU = "990000000000000101";
const NEW_EFFECT_SKU = "990000000000000102";
const NEW_NAMEPLATE_SKU = "990000000000000103";
const EXTERNAL_SKU = "990000000000000999";
const TEST_SKUS = [NEW_DECO_SKU, NEW_EFFECT_SKU, NEW_NAMEPLATE_SKU, EXTERNAL_SKU];
const DEFAULT_SOURCE = "https://api.discordquest.com/api/collectibles";

let passed = 0;
let failed = 0;
let checks = 0;

function check(name: string, condition: boolean, detail = ""): void {
  checks += 1;
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

interface FetchCall {
  url: string;
  headers: Headers;
}

function buildPayload(existingSku: string): unknown {
  const usd = (cents: number, orbs?: number) => ({
    "0": {
      country_prices: {
        prices: [
          { amount: cents, currency: "usd" },
          ...(orbs ? [{ amount: orbs, currency: "discord_orb" }] : []),
        ],
      },
    },
  });
  return [
    {
      sku_id: "990000000000000100",
      name: "Test Drop Collection",
      products: [
        {
          sku_id: existingSku,
          name: "Upstream Renamed Existing Deco",
          type: 0,
          prices: usd(1234),
          items: [
            {
              type: 0,
              sku_id: existingSku,
              asset: "a_existingprobe",
              label: "Should never overwrite.",
            },
          ],
        },
        {
          sku_id: NEW_DECO_SKU,
          name: "Test Firefly Deco",
          type: 0,
          prices: usd(499, 4100),
          styles: { background_colors: [5793266, 16777215] },
          items: [
            {
              type: 0,
              sku_id: NEW_DECO_SKU,
              asset: "a_testfirefly",
              label: "A glowing test firefly orbit.",
            },
          ],
        },
        {
          sku_id: NEW_EFFECT_SKU,
          name: "Test Aurora Effect",
          type: 1,
          prices: usd(349),
          items: [
            {
              type: 1,
              sku_id: NEW_EFFECT_SKU,
              reducedMotionSrc:
                "https://cdn.discordapp.com/assets/test/aurora-static.png",
              effects: [
                { src: "https://cdn.discordapp.com/assets/test/aurora.webm" },
              ],
              label: "Test aurora effect.",
            },
          ],
        },
        {
          sku_id: NEW_NAMEPLATE_SKU,
          name: "Test Starlight Nameplate",
          type: 2,
          prices: usd(399),
          items: [
            {
              type: 2,
              sku_id: NEW_NAMEPLATE_SKU,
              asset: "collectibles/nameplates/nameplates/test_starlight",
              palette: "violet",
              label: "Test starlight nameplate.",
            },
          ],
        },
        {
          sku_id: EXTERNAL_SKU,
          name: "Nitro Credits",
          type: 3000,
          prices: usd(100),
          items: [],
        },
      ],
    },
  ];
}

async function main(): Promise<void> {
  const { prisma } = await import("../src/lib/prisma");
  const catalogSync = await import("../src/lib/catalog-sync");
  const { performSync } = await import("../src/lib/sync");
  const { getAdminSettings } = await import("../src/lib/settings");

  const STATE_KEY = catalogSync.CATALOG_SYNC_STATE_KEY;
  const savedState = await prisma.appSetting.findUnique({
    where: { key: STATE_KEY },
  });
  const savedEnv = {
    source: process.env.DISCORD_SHOP_SOURCE_URL,
    token: process.env.DISCORD_TOKEN,
    auto: process.env.CATALOG_AUTO_SYNC,
    interval: process.env.CATALOG_SYNC_INTERVAL_MS,
  };
  const originalFetch = globalThis.fetch;
  const calls: FetchCall[] = [];
  let nextResponse: () => Response = () =>
    new Response(JSON.stringify([]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  const installFetch = (): void => {
    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      calls.push({
        url,
        headers: new Headers(init?.headers),
      });
      return nextResponse();
    }) as typeof fetch;
  };

  try {
    await prisma.appSetting.deleteMany({ where: { key: STATE_KEY } });
    await prisma.shopItem.deleteMany({ where: { skuId: { in: TEST_SKUS } } });

    const existing = await prisma.shopItem.findFirst({
      where: { category: "AVATAR_DECORATION" },
      orderBy: { id: "asc" },
    });
    if (!existing) throw new Error("No seeded avatar decoration found.");
    const payload = buildPayload(existing.skuId);
    nextResponse = () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    installFetch();

    console.log("\n[1] Source + schedule configuration");
    delete process.env.DISCORD_SHOP_SOURCE_URL;
    delete process.env.CATALOG_SYNC_INTERVAL_MS;
    process.env.CATALOG_AUTO_SYNC = "true";
    const defaults = catalogSync.getCatalogSyncConfig();
    check(
      "default source is the public Discord collectibles feed",
      defaults.sourceUrl === DEFAULT_SOURCE,
      defaults.sourceUrl,
    );
    check(
      "auto-sync is on by default every 15 minutes",
      defaults.enabled === true && defaults.intervalMs === 15 * 60_000,
      JSON.stringify(defaults),
    );
    process.env.CATALOG_SYNC_INTERVAL_MS = "500";
    check(
      "interval below 1 minute clamps to 60,000 ms",
      catalogSync.getCatalogSyncConfig().intervalMs === 60_000,
    );
    process.env.CATALOG_SYNC_INTERVAL_MS = "99999999999";
    check(
      "interval above 24h clamps to 86,400,000 ms",
      catalogSync.getCatalogSyncConfig().intervalMs === 86_400_000,
    );
    process.env.CATALOG_SYNC_INTERVAL_MS = "60000";
    process.env.CATALOG_AUTO_SYNC = "false";
    check(
      "CATALOG_AUTO_SYNC=false disables auto-fetch",
      catalogSync.getCatalogSyncConfig().enabled === false,
    );
    check(
      "disabled schedule never runs",
      (await catalogSync.runCatalogSyncIfDue(Date.now())) === null &&
        calls.length === 0,
    );
    process.env.CATALOG_AUTO_SYNC = "true";

    console.log("\n[2] First automatic check adds new SKUs only");
    const first = await catalogSync.runCatalogSyncIfDue(Date.now());
    check(
      "first due check runs against the default public feed",
      first !== null &&
        calls.length === 1 &&
        calls[0]?.url === DEFAULT_SOURCE,
      JSON.stringify({ first, calls: calls.length }),
    );
    check(
      "3 new SKUs added, existing SKU matched, type-3000 skipped",
      first?.added === 3 &&
        first?.updated === 0 &&
        first?.matched === 1 &&
        first?.total === 4 &&
        first?.skipped === 1,
      JSON.stringify(first),
    );
    const deco = await prisma.shopItem.findUnique({
      where: { skuId: NEW_DECO_SKU },
    });
    check(
      "new avatar decoration stored with category, prices, render and label",
      deco?.category === "AVATAR_DECORATION" &&
        deco?.name === "Test Firefly Deco" &&
        deco?.collection === "Test Drop Collection" &&
        deco?.description === "A glowing test firefly orbit." &&
        deco?.officialPriceCents === 499 &&
        deco?.officialOrbPrice === 4100 &&
        deco?.assetUrl.includes("a_testfirefly") === true &&
        deco?.animatedAssetKind === "IMAGE" &&
        deco?.isHidden === false &&
        deco?.customPriceOverrideCents === null,
      JSON.stringify(deco),
    );
    check(
      "new SKU is stamped firstSeenAt = lastSyncedAt (fresh NEW badge)",
      Boolean(deco) &&
        deco?.firstSeenAt.getTime() === deco?.lastSyncedAt.getTime(),
    );
    const effect = await prisma.shopItem.findUnique({
      where: { skuId: NEW_EFFECT_SKU },
    });
    check(
      "new profile effect stored with static + animated renders",
      effect?.category === "PROFILE_EFFECT" &&
        effect?.officialPriceCents === 349 &&
        effect?.officialOrbPrice === null &&
        effect?.assetUrl ===
          "https://cdn.discordapp.com/assets/test/aurora-static.png" &&
        effect?.animatedAssetUrl ===
          "https://cdn.discordapp.com/assets/test/aurora.webm",
      JSON.stringify(effect),
    );
    const nameplate = await prisma.shopItem.findUnique({
      where: { skuId: NEW_NAMEPLATE_SKU },
    });
    check(
      "new nameplate stored with palette + label",
      nameplate?.category === "NAMEPLATE" &&
        nameplate?.palette === "violet" &&
        nameplate?.paletteLabel === "Violet" &&
        nameplate?.assetUrl.includes("test_starlight") === true,
      JSON.stringify(nameplate),
    );
    const existingAfter = await prisma.shopItem.findUnique({
      where: { skuId: existing.skuId },
    });
    check(
      "existing collectible name, price and freshness are untouched",
      existingAfter?.name === existing.name &&
        existingAfter?.officialPriceCents === existing.officialPriceCents &&
        existingAfter?.lastSyncedAt.getTime() ===
          existing.lastSyncedAt.getTime() &&
        existingAfter?.assetUrl === existing.assetUrl,
      JSON.stringify({
        before: existing.name,
        after: existingAfter?.name,
      }),
    );
    check(
      "external type-3000 product was not inserted",
      (await prisma.shopItem.findUnique({ where: { skuId: EXTERNAL_SKU } })) ===
        null,
    );

    console.log("\n[3] Persisted status + interval gating");
    const status = await catalogSync.getCatalogSyncStatus();
    check(
      "status reports the successful run",
      status.enabled === true &&
        status.running === false &&
        status.intervalMinutes === 1 &&
        status.sourceUrl === DEFAULT_SOURCE &&
        status.lastAttemptAt !== null &&
        status.lastSuccessAt === first?.syncedAt &&
        status.lastResult?.added === 3 &&
        status.lastResult?.matched === 1 &&
        status.lastError === null,
      JSON.stringify(status),
    );
    check(
      "second check inside the interval is skipped",
      (await catalogSync.runCatalogSyncIfDue(Date.now())) === null &&
        calls.length === 1,
    );
    const second = await catalogSync.runCatalogSyncIfDue(
      Date.now() + 61_000,
    );
    check(
      "next slot runs again and adds nothing new",
      second !== null &&
        calls.length === 2 &&
        second.added === 0 &&
        second.matched === 4 &&
        second.total === 4,
      JSON.stringify(second),
    );
    const touched = await prisma.shopItem.findMany({
      where: { skuId: { in: [NEW_DECO_SKU, existing.skuId] } },
      select: { skuId: true, lastSyncedAt: true },
    });
    check(
      "repeat sync does not bump lastSyncedAt on any row",
      touched.every(
        (row) =>
          row.lastSyncedAt.getTime() ===
          (row.skuId === NEW_DECO_SKU
            ? deco?.lastSyncedAt.getTime()
            : existing.lastSyncedAt.getTime()),
      ),
    );

    console.log("\n[4] Tokens stay off the public feed");
    delete process.env.DISCORD_SHOP_SOURCE_URL;
    process.env.DISCORD_TOKEN = "test-token-should-not-leak";
    await performSync();
    check(
      "default public feed receives no Authorization header",
      calls.length === 3 && !calls[2]?.headers.has("authorization"),
      JSON.stringify([...calls[2]?.headers.entries() ?? []]),
    );
    process.env.DISCORD_SHOP_SOURCE_URL =
      "https://feed.example.test/collectibles";
    await performSync();
    check(
      "explicit custom source still receives the bearer token",
      calls.length === 4 &&
        calls[3]?.url === "https://feed.example.test/collectibles" &&
        calls[3]?.headers.get("authorization") ===
          "Bearer test-token-should-not-leak",
    );
    delete process.env.DISCORD_TOKEN;
    process.env.DISCORD_SHOP_SOURCE_URL =
      "https://feed.example.test/collectibles";

    console.log("\n[5] Failed checks are recorded without harming the shop");
    nextResponse = () =>
      new Response(JSON.stringify({ error: "upstream down" }), {
        status: 502,
        headers: { "content-type": "application/json" },
      });
    let failedCode: string | null = null;
    try {
      await catalogSync.runCatalogSyncTracked();
    } catch (error) {
      failedCode =
        error instanceof Error && "code" in error
          ? String((error as { code: unknown }).code)
          : "NO_CODE";
    }
    check(
      "upstream HTTP 502 surfaces as UPSTREAM_BAD_STATUS",
      failedCode === "UPSTREAM_BAD_STATUS",
      String(failedCode),
    );
    const failedStatus = await catalogSync.getCatalogSyncStatus();
    check(
      "status keeps last success and records the failure message",
      failedStatus.lastSuccessAt === second?.syncedAt &&
        failedStatus.lastResult?.added === 0 &&
        failedStatus.lastError !== null &&
        failedStatus.lastError.includes("HTTP 502"),
      JSON.stringify(failedStatus),
    );
    check(
      "catalogue rows remain intact after the failure",
      (await prisma.shopItem.count({
        where: { skuId: { in: [NEW_DECO_SKU, existing.skuId] } },
      })) === 2,
    );
    nextResponse = () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const recovered = await catalogSync.runCatalogSyncIfDue(
      Date.now() + 61_000,
    );
    const recoveredStatus = await catalogSync.getCatalogSyncStatus();
    check(
      "next scheduled slot recovers and clears the error",
      recovered !== null &&
        recoveredStatus.lastError === null &&
        recoveredStatus.lastSuccessAt === recovered.syncedAt,
      JSON.stringify(recoveredStatus),
    );

    console.log("\n[6] Settings snapshot exposes auto-fetch status");
    process.env.DISCORD_SHOP_SOURCE_URL = DEFAULT_SOURCE;
    const adminSettings = await getAdminSettings();
    check(
      "GET settings DTO carries catalogSync status",
      adminSettings.catalogSync.enabled === true &&
        adminSettings.catalogSync.intervalMinutes === 1 &&
        adminSettings.catalogSync.sourceUrl === DEFAULT_SOURCE &&
        adminSettings.catalogSync.lastResult !== null &&
        adminSettings.catalogSync.lastError === null,
      JSON.stringify(adminSettings.catalogSync),
    );

    console.log(`\nResult: ${passed}/${checks} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    globalThis.fetch = originalFetch;
    if (savedEnv.source === undefined) delete process.env.DISCORD_SHOP_SOURCE_URL;
    else process.env.DISCORD_SHOP_SOURCE_URL = savedEnv.source;
    if (savedEnv.token === undefined) delete process.env.DISCORD_TOKEN;
    else process.env.DISCORD_TOKEN = savedEnv.token;
    if (savedEnv.auto === undefined) delete process.env.CATALOG_AUTO_SYNC;
    else process.env.CATALOG_AUTO_SYNC = savedEnv.auto;
    if (savedEnv.interval === undefined)
      delete process.env.CATALOG_SYNC_INTERVAL_MS;
    else process.env.CATALOG_SYNC_INTERVAL_MS = savedEnv.interval;
    await prisma.shopItem.deleteMany({ where: { skuId: { in: TEST_SKUS } } });
    await prisma.appSetting.deleteMany({ where: { key: STATE_KEY } });
    if (savedState) {
      await prisma.appSetting.create({
        data: { key: savedState.key, value: savedState.value },
      });
    }
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("Catalog sync test crashed:", error);
  process.exitCode = 1;
});
