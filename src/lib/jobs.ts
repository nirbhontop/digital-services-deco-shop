import { queueFulfillment } from "./fulfillment/queue";
import { expireStaleOrders } from "./orders";
import {
  runLiveWatcher,
  type LiveWatcherResult,
} from "./payment/live-watcher";
import { prisma } from "./prisma";

/**
 * Recovers orders that reached `paid` but were not yet handed to a
 * fulfillment adapter (for example after a process crash mid-webhook).
 */
export async function recoverPaidOrders(limit = 25): Promise<number> {
  const paid = await prisma.order.findMany({
    where: { status: "paid" },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  for (const row of paid) {
    await queueFulfillment(row.id);
  }
  return paid.length;
}

/**
 * One maintenance pass: expire unpaid quotes past their window and push any
 * orphaned `paid` orders into fulfillment.
 */
export async function runMaintenanceSweep(): Promise<{
  expired: number;
  queued: number;
}> {
  const expired = await expireStaleOrders();
  const queued = await recoverPaidOrders();
  return { expired, queued };
}

export interface RuntimePassResult {
  expired: number;
  queued: number;
  live: LiveWatcherResult | null;
  liveError: string | null;
}

/**
 * Full background pass used by the embedded worker and `npm run worker`:
 * expiry sweep + paid recovery + one live LTC wallet watcher pass. Watcher
 * failures are reported in `liveError` so expiry/recovery still succeed.
 */
export async function runRuntimePass(): Promise<RuntimePassResult> {
  const { expired, queued } = await runMaintenanceSweep();
  let live: LiveWatcherResult | null = null;
  let liveError: string | null = null;
  try {
    live = await runLiveWatcher();
  } catch (error) {
    liveError = error instanceof Error ? error.message : String(error);
    console.error("[jobs] live watcher failed:", liveError);
  }
  return { expired, queued, live, liveError };
}
