import { runRuntimePass } from "./jobs";

/**
 * In-process background worker started from `src/instrumentation.ts` when the
 * Next.js Node server boots. It runs the same pass as `npm run worker`:
 * expire unpaid quotes, recover paid orders, and poll the live LTC wallet.
 *
 * Disable with EMBEDDED_WORKER=false when running a dedicated worker process
 * (or on a platform where background timers don't persist).
 */

const STARTED_KEY = "__deco_embedded_worker_started__";
const TIMER_KEY = "__deco_embedded_worker_timer__";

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
}
