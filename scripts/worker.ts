import nextEnv from "@next/env";

// Match the Next.js env loader so .env escapes resolve the same way as the app.
// Must run before the Prisma client module is evaluated.
nextEnv.loadEnvConfig(process.cwd(), false);
const { runRuntimePass } = await import("../src/lib/jobs");
const { runCatalogSyncIfDue } = await import("../src/lib/catalog-sync");
const { prisma } = await import("../src/lib/prisma");

/**
 * Background watcher: periodically expires unpaid orders, recovers paid orders
 * that still need fulfillment, and (when live LTC mode is enabled) polls the
 * operator's Litecoin wallet for incoming payments and confirmation updates.
 *
 * Usage:
 *   npm run worker              # loop forever
 *   npm run worker -- --once    # single pass (cron / tests)
 *   npm run worker -- --interval 5000
 */
function readIntervalMs(): number {
  const flagIndex = process.argv.indexOf("--interval");
  if (flagIndex >= 0) {
    const raw = process.argv[flagIndex + 1];
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1000) return Math.floor(parsed);
  }
  const rawEnv = process.env.WORKER_INTERVAL_MS?.trim();
  const parsedEnv = rawEnv ? Number(rawEnv) : NaN;
  return Number.isFinite(parsedEnv) && parsedEnv >= 1000
    ? Math.floor(parsedEnv)
    : 10_000;
}

let stopping = false;

async function pass(): Promise<void> {
  const startedAt = new Date();
  const result = await runRuntimePass();
  const live = result.live;
  if (
    result.expired > 0 ||
    result.queued > 0 ||
    (live?.ran && (live.matched > 0 || live.credited > 0 || live.errors > 0))
  ) {
    console.log(
      `[worker] ${startedAt.toISOString()} expired=${result.expired} queued=${result.queued}` +
        (live
          ? ` live_scanned=${live.scanned} live_receipts=${live.receipts} live_matched=${live.matched} live_credited=${live.credited} live_errors=${live.errors}`
          : ""),
    );
  }
}

async function main(): Promise<void> {
  const once = process.argv.includes("--once");
  if (once) {
    await pass();
    return;
  }

  const intervalMs = readIntervalMs();
  console.log(
    `[worker] watching order windows, paid queue and live LTC wallet every ${intervalMs} ms`,
  );

  const shutdown = (): void => {
    stopping = true;
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  while (!stopping) {
    try {
      await pass();
    } catch (error) {
      console.error("[worker] sweep failed", error);
    }
    try {
      // Adds newly released collectibles on the CATALOG_SYNC_INTERVAL_MS
      // schedule (default 15 min); no-op when not yet due.
      await runCatalogSyncIfDue();
    } catch (error) {
      console.error("[worker] catalogue sync failed", error);
    }
    if (stopping) break;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, intervalMs);
    });
  }
  console.log("[worker] stopped");
}

main()
  .catch((error) => {
    console.error("[worker] fatal", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
