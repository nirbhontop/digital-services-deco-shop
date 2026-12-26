import { getCatalogSyncConfig, runCatalogSyncIfDue } from "./catalog-sync";
import { runRuntimePass } from "./jobs";

/**
 * In-process background worker started from `src/instrumentation.ts` when the
 * Next.js Node server boots. It runs the same pass as `npm run worker`:
 * expire unpaid quotes, recover paid orders, and poll the live LTC wallet.
 * It also checks the collectibles feed on a timer so new drops appear without
 * any manual trigger.
 *
 * Disable with EMBEDDED_WORKER=false when running a dedicated worker process
 * (or on a platform where background timers don't persist).
 */

const STARTED_KEY = "__deco_embedded_worker_started__";
const TIMER_KEY = "__deco_embedded_worker_timer__";
const CATALOG_STARTED_KEY = "__deco_catalog_sync_started__";
const CATALOG_TIMER_KEY = "__deco_catalog_sync_timer__";
const CATALOG_BOOT_DELAY_MS = 3_000;

function readIntervalMs(): number {
  const raw = process.env.WORKER_INTERVAL_MS?.trim();
  const parsed = raw ? Number(raw) : NaN;
  if (Number.isFinite(parsed) && parsed >= 1000) {
    return Math.max(2_000, Math.floor(parsed));
  }
  return 10_000;
}

export function startEmbeddedWorker(): void {
  const store = globalThis as unknown as Record<string, unknown>;
  if (store[STARTED_KEY]) return;
  store[STARTED_KEY] = true;

  const intervalMs = readIntervalMs();
  let busy = false;

  const tick = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      const result = await runRuntimePass();
      const live = result.live;
      const liveActive = Boolean(
        live?.ran && (live.matched > 0 || live.credited > 0 || live.errors > 0),
      );
      if (result.expired > 0 || result.queued > 0 || liveActive) {
        console.log(
          `[embedded-worker] expired=${result.expired} queued=${result.queued}` +
            (live
              ? ` live_scanned=${live.scanned} live_matched=${live.matched} live_credited=${live.credited} live_errors=${live.errors}`
              : ""),
        );
      }
    } catch (error) {
      console.error(
        "[embedded-worker] pass failed:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      busy = false;
    }
  };

  void tick();
  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  (timer as { unref?: () => void }).unref?.();
  store[TIMER_KEY] = timer;
  console.log(`[embedded-worker] started (interval ${intervalMs} ms)`);

  startCatalogAutoSync();
}

/**
 * Checks the public collectibles feed for new SKUs on a timer. The due check
 * is persisted in AppSetting, so a restart inside the interval window does not
 * re-fetch until the next slot, and a fresh install fetches shortly after boot.
 */
export function startCatalogAutoSync(): void {
  const config = getCatalogSyncConfig();
  if (!config.enabled) {
    console.log("[catalog-sync] auto-fetch disabled (CATALOG_AUTO_SYNC=false)");
    return;
  }
  const store = globalThis as unknown as Record<string, unknown>;
  if (store[CATALOG_STARTED_KEY]) return;
  store[CATALOG_STARTED_KEY] = true;

  // Check at least once a minute (more often for very short intervals) so a
  // due run starts near its slot without a tight polling loop.
  const checkMs = Math.min(
    60_000,
    Math.max(5_000, Math.floor(config.intervalMs / 4)),
  );
  let busy = false;

  const check = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await runCatalogSyncIfDue();
    } catch (error) {
      console.error(
        "[catalog-sync] pass failed:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      busy = false;
    }
  };

  const bootTimer = setTimeout(() => {
    void check();
  }, CATALOG_BOOT_DELAY_MS);
  (bootTimer as { unref?: () => void }).unref?.();

  const timer = setInterval(() => {
    void check();
  }, checkMs);
  (timer as { unref?: () => void }).unref?.();
  store[CATALOG_TIMER_KEY] = timer;
  console.log(
    `[catalog-sync] auto-fetch on: ${config.sourceUrl} every ${Math.round(config.intervalMs / 60_000)} min`,
  );
}
